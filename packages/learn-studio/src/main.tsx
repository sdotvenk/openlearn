import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import "@openwork/learn-mcp/view/theme.css"
import "katex/dist/katex.min.css"
import "./studio.css"
import { api, apiParsed, launch, learnerSchema, studioStateSchema, type Handoff, type Shape, type StudioState } from "./api.js"
import { BookView } from "./book.js"
import { CanvasView } from "./canvas.js"
import { VoiceView } from "./voice.js"
import { MediaView } from "./media.js"
import { SourcesView } from "./sources.js"
import { MapView } from "./map.js"
import { PracticeView } from "./practice.js"
import { StudyView, TimerControls, usePomodoro } from "./study.js"
import { reportContext, type ContextChoices } from "./context.js"

const SHAPE_LABELS: Record<string, string> = { standard: "Standard", desk: "Desk session", voice: "Voice", glance: "Quick check", companion: "Lecture companion", "wind-down": "Wind-down" }
const REPORT_EVERY_MS = 5 * 60_000

function Studio() {
  const [data, setData] = useState<StudioState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<"book" | "map" | "practice" | "canvas" | "voice" | "study" | "media" | "sources">(launch.get("practice") ? "practice" : launch.get("map") ? "map" : launch.get("sources") ? "sources" : launch.get("voice") ? "voice" : launch.get("media") ? "media" : launch.get("study") ? "study" : launch.get("canvas") ? "canvas" : "book")
  const [bookFile, setBookFile] = useState(launch.get("book") ?? undefined)
  const [sceneId, setSceneId] = useState(launch.get("canvas") ?? "main")
  const [shape, setShape] = useState<Shape | null>(null)
  const [handoffs, setHandoffs] = useState<Handoff[]>([])
  const [choices, setChoices] = useState<ContextChoices>({ lecture: false, moving: false })
  const [sound, setSound] = useState(true)
  const [showSaved, setShowSaved] = useState(false)
  const [showNoticed, setShowNoticed] = useState(false)
  const [focus, setFocus] = useState(false)
  const pomodoro = usePomodoro(sound)

  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFocus(false) }
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  const enterFocus = () => {
    setFocus(true)
    if (tab === "study") setTab("book")
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }
  const exitFocus = () => {
    setFocus(false)
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
  }

  const refresh = () => apiParsed(studioStateSchema, "/state").then(setData, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  useEffect(() => { void refresh() }, [])

  useEffect(() => {
    let stopped = false
    const send = () => reportContext(choices).then((result) => {
      if (stopped) return
      setShape(result.shape)
      if (result.shape.shape === "voice") setTab("voice")
      setHandoffs(result.handoffs)
    }, () => undefined)
    void send()
    const timer = window.setInterval(send, REPORT_EVERY_MS)
    const onVisible = () => { if (document.visibilityState === "visible") void send() }
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("resize", onVisible)
    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("resize", onVisible)
    }
  }, [choices])

  const pinToCanvas = (text: string, file: string) => {
    void api(`/canvas/${sceneId}/events`, { body: { kind: "selection", target: `textbook/${file}`, value: text, question: "Work through this passage with me" } }).then(() => setTab("canvas"))
  }
  const markDone = (id: string) => void api(`/handoffs/${id}/done`, { body: {} }).then(() => setHandoffs((current) => current.filter((entry) => entry.id !== id)))

  const forget = (statement: string) => void apiParsed(learnerSchema, "/forget", { body: { statement } }).then(() => refresh())

  if (error) return <main className="fatal"><h1>OpenLearn studio</h1><p>{error}</p></main>
  if (!data) return <main className="fatal"><p className="status">Loading your course…</p></main>
  const noticed = data.state.learner.preferences.filter((entry) => entry.source === "learned")
  const title = [data.course?.code, data.course?.title].filter(Boolean).join(" ")
  const selfStudy = data.course?.origin === "self"
  return (
    <div className={focus ? "studio focus" : "studio"}>
      {focus ? (
        <div className="focus-bar">
          <TimerControls pomodoro={pomodoro} compact />
          {pomodoro.task ? <span className="hint">{pomodoro.task}</span> : null}
          <div className="tabs">
            <button type="button" className={tab === "book" ? "active" : ""} onClick={() => setTab("book")}>Book</button>
            <button type="button" className={tab === "canvas" ? "active" : ""} onClick={() => setTab("canvas")}>Canvas</button>
          </div>
          <button type="button" onClick={exitFocus}>Exit focus</button>
        </div>
      ) : null}
      <header>
        <h1>{title || "Course"}</h1>
        <span className={selfStudy ? "origin-chip self" : "origin-chip"} title={selfStudy ? "You run this course: your material, your goal, your pace." : "A class: its syllabus and deadlines set the pace."}>{selfStudy ? "Self-study" : "Class"}</span>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === "book"} className={tab === "book" ? "active" : ""} onClick={() => setTab("book")}>Book</button>
          <button role="tab" aria-selected={tab === "map"} className={tab === "map" ? "active" : ""} onClick={() => setTab("map")}>Map</button>
          <button role="tab" aria-selected={tab === "practice"} className={tab === "practice" ? "active" : ""} onClick={() => setTab("practice")}>Practice</button>
          <button role="tab" aria-selected={tab === "canvas"} className={tab === "canvas" ? "active" : ""} onClick={() => setTab("canvas")}>Canvas</button>
          <button role="tab" aria-selected={tab === "media"} className={tab === "media" ? "active" : ""} onClick={() => setTab("media")}>Media</button>
          <button role="tab" aria-selected={tab === "study"} className={tab === "study" ? "active" : ""} onClick={() => setTab("study")}>Study</button>
          <button role="tab" aria-selected={tab === "sources"} className={tab === "sources" ? "active" : ""} onClick={() => setTab("sources")}>Sources</button>
          <button role="tab" aria-selected={tab === "voice"} className={tab === "voice" ? "active" : ""} onClick={() => setTab("voice")}>Voice</button>
        </div>
        {tab === "canvas" && data.scenes.length > 1 ? (
          <select aria-label="Canvas" value={sceneId} onChange={(event) => setSceneId(event.target.value)}>
            {data.scenes.map((scene) => <option key={scene.id} value={scene.id}>{scene.title}</option>)}
          </select>
        ) : null}
        <div className="context">
          <label><input type="checkbox" checked={choices.moving} onChange={(event) => setChoices({ ...choices, moving: event.target.checked })} /> On the go</label>
          <label><input type="checkbox" checked={choices.lecture} onChange={(event) => setChoices({ ...choices, lecture: event.target.checked })} /> In a lecture</label>
          <select aria-label="Time available" value={choices.freeMinutes ?? ""} onChange={(event) => setChoices({ ...choices, freeMinutes: event.target.value ? Number(event.target.value) : undefined })}>
            <option value="">Time: open</option>
            <option value="2">2 minutes</option>
            <option value="20">20 minutes</option>
            <option value="60">An hour</option>
          </select>
          <label><input type="checkbox" checked={sound} onChange={(event) => setSound(event.target.checked)} /> Sound</label>
          {shape ? <span className="shape-chip" title={shape.why.join(", ")}>{SHAPE_LABELS[shape.shape] ?? shape.shape}</span> : null}
          {noticed.length ? <button type="button" className="saved" onClick={() => setShowNoticed(!showNoticed)}>What I've noticed ({noticed.length})</button> : null}
          {handoffs.length ? <button type="button" className="saved" onClick={() => setShowSaved(!showSaved)}>Saved for you ({handoffs.length})</button> : null}
        </div>
      </header>
      {pomodoro.phase !== "idle" && !focus && tab !== "study" ? <div className="timer-strip"><TimerControls pomodoro={pomodoro} compact /></div> : null}
      {shape?.announce && !focus ? <p className="announce" role="status">{shape.announce}</p> : null}
      {showNoticed && noticed.length && !focus ? (
        <ul className="saved-list noticed">
          {noticed.map((entry) => (
            <li key={entry.statement}><span>{entry.statement}</span><button type="button" onClick={() => forget(entry.statement)}>Forget this</button></li>
          ))}
          {data.state.learner.bestTime ? <li className="hint">Best time to study so far: the {data.state.learner.bestTime}.</li> : null}
        </ul>
      ) : null}
      {showSaved && handoffs.length && !focus ? (
        <ul className="saved-list">
          {handoffs.map((handoff) => (
            <li key={handoff.id}><strong>{handoff.title}</strong>{handoff.note ? <span> {handoff.note}</span> : null}<button type="button" onClick={() => markDone(handoff.id)}>Done</button></li>
          ))}
        </ul>
      ) : null}
      <main>
        {tab === "book" ? <BookView key={bookFile ?? ""} chapters={data.chapters} initial={bookFile} sound={sound} onChanged={() => void refresh()} onPinToCanvas={pinToCanvas} /> : null}
        {tab === "canvas" ? <CanvasView key={sceneId} sceneId={sceneId} chapters={data.chapters} sound={sound} penDefault={shape?.shape === "desk"} /> : null}
        {tab === "map" ? <MapView onOpenChapter={(file) => { setBookFile(file); setTab("book") }} /> : null}
        {tab === "practice" ? <PracticeView initial={launch.get("practice") ?? undefined} /> : null}
        {tab === "sources" ? <SourcesView /> : null}
        {tab === "media" ? <MediaView initial={launch.get("media") ?? undefined} sound={sound} /> : null}
        {tab === "study" ? <StudyView pomodoro={pomodoro} onFocus={enterFocus} /> : null}
        {tab === "voice" ? <VoiceView sound={sound} moving={choices.moving} onSaved={() => void reportContext(choices).then((result) => setHandoffs(result.handoffs), () => undefined)} /> : null}
      </main>
    </div>
  )
}

const root = document.getElementById("root")
if (!root) throw new Error("The studio root is missing.")
createRoot(root).render(<Studio />)
