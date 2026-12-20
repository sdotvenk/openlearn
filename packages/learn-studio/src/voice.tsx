import { useContext, useEffect, useRef, useState, type MutableRefObject } from "react"
import { matchVoiceCommand, normalizeSpeech, voiceActSchema, type VoiceAct, type VoiceCommand } from "@openwork/learn-mcp/voice"
import { z } from "zod"
import { apiParsed } from "./api.js"
import { ModelChip } from "./models.js"
import { ChalkOrb, TutorStatus } from "./rare.js"
import { deviceId } from "./context.js"
import { AppFrame, AppHostContext, appSummarySchema, deleteApp, keepApp, type AppLink, type AppSummary, type AppVoice } from "./apps.js"

const voiceReplySchema = z.object({ reply: z.string(), threadId: z.string(), apps: z.array(appSummarySchema).default([]), acts: z.array(z.object({ app: z.string(), act: voiceActSchema })).default([]) })
const THREAD_KEY = "openlearn.voiceThread"

type Turn = { who: "student" | "tutor"; text: string; apps?: AppSummary[] }
export type VoiceStatus = "idle" | "listening" | "thinking" | "speaking"
type Status = VoiceStatus
/** Lets the studio's one dock drive Voice in the adaptive layout. */
export type VoiceControl = { say: (text: string) => void; toggle: () => void }
type Caption = { kind: "heard" | "command" | "tutor"; text: string; nonce: number }

const STAGE_COMMANDS: VoiceCommand[] = [
  { id: "keep", phrases: ["keep it", "keep this", "keep the app", "save it", "save this app"] },
  { id: "close", phrases: ["close it", "close", "close the app", "dismiss", "dismiss it", "get rid of it", "put it away", "go back"] },
  { id: "quiet", phrases: ["stop listening", "pause", "be quiet"] },
]
const OPEN_COMMAND: VoiceCommand[] = [{ id: "open", phrases: ["open {name}", "open the {name}", "show me {name}", "show me the {name}", "bring up {name}", "bring up the {name}"] }]

function recognizer(): StudioSpeechRecognition | null {
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition
  return Recognition ? new Recognition() : null
}

function speak(text: string, onDone: () => void): boolean {
  if (!("speechSynthesis" in window) || !text.trim()) return false
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.onend = onDone
  utterance.onerror = onDone
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(utterance)
  return true
}

/** Finds a kept or draft app whose title the student named, such as "open the pole explorer". */
export function appByName(name: string, apps: readonly AppSummary[]): AppSummary | null {
  const wanted = normalizeSpeech(name).replace(/\b(app|apps|the|a|an)\b/g, " ").replace(/\s+/g, " ").trim()
  if (!wanted) return null
  const scored = apps.map((app) => {
    const title = normalizeSpeech(app.title)
    const words = wanted.split(" ")
    const hits = words.filter((word) => title.split(" ").includes(word)).length
    return { app, score: title === wanted ? 100 : hits / Math.max(words.length, title.split(" ").length) }
  }).filter((entry) => entry.score >= 0.5).sort((left, right) => right.score - left.score)
  return scored[0]?.app ?? null
}

const MIC = <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></svg>
const STOP = <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>
const SEND = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
const CLOSE = <svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>

export function VoiceView(props: { sound: boolean; moving: boolean; apps: AppSummary[]; onSaved: () => void; onAppsChanged: () => void; initialStage?: string; docked?: boolean; control?: MutableRefObject<VoiceControl | null>; onStatus?: (status: VoiceStatus) => void }) {
  const host = useContext(AppHostContext)
  const [turns, setTurns] = useState<Turn[]>([])
  const [status, setStatus] = useState<Status>("idle")
  const [interim, setInterim] = useState("")
  const [typed, setTyped] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [handsFree, setHandsFree] = useState(props.moving)
  const [stage, setStage] = useState<{ app: AppSummary; revision: string } | null>(() => {
    const app = props.apps.find((entry) => entry.id === props.initialStage)
    return app ? { app, revision: app.updatedAt } : null
  })
  const [caption, setCaption] = useState<Caption | null>(null)
  const [live, setLive] = useState(false)
  const threadId = useRef<string | null>(window.sessionStorage.getItem(THREAD_KEY))
  const listening = useRef<StudioSpeechRecognition | null>(null)
  const canListen = useRef(Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition))
  const link = useRef<AppLink | null>(null)
  const voice = useRef<AppVoice>({ commands: [], targets: [] })
  const ready = useRef<string | null>(null)
  const waitingActs = useRef<VoiceAct[]>([])
  const state = useRef({ handsFree, live, stage, status, apps: props.apps, sound: props.sound })
  state.current = { ...state.current, handsFree, live, status, apps: props.apps, sound: props.sound }
  const spoke = useRef(false)
  const stageKey = stage ? `${stage.app.id}:${stage.revision}` : null

  useEffect(() => () => {
    listening.current?.abort()
    if ("speechSynthesis" in window) window.speechSynthesis.cancel()
  }, [])

  useEffect(() => {
    if (!caption || caption.kind === "tutor") return
    const timer = window.setTimeout(() => setCaption((current) => (current?.nonce === caption.nonce ? null : current)), 2600)
    return () => window.clearTimeout(timer)
  }, [caption?.nonce])

  const show = (kind: Caption["kind"], text: string) => setCaption({ kind, text, nonce: Date.now() + Math.random() })

  const runActs = (acts: VoiceAct[]) => {
    acts.forEach((act, index) => window.setTimeout(() => {
      if ("command" in act) link.current?.command(act.command, act.args ?? {}, "")
      else link.current?.point(act.point, act.label)
    }, index * 900))
  }

  const onVoice = (info: AppVoice) => {
    voice.current = info
    if (ready.current !== stageKey) {
      ready.current = stageKey
      const acts = waitingActs.current
      waitingActs.current = []
      if (acts.length) runActs(acts)
    }
  }

  const openStage = (app: AppSummary) => {
    voice.current = { commands: [], targets: [] }
    ready.current = null
    const next = { app, revision: app.updatedAt }
    state.current.stage = next
    setStage(next)
  }

  const closeStage = () => {
    state.current.stage = null
    setStage(null)
    voice.current = { commands: [], targets: [] }
    ready.current = null
    setCaption(null)
  }

  const resume = () => {
    const now = state.current
    if (now.handsFree || (now.stage && (now.live || spoke.current))) listen()
    else setStatus("idle")
  }

  const send = (text: string) => {
    const words = text.trim()
    if (!words) return
    setTurns((current) => [...current, { who: "student", text: words }])
    setStatus("thinking")
    setError(null)
    show("heard", words)
    const staged = state.current.stage
    const stageContext = staged ? { stage: { app: staged.app.id, title: staged.app.title, commands: voice.current.commands, targets: voice.current.targets, ...(voice.current.screen ? { screen: voice.current.screen } : {}) } } : {}
    apiParsed(voiceReplySchema, "/voice", { body: { text: words, deviceId: deviceId(), moving: props.moving, localHour: new Date().getHours(), ...stageContext, ...(threadId.current ? { threadId: threadId.current } : {}) } }).then((result) => {
      threadId.current = result.threadId
      window.sessionStorage.setItem(THREAD_KEY, result.threadId)
      setTurns((current) => [...current, { who: "tutor", text: result.reply, ...(result.apps.length ? { apps: result.apps } : {}) }])
      props.onSaved()
      if (result.apps.length) props.onAppsChanged()
      const current = state.current.stage
      const updated = result.apps.find((app) => app.id === current?.app.id)
      const made = updated ?? result.apps.find((app) => app.status === "draft") ?? result.apps[0]
      const next = made ?? current?.app
      const acts = result.acts.filter((entry) => entry.app === next?.id).map((entry) => entry.act)
      if (made) {
        waitingActs.current = acts
        openStage(made)
      } else if (acts.length) runActs(acts)
      if (result.reply) show("tutor", result.reply)
      if (state.current.sound && speak(result.reply, resume)) setStatus("speaking")
      else resume()
    }, (cause: unknown) => {
      setStatus("idle")
      setError(cause instanceof Error ? cause.message : String(cause))
    })
  }

  /** Runs what the student said: a studio or app command at once, anything else goes to the tutor. */
  const route = (text: string): "local" | "tutor" => {
    const staged = state.current.stage
    if (staged) {
      const studio = matchVoiceCommand(text, STAGE_COMMANDS)
      if (studio?.command === "keep") { show("command", "Kept"); void keepApp(staged.app.id).then(() => { props.onAppsChanged(); setStage((current) => { const next = current ? { ...current, app: { ...current.app, status: "kept" as const } } : current; state.current.stage = next; return next }) }); return "local" }
      if (studio?.command === "close") {
        if (staged.app.status === "draft") void deleteApp(staged.app.id).then(props.onAppsChanged)
        closeStage()
        return "local"
      }
      if (studio?.command === "quiet") { spoke.current = false; setLive(false); listening.current?.stop(); return "local" }
      const matched = matchVoiceCommand(text, voice.current.commands)
      if (matched) {
        link.current?.command(matched.command, matched.args, text)
        show("command", text.trim())
        return "local"
      }
    }
    const open = matchVoiceCommand(text, OPEN_COMMAND)
    const named = open ? appByName(String(open.args.name ?? ""), state.current.apps) : null
    if (named) { openStage(named); show("command", named.title); return "local" }
    send(text)
    return "tutor"
  }

  const listen = () => {
    const recognition = recognizer()
    if (!recognition) {
      setError("This browser can't hear you. Type instead, or open the studio in Chrome, Edge or Safari.")
      return
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel()
    const continuous = Boolean(state.current.stage)
    recognition.lang = navigator.language || "en-US"
    recognition.interimResults = true
    recognition.continuous = continuous
    let finalText = ""
    let handedOff = false
    let failed = false
    recognition.onresult = (event) => {
      let partial = ""
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        const words = result?.[0]?.transcript ?? ""
        if (!result?.isFinal) { partial += words; continue }
        if (!continuous) { finalText += words; continue }
        if (!handedOff && words.trim() && route(words) === "tutor") {
          handedOff = true
          recognition.stop()
        }
      }
      setInterim(continuous ? partial : finalText + partial)
    }
    recognition.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return
      failed = true
      setLive(false)
      setError(`Microphone: ${event.error}`)
    }
    recognition.onend = () => {
      if (listening.current === recognition) listening.current = null
      setInterim("")
      if (handedOff) return
      if (!continuous) {
        if (finalText.trim() && route(finalText) === "tutor") return
        resume()
        return
      }
      const now = state.current
      if (!failed && now.live && now.stage && now.status === "listening") listen()
      else if (now.status === "listening") setStatus("idle")
    }
    listening.current = recognition
    spoke.current = true
    setStatus("listening")
    if (continuous) setLive(true)
    recognition.start()
  }

  const stop = () => {
    spoke.current = false
    setLive(false)
    listening.current?.stop()
    if ("speechSynthesis" in window) window.speechSynthesis.cancel()
    if (status === "speaking") setStatus("idle")
  }

  const appSay = (text: string) => {
    if (!state.current.sound) return
    const resumeAfter = Boolean(listening.current)
    listening.current?.abort()
    speak(text, () => { if (resumeAfter && state.current.live) listen() })
  }

  const restart = () => {
    stop()
    threadId.current = null
    window.sessionStorage.removeItem(THREAD_KEY)
    setTurns([])
    closeStage()
  }

  const submitTyped = () => {
    if (!typed.trim() || status === "thinking") return
    spoke.current = false
    route(typed)
    setTyped("")
  }

  useEffect(() => { props.onStatus?.(status) }, [status])
  const [thinkingSince, setThinkingSince] = useState(0)
  useEffect(() => { if (status === "thinking") setThinkingSince(Date.now()) }, [status])
  if (props.control) props.control.current = {
    say: (text) => { if (text.trim() && state.current.status !== "thinking") { spoke.current = false; route(text) } },
    toggle: () => (state.current.status === "listening" || state.current.status === "speaking" ? stop() : listen()),
  }

  const label = { idle: "Tap to talk", listening: "Listening", thinking: "Thinking", speaking: "Speaking" }[status]
  const empty = turns.length === 0 && !interim
  const active = status === "listening" || status === "speaking"
  const micButton = (className: string) => (
    <button type="button" className={`${className} ${status}`} aria-label={active ? "Stop" : "Talk"} disabled={status === "thinking" || !canListen.current} onClick={() => (active ? stop() : listen())}>
      {className === "mic" ? <ChalkOrb lively={status !== "idle"} /> : null}
      {active ? STOP : MIC}
    </button>
  )
  const composer = (
    <form className="chat-input" onSubmit={(event) => { event.preventDefault(); submitTyped() }}>
      <div className="chat-input-row">
        <input className="voice-type" aria-label="Type instead" placeholder={canListen.current ? "Talk, or type here" : "Type your question"} value={typed} onChange={(event) => setTyped(event.target.value)} disabled={status === "thinking"} />
        {typed.trim() || empty || !canListen.current
          ? <button type="submit" className="send" aria-label="Send" disabled={!typed.trim() || status === "thinking"}>{SEND}</button>
          : micButton("send voice-mic")}
      </div>
    </form>
  )

  if (stage) {
    const draft = stage.app.status === "draft"
    const line = interim ? { kind: "heard" as const, text: interim } : caption
    return (
      <section className="voice voice-stage" aria-label={stage.app.title}>
        <div className="stage-head">
          <span className="app-glyph">{stage.app.glyph}</span>
          <h2>{stage.app.title}</h2>
          <span className="push" />
          {draft ? <button type="button" onClick={() => route("dismiss")}>Dismiss</button> : null}
          {draft ? <button type="button" className="primary" onClick={() => route("keep it")}>Keep</button> : <button type="button" className="icon-only" aria-label="Close" title="Close" onClick={closeStage}>{CLOSE}</button>}
        </div>
        <div className="stage-body">
          <AppFrame key={stageKey} id={stage.app.id} variables={host.variables} chapterCss={host.chapterCss} context={host.context} onOpenChapter={host.openChapter} onVoice={onVoice} onSay={appSay} link={link} />
        </div>
        <div className="voice-dock" aria-live="polite">
          <div className={`dock-pill ${status}${props.docked ? " caption-only" : ""}`}>
            {props.docked ? null : micButton("dock-mic")}
            {status === "thinking"
              ? <span className="dock-line"><TutorStatus since={thinkingSince || Date.now()} /></span>
              : line
                ? <span key={line.kind === "heard" ? "heard" : caption?.nonce} className={`dock-line ${line.kind}`}>{line.kind === "command" ? <span className="dock-chip">{line.text}</span> : line.text}</span>
                : props.docked ? <span className="dock-line heard">{label}</span> : (
                  <form className="dock-type" onSubmit={(event) => { event.preventDefault(); submitTyped() }}>
                    <input aria-label="Type instead" placeholder={active ? label : canListen.current ? "Talk, or type here" : "Type to the app"} value={typed} onChange={(event) => setTyped(event.target.value)} />
                  </form>
                )}
          </div>
          {error ? <p className="voice-error" role="alert">{error}</p> : null}
        </div>
      </section>
    )
  }

  return (
    <section className={empty ? "voice chat mode-full is-empty" : "voice chat mode-full"} aria-label="Voice tutor">
      <div className="chat-head">
        <div className="chat-title">
          <h2>Voice</h2>
          <ModelChip />
        </div>
        <span className="push" />
        <label className={handsFree ? "pill-toggle on" : "pill-toggle"}><input type="checkbox" checked={handsFree} onChange={(event) => setHandsFree(event.target.checked)} />Hands-free</label>
        {turns.length ? <button type="button" className="ghost" onClick={restart}>New conversation</button> : null}
      </div>
      {empty ? null : (
        <div className="chat-log" aria-live="polite">
          <div className="chat-column">
            {turns.map((turn, index) => (
              <div key={index} className={`chat-turn ${turn.who}`}>
                {turn.text ? <p>{turn.text}</p> : null}
                {turn.apps?.length ? (
                  <div className="chat-apps">
                    {turn.apps.map((app) => {
                      const current = props.apps.find((entry) => entry.id === app.id)
                      return current
                        ? <button key={app.id} type="button" className="chat-app" onClick={() => openStage(current)}><span className="app-glyph">{current.glyph}</span>{current.title}</button>
                        : <span key={app.id} className="chat-app gone"><span className="app-glyph">{app.glyph}</span>{app.title}</span>
                    })}
                  </div>
                ) : null}
              </div>
            ))}
            {interim ? <div className="chat-turn student interim"><p>{interim}</p></div> : null}
            {status === "thinking" ? <div className="chat-turn tutor"><TutorStatus since={thinkingSince || Date.now()} /></div> : null}
          </div>
        </div>
      )}
      <div className="chat-foot">
        <div className="chat-column">
          {empty ? (
            <div className="voice-hero">
              {micButton("mic")}
              <p className="voice-status">{status === "thinking" ? <TutorStatus since={thinkingSince || Date.now()} /> : label}</p>
            </div>
          ) : null}
          {error ? <p className="voice-error" role="alert">{error}</p> : null}
          {props.docked ? null : composer}
          {empty ? (
            <div className="chat-suggest">
              {["Show me how this week's idea works", "Quiz me on this week", "What should I study next?"].map((entry) => <button key={entry} type="button" disabled={status === "thinking"} onClick={() => send(entry)}>{entry}</button>)}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
