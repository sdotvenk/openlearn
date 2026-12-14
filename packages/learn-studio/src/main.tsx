import { useEffect, useMemo, useState, type ReactNode } from "react"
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
import { HomeView } from "./home.js"
import { PlanView, type Target } from "./plan.js"
import { reportContext, type ContextChoices } from "./context.js"
import { PHASE_AMOUNT, chapterThemeCss, cssVariables, installFonts, resolveColors, useTheme } from "./theme.js"
import { ThemeStudio, TimeChip } from "./theme-studio.js"

const SHAPE_LABELS: Record<string, string> = { standard: "Standard", desk: "Desk session", voice: "Voice", glance: "Quick check", companion: "Lecture companion", "wind-down": "Wind-down" }
const REPORT_EVERY_MS = 5 * 60_000

type Tab = "home" | "book" | "plan" | "practice" | "study" | "canvas" | "media" | "sources" | "voice" | "map"
const TABS: { id: Tab; label: string }[] = [
  { id: "home", label: "Home" },
  { id: "book", label: "Book" },
  { id: "plan", label: "Plan" },
  { id: "practice", label: "Practice" },
  { id: "study", label: "Study" },
  { id: "canvas", label: "Canvas" },
  { id: "media", label: "Media" },
  { id: "sources", label: "Sources" },
  { id: "voice", label: "Voice" },
]
const PHONE_TABS: Tab[] = ["home", "book", "study", "plan", "voice"]
const MORE_TABS: Tab[] = ["practice", "canvas", "media", "sources", "map"]

const ICONS: Record<Tab | "more", ReactNode> = {
  home: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />,
  book: <path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v14" />,
  study: <><rect x="4" y="6" width="13" height="10" rx="2" /><path d="M8 19h11a1 1 0 0 0 1-1V9" /></>,
  plan: <><rect x="3" y="4" width="5" height="16" rx="1.5" /><rect x="10" y="4" width="5" height="11" rx="1.5" /><rect x="17" y="4" width="4" height="7" rx="1.5" /></>,
  voice: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  practice: <path d="M5 4h14v16H5zM8 9h8M8 13h8M8 17h5" />,
  canvas: <path d="M4 18c3-6 6-9 9-6s5 1 7-4" />,
  media: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 9l5 3-5 3z" /></>,
  sources: <path d="M6 3h9l4 4v14H6zM14 3v5h5" />,
  map: <><circle cx="6" cy="6" r="2" /><circle cx="6" cy="18" r="2" /><circle cx="18" cy="12" r="2" /><path d="M8 6c6 0 4 6 8 6M8 18c6 0 4-6 8-6" /></>,
  more: <><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></>,
}

function Icon(props: { name: Tab | "more" }) {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[props.name]}</svg>
}

function initialTab(): Tab {
  for (const tab of ["practice", "map", "plan", "sources", "voice", "media", "study", "canvas", "book"] as const) if (launch.get(tab)) return tab
  return "home"
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 700px)").matches)
  useEffect(() => {
    const query = window.matchMedia("(max-width: 700px)")
    const onChange = () => setNarrow(query.matches)
    query.addEventListener("change", onChange)
    return () => query.removeEventListener("change", onChange)
  }, [])
  return narrow
}

const workspace = decodeURIComponent(window.location.pathname.replace(/\/$/, "").split("/").pop() ?? "course")

function Studio() {
  const [data, setData] = useState<StudioState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>(initialTab)
  const [bookFile, setBookFile] = useState(launch.get("book") ?? undefined)
  const [sceneId, setSceneId] = useState(launch.get("canvas") ?? "main")
  const [sceneRevision, setSceneRevision] = useState(0)
  const [shape, setShape] = useState<Shape | null>(null)
  const [handoffs, setHandoffs] = useState<Handoff[]>([])
  const [choices, setChoices] = useState<ContextChoices>({ lecture: false, moving: false })
  const [sound, setSound] = useState(true)
  const [showSaved, setShowSaved] = useState(false)
  const [showNoticed, setShowNoticed] = useState(false)
  const [showTheme, setShowTheme] = useState(launch.get("theme") === "1")
  const [showMore, setShowMore] = useState(false)
  const [focus, setFocus] = useState(false)
  const [aside, setAside] = useState<"wide" | "narrow" | "hidden">(launch.get("aside") === "wide" ? "wide" : launch.get("aside") === "narrow" ? "narrow" : "hidden")
  const [practiceKey, setPracticeKey] = useState<string | undefined>(launch.get("practice") ?? undefined)
  const pomodoro = usePomodoro(sound)
  const narrow = useNarrow()
  const theme = useTheme(workspace)

  useEffect(() => installFonts(), [])
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFocus(false) }
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  const bookCss = useMemo(() => chapterThemeCss(cssVariables(resolveColors(theme.choice, PHASE_AMOUNT[theme.phase]), PHASE_AMOUNT[theme.phase], theme.choice.fonts)), [JSON.stringify(theme.choice), theme.phase])

  const go = (next: Tab) => { setTab(next); setShowMore(false) }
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
    void api(`/canvas/${sceneId}/events`, { body: { kind: "selection", target: `textbook/${file}`, value: text, question: "Work through this passage with me" } }).then(() => {
      setSceneRevision((value) => value + 1)
      if (narrow) setTab("canvas")
      else if (aside === "hidden") setAside("narrow")
    })
  }
  const markDone = (id: string) => void api(`/handoffs/${id}/done`, { body: {} }).then(() => setHandoffs((current) => current.filter((entry) => entry.id !== id)))
  const forget = (statement: string) => void apiParsed(learnerSchema, "/forget", { body: { statement } }).then(() => refresh())
  const openChapter = (file: string) => { setBookFile(file); setTab("book") }
  const openTarget = (target: Target) => {
    if (target.tab === "book" && target.file) openChapter(target.file)
    else if (target.tab === "practice") { setPracticeKey(target.activity); setTab("practice") }
    else setTab(target.tab)
  }

  if (error) return <main className="fatal"><h1>OpenLearn studio</h1><p>{error}</p></main>
  if (!data) return <main className="fatal"><p className="status">Loading your course…</p></main>
  const noticed = data.state.learner.preferences.filter((entry) => entry.source === "learned")
  const title = [data.course?.code, data.course?.title].filter(Boolean).join(" ")
  const shortTitle = data.course?.code || data.course?.title || "Course"
  const selfStudy = data.course?.origin === "self"
  const canvas = <CanvasView key={`${sceneId}:${sceneRevision}`} sceneId={sceneId} chapters={data.chapters} sound={sound} penDefault={shape?.shape === "desk"} />

  return (
    <div className={`studio${focus ? " focus" : ""} phase-${theme.phase}`}>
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
      <header className="chalk-head">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">o</span>
          <h1>{title || "Course"}</h1>
          <span className={selfStudy ? "origin-chip self" : "origin-chip"} title={selfStudy ? "You run this course: your material, your goal, your pace." : "A class: its syllabus and deadlines set the pace."}>{selfStudy ? "Self-study" : "Class"}</span>
        </div>
        <nav className="tabs" role="tablist" aria-label="Sections">
          {TABS.map((entry) => <button key={entry.id} role="tab" aria-selected={tab === entry.id} className={tab === entry.id ? "active" : ""} onClick={() => go(entry.id)}>{entry.label}</button>)}
        </nav>
        <TimeChip theme={theme} onOpen={() => setShowTheme(true)} />
      </header>
      <div className="context-row">
        <label className={choices.moving ? "pill on" : "pill"}><input type="checkbox" checked={choices.moving} onChange={(event) => setChoices({ ...choices, moving: event.target.checked })} /> On the go</label>
        <label className={choices.lecture ? "pill on" : "pill"}><input type="checkbox" checked={choices.lecture} onChange={(event) => setChoices({ ...choices, lecture: event.target.checked })} /> In a lecture</label>
        <select className="pill" aria-label="Time available" value={choices.freeMinutes ?? ""} onChange={(event) => setChoices({ ...choices, freeMinutes: event.target.value ? Number(event.target.value) : undefined })}>
          <option value="">Time: open</option>
          <option value="2">2 minutes</option>
          <option value="20">20 minutes</option>
          <option value="60">An hour</option>
        </select>
        <label className={sound ? "pill on" : "pill"}><input type="checkbox" checked={sound} onChange={(event) => setSound(event.target.checked)} /> Sound</label>
        {shape ? <span className="shape-chip" title={shape.why.join(", ")}>{SHAPE_LABELS[shape.shape] ?? shape.shape}</span> : null}
        {tab === "canvas" && data.scenes.length > 1 ? (
          <select className="pill" aria-label="Canvas" value={sceneId} onChange={(event) => setSceneId(event.target.value)}>
            {data.scenes.map((scene) => <option key={scene.id} value={scene.id}>{scene.title}</option>)}
          </select>
        ) : null}
        {tab === "book" && !narrow ? (
          <div className="seg" role="group" aria-label="Canvas beside the page">
            {(["hidden", "narrow", "wide"] as const).map((mode) => <button key={mode} type="button" aria-pressed={aside === mode} onClick={() => setAside(mode)}>{mode === "hidden" ? "Page only" : mode === "narrow" ? "Canvas beside" : "Canvas wide"}</button>)}
          </div>
        ) : null}
        <span className="push" />
        {noticed.length ? <button type="button" className="pill" onClick={() => setShowNoticed(!showNoticed)}>What I've noticed ({noticed.length})</button> : null}
        {handoffs.length ? <button type="button" className="pill hl" onClick={() => setShowSaved(!showSaved)}>Saved for you ({handoffs.length})</button> : null}
      </div>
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
      <main className={`board tab-${tab}`}>
        {tab === "home" ? <HomeView state={data} courseTitle={title || "Course"} onOpenChapter={openChapter} onPractice={() => go("practice")} onEditMap={() => go("map")} onPlan={() => go("plan")} /> : null}
        {tab === "book" ? <BookView key={bookFile ?? ""} chapters={data.chapters} initial={bookFile} sound={sound} themeCss={bookCss} aside={!narrow && aside !== "hidden" ? canvas : undefined} asideWidth={aside} onFile={setBookFile} onChanged={() => void refresh()} onPinToCanvas={pinToCanvas} /> : null}
        {tab === "plan" ? <PlanView courseKey={workspace} course={shortTitle} color={theme.colors.accent} state={data} onOpen={openTarget} /> : null}
        {tab === "canvas" ? <div className="sheet-wrap full">{canvas}</div> : null}
        {tab === "map" ? <div className="sheet-wrap"><MapView onOpenChapter={openChapter} /></div> : null}
        {tab === "practice" ? <div className="sheet-wrap"><PracticeView key={practiceKey ?? ""} initial={practiceKey} /></div> : null}
        {tab === "sources" ? <div className="sheet-wrap"><div className="pad"><SourcesView /></div></div> : null}
        {tab === "media" ? <div className="sheet-wrap"><MediaView initial={launch.get("media") ?? undefined} sound={sound} /></div> : null}
        {tab === "study" ? <div className="sheet-wrap"><StudyView pomodoro={pomodoro} onFocus={enterFocus} /></div> : null}
        {tab === "voice" ? <div className="sheet-wrap voice-wrap"><VoiceView sound={sound} moving={choices.moving} onSaved={() => void reportContext(choices).then((result) => setHandoffs(result.handoffs), () => undefined)} /></div> : null}
      </main>
      {narrow && !focus ? (
        <nav className="phone-tabs" aria-label="Sections">
          {PHONE_TABS.map((entry) => (
            <button key={entry} type="button" aria-current={tab === entry ? "page" : undefined} onClick={() => go(entry)}><Icon name={entry} /><span>{TABS.find((item) => item.id === entry)?.label}</span></button>
          ))}
          <button type="button" aria-expanded={showMore} aria-current={MORE_TABS.includes(tab) ? "page" : undefined} onClick={() => setShowMore(!showMore)}><Icon name="more" /><span>More</span></button>
        </nav>
      ) : null}
      {showMore && narrow ? (
        <div className="theme-scrim" role="presentation" onClick={() => setShowMore(false)}>
          <div className="sheet more-sheet" role="menu" onClick={(event) => event.stopPropagation()}>
            {MORE_TABS.map((entry) => <button key={entry} type="button" role="menuitem" onClick={() => go(entry)}><Icon name={entry} />{entry === "map" ? "Edit the learning map" : TABS.find((item) => item.id === entry)?.label}</button>)}
            <button type="button" role="menuitem" onClick={() => { setShowMore(false); setShowTheme(true) }}><Icon name="canvas" />Theme</button>
          </div>
        </div>
      ) : null}
      {showTheme ? <ThemeStudio theme={theme} course={shortTitle} onClose={() => setShowTheme(false)} /> : null}
    </div>
  )
}

const root = document.getElementById("root")
if (!root) throw new Error("The studio root is missing.")
createRoot(root).render(<Studio />)
