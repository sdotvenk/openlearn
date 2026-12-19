import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Icon, type Section } from "./icons.js"
import { AdaptiveHome, Dock, SectionsMenu, useLayout, type DockItem, type DockPin, type MadeItem, type MenuEntry } from "./adaptive.js"
import { ArtifactFile, ArtifactOpenContext, ArtifactViewer, artifactIcon, fileKind } from "./artifacts.js"
import { ArtifactBrowser, OpenMenu, SplitView, appKey, canPlace, parseKey, placeItem, sectionKey, useArtifacts, usePins, type OpenMode, type WindowKey } from "./windows.js"
import type { CanvasPick, Role } from "./chat.js"
import { createRoot } from "react-dom/client"
import { z } from "zod"
import "@openwork/learn-mcp/view/theme.css"
import "katex/dist/katex.min.css"
import "./studio.css"
import "./rare.css"
import { api, apiAssetDataUrl, apiParsed, launch, learnerSchema, studioStateSchema, type Handoff, type Shape, type StudioState } from "./api.js"
import { BookView, chapterDocument } from "./book.js"
import { CanvasView } from "./canvas.js"
import { VoiceView, type VoiceControl, type VoiceStatus } from "./voice.js"
import { MediaView } from "./media.js"
import { SourcesView } from "./sources.js"
import { MapView } from "./map.js"
import { PracticeView } from "./practice.js"
import { StudyView, TimerControls, usePomodoro } from "./study.js"
import { HomeView } from "./home.js"
import { PlanView, type Target } from "./plan.js"
import { reportContext, type ContextChoices } from "./context.js"
import { PHASE_AMOUNT, chapterThemeCss, cssVariables, installFonts, resolveColors, useTheme } from "./theme.js"
import { ThemeStudio } from "./theme-studio.js"
import { useReading } from "./reading.js"
import { AppHostContext, HostedApp, useApps, type AppSummary, type CourseOp } from "./apps.js"
import { AppLibrary, AppPopup, ChatPanel, useChat } from "./chat.js"
import { CodeView, useCode, type CodeSelection } from "./code.js"
import { MaterialsView, MaterialViewer, SearchPalette, SearchGlyph, outlineSchema, useMaterials, useOutline, type MaterialSpot, type Spot } from "./library.js"

const placedSchema = z.object({ added: z.object({ id: z.string() }).passthrough().optional() }).passthrough()

const STARTER_APPS: Partial<Record<string, string>> = { book: "textbook", study: "flashcards" }

const SHAPE_LABELS: Record<string, string> = { standard: "Standard", desk: "Desk session", voice: "Voice", glance: "Quick check", companion: "Lecture companion", "wind-down": "Wind-down" }
const REPORT_EVERY_MS = 5 * 60_000

type Tab = "home" | "chat" | "book" | "materials" | "code" | "plan" | "practice" | "study" | "canvas" | "media" | "sources" | "voice" | "map"
const LABELS: Record<Tab, string> = { home: "Home", chat: "Ask", book: "Book", materials: "Materials", code: "Code", plan: "Plan", practice: "Practice", study: "Study", canvas: "Canvas", media: "Media", sources: "Sources", voice: "Voice", map: "Learning map" }
const SWITCHER: Section[] = ["home", "chat", "book", "materials", "code", "plan", "practice", "study", "canvas", "media", "voice"]
const PHONE_TABS: Section[] = ["home", "chat", "book", "plan"]
const MORE_TABS: Section[] = ["materials", "code", "study", "voice", "practice", "canvas", "media", "sources", "map"]
function Popover(props: { onClose: () => void; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") props.onClose() }
    const onPointer = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && !box.current?.parentElement?.contains(target)) props.onClose()
    }
    document.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", onPointer)
    return () => {
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", onPointer)
    }
  }, [])
  return <div ref={box} className={`popover sheet ${props.className ?? ""}`}>{props.children}</div>
}

function initialTab(): Tab {
  for (const tab of ["practice", "map", "plan", "sources", "voice", "media", "study", "canvas", "book", "materials", "code", "chat"] as const) if (launch.get(tab)) return tab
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
  const [open, setOpen] = useState<"course" | "context" | "inbox" | null>(null)
  const [selection, setSelection] = useState<{ text: string; olId: string } | null>(null)
  const [chatMode, setChatMode] = useState<"closed" | "bubble" | "panel">(launch.get("ask") === "panel" ? "panel" : launch.get("ask") ? "bubble" : "closed")
  const [chatBack, setChatBack] = useState<Tab>("home")
  const [bookTarget, setBookTarget] = useState<{ olId?: string; nonce: number }>({ olId: launch.get("at") ?? undefined, nonce: 0 })
  const [materialSpot, setMaterialSpot] = useState<MaterialSpot | null>(launch.get("file") ? { path: launch.get("file") ?? "", locator: launch.get("locator") ?? undefined } : null)
  const [besideMaterial, setBesideMaterial] = useState<MaterialSpot | null>(null)
  const [spotNonce, setSpotNonce] = useState(0)
  const [showSearch, setShowSearch] = useState(launch.get("search") !== null)
  const [outlineRevision, setOutlineRevision] = useState(0)
  const [chatApps, setChatApps] = useState<string[]>([])
  const [popupId, setPopupId] = useState<string | null>(launch.get("app"))
  const [showLibrary, setShowLibrary] = useState(false)
  const [showTheme, setShowTheme] = useState(launch.get("theme") === "1")
  const [showMore, setShowMore] = useState(false)
  const [layout, setLayout] = useLayout(workspace)
  const adaptive = layout === "adaptive"
  const [recent, setRecent] = useState<Tab[]>([])
  const [canvasPick, setCanvasPick] = useState<CanvasPick | null>(null)
  const [dockMenu, setDockMenu] = useState(false)
  const [homeRevision, setHomeRevision] = useState(0)
  const [focusNonce, setFocusNonce] = useState(0)
  const [mediaId, setMediaId] = useState<string | undefined>(launch.get("media") ?? undefined)
  const [viewing, setViewing] = useState<string | null>(null)
  const [focus, setFocus] = useState(false)
  const [beside, setBeside] = useState<string | null>(launch.get("beside"))
  const [stage, setStage] = useState<WindowKey | null>(null)
  const [side, setSide] = useState<WindowKey | null>(null)
  const [openFor, setOpenFor] = useState<{ key: WindowKey; left: number; current: boolean } | null>(null)
  const [showArtifacts, setShowArtifacts] = useState(false)
  const [contentRevision, setContentRevision] = useState(0)
  const [reveal, setReveal] = useState<string | undefined>(undefined)
  const { pins, toggle: togglePin } = usePins()
  const [practiceKey, setPracticeKey] = useState<string | undefined>(launch.get("practice") ?? undefined)
  const pomodoro = usePomodoro(sound)
  const narrow = useNarrow()
  const theme = useTheme(workspace)
  const [reading, setReading] = useReading(workspace)
  const { apps, refresh: refreshApps } = useApps()
  const voiceControl = useRef<VoiceControl | null>(null)
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("idle")
  const outline = useOutline(outlineRevision)
  const files = useMaterials()
  const codeProjects = useCode(0)
  const [codePick, setCodePick] = useState<CodeSelection | null>(null)
  const hasCode = Boolean(codeProjects?.length)
  const shown = (entry: Tab) => entry !== "code" || hasCode
  const tabRef = useRef(tab)
  tabRef.current = tab
  const chat = useChat((changed: AppSummary[]) => {
    void refreshApps()
    const draft = changed.find((app) => app.status === "draft")
    if (draft && tabRef.current !== "chat") setPopupId(draft.id)
    setSceneRevision((value) => value + 1)
    setHomeRevision((value) => value + 1)
  })
  const toggle = (which: "course" | "context" | "inbox") => setOpen(open === which ? null : which)
  const artifacts = useArtifacts(homeRevision + (showArtifacts ? 1 : 0))
  const wasBusy = useRef(false)
  useEffect(() => {
    if (wasBusy.current && !chat.busy) { setContentRevision((value) => value + 1); setHomeRevision((value) => value + 1); setOutlineRevision((value) => value + 1) }
    wasBusy.current = chat.busy
  }, [chat.busy])

  useEffect(() => installFonts(), [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName))
      if ((event.key === "k" && (event.metaKey || event.ctrlKey)) || (event.key === "/" && !typing)) {
        event.preventDefault()
        setShowSearch(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  const exchanges = chat.messages.filter((message) => message.from === "student").length
  useEffect(() => {
    if (chatMode === "bubble" && exchanges >= 2) setChatMode("panel")
    if (chatMode === "panel" && exchanges >= 4 && tab !== "chat") expandChat()
  }, [exchanges])
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFocus(false) }
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  const bookCss = useMemo(() => chapterThemeCss(cssVariables(resolveColors(theme.choice, PHASE_AMOUNT[theme.phase]), PHASE_AMOUNT[theme.phase], theme.choice.fonts)), [JSON.stringify(theme.choice), theme.phase])

  useEffect(() => { setRecent((current) => [tab, ...current.filter((entry) => entry !== tab)].slice(0, 6)) }, [tab])
  const starterFor = (section: Tab): WindowKey | null => {
    const id = STARTER_APPS[section]
    return adaptive && id && apps.some((app) => app.id === id && app.status === "kept") ? appKey(id) : null
  }
  const go = (next: Tab) => {
    setStage(starterFor(next))
    if (next === "chat" && tab !== "chat") { setChatBack(tab); setChatMode("closed") }
    setTab(next)
    setShowMore(false)
  }
  const expandChat = () => { if (tab !== "chat") setChatBack(tab); setChatMode("closed"); setTab("chat") }
  const shrinkChat = () => { setTab(chatBack === "chat" ? "home" : chatBack); setChatMode("panel") }
  const enterFocus = () => {
    setFocus(true)
    if (tab === "study") setTab("book")
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }
  const exitFocus = () => {
    setFocus(false)
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
  }

  const refresh = () => apiParsed(studioStateSchema, "/state").then((next) => { setData(next); setOutlineRevision((value) => value + 1) }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  useEffect(() => { void refresh().then(() => refreshApps()) }, [])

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
      else setBeside("canvas")
    })
  }
  const markDone = (id: string) => void api(`/handoffs/${id}/done`, { body: {} }).then(() => setHandoffs((current) => current.filter((entry) => entry.id !== id)))
  const forget = (statement: string) => void apiParsed(learnerSchema, "/forget", { body: { statement } }).then(() => refresh())
  const openChapter = (file: string) => { setBookFile(file); go("book") }
  const openSpot = (spot: Spot) => {
    setBookFile(spot.file)
    setBookTarget({ olId: spot.olId, nonce: bookTarget.nonce + 1 })
    setTab("book")
  }
  const openMaterial = (spot: MaterialSpot) => {
    setSpotNonce((value) => value + 1)
    if (tab === "book" && !narrow) {
      setBesideMaterial(spot)
      setBeside("material")
      return
    }
    setMaterialSpot(spot)
    go("materials")
  }
  const askNow = (text: string) => {
    if (tab !== "chat") setChatMode(chatMode === "closed" ? "bubble" : chatMode)
    chat.send(text, chatContext())
  }
  const chatContext = () => ({
    ...(tab === "book" && bookFile ? { chapter: bookFile } : {}),
    ...(tab === "book" && selection ? { olId: selection.olId, selection: selection.text } : {}),
    apps: chatApps,
    ...(tab === "canvas" || beside === "canvas" ? { scene: sceneId } : {}),
    ...(tab === "code" && codePick ? { code: codePick } : {}),
  })
  const makeApp = (text: string, olId: string, file: string) => {
    setSelection({ text, olId })
    setChatMode("bubble")
    chat.send("Make me an app to explore this passage.", { chapter: file, olId, selection: text, apps: [] })
  }
  const askAbout = (id: string) => { setChatApps([id]); if (tab !== "chat") setChatMode("bubble"); setShowLibrary(false) }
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
  const canvasView = () => <CanvasView key={`${sceneId}:${sceneRevision}`} sceneId={sceneId} chapters={data.chapters} sound={sound} penDefault={shape?.shape === "desk"} />
  const canvas = canvasView()
  const sceneSelect = data.scenes.length > 1 ? <select className="scene-select" aria-label="Canvas" value={sceneId} onChange={(event) => setSceneId(event.target.value)}>{data.scenes.map((scene) => <option key={scene.id} value={scene.id}>{scene.title}</option>)}</select> : null
  const besideApps = apps.filter((app) => app.status === "kept" && app.origin.kind === "book" && app.origin.file === bookFile)
  const appContext = { chapter: bookFile, selection: selection?.text }
  const besideFile = files?.find((file) => file.path === besideMaterial?.path)
  const besideTabs = (
    <>
      <button type="button" role="tab" aria-selected={beside === "canvas"} title="Canvas" aria-label="Canvas" onClick={() => setBeside("canvas")}><Icon name="canvas" /></button>
      {besideMaterial ? <button type="button" role="tab" aria-selected={beside === "material"} title={besideFile?.name ?? "Course file"} aria-label={besideFile?.name ?? "Course file"} onClick={() => setBeside("material")}><Icon name="materials" /></button> : null}
      {besideApps.map((app) => <button key={app.id} type="button" role="tab" aria-selected={beside === app.id} title={app.title} aria-label={app.title} onClick={() => setBeside(app.id)}><span className="app-glyph">{app.glyph}</span></button>)}
    </>
  )
  const besidePanel = (shrink?: () => void) => beside ? (
    <div className="beside">
      <div className="beside-head" role="tablist" aria-label="Beside the page">
        {besideTabs}
        <span className="push" />
        {beside === "canvas" ? sceneSelect : null}
        {shrink ? <button type="button" aria-label="Shrink the side" title="Shrink the side" onClick={shrink}><svg className="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 4v16M4 12h11M11 8l4 4-4 4" /></svg></button> : null}
        <button type="button" aria-label="Close" title="Close" onClick={() => setBeside(null)}><Icon name="close" /></button>
      </div>
      {beside === "canvas" ? canvasView() : beside === "material" ? besideFile ? <MaterialViewer file={besideFile} locator={besideMaterial?.path === besideFile.path ? besideMaterial.locator : undefined} nonce={spotNonce} files={files ?? []} onPick={(path) => setBesideMaterial({ path })} /> : null : <HostedApp key={beside} id={beside} />}
    </div>
  ) : null

  const popupApp = apps.find((app) => app.id === popupId)
  const courseData = async (op: CourseOp, args: Record<string, unknown>): Promise<unknown> => {
    const text = (key: string) => z.string().min(1).max(300).parse(args[key])
    if (op === "chapters") {
      const fresh = await apiParsed(outlineSchema, "/outline").then((result) => result.chapters, () => [])
      return fresh.length ? fresh.map((chapter) => ({ file: chapter.file, number: chapter.number, title: chapter.title, sections: chapter.sections })) : data.chapters.map((chapter, index) => ({ file: chapter.file, number: index + 1, title: chapter.title, sections: [] }))
    }
    if (op === "chapterDocument") {
      const file = text("file")
      const result = await apiParsed(z.object({ html: z.string() }), `/book/${encodeURIComponent(file)}`)
      return chapterDocument(result.html, bookCss)
    }
    if (op === "asset") return apiAssetDataUrl(text("path"))
    if (op === "decks") return api("/study")
    if (op === "due") return api(`/flashcards/${encodeURIComponent(text("deck"))}/due`)
    if (op === "review") return api(`/flashcards/${encodeURIComponent(text("deck"))}/review`, { body: { cardId: text("cardId"), grade: z.enum(["again", "hard", "good", "easy"]).parse(args.grade) } })
    return api("/flashcards/add", { body: { deck: text("deck"), cards: args.cards } })
  }
  const host = { variables: theme.variables, chapterCss: bookCss, context: appContext, openChapter, revision: (id: string) => apps.find((app) => app.id === id)?.updatedAt ?? "", course: courseData, courseRevision: contentRevision, onAsk: (text: string) => askFromDock(text, "tutor") }
  const chapterTitle = (file: string) => data.chapters.find((chapter) => chapter.file === file)?.title ?? file
  const nextDeadline = data.state.upcoming[0]
  const suggestions = [
    "Quiz me on this week",
    nextDeadline ? `Help me plan for ${nextDeadline.title}` : "Give me a two-minute recap",
    data.chapters[0] ? `Make flashcards for ${data.chapters[data.chapters.length > 1 ? 1 : 0]?.title ?? ""}` : "Make me flashcards",
  ]
  const opener = {
    openMedia: (id: string) => { setMediaId(id); go("media") },
    openDeck: () => go("study"),
    openFile: (path: string) => setViewing(path),
  }
  const openMade = (item: MadeItem) => {
    const detail = item.detail
    if (item.artifact === "app" && typeof detail.appId === "string") setPopupId(detail.appId)
    else if (item.artifact === "media" && typeof detail.mediaId === "string") opener.openMedia(detail.mediaId)
    else if (item.artifact === "deck") opener.openDeck()
    else if (item.artifact === "canvas" && typeof detail.sceneId === "string") { setSceneId(detail.sceneId); go("canvas") }
    else if (item.artifact === "file" && typeof detail.path === "string") opener.openFile(detail.path)
  }
  function askFromDock(text: string, role: Role, pick?: CanvasPick, effort?: string) {
    if (tab !== "chat") setChatMode(chatMode === "closed" ? "bubble" : chatMode)
    chat.send(text, { ...chatContext(), ...(pick ? { pick, scene: pick.scene } : {}) }, role, effort)
    setCanvasPick(null)
  }
  const dockTitle = tab === "book" && bookFile ? chapterTitle(bookFile) : tab === "canvas" ? data.scenes.find((scene) => scene.id === sceneId)?.title ?? LABELS.canvas : tab === "home" ? shortTitle : LABELS[tab]
  const isTab = (value: string): value is Tab => value in LABELS
  const windowLabel = (key: WindowKey): string => {
    const parsed = parseKey(key)
    if (!parsed) return key
    if (parsed.kind === "section") return isTab(parsed.section) ? (parsed.section === "book" ? "Textbook" : LABELS[parsed.section]) : parsed.section
    if (parsed.kind === "app") return apps.find((app) => app.id === parsed.id)?.title ?? parsed.id
    if (parsed.kind === "canvas") return data.scenes.find((scene) => scene.id === parsed.target)?.title ?? "Canvas"
    return artifacts?.find((item) => item.id === key)?.title ?? parsed.target.split("/").pop() ?? parsed.target
  }
  const windowIcon = (key: WindowKey): ReactNode => {
    const parsed = parseKey(key)
    if (!parsed) return <Icon name="file" />
    if (parsed.kind === "section") return isTab(parsed.section) ? <Icon name={parsed.section} /> : <Icon name="file" />
    if (parsed.kind === "app") return <span className="app-glyph">{apps.find((app) => app.id === parsed.id)?.glyph ?? "▢"}</span>
    return <Icon name={artifactIcon(parsed.kind, parsed.kind === "file" ? fileKind(parsed.target) : undefined)} />
  }
  const currentKey: WindowKey = stage ?? sectionKey(tab)
  const resolveKey = (key: WindowKey): WindowKey => {
    const parsed = parseKey(key)
    return parsed?.kind === "section" && isTab(parsed.section) ? starterFor(parsed.section) ?? key : key
  }
  const openWindow = (raw: WindowKey, mode: OpenMode) => {
    const key = resolveKey(raw)
    const parsed = parseKey(key)
    if (!parsed) return
    setShowArtifacts(false)
    if (mode === "canvas") {
      const item = placeItem(key)
      if (!item) return
      void apiParsed(placedSchema, `/canvas/${sceneId}/edit`, { body: { kind: "place", item, name: windowLabel(key) } }).then((result) => {
        setReveal(result.added?.id)
        setSceneRevision((value) => value + 1)
        if (side === key) setSide(null)
        if (side !== sectionKey("canvas")) go("canvas")
      })
      return
    }
    if (mode === "split" && !narrow) {
      if (key === currentKey) go(tab === "home" ? "canvas" : "home")
      setSide(key)
      return
    }
    if (side === key) setSide(null)
    if (parsed.kind === "section" && isTab(parsed.section)) { go(parsed.section); return }
    const starter = Object.entries(STARTER_APPS).find(([, id]) => parsed.kind === "app" && id === parsed.id)?.[0]
    if (starter && isTab(starter)) { go(starter); return }
    if (parsed.kind === "canvas") { setSceneId(parsed.target); go("canvas"); return }
    setStage(key)
  }
  const windowBody = (raw: WindowKey, inSide: boolean): ReactNode => {
    const parsed = parseKey(resolveKey(raw))
    if (!parsed) return null
    if (parsed.kind === "app") return <div className="window-app"><HostedApp key={parsed.id} id={parsed.id} /></div>
    if (parsed.kind === "file") return <div className="window-file">{fileKind(parsed.target) === "document" ? <ArtifactFile path={parsed.target} /> : <ArtifactFile path={parsed.target} controls />}</div>
    if (parsed.kind === "media") return <div className="sheet-wrap"><MediaView key={parsed.target} initial={parsed.target} sound={sound} /></div>
    if (parsed.kind === "deck") return <div className="sheet-wrap"><StudyView pomodoro={pomodoro} onFocus={enterFocus} /></div>
    if (parsed.kind === "canvas") return <div className="sheet-wrap full canvas-wrap-a"><CanvasView key={`${parsed.target}:${sceneRevision}`} sceneId={parsed.target} chapters={data.chapters} sound={sound} penDefault={false} bare appTitle={(id) => apps.find((app) => app.id === id)?.title} onAsk={(pick, question) => askFromDock(question, "tutor", pick)} /></div>
    if (parsed.kind !== "section" || !inSide) return null
    switch (parsed.section) {
      case "book": return <BookView key="side-book" chapters={data.chapters} initial={bookFile} sound={sound} themeCss={bookCss} onSelect={(text, olId) => setSelection({ text, olId })} onChanged={() => void refresh()} onPinToCanvas={pinToCanvas} courseTitle={title || "Course"} reading={reading} onReading={setReading} revision={contentRevision} compact />
      case "canvas": return <div className="sheet-wrap full canvas-wrap-a"><CanvasView key={`side-${sceneId}:${sceneRevision}`} sceneId={sceneId} chapters={data.chapters} sound={sound} penDefault={false} bare appTitle={(id) => apps.find((app) => app.id === id)?.title} onAsk={(pick, question) => askFromDock(question, "tutor", pick)} /></div>
      case "plan": return <PlanView courseKey={workspace} course={shortTitle} color={theme.colors.accent} state={data} onOpen={openTarget} />
      case "practice": return <div className="sheet-wrap"><PracticeView /></div>
      case "media": return <div className="sheet-wrap"><MediaView sound={sound} /></div>
      case "study": return <div className="sheet-wrap"><StudyView pomodoro={pomodoro} onFocus={enterFocus} /></div>
      case "map": return <div className="sheet-wrap"><MapView onOpenChapter={openChapter} /></div>
      case "sources": return <div className="sheet-wrap"><div className="pad"><SourcesView /></div></div>
      case "materials": return <div className="sheet-wrap full"><MaterialsView files={files} spot={materialSpot} nonce={spotNonce} onSpot={(spot) => { setMaterialSpot(spot); setSpotNonce((value) => value + 1) }} /></div>
      default: return null
    }
  }
  const showOpenMenu = (key: WindowKey, anchor: HTMLElement, current: boolean) => {
    if (openFor?.key === key && openFor.current === current) { setOpenFor(null); return }
    const rect = anchor.getBoundingClientRect()
    setOpenFor({ key, left: Math.max(8, Math.min(window.innerWidth - 248, rect.left)), current })
  }
  const dockPins: DockPin[] = pins.map((key) => ({ key, label: windowLabel(key), icon: windowIcon(key), active: key === currentKey }))
  const menuSections: MenuEntry[] = SWITCHER.filter(shown).concat(["sources", "map"]).map((entry) => ({ id: entry, label: LABELS[entry], icon: entry, active: tab === entry, onPick: () => { go(entry); setDockMenu(false) } }))
  const menuTools: MenuEntry[] = [
    { id: "search", label: "Search", icon: "search", onPick: () => { setDockMenu(false); setShowSearch(true) } },
    { id: "artifacts", label: "Artifacts", icon: "deck", onPick: () => { setDockMenu(false); setShowArtifacts(true) } },
    { id: "apps", label: "Apps", icon: "apps", onPick: () => { setDockMenu(false); setShowLibrary(true) } },
    { id: "theme", label: "Theme", icon: theme.phase === "night" ? "moon" : "sun", onPick: () => { setDockMenu(false); setShowTheme(true) } },
    { id: "layout", label: "Classic layout", icon: "layout", onPick: () => { setDockMenu(false); setLayout("classic") } },
  ]
  const chatPanel = (mode: "bubble" | "panel" | "full") => (
    <ChatPanel
      chat={chat}
      mode={mode}
      context={mode === "full" ? { apps: chatApps } : chatContext()}
      chapterTitle={bookFile ? chapterTitle(bookFile) : undefined}
      appTitles={Object.fromEntries(apps.map((app) => [app.id, app.title]))}
      apps={apps}
      onClearSelection={() => setSelection(null)}
      onClearCode={() => setCodePick(null)}
      onDropApp={(id) => setChatApps(chatApps.filter((entry) => entry !== id))}
      onOpenApp={setPopupId}
      onAppsChanged={() => { void refreshApps(); setSceneRevision((value) => value + 1) }}
      onExpand={expandChat}
      onShrink={shrinkChat}
      onClose={() => setChatMode("closed")}
      suggestions={suggestions}
      composer={!adaptive}
    />
  )
  const mainContent = stage ? windowBody(stage, false) : (
    <>
        {tab === "home" && adaptive ? <AdaptiveHome title={title || "Course"} revision={homeRevision} onConcept={(concept) => concept.chapter ? openChapter(concept.chapter) : askFromDock(`Teach me ${concept.title}`, "tutor")} onRead={openChapter} onPractice={(concept) => askFromDock(`Give me a few practice problems on ${concept.title}`, "ta")} onAsk={(text) => askFromDock(text, "tutor")} onOpen={openMade} onSource={(path) => openMaterial({ path })} onCanvas={() => go("canvas")} onNewThread={() => { chat.reset(); setChatMode("closed"); setFocusNonce((value) => value + 1) }} /> : null}
        {tab === "home" && !adaptive ? <HomeView state={data} courseTitle={title || "Course"} onOpenChapter={openChapter} onPractice={() => go("practice")} onEditMap={() => go("map")} onPlan={() => go("plan")} /> : null}
        {tab === "book" ? <BookView key={bookFile ?? ""} chapters={data.chapters} initial={bookFile} sound={sound} themeCss={bookCss} aside={!narrow && beside ? besidePanel : undefined} onToggleAside={narrow ? undefined : () => setBeside(beside ? null : "canvas")} onSelect={(text, olId) => setSelection({ text, olId })} onMakeApp={makeApp} apps={besideApps.map((app) => ({ id: app.id, title: app.title, glyph: app.glyph }))} onOpenApp={(id) => setBeside(id)} onFile={setBookFile} onChanged={() => void refresh()} onPinToCanvas={pinToCanvas} outline={outline} target={bookTarget} onGo={openSpot} courseTitle={title || "Course"} asideDock={besideTabs} reading={reading} onReading={setReading} /> : null}
        {tab === "materials" ? <div className="sheet-wrap full"><MaterialsView files={files} spot={materialSpot} nonce={spotNonce} onSpot={(spot) => { setMaterialSpot(spot); setSpotNonce((value) => value + 1) }} onBeside={narrow ? undefined : (spot) => { setBesideMaterial(spot); setBeside("material"); setTab("book") }} /></div> : null}
        {tab === "code" && codeProjects ? <div className="sheet-wrap full"><CodeView projects={codeProjects} initial={launch.get("code") ?? undefined} onAsk={(text, code) => { setCodePick(code); setChatMode(chatMode === "closed" ? "bubble" : chatMode); chat.send(text, { apps: [], code }) }} onAttach={(code) => { setCodePick(code); setChatMode(chatMode === "closed" ? "bubble" : chatMode) }} /></div> : null}
        {tab === "chat" ? chatPanel("full") : null}
        {tab === "plan" ? <PlanView courseKey={workspace} course={shortTitle} color={theme.colors.accent} state={data} onOpen={openTarget} /> : null}
        {tab === "canvas" && !adaptive ? <div className="sheet-wrap full">{sceneSelect}{canvas}</div> : null}
        {tab === "canvas" && adaptive ? <div className="sheet-wrap full canvas-wrap-a">{sceneSelect}<CanvasView key={`${sceneId}:${sceneRevision}`} sceneId={sceneId} chapters={data.chapters} sound={sound} penDefault={shape?.shape === "desk"} reveal={reveal} bare appTitle={(id) => apps.find((app) => app.id === id)?.title} onAsk={(pick, question) => askFromDock(question, "tutor", pick)} /></div> : null}
        {tab === "map" ? <div className="sheet-wrap"><MapView onOpenChapter={openChapter} /></div> : null}
        {tab === "practice" ? <div className="sheet-wrap"><PracticeView key={practiceKey ?? ""} initial={practiceKey} /></div> : null}
        {tab === "sources" ? <div className="sheet-wrap"><div className="pad"><SourcesView /></div></div> : null}
        {tab === "media" ? <div className="sheet-wrap"><MediaView key={mediaId ?? ""} initial={mediaId} sound={sound} /></div> : null}
        {tab === "study" ? <div className="sheet-wrap"><StudyView pomodoro={pomodoro} onFocus={enterFocus} /></div> : null}
        {tab === "voice" ? <div className="sheet-wrap voice-wrap"><VoiceView sound={sound} moving={choices.moving} apps={apps} docked={adaptive} control={voiceControl} onStatus={setVoiceStatus} initialStage={launch.get("stage") ?? undefined} onAppsChanged={() => { void refreshApps(); setSceneRevision((value) => value + 1) }} onSaved={() => void reportContext(choices).then((result) => setHandoffs(result.handoffs), () => undefined)} /></div> : null}
    </>
  )
  return (
    <AppHostContext.Provider value={host}>
    <ArtifactOpenContext.Provider value={opener}>
    <div className={`studio${focus ? " focus" : ""}${adaptive ? " adaptive" : ""} phase-${theme.phase}`}>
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
      {adaptive ? null : <header className="chalk-head">
        <div className="brand">
          <button type="button" className="brand-mark" aria-label="Course menu" aria-expanded={open === "course"} onClick={() => toggle("course")}>o</button>
          <h1 title={selfStudy ? "Self-study" : "Class"}>{title || "Course"}</h1>
          {open === "course" ? (
            <Popover onClose={() => setOpen(null)} className="pop-left">
              <button type="button" className="menu-row" onClick={() => { go("sources"); setOpen(null) }}><Icon name="sources" />Sources</button>
              <button type="button" className="menu-row" onClick={() => { go("map"); setOpen(null) }}><Icon name="map" />Learning map</button>
              <button type="button" className="menu-row" onClick={() => { setShowLibrary(true); setOpen(null) }}><Icon name="apps" />Apps</button>
              <button type="button" className="menu-row" onClick={() => { setShowTheme(true); setOpen(null) }}><Icon name="theme" />Theme</button>
              <button type="button" className="menu-row" onClick={() => { setLayout("adaptive"); setOpen(null) }}><Icon name="layout" />Adaptive layout</button>
            </Popover>
          ) : null}
        </div>
        <nav className="switcher" role="tablist" aria-label="Sections">
          {SWITCHER.filter(shown).map((entry) => (
            <button key={entry} role="tab" aria-selected={tab === entry} aria-label={LABELS[entry]} title={LABELS[entry]} className={tab === entry ? "active" : ""} onClick={() => go(entry)}>
              <Icon name={entry} />{tab === entry ? <span>{LABELS[entry]}</span> : null}
            </button>
          ))}
        </nav>
        <div className="head-tools">
          {pomodoro.phase !== "idle" && !focus && tab !== "study" ? <TimerControls pomodoro={pomodoro} compact /> : null}
          <button type="button" className="search-pill" aria-label="Search" onClick={() => setShowSearch(true)}><SearchGlyph /><span>Search</span></button>
          {tab !== "chat" ? <button type="button" className={chatMode === "closed" ? "icon-button" : "icon-button on"} aria-label="Ask" aria-expanded={chatMode !== "closed"} onClick={() => setChatMode(chatMode === "closed" ? "bubble" : "closed")}><Icon name="chat" /></button> : null}
          <div className="tool">
            <button type="button" className={choices.moving || choices.lecture || choices.freeMinutes ? "icon-button on" : "icon-button"} aria-label="Where you are" title={shape ? SHAPE_LABELS[shape.shape] ?? shape.shape : "Where you are"} aria-expanded={open === "context"} onClick={() => toggle("context")}>
              <Icon name={choices.lecture ? "lecture" : choices.moving ? "moving" : "desk"} />
            </button>
            {open === "context" ? (
              <Popover onClose={() => setOpen(null)}>
                <div className="seg on-paper stack-seg" role="group" aria-label="Where you are">
                  <button type="button" aria-pressed={!choices.moving && !choices.lecture} onClick={() => setChoices({ ...choices, moving: false, lecture: false })}><Icon name="desk" />At a desk</button>
                  <button type="button" aria-pressed={choices.lecture} onClick={() => setChoices({ ...choices, moving: false, lecture: true })}><Icon name="lecture" />In a lecture</button>
                  <button type="button" aria-pressed={choices.moving} onClick={() => setChoices({ ...choices, moving: true, lecture: false })}><Icon name="moving" />On the go</button>
                </div>
                <div className="seg on-paper" role="group" aria-label="Time available">
                  {[undefined, 2, 20, 60].map((minutes) => <button key={minutes ?? "open"} type="button" aria-pressed={choices.freeMinutes === minutes} onClick={() => setChoices({ ...choices, freeMinutes: minutes })}>{minutes === undefined ? "Open" : minutes === 60 ? "1 h" : `${minutes} min`}</button>)}
                </div>
                <label className="menu-row switch"><Icon name="sound" />Sound<input type="checkbox" checked={sound} onChange={(event) => setSound(event.target.checked)} /></label>
              </Popover>
            ) : null}
          </div>
          <div className="tool">
            <button type="button" className="icon-button" aria-label="For you" aria-expanded={open === "inbox"} onClick={() => toggle("inbox")}>
              <Icon name="inbox" />{handoffs.length ? <span className="badge">{handoffs.length}</span> : null}
            </button>
            {open === "inbox" ? (
              <Popover onClose={() => setOpen(null)} className="pop-wide">
                {handoffs.length ? <p className="mini-head">Saved for you</p> : null}
                {handoffs.map((handoff) => (
                  <div key={handoff.id} className="inbox-row"><span><strong>{handoff.title}</strong>{handoff.note ? <span className="dim"> {handoff.note}</span> : null}</span><button type="button" onClick={() => markDone(handoff.id)}>Done</button></div>
                ))}
                {noticed.length ? <p className="mini-head">Noticed</p> : null}
                {noticed.map((entry) => (
                  <div key={entry.statement} className="inbox-row"><span className="read">{entry.statement}</span><button type="button" onClick={() => forget(entry.statement)}>Forget</button></div>
                ))}
                {!handoffs.length && !noticed.length ? <p className="dim">Nothing new</p> : null}
              </Popover>
            ) : null}
          </div>
          <button type="button" className="icon-button" aria-label="Theme" title={theme.phase === "night" ? "Night" : theme.phase === "dusk" ? "Dusk" : "Day"} onClick={() => setShowTheme(true)}><Icon name={theme.phase === "night" ? "moon" : "sun"} /></button>
        </div>
      </header>}
      {shape?.announce && !focus ? <p className="announce" role="status">{shape.announce}</p> : null}
      <main className={`board tab-${stage ? "window" : tab}${adaptive && side && !narrow ? " has-split" : ""}`}>
        {adaptive && side && !narrow ? <SplitView main={mainContent} side={windowBody(side, true)} title={windowLabel(side)} pinned={pins.includes(side)} onPin={() => togglePin(side)} onFull={() => openWindow(side, "full")} onClose={() => setSide(null)} /> : mainContent}
      </main>
      {narrow && !focus && !adaptive ? (
        <nav className="phone-tabs" aria-label="Sections">
          {PHONE_TABS.map((entry) => (
            <button key={entry} type="button" aria-current={tab === entry ? "page" : undefined} onClick={() => go(entry)}><Icon name={entry} /><span>{LABELS[entry]}</span></button>
          ))}
          <button type="button" aria-expanded={showMore} aria-current={MORE_TABS.some((entry) => entry === tab) ? "page" : undefined} onClick={() => setShowMore(!showMore)}><Icon name="more" /><span>More</span></button>
        </nav>
      ) : null}
      {showMore && narrow ? (
        <div className="theme-scrim" role="presentation" onClick={() => setShowMore(false)}>
          <div className="sheet more-sheet" role="menu" onClick={(event) => event.stopPropagation()}>
            {MORE_TABS.filter(shown).map((entry) => <button key={entry} type="button" role="menuitem" onClick={() => go(entry)}><Icon name={entry} />{LABELS[entry]}</button>)}
            <button type="button" role="menuitem" onClick={() => { setShowMore(false); setShowLibrary(true) }}><Icon name="apps" />Apps</button>
            <button type="button" role="menuitem" onClick={() => { setShowMore(false); setShowTheme(true) }}><Icon name="theme" />Theme</button>
            <button type="button" role="menuitem" onClick={() => { setShowMore(false); setLayout("adaptive") }}><Icon name="layout" />Adaptive layout</button>
          </div>
        </div>
      ) : null}
      {chatMode !== "closed" && tab !== "chat" ? chatPanel(chatMode) : null}
      {adaptive && !focus ? (
        <>
          {dockMenu ? <SectionsMenu sections={menuSections} tools={menuTools} onClose={() => setDockMenu(false)} /> : null}
          <Dock current={tab} recent={recent.map((entry): DockItem => ({ id: entry, label: LABELS[entry] }))} title={stage ? windowLabel(stage) : dockTitle} menuOpen={dockMenu} onMenu={() => setDockMenu(!dockMenu)} onGo={go} onSend={(text, role, effort) => (tab === "voice" && voiceControl.current ? voiceControl.current.say(text) : askFromDock(text, role, canvasPick ?? undefined, effort))} talk={tab === "voice" ? { active: voiceStatus === "listening" || voiceStatus === "speaking", toggle: () => voiceControl.current?.toggle() } : undefined} busy={chat.busy} placeholder={tab === "voice" ? "Talk, or type here" : canvasPick ? `Ask about ${canvasPick.label}` : tab === "book" && selection ? "Ask about this passage" : "Ask or say anything"} pickLabel={canvasPick?.label} onClearPick={() => setCanvasPick(null)} narrow={narrow} focusNonce={focusNonce} pins={dockPins} onPin={(key, anchor) => showOpenMenu(key, anchor, false)} onTitle={(anchor) => showOpenMenu(currentKey, anchor, true)} titleOpen={openFor?.current === true} currentPinned={pins.includes(currentKey)} />
          {openFor ? <div className="open-menu-wrap" style={{ left: openFor.left }}><OpenMenu title={windowLabel(openFor.key)} anchor=".dock-title, .now-icon.pinned" current={openFor.current || openFor.key === currentKey} pinned={pins.includes(openFor.key)} canSplit={!narrow && openFor.key !== side && !openFor.current} canCanvas={canPlace(openFor.key)} onOpen={(mode) => openWindow(openFor.key, mode)} onPin={() => togglePin(openFor.key)} onClose={() => setOpenFor(null)} /></div> : null}
        </>
      ) : null}
      {showArtifacts ? <ArtifactBrowser items={artifacts && data.chapters.length ? [{ id: "section:book", artifact: "book", title: "Textbook", detail: {}, updatedAt: artifacts.find((item) => item.artifact === "chapter")?.updatedAt ?? "" }, ...artifacts] : artifacts} pins={pins} narrow={narrow} onOpen={(key, mode) => openWindow(key, mode)} onPin={togglePin} onClose={() => setShowArtifacts(false)} /> : null}
      {viewing ? <ArtifactViewer path={viewing} onClose={() => setViewing(null)} /> : null}
      {showSearch ? <SearchPalette outline={outline} files={files} apps={apps.filter((app) => app.status === "kept")} onBook={openSpot} onMaterial={openMaterial} onApp={setPopupId} onAsk={askNow} onClose={() => setShowSearch(false)} /> : null}
      {popupApp ? (
        <AppPopup
          app={popupApp}
          busy={chat.busy}
          onKept={() => { setPopupId(null); void refreshApps(); setSceneRevision((value) => value + 1); if (popupApp.origin.kind === "book" && tab === "book") setBeside(popupApp.id) }}
          onDismissed={() => { setPopupId(null); void refreshApps() }}
          onChange={(text) => chat.send(text, { ...chatContext(), apps: [popupApp.id] })}
          onClose={() => setPopupId(null)}
        />
      ) : null}
      {showLibrary ? <AppLibrary apps={apps} chapterTitle={chapterTitle} onOpen={(id) => { setShowLibrary(false); setPopupId(id) }} onChange={askAbout} onDeleted={() => { void refreshApps(); setSceneRevision((value) => value + 1) }} onClose={() => setShowLibrary(false)} /> : null}
      {showTheme ? <ThemeStudio theme={theme} course={shortTitle} onClose={() => setShowTheme(false)} /> : null}
    </div>
    </ArtifactOpenContext.Provider>
    </AppHostContext.Provider>
  )
}

const root = document.getElementById("root")
if (!root) throw new Error("The studio root is missing.")
createRoot(root).render(<Studio />)
