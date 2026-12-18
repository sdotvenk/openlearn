import { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react"
import { voiceCommandsSchema, type VoiceArgs, type VoiceCommand } from "@openwork/learn-mcp/voice"
import { z } from "zod"
import { api, apiParsed, StudioApiError } from "./api.js"
import { createPython } from "./python.js"
import { bookRuntimeSource } from "../dist/book-runtime.js"
import { FONT_FACES } from "./theme.js"

export const COURSE_OPS = ["chapters", "chapterDocument", "asset", "decks", "due", "review", "addCards"] as const

const originSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("book"), file: z.string(), olId: z.string().optional(), excerpt: z.string().optional() }),
  z.object({ kind: z.literal("canvas"), scene: z.string() }),
  z.object({ kind: z.literal("course") }),
])
export const appSummarySchema = z.object({ id: z.string(), title: z.string(), glyph: z.string(), mounts: z.array(z.enum(["tab", "beside"])), concepts: z.array(z.string()), chapters: z.array(z.string()), status: z.enum(["draft", "kept"]), origin: originSchema, recipe: z.string().optional(), updatedAt: z.string() })
const summarySchema = appSummarySchema
const listSchema = z.object({ apps: z.array(summarySchema) })
const kitValuesSchema = z.record(z.string().max(32), z.union([z.number(), z.string().max(400), z.boolean()]))
const detailSchema = z.object({ app: summarySchema.extend({ html: z.string() }), state: z.object({ value: z.unknown() }).passthrough().nullable(), kit: kitValuesSchema.default({}) })
const messageSchema = z.discriminatedUnion("type", [
  z.object({ source: z.literal("openlearn-app"), type: z.literal("save"), requestId: z.string(), value: z.unknown() }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("load"), requestId: z.string() }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("open-chapter"), file: z.string().max(130) }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("select"), olId: z.string().max(120), label: z.string().max(400) }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("course"), requestId: z.string(), op: z.enum(COURSE_OPS), args: z.record(z.string(), z.unknown()).default({}) }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("ask"), text: z.string().min(1).max(4000) }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("run-python"), requestId: z.string(), code: z.string().max(200_000), timeoutSeconds: z.number().int().min(1).max(600).optional() }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("exec"), requestId: z.string(), command: z.array(z.string().min(1).max(2_000)).min(1).max(40), stdin: z.string().max(200_000).optional(), timeoutSeconds: z.number().int().min(1).max(300).optional() }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("voice"), commands: z.unknown(), targets: z.array(z.string().max(64)).max(60), screen: z.string().max(2000).optional() }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("say"), text: z.string().max(600) }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("kit-state"), value: kitValuesSchema }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("point"), rect: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable(), label: z.string().max(80).optional(), nonce: z.number() }),
])
const execApprovalSchema = z.object({ needsApproval: z.literal(true), command: z.array(z.string()), folder: z.string(), app: z.string() })
type ExecRequest = { command: string[]; stdin?: string; timeoutSeconds?: number }
type PendingExec = { approval: z.infer<typeof execApprovalSchema>; request: ExecRequest; resolve: (value: unknown) => void; reject: (error: Error) => void }

export type AppSummary = z.infer<typeof summarySchema>
export type AppVoice = { commands: VoiceCommand[]; targets: string[]; screen?: string }
export type AppLink = { command: (command: string, args: VoiceArgs, heard: string) => void; point: (target: string, label?: string) => void }
type Point = { rect: { x: number; y: number; w: number; h: number }; label?: string; nonce: number }
export type CourseOp = (typeof COURSE_OPS)[number]
export type AppContext = { chapter?: string; selection?: string; concept?: string }

const APP_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"

const BRIDGE = `(() => {
  const waiting = new Map();
  let context = {};
  const listeners = [];
  const changeListeners = [];
  const ask = (type, extra) => new Promise((resolve, reject) => {
    const requestId = Math.random().toString(36).slice(2);
    waiting.set(requestId, { resolve, reject });
    parent.postMessage({ source: "openlearn-app", type, requestId, ...extra }, "*");
  });
  addEventListener("message", (event) => {
    if (event.source !== parent || !event.data || event.data.source !== "openlearn-studio") return;
    if (event.data.type === "course-changed") changeListeners.forEach((fn) => fn(event.data.revision));
    if (event.data.type === "theme") {
      const theme = document.getElementById("ol-theme");
      if (theme && typeof event.data.css === "string") theme.textContent = event.data.css;
      if (typeof event.data.chapterCss === "string") document.querySelectorAll("iframe").forEach((inner) => inner.contentWindow && inner.contentWindow.postMessage({ type: "theme", css: event.data.chapterCss }, "*"));
    }
    if (event.data.type === "context") { context = event.data.context || {}; listeners.forEach((fn) => fn(context)); }
    if (event.data.type === "reply") {
      const entry = waiting.get(event.data.requestId);
      if (!entry) return;
      waiting.delete(event.data.requestId);
      event.data.ok ? entry.resolve(event.data.value) : entry.reject(new Error(event.data.error));
    }
  });
  let commands = [];
  let screen;
  const voiceListeners = [];
  const targets = () => Array.from(document.querySelectorAll("[data-ol-target]")).map((element) => element.getAttribute("data-ol-target")).filter(Boolean).slice(0, 60);
  const announce = () => parent.postMessage({ source: "openlearn-app", type: "voice", commands, targets: targets(), screen }, "*");
  let pointed = null;
  let pointNonce = 0;
  const sendPoint = () => {
    if (!pointed) return;
    const box = pointed.element.getBoundingClientRect();
    parent.postMessage({ source: "openlearn-app", type: "point", rect: { x: box.left, y: box.top, w: box.width, h: box.height }, label: pointed.label, nonce: pointed.nonce }, "*");
  };
  const point = (name, label) => {
    const element = document.querySelector('[data-ol-target="' + CSS.escape(String(name)) + '"]');
    pointNonce += 1;
    if (!element) { pointed = null; parent.postMessage({ source: "openlearn-app", type: "point", rect: null, nonce: pointNonce }, "*"); return false; }
    element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    pointed = { element, label: label ? String(label).slice(0, 80) : undefined, nonce: pointNonce };
    sendPoint();
    setTimeout(sendPoint, 320);
    return true;
  };
  addEventListener("scroll", sendPoint, true);
  addEventListener("resize", sendPoint);
  addEventListener("message", (event) => {
    if (event.source !== parent || !event.data || event.data.source !== "openlearn-studio") return;
    if (event.data.type === "voice") voiceListeners.forEach((fn) => { try { fn({ command: event.data.command, args: event.data.args || {}, heard: event.data.heard || "" }); } catch (error) { console.error(error); } });
    if (event.data.type === "point-at") point(event.data.target, event.data.label);
    if (event.data.type === "unpoint") pointed = null;
  });
  addEventListener("DOMContentLoaded", announce);
  window.openlearn = {
    get context() { return context; },
    onContext(fn) { listeners.push(fn); },
    load: () => ask("load"),
    save: (value) => ask("save", { value }),
    openChapter: (file) => parent.postMessage({ source: "openlearn-app", type: "open-chapter", file }, "*"),
    runPython: (code, options) => ask("run-python", { code, timeoutSeconds: options && options.timeoutSeconds }),
    exec: (command, options) => ask("exec", { command, stdin: options && options.stdin, timeoutSeconds: options && options.timeoutSeconds }),
    say: (text) => parent.postMessage({ source: "openlearn-app", type: "say", text: String(text).slice(0, 600) }, "*"),
    point,
    voice: {
      commands(list) { commands = Array.isArray(list) ? list : []; announce(); },
      on(fn) { voiceListeners.push(fn); },
      describe(text) { screen = text ? String(text).slice(0, 2000) : undefined; announce(); },
    },
    course: (op, args) => ask("course", { op, args: args || {} }),
    ask: (text) => parent.postMessage({ source: "openlearn-app", type: "ask", text: String(text).slice(0, 4000) }, "*"),
    onCourseChange(fn) { changeListeners.push(fn); },
    select: (olId, label) => parent.postMessage({ source: "openlearn-app", type: "select", olId: String(olId).slice(0, 120), label: String(label || olId).slice(0, 400) }, "*"),
  };
  addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-ol-id]") : null;
    if (!target) return;
    const label = target.getAttribute("data-ol-label") || (target.textContent || "").replace(/\s+/g, " ").trim();
    window.openlearn.select(target.getAttribute("data-ol-id"), label);
  }, true);
})();`

function themeCss(variables: Record<string, string>): string {
  const declarations = Object.entries(variables).filter(([name]) => name.startsWith("--")).map(([name, value]) => `${name}: ${value};`).join(" ")
  return `:root { ${declarations} color-scheme: ${variables["color-scheme"] ?? "light"}; } html, body { margin: 0; background: var(--card); color: var(--ink); font-family: var(--font-ui); }`.replace(/<\/style/gi, "<\\/style")
}

const script = (source: string) => `<script>${source.replace(/<(!--|\/?script)/gi, (_match, tag: string) => `\\x3C${tag}`)}</script>`

/** Apps that use OpenLearn's building blocks (any <ol-…> element) get the block runtime, with the values the learner last set. */
export function usesKit(html: string): boolean {
  return /<ol-[a-z]|createElement\(\s*["'`]ol-[a-z]/i.test(html)
}

export function appDocument(html: string, variables: Record<string, string>, kitState?: Record<string, unknown>): string {
  const kit = usesKit(html) ? `${script(`window.__olKitState = ${JSON.stringify(kitState ?? {})};`)}${script(bookRuntimeSource)}` : ""
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${APP_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${FONT_FACES}</style><style id="ol-theme">${themeCss(variables)}</style><script>${BRIDGE}</script>${kit}`
  return /<head(\s[^>]*)?>/i.test(html) ? html.replace(/<head(\s[^>]*)?>/i, (_match, attributes: string | undefined) => `<head${attributes ?? ""}>${head}`) : `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
}

const kitStates = new Map<string, Record<string, unknown>>()

export function useApps(): { apps: AppSummary[]; refresh: () => Promise<void> } {
  const [apps, setApps] = useState<AppSummary[]>([])
  const refresh = () => apiParsed(listSchema, "/apps").then((result) => setApps(result.apps), () => setApps([]))
  useEffect(() => { void refresh() }, [])
  return { apps, refresh }
}

export const keepApp = (id: string) => api(`/apps/${encodeURIComponent(id)}/keep`, { body: {} })
export const resetApp = (id: string) => api(`/apps/${encodeURIComponent(id)}/reset`, { body: {} })
export const deleteApp = (id: string) => api(`/apps/${encodeURIComponent(id)}`, { method: "DELETE" })

export type AppSelection = { appId: string; olId: string; label: string }
export type AppHost = { variables: Record<string, string>; chapterCss?: string; context: AppContext; openChapter: (file: string) => void; revision: (id: string) => string; onSelect?: (selection: AppSelection) => void; course?: (op: CourseOp, args: Record<string, unknown>) => Promise<unknown>; courseRevision?: number; onAsk?: (text: string, appId: string) => void }
export const AppHostContext = createContext<AppHost>({ variables: {}, context: {}, openChapter: () => undefined, revision: () => "" })
export const AppSelectContext = createContext<((selection: AppSelection) => void) | null>(null)

export function HostedApp(props: { id: string }) {
  const host = useContext(AppHostContext)
  const local = useContext(AppSelectContext)
  const onSelect = local ?? host.onSelect
  return <AppFrame key={`${props.id}:${host.revision(props.id)}`} id={props.id} variables={host.variables} chapterCss={host.chapterCss} context={host.context} onOpenChapter={host.openChapter} onSelect={onSelect} course={host.course} courseRevision={host.courseRevision} onAsk={host.onAsk} />
}

export function AppFrame(props: { id: string; variables: Record<string, string>; chapterCss?: string; context: AppContext; onOpenChapter: (file: string) => void; onSelect?: (selection: AppSelection) => void; course?: (op: CourseOp, args: Record<string, unknown>) => Promise<unknown>; courseRevision?: number; onAsk?: (text: string, appId: string) => void; onVoice?: (voice: AppVoice) => void; onSay?: (text: string) => void; link?: MutableRefObject<AppLink | null> }) {
  const selectRef = useRef(props.onSelect)
  selectRef.current = props.onSelect
  const courseRef = useRef(props.course)
  courseRef.current = props.course
  const askRef = useRef(props.onAsk)
  askRef.current = props.onAsk
  const [detail, setDetail] = useState<z.infer<typeof detailSchema> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const stateRef = useRef<unknown>(null)
  const python = useMemo(() => createPython(), [props.id])
  const [pending, setPending] = useState<PendingExec | null>(null)
  const [point, setPoint] = useState<Point | null>(null)
  useEffect(() => () => python.stop(), [python])
  const voiceRef = useRef({ onVoice: props.onVoice, onSay: props.onSay })
  voiceRef.current = { onVoice: props.onVoice, onSay: props.onSay }
  useEffect(() => {
    if (!props.link) return
    const post = (message: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ source: "openlearn-studio", ...message }, "*")
    props.link.current = {
      command: (command, args, heard) => { setPoint(null); post({ type: "unpoint" }); post({ type: "voice", command, args, heard }) },
      point: (target, label) => post({ type: "point-at", target, label }),
    }
    return () => { if (props.link) props.link.current = null }
  }, [props.link])
  useEffect(() => {
    if (!point) return
    const timer = window.setTimeout(() => { setPoint(null); frame.current?.contentWindow?.postMessage({ source: "openlearn-studio", type: "unpoint" }, "*") }, 5000)
    return () => window.clearTimeout(timer)
  }, [point?.nonce])

  useEffect(() => {
    setDetail(null)
    apiParsed(detailSchema, `/apps/${encodeURIComponent(props.id)}`).then((result) => {
      stateRef.current = result.state?.value ?? null
      setDetail(result)
    }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [props.id])

  const variablesKey = JSON.stringify(props.variables)
  const variablesRef = useRef(props.variables)
  variablesRef.current = props.variables
  const srcDoc = useMemo(() => (detail ? appDocument(detail.app.html, variablesRef.current, kitStates.get(props.id) ?? detail.kit) : undefined), [detail])
  useEffect(() => { frame.current?.contentWindow?.postMessage({ source: "openlearn-studio", type: "theme", css: themeCss(props.variables), chapterCss: props.chapterCss }, "*") }, [variablesKey, props.chapterCss])
  const sendContext = () => frame.current?.contentWindow?.postMessage({ source: "openlearn-studio", type: "context", context: props.context }, "*")
  useEffect(sendContext, [JSON.stringify(props.context)])
  useEffect(() => { if (props.courseRevision) frame.current?.contentWindow?.postMessage({ source: "openlearn-studio", type: "course-changed", revision: props.courseRevision }, "*") }, [props.courseRevision])

  const exec = (request: ExecRequest, approve: boolean): Promise<unknown> => api(`/apps/${encodeURIComponent(props.id)}/exec`, { body: { ...request, approve } }).catch((cause: unknown) => {
    if (cause instanceof StudioApiError) {
      const approval = execApprovalSchema.safeParse(cause.data)
      if (approval.success) return new Promise((resolve, reject) => setPending({ approval: approval.data, request, resolve, reject }))
    }
    throw cause
  })
  const execRef = useRef(exec)
  execRef.current = exec
  const answer = (allow: boolean) => {
    if (!pending) return
    setPending(null)
    if (allow) execRef.current(pending.request, true).then(pending.resolve, (cause: unknown) => pending.reject(cause instanceof Error ? cause : new Error(String(cause))))
    else pending.reject(new Error("The command was not allowed."))
  }

  useEffect(() => {
    const exec = (request: ExecRequest, approve: boolean) => execRef.current(request, approve)
    const reply = (requestId: string, task: Promise<unknown>) => task.then(
      (value) => frame.current?.contentWindow?.postMessage({ source: "openlearn-studio", type: "reply", requestId, ok: true, value }, "*"),
      (cause: unknown) => frame.current?.contentWindow?.postMessage({ source: "openlearn-studio", type: "reply", requestId, ok: false, error: cause instanceof Error ? cause.message : String(cause) }, "*"),
    )
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return
      const message = messageSchema.safeParse(event.data)
      if (!message.success) return
      const data = message.data
      if (data.type === "load") void reply(data.requestId, Promise.resolve(stateRef.current))
      if (data.type === "save") void reply(data.requestId, api(`/apps/${encodeURIComponent(props.id)}/state`, { body: { value: data.value } }).then(() => { stateRef.current = data.value; return true }))
      if (data.type === "open-chapter") props.onOpenChapter(data.file)
      if (data.type === "select") selectRef.current?.({ appId: props.id, olId: data.olId, label: data.label })
      if (data.type === "course") void reply(data.requestId, courseRef.current ? courseRef.current(data.op, data.args) : Promise.reject(new Error("Course data is not available here.")))
      if (data.type === "ask") askRef.current?.(data.text, props.id)
      if (data.type === "run-python") void reply(data.requestId, python.run(data.code, data.timeoutSeconds))
      if (data.type === "exec") void reply(data.requestId, exec({ command: data.command, stdin: data.stdin, timeoutSeconds: data.timeoutSeconds }, false))
      if (data.type === "voice") {
        const commands = voiceCommandsSchema.safeParse(data.commands)
        voiceRef.current.onVoice?.({ commands: commands.success ? commands.data : [], targets: data.targets, ...(data.screen ? { screen: data.screen } : {}) })
      }
      if (data.type === "say") voiceRef.current.onSay?.(data.text)
      if (data.type === "kit-state") {
        kitStates.set(props.id, data.value)
        void api(`/apps/${encodeURIComponent(props.id)}/kit`, { body: { values: data.value } }).catch(() => undefined)
      }
      if (data.type === "point") setPoint((current) => (data.rect ? { rect: data.rect, ...(data.label ? { label: data.label } : {}), nonce: data.nonce } : current?.nonce === data.nonce ? null : current))
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [props.id, python])

  if (error) return <p className="status pad">{error}</p>
  if (!srcDoc) return <p className="status pad">Loading…</p>
  return (
    <div className="app-host">
      <iframe ref={frame} className="app-frame" title={detail?.app.title ?? "App"} sandbox="allow-scripts" srcDoc={srcDoc} onLoad={sendContext} />
      {point ? (
        <div className={point.rect.y < 44 ? "app-point below" : "app-point"} aria-hidden="true" style={{ left: point.rect.x - 6, top: point.rect.y - 6, width: point.rect.w + 12, height: point.rect.h + 12 }}>
          {point.label ? <span className="app-point-label">{point.label}</span> : null}
        </div>
      ) : null}
      {pending ? (
        <div className="app-ask" role="alertdialog" aria-label="Allow this command?">
          <div className="app-ask-card">
            <p className="mini-head">{pending.approval.app} wants to run</p>
            <pre className="output">{pending.approval.command.join(" ")}</pre>
            <p className="dim">in {pending.approval.folder} on this computer</p>
            <div className="app-ask-row">
              <button type="button" onClick={() => answer(false)}>Don't allow</button>
              <button type="button" className="primary" onClick={() => answer(true)}>Allow</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
