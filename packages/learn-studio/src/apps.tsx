import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react"
import { z } from "zod"
import { api, apiParsed } from "./api.js"
import { FONT_FACES } from "./theme.js"

const originSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("book"), file: z.string(), olId: z.string().optional(), excerpt: z.string().optional() }),
  z.object({ kind: z.literal("canvas"), scene: z.string() }),
])
export const appSummarySchema = z.object({ id: z.string(), title: z.string(), glyph: z.string(), mounts: z.array(z.enum(["tab", "beside"])), concepts: z.array(z.string()), chapters: z.array(z.string()), status: z.enum(["draft", "kept"]), origin: originSchema, updatedAt: z.string() })
const summarySchema = appSummarySchema
const listSchema = z.object({ apps: z.array(summarySchema) })
const detailSchema = z.object({ app: summarySchema.extend({ html: z.string() }), state: z.object({ value: z.unknown() }).passthrough().nullable() })
const messageSchema = z.discriminatedUnion("type", [
  z.object({ source: z.literal("openlearn-app"), type: z.literal("save"), requestId: z.string(), value: z.unknown() }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("load"), requestId: z.string() }),
  z.object({ source: z.literal("openlearn-app"), type: z.literal("open-chapter"), file: z.string().max(130) }),
])

export type AppSummary = z.infer<typeof summarySchema>
export type AppContext = { chapter?: string; selection?: string; concept?: string }

const APP_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"

const BRIDGE = `(() => {
  const waiting = new Map();
  let context = {};
  const listeners = [];
  const ask = (type, extra) => new Promise((resolve, reject) => {
    const requestId = Math.random().toString(36).slice(2);
    waiting.set(requestId, { resolve, reject });
    parent.postMessage({ source: "openlearn-app", type, requestId, ...extra }, "*");
  });
  addEventListener("message", (event) => {
    if (event.source !== parent || !event.data || event.data.source !== "openlearn-studio") return;
    if (event.data.type === "context") { context = event.data.context || {}; listeners.forEach((fn) => fn(context)); }
    if (event.data.type === "reply") {
      const entry = waiting.get(event.data.requestId);
      if (!entry) return;
      waiting.delete(event.data.requestId);
      event.data.ok ? entry.resolve(event.data.value) : entry.reject(new Error(event.data.error));
    }
  });
  window.openlearn = {
    get context() { return context; },
    onContext(fn) { listeners.push(fn); },
    load: () => ask("load"),
    save: (value) => ask("save", { value }),
    openChapter: (file) => parent.postMessage({ source: "openlearn-app", type: "open-chapter", file }, "*"),
  };
})();`

export function appDocument(html: string, variables: Record<string, string>): string {
  const declarations = Object.entries(variables).filter(([name]) => name.startsWith("--")).map(([name, value]) => `${name}: ${value};`).join(" ")
  const style = `${FONT_FACES}:root { ${declarations} color-scheme: ${variables["color-scheme"] ?? "light"}; } html, body { margin: 0; background: var(--card); color: var(--ink); font-family: var(--font-ui); }`
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${APP_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${style.replace(/<\/style/gi, "<\\/style")}</style><script>${BRIDGE}</script>`
  return /<head[^>]*>/i.test(html) ? html.replace(/<head([^>]*)>/i, (_match, attributes: string) => `<head${attributes}>${head}`) : `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
}

export function useApps(): { apps: AppSummary[]; refresh: () => Promise<void> } {
  const [apps, setApps] = useState<AppSummary[]>([])
  const refresh = () => apiParsed(listSchema, "/apps").then((result) => setApps(result.apps), () => setApps([]))
  useEffect(() => { void refresh() }, [])
  return { apps, refresh }
}

export const keepApp = (id: string) => api(`/apps/${encodeURIComponent(id)}/keep`, { body: {} })
export const deleteApp = (id: string) => api(`/apps/${encodeURIComponent(id)}`, { method: "DELETE" })

export type AppHost = { variables: Record<string, string>; context: AppContext; openChapter: (file: string) => void; revision: (id: string) => string }
export const AppHostContext = createContext<AppHost>({ variables: {}, context: {}, openChapter: () => undefined, revision: () => "" })

export function HostedApp(props: { id: string }) {
  const host = useContext(AppHostContext)
  return <AppFrame key={`${props.id}:${host.revision(props.id)}`} id={props.id} variables={host.variables} context={host.context} onOpenChapter={host.openChapter} />
}

export function AppFrame(props: { id: string; variables: Record<string, string>; context: AppContext; onOpenChapter: (file: string) => void }) {
  const [detail, setDetail] = useState<z.infer<typeof detailSchema> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const stateRef = useRef<unknown>(null)

  useEffect(() => {
    setDetail(null)
    apiParsed(detailSchema, `/apps/${encodeURIComponent(props.id)}`).then((result) => {
      stateRef.current = result.state?.value ?? null
      setDetail(result)
    }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [props.id])

  const variablesKey = JSON.stringify(props.variables)
  const srcDoc = useMemo(() => (detail ? appDocument(detail.app.html, props.variables) : undefined), [detail, variablesKey])
  const sendContext = () => frame.current?.contentWindow?.postMessage({ source: "openlearn-studio", type: "context", context: props.context }, "*")
  useEffect(sendContext, [JSON.stringify(props.context)])

  useEffect(() => {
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
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [props.id])

  if (error) return <p className="status pad">{error}</p>
  if (!srcDoc) return <p className="status pad">Loading…</p>
  return <iframe ref={frame} className="app-frame" title={detail?.app.title ?? "App"} sandbox="allow-scripts" srcDoc={srcDoc} onLoad={sendContext} />
}
