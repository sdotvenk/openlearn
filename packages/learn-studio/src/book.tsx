import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { z } from "zod"
import { bookRuntimeSource } from "../dist/book-runtime.js"
import { api, apiAssetDataUrl, apiParsed, apiStreamed, htmlResultSchema, type Chapter } from "./api.js"
import { speakForBook, stopBookSpeech } from "./book-speech.js"
import { BLOCK_GALLERY_FILE, blockGalleryHtml } from "./gallery.js"
import { Contents, type OutlineChapter, type Spot } from "./library.js"
import { MindMap } from "./mindmap.js"
import { ProgressPill, StepTrack } from "./rare.js"
import { canReadAloud, readSectionsSchema, useReadAloud } from "./read-aloud.js"
import { readingCss, SPACINGS, WIDTHS, type Reading } from "./reading.js"

const speakRequestSchema = z.object({ text: z.string().max(4000), lang: z.string().max(40).optional(), rate: z.number().min(0.5).max(1.5).optional(), voice: z.number().int().min(0).max(20).optional() })

type Selection = { text: string; olId: string; rect: { x: number; y: number; width: number; height: number; bottom: number } }
type Pending = { requestId: string; olId: string; action: string; html?: string }

const ACTIONS = [
  { id: "explain", label: "Explain" },
  { id: "graph", label: "Graph this" },
  { id: "simpler", label: "Simpler" },
  { id: "example", label: "Example" },
  { id: "quiz", label: "Quiz me" },
] as const

const SANDBOX_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"

export function chapterDocument(html: string, themeCss = ""): string {
  const style = themeCss ? `<style data-openlearn-theme>${themeCss.replace(/<\/style/gi, "<\\/style")}</style>` : ""
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1">${style}`
  const runtime = `<script>${bookRuntimeSource.replace(/<(!--|\/?script)/gi, (_match, tag: string) => `\\x3C${tag}`)}</script>`
  const withHead = /<head(\s[^>]*)?>/i.test(html) ? html.replace(/<head(\s[^>]*)?>/i, (_match, attributes: string | undefined) => `<head${attributes ?? ""}>${head}`) : `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
  return /<\/body>/i.test(withHead) ? withHead.replace(/<\/body>/i, () => `${runtime}</body>`) : `${withHead}${runtime}`
}

export function BookView(props: { chapters: Chapter[]; initial?: string; sound: boolean; themeCss?: string; aside?: (shrink: () => void) => ReactNode; onToggleAside?: () => void; onSelect?: (text: string, olId: string) => void; onMakeApp?: (text: string, olId: string, file: string) => void; apps?: { id: string; title: string; glyph: string }[]; onOpenApp?: (id: string) => void; onFile?: (file: string) => void; onChanged: () => void; onPinToCanvas: (text: string, file: string) => void; outline?: OutlineChapter[]; target?: { olId?: string; nonce: number }; onGo?: (spot: Spot) => void; courseTitle?: string; asideDock?: ReactNode; reading?: Reading; onReading?: (next: Reading) => void; revision?: number; compact?: boolean }) {
  const [file, setFile] = useState(props.initial ?? props.chapters[0]?.file ?? "")
  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [question, setQuestion] = useState("")
  const frame = useRef<HTMLIFrameElement>(null)
  const split = useRef<HTMLDivElement>(null)
  const [asideShare, setAsideShare] = useState(0.42)
  const [shrunk, setShrunk] = useState<"none" | "book" | "side">("none")
  const minimized = Boolean(props.aside) && shrunk === "book"
  const sideMin = Boolean(props.aside) && shrunk === "side"
  const pending = useRef(new Map<string, Pending>())
  const [tocOpen, setTocOpen] = useState(() => !window.matchMedia("(max-width: 700px)").matches)
  const [current, setCurrent] = useState<string | undefined>(undefined)
  const [frac, setFrac] = useState(0)
  const [mapOpen, setMapOpen] = useState(false)
  const ready = useRef(false)
  const goal = useRef(props.target?.olId)

  const sound = useRef(props.sound)
  sound.current = props.sound
  useEffect(() => () => stopBookSpeech(), [])

  const load = (target: string) => {
    if (!target) return
    setError(null)
    if (target === BLOCK_GALLERY_FILE) {
      setHtml(blockGalleryHtml)
      return
    }
    apiParsed(htmlResultSchema, `/book/${encodeURIComponent(target)}`).then((result) => setHtml(result.html), (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }
  useEffect(() => { load(file); props.onFile?.(file) }, [file])
  useEffect(() => { if (props.revision) load(file) }, [props.revision])
  const readingStyle = props.reading ? readingCss(props.reading) : ""
  const readingRef = useRef(readingStyle)
  readingRef.current = readingStyle
  const srcDoc = useMemo(() => (html === null ? undefined : chapterDocument(html, `${props.themeCss ?? ""}\n${readingRef.current}`)), [html, props.themeCss])
  const [readingOpen, setReadingOpen] = useState(false)

  const toFrame = (message: Record<string, unknown>) => frame.current?.contentWindow?.postMessage(message, "*")
  const reader = useReadAloud((index) => toFrame({ type: "read-mark", index }))
  useEffect(() => { reader.close() }, [file, props.revision])
  useEffect(() => {
    goal.current = props.target?.olId
    if (ready.current && goal.current) toFrame({ type: "goto", olId: goal.current })
  }, [props.target?.nonce])
  useEffect(() => { ready.current = false }, [srcDoc])
  useEffect(() => { if (ready.current) toFrame({ type: "style", css: readingStyle }) }, [readingStyle])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return
      const data: unknown = event.data
      if (!data || typeof data !== "object" || !("source" in data) || data.source !== "openlearn-book" || !("type" in data)) return
      if (data.type === "selection" && "text" in data && "olId" in data && "rect" in data) {
        const rect = data.rect
        if (rect && typeof rect === "object" && "x" in rect && "bottom" in rect && "width" in rect && "y" in rect && "height" in rect) {
          props.onSelect?.(String(data.text), String(data.olId))
          setSelection({ text: String(data.text), olId: String(data.olId), rect: { x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height), bottom: Number(rect.bottom) } })
        }
      }
      if (data.type === "clear") setSelection(null)
      if (data.type === "ready") {
        ready.current = true
        if (goal.current) toFrame({ type: "goto", olId: goal.current })
        toFrame({ type: "style", css: readingRef.current })
      }
      if (data.type === "position" && "olId" in data) {
        setCurrent(String(data.olId))
        setFrac("frac" in data && typeof data.frac === "number" ? data.frac : 0)
      }
      if (data.type === "read-text" && "sections" in data) {
        const sections = readSectionsSchema.safeParse(data.sections)
        if (sections.success) reader.load(sections.data)
      }
      if ("requestId" in data && (data.type === "asset" || data.type === "speak" || data.type === "cards-add")) {
        const requestId = String(data.requestId)
        const reply = (task: Promise<unknown>) => task.then(
          (value) => toFrame({ type: "reply", requestId, ok: true, value }),
          (cause: unknown) => toFrame({ type: "reply", requestId, ok: false, error: cause instanceof Error ? cause.message : String(cause) }),
        )
        if (data.type === "asset" && "path" in data) void reply(apiAssetDataUrl(String(data.path)))
        if (data.type === "speak") {
          const speech = speakRequestSchema.safeParse(data)
          if (speech.success) void reply(speakForBook(speech.data.text, { ...speech.data, sound: sound.current }))
          else toFrame({ type: "reply", requestId, ok: false, error: "That speech request was not understood." })
        }
        if (data.type === "cards-add" && "deck" in data && "cards" in data) void reply(api("/flashcards/add", { body: { deck: data.deck, cards: data.cards } }))
      }
      if (data.type === "speak-stop") stopBookSpeech()
      if (data.type === "keep" && "requestId" in data) {
        const item = pending.current.get(String(data.requestId))
        if (!item?.html) return
        api(`/book/${encodeURIComponent(file)}/keep`, { body: { afterId: item.olId, html: item.html, action: item.action, localHour: new Date().getHours() } }).then(() => {
          pending.current.delete(item.requestId)
          load(file)
          props.onChanged()
        }, (cause: unknown) => toFrame({ type: "preview", requestId: item.requestId, olId: item.olId, state: "error", error: cause instanceof Error ? cause.message : String(cause) }))
      }
      if (data.type === "dismiss" && "requestId" in data) {
        const item = pending.current.get(String(data.requestId))
        pending.current.delete(String(data.requestId))
        toFrame({ type: "remove-preview", requestId: String(data.requestId) })
        void api("/dismiss", { body: { action: item?.action ?? "explain", localHour: new Date().getHours() } }).catch(() => undefined)
      }
      if (data.type === "quiz-results" && "text" in data) {
        const text = String(data.text)
        const score = /(\d+) of (\d+) right/.exec(text)
        const outcome = score ? { right: Number(score[1]), total: Number(score[2]) } : undefined
        void api("/activity", { body: { surface: "web", kind: "quiz", summary: text.slice(0, 600), format: "quiz", localHour: new Date().getHours(), ...(outcome ? { outcome } : {}) } }).catch(() => undefined)
      }
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [file])

  const run = (action: string, label: string, ask?: string) => {
    if (!selection) return
    const requestId = `r${Date.now().toString(36)}`
    const item: Pending = { requestId, olId: selection.olId, action }
    pending.current.set(requestId, item)
    toFrame({ type: "preview", requestId, olId: item.olId, state: "loading", label })
    setSelection(null)
    setQuestion("")
    const streaming = (html: string) => { if (html.trim()) toFrame({ type: "preview", requestId, olId: item.olId, state: "streaming", html, label }) }
    apiStreamed(htmlResultSchema, "/transform", { file, olId: item.olId, selection: selection.text, action, ...(ask ? { question: ask } : {}) }, streaming).then(
      (result) => {
        item.html = result.html
        toFrame({ type: "preview", requestId, olId: item.olId, state: "ready", html: result.html, label })
      },
      (cause: unknown) => toFrame({ type: "preview", requestId, olId: item.olId, state: "error", label, error: cause instanceof Error ? cause.message : String(cause) }),
    )
  }

  if (!props.chapters.length && file !== BLOCK_GALLERY_FILE) {
    return (
      <div className="empty">
        <h2>No chapters yet</h2>
        <button type="button" onClick={() => setFile(BLOCK_GALLERY_FILE)}>Browse book blocks</button>
      </div>
    )
  }
  const frameBox = frame.current?.getBoundingClientRect()
  const chapter = props.outline?.find((entry) => entry.file === file)
  const section = chapter?.sections.find((entry) => entry.olId === current)
  const showToc = tocOpen && !props.aside && Boolean(props.outline?.length)
  const lead = props.compact ? "0px" : showToc ? "268px" : "52px"
  const go = (spot: Spot) => {
    if (shrunk === "book") setShrunk("none")
    if (window.matchMedia("(max-width: 700px)").matches) setTocOpen(false)
    setMapOpen(false)
    if (spot.file !== file) {
      if (props.onGo) props.onGo(spot)
      else setFile(spot.file)
      return
    }
    goal.current = spot.olId
    if (spot.olId) toFrame({ type: "goto", olId: spot.olId })
  }
  const columns = props.aside ? (minimized ? `${lead} 0px 0px minmax(0, 1fr)` : sideMin ? `${lead} minmax(0, 1fr) 0px 44px` : `${lead} minmax(0, ${1 - asideShare}fr) 12px minmax(0, ${asideShare}fr)`) : `${lead} minmax(0, 1fr)`
  return (
    <div className={props.aside ? "book with-aside" : showToc ? "book with-toc" : "book"} ref={split} style={{ gridTemplateColumns: columns }}>
      {props.compact ? <span /> : showToc && props.outline ? <Contents outline={props.outline} file={file} current={current} frac={frac} onGo={go} onCollapse={() => setTocOpen(false)} /> : (
        <nav className="chapters" aria-label="Chapters">
          {minimized ? <button type="button" className="rail-open" aria-label="Back to the book" title="Book" onClick={() => setShrunk("none")}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v14" /></svg></button> : null}
          {props.outline?.length && !props.aside ? <button type="button" className="rail-open" aria-label="Show contents" title="Contents" onClick={() => setTocOpen(true)}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" /></svg></button> : null}
          {props.chapters.map((entry, index) => (
            <button key={entry.file} type="button" title={entry.title} aria-current={entry.file === file ? "page" : undefined} className={entry.file === file ? "active" : ""} onClick={() => go({ file: entry.file })}><span className="rail-n">{index + 1}</span><span className="rail-title">{entry.title}</span></button>
          ))}
        </nav>
      )}
      <div className={minimized ? "page minimized" : "page"}>
        <div className="crumbs">
          <span className="crumb-path" hidden={mapOpen}>
            {chapter ? <button type="button" className="crumb" onClick={() => go({ file, olId: chapter.sections[0]?.olId })}><span className="crumb-n">{chapter.number}</span>{chapter.title}</button> : <span className="crumb">{props.chapters.find((entry) => entry.file === file)?.title ?? ""}</span>}
          </span>
          {chapter?.sections.length ? (
            <>
              <span className="crumb-sep" aria-hidden="true" hidden={mapOpen}>›</span>
              <ProgressPill
                n={mapOpen ? undefined : (section ?? chapter.sections[0])?.number}
                label={mapOpen ? "Map" : (section ?? chapter.sections[0])?.title ?? chapter.title}
                progress={(Math.max(0, chapter.sections.findIndex((entry) => entry.olId === current)) + frac) / chapter.sections.length}
                rows={chapter.sections.map((entry) => ({ key: entry.olId, n: entry.number, label: entry.title, active: !mapOpen && entry.olId === (section ?? chapter.sections[0])?.olId, run: () => go({ file, olId: entry.olId }) }))}
                tail={props.outline?.length ? { key: "map", label: "Map", active: mapOpen, run: () => setMapOpen(!mapOpen) } : undefined}
              />
            </>
          ) : null}
          <span className="push" />
          {reader.sections ? <StepTrack label="Read aloud" count={reader.sections.length} value={reader.step} fill={reader.fill} playing={reader.playing} onToggle={reader.toggle} onSeek={reader.seek} labels={reader.sections.map((entry) => entry.title)} /> : null}
          {props.reading && props.onReading ? (
            <div className="tool">
              <button type="button" className={readingOpen ? "icon-only reading-button on" : "icon-only reading-button"} aria-label="Reading" title="Reading" aria-expanded={readingOpen} onClick={() => setReadingOpen(!readingOpen)}>Aa</button>
              {readingOpen ? <ReadingPopover reading={props.reading} onChange={props.onReading} onClose={() => setReadingOpen(false)} listening={Boolean(reader.sections)} onListen={props.sound && canReadAloud() && file !== BLOCK_GALLERY_FILE ? () => { setReadingOpen(false); if (reader.sections) reader.close(); else toFrame({ type: "read-text" }) } : undefined} /> : null}
            </div>
          ) : null}
          {props.apps?.length && !props.aside ? props.apps.map((app) => <button key={app.id} type="button" className="page-app" title={app.title} aria-label={app.title} onClick={() => props.onOpenApp?.(app.id)}>{app.glyph}</button>) : null}
          {props.aside && !minimized ? <button type="button" className="icon-only" aria-label="Shrink the book" title="Shrink the book" onClick={() => setShrunk("book")}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4v16M20 12H9M13 8l-4 4 4 4" /></svg></button> : null}
          {props.onToggleAside && !props.aside ? <button type="button" className="aside-toggle" aria-label="Open the canvas beside the page" title="Canvas" onClick={props.onToggleAside}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M14 4v16" /></svg></button> : null}
        </div>
        <div className="page-body">
          {error ? <p className="status">{error}</p> : null}
          {srcDoc ? <iframe ref={frame} title="Chapter" sandbox="allow-scripts" srcDoc={srcDoc} /> : <p className="status">Loading…</p>}
          {mapOpen && props.outline ? <MindMap title={props.courseTitle ?? "Book"} outline={props.outline} file={file} onGo={go} /> : null}
          {selection && frameBox && file !== BLOCK_GALLERY_FILE ? (
            <div className="selection-menu" role="toolbar" aria-label="Transform the selection" style={{ left: Math.max(8, Math.min(selection.rect.x, frameBox.width - 420)), top: selection.rect.bottom + 8 }}>
              {ACTIONS.map((action) => <button key={action.id} type="button" onClick={() => run(action.id, action.label)}>{action.label}</button>)}
              <button type="button" onClick={() => { props.onPinToCanvas(selection.text, file); setSelection(null) }}>Open on canvas</button>
              {props.onMakeApp ? <button type="button" className="make-app" onClick={() => { props.onMakeApp?.(selection.text, selection.olId, file); setSelection(null) }}>Make an app</button> : null}
              <form onSubmit={(event) => { event.preventDefault(); if (question.trim()) run("ask", "Answer", question.trim()) }}>
                <input aria-label="Ask about the selection" placeholder="Ask about this…" value={question} onChange={(event) => setQuestion(event.target.value)} />
              </form>
            </div>
          ) : null}
        </div>
      </div>
      {props.aside ? (
        <div
          hidden={shrunk !== "none"}
          className="splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize"
          tabIndex={0}
          onDoubleClick={() => { setShrunk("none"); setAsideShare(0.5) }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") { setShrunk("none"); setAsideShare(Math.min(0.75, asideShare + 0.05)) }
            if (event.key === "ArrowRight") { setShrunk("none"); setAsideShare(Math.max(0.25, asideShare - 0.05)) }
          }}
          onPointerDown={(event) => {
            if (event.target instanceof Element && event.target.closest("button")) return
            const box = split.current?.getBoundingClientRect()
            if (!box) return
            event.currentTarget.setPointerCapture(event.pointerId)
            setShrunk("none")
            const move = (next: PointerEvent) => setAsideShare(Math.min(0.75, Math.max(0.25, (box.right - next.clientX) / (box.width - 62))))
            const stop = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop) }
            window.addEventListener("pointermove", move)
            window.addEventListener("pointerup", stop)
          }}
        >
        </div>
      ) : null}
      {props.aside && !sideMin ? <aside className="book-aside">{props.aside(() => setShrunk("side"))}</aside> : null}
      {sideMin ? <nav className="aside-dock" role="tablist" aria-label="Beside the page" onClickCapture={() => setShrunk("none")}>{props.asideDock}</nav> : null}
    </div>
  )
}

const WIDTH_LABELS: Record<Reading["width"], string> = { narrow: "Narrow", wide: "Wide", full: "Full" }
const SPACING_LABELS: Record<Reading["spacing"], string> = { compact: "Compact", comfortable: "Regular", airy: "Airy" }

function ReadingPopover(props: { reading: Reading; onChange: (next: Reading) => void; onClose: () => void; listening: boolean; onListen?: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") props.onClose() }
    const onPointer = (event: PointerEvent) => { if (event.target instanceof Node && !box.current?.parentElement?.contains(event.target)) props.onClose() }
    document.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", onPointer)
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onPointer) }
  }, [])
  const set = (patch: Partial<Reading>) => props.onChange({ ...props.reading, ...patch })
  return (
    <div ref={box} className="popover sheet reading-pop">
      <div className="reading-size" role="group" aria-label="Text size">
        <button type="button" aria-label="Smaller" disabled={props.reading.size <= 14} onClick={() => set({ size: props.reading.size - 1 })}><span className="aa small">A</span></button>
        <span className="reading-value">{props.reading.size}</span>
        <button type="button" aria-label="Larger" disabled={props.reading.size >= 28} onClick={() => set({ size: props.reading.size + 1 })}><span className="aa">A</span></button>
      </div>
      <div className="seg on-paper" role="group" aria-label="Line width">
        {WIDTHS.map((width) => <button key={width} type="button" aria-pressed={props.reading.width === width} onClick={() => set({ width })}>{WIDTH_LABELS[width]}</button>)}
      </div>
      <div className="seg on-paper" role="group" aria-label="Spacing">
        {SPACINGS.map((spacing) => <button key={spacing} type="button" aria-pressed={props.reading.spacing === spacing} onClick={() => set({ spacing })}>{SPACING_LABELS[spacing]}</button>)}
      </div>
      {props.onListen ? <button type="button" className={props.listening ? "read-aloud on" : "read-aloud"} aria-pressed={props.listening} onClick={props.onListen}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></svg>{props.listening ? "Stop reading" : "Read aloud"}</button> : null}
    </div>
  )
}
