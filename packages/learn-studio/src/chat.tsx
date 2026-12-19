import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { z } from "zod"
import { apiStreamed } from "./api.js"
import { TutorStatus } from "./rare.js"
import { ModelChip } from "./models.js"
import { appSummarySchema, deleteApp, resetApp, HostedApp, keepApp, type AppSummary } from "./apps.js"

const replySchema = z.object({ reply: z.string(), threadId: z.string(), apps: z.array(appSummarySchema) })

export type CodeContext = { path: string; from: number; to: number; text: string; cell?: number }
export type CanvasPick = { scene: string; id: string; label: string; detail?: string }
export type ChatContext = { chapter?: string; olId?: string; selection?: string; apps: string[]; scene?: string; code?: CodeContext; pick?: CanvasPick }
export type Role = "tutor" | "professor" | "ta" | "open" | "custom"
export type ChatMessage = { id: string; from: "student" | "tutor"; text: string; code?: CodeContext; apps?: AppSummary[]; pending?: boolean; error?: boolean; step?: string; since?: number }

export function codeLabel(code: CodeContext): string {
  const name = code.path.split("/").pop() ?? code.path
  if (code.cell !== undefined) return `${name} · cell ${code.cell}`
  return `${name}:${code.from === code.to ? code.from : `${code.from}–${code.to}`}`
}
export type ChatRequest = { text: string; context: ChatContext; nonce: number }

function excerpt(text: string, length = 70): string {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat
}

function inline(text: string, key: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/).filter(Boolean).map((piece, index) => {
    if (piece.startsWith("`") && piece.endsWith("`")) return <code key={`${key}${index}`}>{piece.slice(1, -1)}</code>
    if (piece.startsWith("**") && piece.endsWith("**")) return <strong key={`${key}${index}`}>{piece.slice(2, -2)}</strong>
    if (piece.length > 2 && piece.startsWith("*") && piece.endsWith("*")) return <em key={`${key}${index}`}>{piece.slice(1, -1)}</em>
    return piece
  })
}

export function Markdown(props: { text: string }) {
  const blocks: ReactNode[] = []
  const lines = props.text.split("\n")
  let index = 0
  while (index < lines.length) {
    const line = lines[index] ?? ""
    if (line.startsWith("```")) {
      const body: string[] = []
      index += 1
      while (index < lines.length && !(lines[index] ?? "").startsWith("```")) { body.push(lines[index] ?? ""); index += 1 }
      index += 1
      blocks.push(<pre key={blocks.length} className="chat-code">{body.join("\n")}</pre>)
    } else if (/^#{1,6}\s/.test(line)) {
      const level = Math.min(4, (line.match(/^#+/)?.[0].length ?? 1) + 1)
      const text = inline(line.replace(/^#+\s+/, ""), `${blocks.length}-`)
      blocks.push(level === 2 ? <h2 key={blocks.length}>{text}</h2> : level === 3 ? <h3 key={blocks.length}>{text}</h3> : <h4 key={blocks.length}>{text}</h4>)
      index += 1
    } else if (/^\s*([-*]|\d+\.)\s/.test(line)) {
      const items: string[] = []
      const ordered = /^\s*\d+\./.test(line)
      while (index < lines.length && /^\s*([-*]|\d+\.)\s/.test(lines[index] ?? "")) { items.push((lines[index] ?? "").replace(/^\s*([-*]|\d+\.)\s/, "")); index += 1 }
      const children = items.map((item, at) => <li key={at}>{inline(item, `${blocks.length}-${at}-`)}</li>)
      blocks.push(ordered ? <ol key={blocks.length}>{children}</ol> : <ul key={blocks.length}>{children}</ul>)
    } else if (line.trim()) {
      const body: string[] = []
      while (index < lines.length && (lines[index] ?? "").trim() && !(lines[index] ?? "").startsWith("```") && !/^#{1,6}\s/.test(lines[index] ?? "") && !/^\s*([-*]|\d+\.)\s/.test(lines[index] ?? "")) { body.push(lines[index] ?? ""); index += 1 }
      blocks.push(<p key={blocks.length}>{inline(body.join(" "), `${blocks.length}-`)}</p>)
    } else index += 1
  }
  return <>{blocks}</>
}

export function useChat(onApps: (apps: AppSummary[]) => void) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [threadId, setThreadId] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const send = (text: string, context: ChatContext, role?: Role, effort?: string) => {
    const id = `m${Date.now().toString(36)}`
    setMessages((current) => [...current, { id: `${id}s`, from: "student", text, ...(context.code ? { code: context.code } : {}) }, { id: `${id}t`, from: "tutor", text: "", pending: true, since: Date.now() }])
    setBusy(true)
    const body = { text, threadId, context: { ...context, ...(context.pick ? { pick: { scene: context.pick.scene, id: context.pick.id, ...(context.pick.detail ? { detail: context.pick.detail } : {}) } } : {}) }, ...(role ? { role } : {}), ...(effort ? { effort } : {}), localHour: new Date().getHours() }
    const partial = (so: string) => setMessages((current) => current.map((message) => (message.id === `${id}t` && message.pending ? { ...message, text: so } : message)))
    const step = (so: string) => setMessages((current) => current.map((message) => (message.id === `${id}t` && message.pending ? { ...message, step: so } : message)))
    apiStreamed(replySchema, "/chat", body, partial, step).then((result) => {
      setThreadId(result.threadId)
      setMessages((current) => current.map((message) => (message.id === `${id}t` ? { ...message, text: result.reply, apps: result.apps, pending: false } : message)))
      onApps(result.apps)
    }, (cause: unknown) => {
      setMessages((current) => current.map((message) => (message.id === `${id}t` ? { ...message, text: cause instanceof Error ? cause.message : String(cause), pending: false, error: true } : message)))
    }).finally(() => setBusy(false))
  }
  const reset = () => { setMessages([]); setThreadId(undefined) }
  return { messages, busy, send, reset }
}

export type Chat = ReturnType<typeof useChat>

export type ChatMode = "bubble" | "panel" | "full"

const CLOSE = <svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
const EXPAND = <svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>
const SEND = <svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
const SHRINK = <svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7" /></svg>

function InlineApp(props: { app: AppSummary; current?: AppSummary; onOpen: () => void; onChanged: () => void }) {
  const app = props.current ?? props.app
  if (!props.current) return <div className="chat-app gone"><span className="app-glyph">{app.glyph}</span>{app.title}</div>
  return (
    <div className="inline-app">
      <div className="inline-app-head">
        <span className="app-glyph">{app.glyph}</span><strong>{app.title}</strong>
        <span className="push" />
        {app.status === "draft" ? (
          <>
            <button type="button" onClick={() => void deleteApp(app.id).then(props.onChanged)}>Dismiss</button>
            <button type="button" className="primary" onClick={() => void keepApp(app.id).then(props.onChanged)}>Keep</button>
          </>
        ) : null}
        <button type="button" className="icon-only" aria-label="Open" title="Open" onClick={props.onOpen}>{EXPAND}</button>
      </div>
      <div className="inline-app-body"><HostedApp id={app.id} /></div>
    </div>
  )
}

export function ChatPanel(props: { chat: Chat; mode: ChatMode; context: ChatContext; chapterTitle?: string; appTitles: Record<string, string>; apps: AppSummary[]; onClearSelection: () => void; onClearCode?: () => void; onDropApp: (id: string) => void; onOpenApp: (id: string) => void; onAppsChanged: () => void; onExpand: () => void; onShrink: () => void; onClose: () => void; suggestions?: string[]; composer?: boolean }) {
  const [text, setText] = useState("")
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" }) }, [props.chat.messages.length, props.chat.busy, props.mode])
  useEffect(() => { input.current?.focus() }, [props.mode])
  const submit = () => {
    if (!text.trim() || props.chat.busy) return
    props.chat.send(text.trim(), props.context)
    setText("")
  }
  const full = props.mode === "full"
  const empty = !props.chat.messages.length
  const hasContext = Boolean((props.context.chapter && props.chapterTitle) || props.context.selection || props.context.code || props.context.apps.length)
  const placeholder = props.context.code ? (props.context.code.cell === undefined ? "Ask about these lines" : "Ask about this cell") : props.context.selection ? "Ask about this passage" : "Ask anything"
  useLayoutEffect(() => {
    const box = input.current
    if (!box) return
    box.style.height = "auto"
    box.style.height = `${Math.min(box.scrollHeight, 200)}px`
  }, [text, props.mode])
  return (
    <section className={`chat sheet mode-${props.mode}${empty ? " is-empty" : ""}`} aria-label="Chat">
      <div className="chat-head">
        <div className="chat-title">
          <h2>Ask</h2>
          <ModelChip />
        </div>
        <span className="push" />
        {full && !empty ? <button type="button" className="ghost" onClick={props.chat.reset}>New chat</button> : null}
        {full ? <button type="button" className="icon-only" aria-label="Back" title="Back" onClick={props.onShrink}>{SHRINK}</button> : <button type="button" className="icon-only" aria-label="Full screen" title="Full screen" onClick={props.onExpand}>{EXPAND}</button>}
        {full ? null : <button type="button" className="icon-only" aria-label="Close" onClick={props.onClose}>{CLOSE}</button>}
      </div>
      <div className="chat-log" ref={log}>
        <div className="chat-column">
          {props.chat.messages.map((message) => (
            <div key={message.id} className={`chat-turn ${message.from}${message.error ? " error" : ""}`}>
              {message.pending ? <TutorStatus step={message.step} since={message.since ?? Date.now()} writing={Boolean(message.text)} /> : null}{message.pending && !message.text ? null : message.from === "tutor" && !message.error ? <div className="md"><Markdown text={message.text} /></div> : <p>{message.text}</p>}
              {message.code ? <pre className="chat-code quoted"><span className="chat-code-at">{codeLabel(message.code)}</span>{message.code.text}</pre> : null}
              {message.apps?.length && full ? message.apps.map((app) => <InlineApp key={app.id} app={app} current={props.apps.find((entry) => entry.id === app.id)} onOpen={() => props.onOpenApp(app.id)} onChanged={props.onAppsChanged} />) : null}
              {message.apps?.length && !full ? (
                <div className="chat-apps">
                  {message.apps.map((app) => <button key={app.id} type="button" className="chat-app" onClick={() => props.onOpenApp(app.id)}><span className="app-glyph">{app.glyph}</span>{app.title}</button>)}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
      {props.composer === false ? null : <div className="chat-foot">
        <div className="chat-column">
          <form className="chat-input" onSubmit={(event) => { event.preventDefault(); submit() }} onClick={() => input.current?.focus()}>
            {hasContext ? (
              <div className="chat-context">
                {props.context.chapter && props.chapterTitle ? <span className="ctx">{props.chapterTitle}</span> : null}
                {props.context.selection ? <span className="ctx">“{excerpt(props.context.selection, 40)}”<button type="button" aria-label="Remove" onClick={props.onClearSelection}>×</button></span> : null}
                {props.context.code ? <span className="ctx code">{codeLabel(props.context.code)}{props.onClearCode ? <button type="button" aria-label="Remove" onClick={props.onClearCode}>×</button> : null}</span> : null}
                {props.context.apps.map((id) => <span key={id} className="ctx app">{props.appTitles[id] ?? id}<button type="button" aria-label="Remove" onClick={() => props.onDropApp(id)}>×</button></span>)}
              </div>
            ) : null}
            <div className="chat-input-row">
              <textarea ref={input} aria-label="Message" rows={1} value={text} placeholder={placeholder} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submit() } if (event.key === "Escape" && !full) props.onClose() }} />
              <button type="submit" className="send" disabled={!text.trim() || props.chat.busy} aria-label="Send">{SEND}</button>
            </div>
          </form>
          {full && empty && props.suggestions?.length ? (
            <div className="chat-suggest">
              {props.suggestions.map((entry) => <button key={entry} type="button" onClick={() => props.chat.send(entry, props.context)}>{entry}</button>)}
            </div>
          ) : null}
        </div>
      </div>}
    </section>
  )
}

export function AppPopup(props: { app: AppSummary; onKept: () => void; onDismissed: () => void; onChange: (text: string) => void; onClose: () => void; busy: boolean }) {
  const [text, setText] = useState("")
  const draft = props.app.status === "draft"
  return (
    <div className="theme-scrim" role="presentation" onClick={props.onClose}>
      <section className="sheet app-popup" role="dialog" aria-label={props.app.title} onClick={(event) => event.stopPropagation()}>
        <div className="app-popup-head">
          <span className="app-glyph big">{props.app.glyph}</span>
          <h2>{props.app.title}</h2>
          <span className="push" />
          {draft ? (
            <>
              <button type="button" onClick={() => void deleteApp(props.app.id).then(props.onDismissed)}>Dismiss</button>
              <button type="button" className="primary" onClick={() => void keepApp(props.app.id).then(props.onKept)}>Keep</button>
            </>
          ) : <button type="button" className="icon-only" aria-label="Close" onClick={props.onClose}><svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>}
        </div>
        <div className="app-popup-body"><HostedApp id={props.app.id} /></div>
        <form className="app-popup-change" onSubmit={(event) => { event.preventDefault(); if (text.trim()) { props.onChange(text.trim()); setText("") } }}>
          <input aria-label="Ask for a change" placeholder="Change it…" value={text} onChange={(event) => setText(event.target.value)} disabled={props.busy} />
          {props.busy ? <span className="typing" aria-label="Working"><span /><span /><span /></span> : null}
        </form>
      </section>
    </div>
  )
}

export function AppLibrary(props: { apps: AppSummary[]; chapterTitle: (file: string) => string; onOpen: (id: string) => void; onChange: (id: string) => void; onDeleted: () => void; onClose: () => void }) {
  const kept = props.apps.filter((app) => app.status === "kept")
  const course = kept.filter((app) => app.origin.kind === "course")
  const book = kept.filter((app) => app.origin.kind === "book")
  const canvas = kept.filter((app) => app.origin.kind === "canvas")
  const row = (app: AppSummary) => (
    <li key={app.id} className="library-row">
      <button type="button" className="library-open" onClick={() => props.onOpen(app.id)}><span className="app-glyph">{app.glyph}</span><span>{app.title}{app.origin.kind === "book" ? <span className="dim"> · {props.chapterTitle(app.origin.file)}</span> : null}</span></button>
      <button type="button" onClick={() => props.onChange(app.id)}>Change</button>
      {app.recipe ? <button type="button" onClick={() => void resetApp(app.id).then(props.onDeleted)}>Reset</button> : null}
      <button type="button" onClick={() => void deleteApp(app.id).then(props.onDeleted)}>Delete</button>
    </li>
  )
  return (
    <div className="theme-scrim" role="presentation" onClick={props.onClose}>
      <section className="sheet library" role="dialog" aria-label="Apps" onClick={(event) => event.stopPropagation()}>
        <div className="theme-head"><h2>Apps</h2><button type="button" className="ghost" onClick={props.onClose}>Close</button></div>
        {course.length ? <><p className="mini-head">Course</p><ul>{course.map(row)}</ul></> : null}
        {book.length ? <><p className="mini-head">In the book</p><ul>{book.map(row)}</ul></> : null}
        {canvas.length ? <><p className="mini-head">On the canvas</p><ul>{canvas.map(row)}</ul></> : null}
        {!kept.length ? <p className="dim">None yet</p> : null}
      </section>
    </div>
  )
}
