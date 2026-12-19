import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { z } from "zod"
import { api, apiParsed, launch } from "./api.js"
import { artifactIcon } from "./artifacts.js"
import type { Role } from "./chat.js"
import { Icon, type Section } from "./icons.js"
import { ModelLogo } from "./models.js"
import { ChargeBars, useHoldToCharge } from "./rare.js"

const effortName = (effort: string | undefined) => (effort ? effort.charAt(0).toUpperCase() + effort.slice(1) : "Normal")

export type Layout = "classic" | "adaptive"

const layoutKey = (course: string) => `openlearn.layout.${course}`

export function useLayout(course: string): [Layout, (layout: Layout) => void] {
  const [layout, setLayout] = useState<Layout>(() => {
    const asked = launch.get("layout")
    if (asked === "adaptive" || asked === "classic") {
      window.localStorage.setItem(layoutKey(course), asked)
      return asked
    }
    return window.localStorage.getItem(layoutKey(course)) === "classic" ? "classic" : "adaptive"
  })
  const change = (next: Layout) => {
    window.localStorage.setItem(layoutKey(course), next)
    setLayout(next)
  }
  return [layout, change]
}

const ruleSchema = z.object({ id: z.string(), text: z.string(), createdAt: z.string() })
const conceptSchema = z.object({ id: z.string(), title: z.string(), status: z.string(), ready: z.boolean(), chapter: z.string().optional(), summary: z.string().optional(), grounded: z.boolean(), cites: z.array(z.string()) })
export const homeSchema = z.object({
  concepts: z.array(conceptSchema),
  pickUp: conceptSchema.nullable(),
  threads: z.array(z.object({ summary: z.string(), at: z.string(), surface: z.string() })),
  rules: z.array(ruleSchema),
  made: z.array(z.object({ id: z.string(), artifact: z.string(), title: z.string(), detail: z.record(z.string(), z.unknown()), updatedAt: z.string() })),
  sources: z.array(z.object({ path: z.string(), title: z.string(), type: z.string() })),
  graph: z.object({ sources: z.number(), concepts: z.number(), grounded: z.number(), ungrounded: z.array(z.string()), artifacts: z.number(), signals: z.number(), rules: z.number() }),
})
export type Home = z.infer<typeof homeSchema>
export type HomeConcept = z.infer<typeof conceptSchema>
export type MadeItem = Home["made"][number]

function ago(at: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000))
  if (minutes < 60) return minutes <= 1 ? "now" : `${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h`
  const days = Math.round(hours / 24)
  return days === 1 ? "yesterday" : `${days} d`
}

function madeMeta(item: MadeItem): string {
  const detail = item.detail
  if (item.artifact === "deck") return `${String(detail.cards ?? 0)} cards${Number(detail.due ?? 0) ? ` · ${String(detail.due)} due` : ""}`
  if (item.artifact === "media") return `${String(detail.type ?? "lesson")}${Number(detail.minutes ?? 0) ? ` · ${String(detail.minutes)} min` : ""}`
  if (item.artifact === "app") return "App"
  if (item.artifact === "canvas") return "Canvas"
  if (item.artifact === "file") return typeof detail.type === "string" ? detail.type.replace(/^./, (letter) => letter.toUpperCase()) : "File"
  return ""
}

export function AdaptiveHome(props: {
  title: string
  revision: number
  onConcept: (concept: HomeConcept) => void
  onRead: (chapter: string) => void
  onPractice: (concept: HomeConcept) => void
  onAsk: (text: string) => void
  onOpen: (item: MadeItem) => void
  onSource: (path: string) => void
  onCanvas: () => void
  onNewThread: () => void
}) {
  const [home, setHome] = useState<Home | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rule, setRule] = useState("")
  const load = () => apiParsed(homeSchema, "/home").then((next) => { setHome(next); setError(null) }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  useEffect(() => { void load() }, [props.revision])
  const addRule = () => {
    const text = rule.trim()
    if (text.length < 3) return
    setRule("")
    void api("/rules", { body: { text } }).then(load, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }
  const removeRule = (id: string) => void api(`/rules/${encodeURIComponent(id)}`, { method: "DELETE" }).then(load)

  if (error && !home) return <div className="home-a"><p className="status">{error}</p></div>
  if (!home) return <div className="home-a"><p className="status">Loading…</p></div>
  const pick = home.pickUp
  return (
    <div className="home-a">
      <div className="home-a-col">
        <header className="home-a-head">
          <h1>{props.title}</h1>
          <div className="home-a-actions">
            <button type="button" className="chip-button" aria-label="Canvas" onClick={props.onCanvas}><Icon name="canvas" /><span className="label">Canvas</span></button>
            <button type="button" className="chip-button primary" aria-label="New thread" onClick={props.onNewThread}><Icon name="plus" /><span className="label">New thread</span></button>
          </div>
        </header>

        {home.concepts.length ? (
          <ol className="chain" aria-label="Concepts">
            {home.concepts.map((concept) => (
              <li key={concept.id}>
                <button type="button" className={`chain-step status-${concept.status}${concept.grounded ? "" : " ungrounded"}${pick?.id === concept.id ? " current" : ""}`} title={concept.grounded ? concept.title : `${concept.title} · not in your sources`} onClick={() => props.onConcept(concept)}>
                  <span className="dot" aria-hidden="true" />{concept.title}
                </button>
              </li>
            ))}
          </ol>
        ) : null}

        {pick ? (
          <section className="pick-up" aria-label="Pick up">
            <p className="eyebrow">Pick up</p>
            <h2>{pick.title}</h2>
            {pick.summary ? <p className="read">{pick.summary}</p> : null}
            <div className="row-buttons">
              {pick.chapter ? <button type="button" className="chip-button primary" onClick={() => props.onRead(pick.chapter ?? "")}><Icon name="book" />Read</button> : null}
              <button type="button" className={pick.chapter ? "chip-button" : "chip-button primary"} onClick={() => props.onAsk(`Teach me ${pick.title}`)}><Icon name="chat" />Learn it</button>
              <button type="button" className="chip-button" onClick={() => props.onPractice(pick)}><Icon name="practice" />Practice</button>
            </div>
          </section>
        ) : null}

        <div className="home-a-grid">
          <section className="home-a-card" aria-label="Threads">
            <h3>Threads</h3>
            {home.threads.length ? (
              <ul className="plain-list">
                {home.threads.map((thread) => (
                  <li key={`${thread.at}${thread.summary}`}>
                    <button type="button" className="list-button" onClick={() => props.onAsk(thread.summary)}>
                      <span className="clip">{thread.summary}</span><span className="dim">{ago(thread.at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="dim">None yet</p>}
          </section>
          <section className="home-a-card" aria-label="Your rules">
            <h3>Your rules</h3>
            <ul className="plain-list rules">
              {home.rules.map((entry) => (
                <li key={entry.id}><span className="read">{entry.text}</span><button type="button" className="icon-only" aria-label={`Remove ${entry.text}`} onClick={() => removeRule(entry.id)}><Icon name="close" /></button></li>
              ))}
            </ul>
            <form className="rule-add" onSubmit={(event) => { event.preventDefault(); addRule() }}>
              <input aria-label="New rule" placeholder="Add a rule" value={rule} maxLength={400} onChange={(event) => setRule(event.target.value)} />
              <button type="submit" className="icon-only" aria-label="Add rule" disabled={rule.trim().length < 3}><Icon name="plus" /></button>
            </form>
          </section>
        </div>

        {home.made.length ? (
          <section aria-label="Made for you">
            <h3 className="board-head">Made for you</h3>
            <div className="made-grid">
              {home.made.map((item) => (
                <button key={item.id} type="button" className="made-tile" onClick={() => props.onOpen(item)}>
                  <span className={`made-glyph kind-${item.artifact}`}><Icon name={artifactIcon(item.artifact, typeof item.detail.type === "string" ? item.detail.type : undefined)} /></span>
                  <span className="made-text"><strong>{item.title}</strong><span className="dim">{madeMeta(item)}</span></span>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {home.sources.length ? (
          <section aria-label="Sources">
            <h3 className="board-head">Sources</h3>
            <div className="source-row">
              {home.sources.map((source) => <button key={source.path} type="button" className="source-chip" onClick={() => props.onSource(source.path)}><Icon name="sources" />{source.title}</button>)}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  )
}

const ROLE_LABELS: Record<Role, string> = { tutor: "Tutor", ta: "TA", professor: "Professor", open: "Unrestricted", custom: "Custom" }
const ROLES: Role[] = ["tutor", "ta", "professor", "open", "custom"]

type Recognition = StudioSpeechRecognition

function useListening(onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState("")
  const recognition = useRef<Recognition | null>(null)
  const finalRef = useRef(onFinal)
  finalRef.current = onFinal
  const supported = Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition)
  const stop = () => { recognition.current?.stop(); setListening(false) }
  const start = () => {
    const Constructor = window.SpeechRecognition ?? window.webkitSpeechRecognition
    if (!Constructor) return
    const next = new Constructor()
    next.lang = navigator.language || "en-US"
    next.interimResults = true
    next.continuous = false
    let text = ""
    next.onresult = (event) => {
      text = Array.from({ length: event.results.length }, (_, index) => event.results[index]?.[0]?.transcript ?? "").join("")
      setHeard(text)
    }
    next.onend = () => {
      setListening(false)
      if (text.trim()) finalRef.current(text.trim())
      window.setTimeout(() => setHeard(""), 1800)
    }
    next.onerror = () => setListening(false)
    recognition.current = next
    setHeard("")
    setListening(true)
    next.start()
  }
  return { listening, heard, supported, start, stop }
}

export type DockItem = { id: Section; label: string }
export type DockPin = { key: string; label: string; icon: ReactNode; active: boolean }

export function Dock(props: {
  current: Section
  recent: DockItem[]
  title: string
  menuOpen: boolean
  onMenu: () => void
  onGo: (section: Section) => void
  onSend: (text: string, role: Role, effort?: string) => void
  busy: boolean
  placeholder: string
  pickLabel?: string
  onClearPick?: () => void
  narrow: boolean
  focusNonce: number
  pins: DockPin[]
  onPin: (key: string, anchor: HTMLElement) => void
  onTitle: (anchor: HTMLElement) => void
  titleOpen: boolean
  currentPinned: boolean
  talk?: { active: boolean; toggle: () => void }
}) {
  const [text, setText] = useState("")
  const [role, setRoleState] = useState<Role>(() => {
    const saved = window.localStorage.getItem("openlearn.mode")
    return ROLES.find((entry) => entry === saved) ?? "tutor"
  })
  const setRole = (next: Role) => { setRoleState(next); window.localStorage.setItem("openlearn.mode", next) }
  const [roleOpen, setRoleOpen] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const voice = useListening((heard) => props.onSend(heard, role))
  useEffect(() => { if (props.focusNonce) input.current?.focus() }, [props.focusNonce])
  useLayoutEffect(() => {
    const box = input.current
    if (!box) return
    box.style.height = "auto"
    box.style.height = `${Math.min(box.scrollHeight, 120)}px`
  }, [text])
  const [efforts, setEfforts] = useState<string[]>([])
  const levels: (string | undefined)[] = [undefined, ...efforts.slice(-2)]
  const submit = (level = 0) => {
    if (!text.trim() || props.busy) return
    props.onSend(text.trim(), role, levels[level])
    setText("")
  }
  const hold = useHoldToCharge(levels.length, submit, Boolean(text.trim()) && !props.busy)
  const pinnedSections = new Set(props.pins.map((pin) => pin.key))
  const others = props.recent.filter((item) => item.id !== props.current && !pinnedSections.has(`section:${item.id}`)).slice(0, props.narrow ? 0 : Math.max(0, 3 - props.pins.length))
  return (
    <div className="dock-wrap">
      <nav className="dock" aria-label="Studio">
        <button type="button" className="dock-brand" aria-label="Everything in this course" aria-expanded={props.menuOpen} onClick={props.onMenu}>o</button>
        {props.narrow ? null : (
          <div className="dock-now">
            <span className="dock-stack" role="tablist" aria-label="Open">
              {props.pins.map((pin) => <button key={pin.key} type="button" role="tab" aria-selected={pin.active} className={pin.active ? "now-icon pinned active" : "now-icon pinned"} aria-label={pin.label} title={pin.label} onClick={(event) => props.onPin(pin.key, event.currentTarget)}>{pin.icon}</button>)}
              {props.pins.length ? <i className="dock-stack-rule" aria-hidden="true" /> : null}
              {props.pins.some((pin) => pin.active) ? null : <button type="button" role="tab" aria-selected="true" className="now-icon active" aria-label={props.title} title={props.title}><Icon name={props.current} /></button>}
              {others.map((item) => <button key={item.id} type="button" role="tab" aria-selected="false" className="now-icon" aria-label={item.label} title={item.label} onClick={() => props.onGo(item.id)}><Icon name={item.id} /></button>)}
            </span>
            <button type="button" className="dock-title" aria-haspopup="menu" aria-expanded={props.titleOpen} onClick={(event) => props.onTitle(event.currentTarget)}>{props.currentPinned ? <Icon name="pin" /> : null}<span>{props.title}</span></button>
          </div>
        )}
        <form className={`dock-ask${voice.listening ? " listening" : ""}`} onSubmit={(event) => { event.preventDefault(); submit() }}>
          {props.pickLabel ? <span className="ctx pick">{props.pickLabel}{props.onClearPick ? <button type="button" aria-label="Remove" onClick={props.onClearPick}>×</button> : null}</span> : null}
          {voice.listening || voice.heard ? (
            <span className="dock-heard" aria-live="polite"><span className="wave" aria-hidden="true">{Array.from({ length: 7 }, (_, index) => <i key={index} style={{ animationDelay: `${index * 90}ms` }} />)}</span><span className="clip">{voice.heard ? `“${voice.heard}”` : ""}</span></span>
          ) : (
            <textarea ref={input} rows={1} aria-label="Ask" placeholder={props.placeholder} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submit() } }} />
          )}
          <span className="dock-role">
            <button type="button" className="role-button" aria-haspopup="menu" aria-expanded={roleOpen} onClick={() => setRoleOpen(!roleOpen)}>{ROLE_LABELS[role]}</button>
            {roleOpen ? (
              <span className="role-menu sheet" role="menu">
                {ROLES.map((entry) => <button key={entry} type="button" role="menuitemradio" aria-checked={entry === role} className="menu-row" onClick={() => { setRole(entry); setRoleOpen(false) }}>{ROLE_LABELS[entry]}</button>)}
              </span>
            ) : null}
          </span>
          <ModelLogo onEfforts={setEfforts} top={props.narrow ? (
            <span className="mode-rows" role="radiogroup" aria-label="Mode">
              {ROLES.map((entry) => <button key={entry} type="button" role="radio" aria-checked={entry === role} className="menu-row" onClick={() => setRole(entry)}>{ROLE_LABELS[entry]}</button>)}
            </span>
          ) : undefined} />
          {props.talk ? <button type="button" className={props.talk.active ? "dock-round talk on" : "dock-round talk"} aria-label={props.talk.active ? "Stop" : "Talk"} aria-pressed={props.talk.active} onClick={props.talk.toggle}><Icon name="mic" /></button> : voice.supported ? <button type="button" className={voice.listening ? "dock-round talk on" : "dock-round talk"} aria-label={voice.listening ? "Stop" : "Talk"} aria-pressed={voice.listening} onClick={() => (voice.listening ? voice.stop() : voice.start())}><Icon name="mic" /></button> : null}
          {voice.listening ? null : (
            <button type="button" className={hold.charge ? `dock-round send charging level-${hold.charge.level}` : "dock-round send"} style={hold.charge ? { background: `conic-gradient(var(--hl) ${Math.round(hold.charge.fill * 360)}deg, color-mix(in srgb, var(--hl) 45%, var(--board)) 0)` } : undefined} aria-label={hold.charge ? `Send, ${effortName(levels[hold.charge.level])}` : "Send"} title={hold.charge ? effortName(levels[hold.charge.level]) : undefined} disabled={!text.trim() || props.busy} {...hold.handlers}>
              <Icon name="send" />
              {hold.charge ? <><ChargeBars levels={levels.length} level={hold.charge.level} /><span className="charge-name" aria-hidden="true">{effortName(levels[hold.charge.level])}</span></> : null}
            </button>
          )}
        </form>
      </nav>
    </div>
  )
}

export type MenuEntry = { id: string; label: string; icon: Parameters<typeof Icon>[0]["name"]; onPick: () => void; active?: boolean }

export function SectionsMenu(props: { sections: MenuEntry[]; tools: MenuEntry[]; onClose: () => void; footer?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") props.onClose() }
    const onPointer = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && (box.current?.contains(target) || target.closest(".dock-brand"))) return
      props.onClose()
    }
    document.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", onPointer)
    box.current?.querySelector("button")?.focus()
    return () => {
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", onPointer)
    }
  }, [])
  return (
    <div ref={box} className="dock-menu sheet" role="menu" aria-label="Everything in this course">
      <div className="dock-menu-grid">
        {props.sections.map((entry) => (
          <button key={entry.id} type="button" role="menuitem" className={entry.active ? "tile active" : "tile"} onClick={entry.onPick}><Icon name={entry.icon} /><span>{entry.label}</span></button>
        ))}
      </div>
      <div className="dock-menu-tools">
        {props.tools.map((entry) => <button key={entry.id} type="button" role="menuitem" className="menu-row" onClick={entry.onPick}><Icon name={entry.icon} />{entry.label}</button>)}
      </div>
      {props.footer}
    </div>
  )
}
