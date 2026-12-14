import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import { apiParsed } from "./api.js"
import { appSummarySchema, deleteApp, HostedApp, keepApp, type AppSummary } from "./apps.js"

const replySchema = z.object({ reply: z.string(), threadId: z.string(), apps: z.array(appSummarySchema) })

export type ChatContext = { chapter?: string; olId?: string; selection?: string; apps: string[]; scene?: string }
export type ChatMessage = { id: string; from: "student" | "tutor"; text: string; apps?: AppSummary[]; pending?: boolean; error?: boolean }
export type ChatRequest = { text: string; context: ChatContext; nonce: number }

function excerpt(text: string, length = 70): string {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat
}

export function useChat(onApps: (apps: AppSummary[]) => void) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [threadId, setThreadId] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const send = (text: string, context: ChatContext) => {
    const id = `m${Date.now().toString(36)}`
    setMessages((current) => [...current, { id: `${id}s`, from: "student", text }, { id: `${id}t`, from: "tutor", text: "", pending: true }])
    setBusy(true)
    apiParsed(replySchema, "/chat", { body: { text, threadId, context, localHour: new Date().getHours() } }).then((result) => {
      setThreadId(result.threadId)
      setMessages((current) => current.map((message) => (message.id === `${id}t` ? { ...message, text: result.reply, apps: result.apps, pending: false } : message)))
      onApps(result.apps)
    }, (cause: unknown) => {
      setMessages((current) => current.map((message) => (message.id === `${id}t` ? { ...message, text: cause instanceof Error ? cause.message : String(cause), pending: false, error: true } : message)))
    }).finally(() => setBusy(false))
  }
  return { messages, busy, send }
}

export type Chat = ReturnType<typeof useChat>

export function ChatPanel(props: { chat: Chat; context: ChatContext; chapterTitle?: string; appTitles: Record<string, string>; onClearSelection: () => void; onDropApp: (id: string) => void; onOpenApp: (id: string) => void; onClose: () => void }) {
  const [text, setText] = useState("")
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }) }, [props.chat.messages.length, props.chat.busy])
  const submit = () => {
    if (!text.trim() || props.chat.busy) return
    props.chat.send(text.trim(), props.context)
    setText("")
  }
  return (
    <section className="chat sheet" aria-label="Chat">
      <div className="chat-head">
        <h2>Ask</h2>
        <button type="button" className="icon-only" aria-label="Close" onClick={props.onClose}><svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
      </div>
      <div className="chat-log" ref={log}>
        {props.chat.messages.map((message) => (
          <div key={message.id} className={`chat-turn ${message.from}${message.error ? " error" : ""}`}>
            {message.pending ? <span className="typing" aria-label="Working"><span /><span /><span /></span> : <p>{message.text}</p>}
            {message.apps?.length ? (
              <div className="chat-apps">
                {message.apps.map((app) => <button key={app.id} type="button" className="chat-app" onClick={() => props.onOpenApp(app.id)}><span className="app-glyph">{app.glyph}</span>{app.title}</button>)}
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <div className="chat-context">
        {props.context.chapter && props.chapterTitle ? <span className="ctx">{props.chapterTitle}</span> : null}
        {props.context.selection ? <span className="ctx">“{excerpt(props.context.selection, 40)}”<button type="button" aria-label="Remove" onClick={props.onClearSelection}>×</button></span> : null}
        {props.context.apps.map((id) => <span key={id} className="ctx app">{props.appTitles[id] ?? id}<button type="button" aria-label="Remove" onClick={() => props.onDropApp(id)}>×</button></span>)}
      </div>
      <form className="chat-input" onSubmit={(event) => { event.preventDefault(); submit() }}>
        <textarea aria-label="Message" rows={2} value={text} placeholder="Make me…" onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submit() } }} />
        <button type="submit" className="primary" disabled={!text.trim() || props.chat.busy} aria-label="Send">↑</button>
      </form>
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
  const book = kept.filter((app) => app.origin.kind === "book")
  const canvas = kept.filter((app) => app.origin.kind === "canvas")
  const row = (app: AppSummary) => (
    <li key={app.id} className="library-row">
      <button type="button" className="library-open" onClick={() => props.onOpen(app.id)}><span className="app-glyph">{app.glyph}</span><span>{app.title}{app.origin.kind === "book" ? <span className="dim"> · {props.chapterTitle(app.origin.file)}</span> : null}</span></button>
      <button type="button" onClick={() => props.onChange(app.id)}>Change</button>
      <button type="button" onClick={() => void deleteApp(app.id).then(props.onDeleted)}>Delete</button>
    </li>
  )
  return (
    <div className="theme-scrim" role="presentation" onClick={props.onClose}>
      <section className="sheet library" role="dialog" aria-label="Apps" onClick={(event) => event.stopPropagation()}>
        <div className="theme-head"><h2>Apps</h2><button type="button" className="ghost" onClick={props.onClose}>Close</button></div>
        {book.length ? <><p className="mini-head">In the book</p><ul>{book.map(row)}</ul></> : null}
        {canvas.length ? <><p className="mini-head">On the canvas</p><ul>{canvas.map(row)}</ul></> : null}
        {!kept.length ? <p className="dim">None yet</p> : null}
      </section>
    </div>
  )
}
