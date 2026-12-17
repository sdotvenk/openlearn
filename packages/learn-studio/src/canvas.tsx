import { AppSelectContext, HostedApp, type AppSelection } from "./apps.js"
import type { CanvasPick } from "./chat.js"
import { ArtifactBody } from "./artifacts.js"
import katex from "katex"
import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react"
import { sceneSchema, type CanvasObject, type Scene } from "@openwork/learn-mcp/canvas"
import { SpecView } from "@openwork/learn-mcp/view"
import { api, apiParsed, type Chapter } from "./api.js"
import { z } from "zod"

const editResultSchema = z.object({ scene: sceneSchema, removed: z.unknown().optional() })
const FLOW_BELOW = 560

const STAGE = { width: 2400, height: 1600 }
type Effects = { hidden: Set<string>; highlighted: Set<string>; moved: Map<string, { x: number; y: number }>; faded: Set<string> }
const noEffects = (): Effects => ({ hidden: new Set(), highlighted: new Set(), moved: new Map(), faded: new Set() })

function speak(text: string, enabled: boolean) {
  if (!enabled || !("speechSynthesis" in window)) return
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(text))
}

export function MathBlock({ latex, size }: { latex: string; size: number }) {
  const html = useMemo(() => katex.renderToString(latex, { throwOnError: false, displayMode: true }), [latex])
  return <div className="math" style={{ fontSize: size }} dangerouslySetInnerHTML={{ __html: html }} />
}

function InputObject({ object, scene }: { object: Extract<CanvasObject, { type: "input" }>; scene: string }) {
  const [value, setValue] = useState("")
  const answered = typeof object.data?.answer === "string" ? object.data.answer : null
  const send = (answer: string) => void api(`/canvas/${scene}/events`, { body: { kind: "answer", target: object.id, value: answer } })
  return (
    <form className="input-object" onSubmit={(event) => { event.preventDefault(); if (value.trim()) send(value.trim()) }}>
      <p>{object.prompt}</p>
      {object.answer === "choice" ? (
        <div className="choices">{object.choices.map((choice) => <button key={choice} type="button" className={answered === choice ? "picked" : ""} onClick={() => send(choice)}>{choice}</button>)}</div>
      ) : object.answer === "ink" ? (
        <p className="hint">Answer with the pen on the board.</p>
      ) : (
        <div className="row">
          <input aria-label={object.prompt} inputMode={object.answer === "number" ? "decimal" : "text"} value={value} onChange={(event) => setValue(event.target.value)} />
          <button type="submit" className="primary">Send</button>
        </div>
      )}
      {answered ? <p className="hint">Sent: {answered}</p> : null}
    </form>
  )
}

export function ObjectBody({ object, scene }: { object: CanvasObject; scene: string }) {
  switch (object.type) {
    case "text": return <p className={object.emphasis ? "text emphasis" : "text"} style={{ fontSize: object.size }}>{object.text}</p>
    case "math": return <MathBlock latex={object.latex} size={object.size} />
    case "shape": return <div className={`shape ${object.shape} tone-${object.tone}`}>{object.label}</div>
    case "view": return <div className="view-object"><SpecView spec={object.spec} /></div>
    case "web": return <iframe className="web-object" title={object.id} sandbox="allow-scripts" srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:">${object.html}`} />
    case "input": return <InputObject object={object} scene={scene} />
    case "excerpt": return <blockquote className="excerpt"><p>{object.text}</p><cite>{object.citation}</cite></blockquote>
    case "app": return <div className="app-object"><HostedApp id={object.appId} /></div>
    case "artifact": return <ArtifactBody refId={object.ref} />
    default: return null
  }
}

export const DEFAULT_SIZE: Partial<Record<CanvasObject["type"], { w: number; h?: number }>> = { view: { w: 520 }, web: { w: 480, h: 320 }, input: { w: 360 }, excerpt: { w: 420 }, app: { w: 560, h: 420 }, artifact: { w: 400, h: 260 }, shape: { w: 160, h: 80 }, text: { w: 420 } }

const GHOST_MS = 2400

export function objectLabel(object: CanvasObject, appTitle?: (id: string) => string | undefined): string {
  if (object.name) return object.name
  switch (object.type) {
    case "app": return appTitle?.(object.appId) ?? object.appId
    case "excerpt": return object.citation || "Excerpt"
    case "text": return object.text.slice(0, 40)
    case "math": return "Equation"
    case "artifact": return object.ref.split("/").pop()?.replace(/^(media|deck|file):/, "") ?? "Artifact"
    case "view": return object.spec.kind === "graph" ? "Graph" : object.spec.kind === "diagram" ? "Diagram" : "View"
    case "input": return "Question"
    default: return object.type
  }
}

type Box = { x: number; y: number; w?: number; h?: number }
type Ghost = { id: string; box: Box; until: number }

export function CanvasView(props: { sceneId: string; chapters: Chapter[]; sound: boolean; penDefault: boolean; onAsk?: (pick: CanvasPick, question: string) => void; appTitle?: (id: string) => string | undefined; bare?: boolean; reveal?: string }) {
  const [pick, setPick] = useState<{ id: string; detail?: string } | null>(null)
  const [pickQuestion, setPickQuestion] = useState("")
  const [ghosts, setGhosts] = useState<Ghost[]>([])
  const boxes = useRef(new Map<string, Box>())
  const [scene, setScene] = useState<Scene | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pen, setPen] = useState(props.penDefault)
  const [selected, setSelected] = useState<string[]>([])
  const [question, setQuestion] = useState("")
  const [effects, setEffects] = useState<Effects>(noEffects)
  const [stroke, setStroke] = useState<[number, number][] | null>(null)
  const played = useRef({ timeline: "", caption: "" })
  const [captionShown, setCaptionShown] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(true)
  const [width, setWidth] = useState(0)
  const flowing = Boolean(props.bare && width > 0 && width < FLOW_BELOW)
  const [undo, setUndo] = useState<{ object: CanvasObject; label: string } | null>(null)
  const [drag, setDrag] = useState<{ id: string; startX: number; startY: number; dx: number; dy: number } | null>(null)
  const dragged = useRef(false)

  useEffect(() => {
    let stopped = false
    let revision = -1
    const tick = async () => {
      try {
        const next = sceneSchema.parse(await api(`/canvas/${props.sceneId}`))
        if (!stopped && (next.revision !== revision)) {
          revision = next.revision
          setScene(next)
        }
        setError(null)
      } catch (cause) {
        if (!stopped) setError(cause instanceof Error ? cause.message : String(cause))
      }
      if (!stopped) setTimeout(tick, 900)
    }
    void tick()
    return () => { stopped = true }
  }, [props.sceneId])

  useEffect(() => {
    if (!scene) return
    const now = Date.now()
    const moved: Ghost[] = []
    for (const object of scene.objects) {
      if (object.type === "ink" || object.type === "arrow") continue
      const before = boxes.current.get(object.id)
      const box = { x: object.x, y: object.y, w: object.w, h: object.h }
      if (before && (before.x !== box.x || before.y !== box.y || before.w !== box.w || before.h !== box.h)) moved.push({ id: object.id, box: before, until: now + GHOST_MS })
      boxes.current.set(object.id, box)
    }
    if (!moved.length) return
    setGhosts((current) => [...current.filter((ghost) => ghost.until > now && !moved.some((entry) => entry.id === ghost.id)), ...moved])
    const timer = window.setTimeout(() => setGhosts((current) => current.filter((ghost) => ghost.until > Date.now())), GHOST_MS + 50)
    return () => window.clearTimeout(timer)
  }, [scene?.revision])

  useEffect(() => {
    if (!scene?.caption || scene.caption.id === played.current.caption) return
    played.current.caption = scene.caption.id
    speak(scene.caption.text, props.sound && scene.caption.speak)
    setCaptionShown(true)
    const timer = window.setTimeout(() => setCaptionShown(false), 9000)
    return () => window.clearTimeout(timer)
  }, [scene?.caption?.id])

  useEffect(() => {
    const timeline = scene?.timeline
    if (!timeline || timeline.id === played.current.timeline) return
    played.current.timeline = timeline.id
    const start = noEffects()
    for (const step of timeline.steps) if (step.effect === "appear") start.hidden.add(step.target)
    setEffects(start)
    const timers = timeline.steps.map((step) => window.setTimeout(() => {
      setEffects((current) => {
        const next: Effects = { hidden: new Set(current.hidden), highlighted: new Set(current.highlighted), moved: new Map(current.moved), faded: new Set(current.faded) }
        if (step.effect === "appear") next.hidden.delete(step.target)
        if (step.effect === "highlight") next.highlighted.add(step.target)
        if (step.effect === "fade") next.faded.add(step.target)
        if (step.effect === "move" && step.to) next.moved.set(step.target, step.to)
        return next
      })
      if (step.effect === "highlight") window.setTimeout(() => setEffects((current) => ({ ...current, highlighted: new Set([...current.highlighted].filter((id) => id !== step.target)) })), Math.max(600, step.duration))
      if (step.cue) speak(step.cue, props.sound)
    }, step.at))
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [scene?.timeline?.id])

  useEffect(() => {
    if (!props.reveal || !scene?.objects.some((object) => object.id === props.reveal)) return
    const element = scroller.current?.querySelector(`[data-id="${props.reveal}"]`)
    element?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" })
    setPick({ id: props.reveal })
  }, [props.reveal, scene === null])

  useEffect(() => {
    if (!undo) return
    const timer = window.setTimeout(() => setUndo(null), 7000)
    return () => window.clearTimeout(timer)
  }, [undo])

  useEffect(() => {
    if (!props.bare || !pick) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return
      const target = event.target
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return
      const object = scene?.objects.find((entry) => entry.id === pick.id)
      if (object) { event.preventDefault(); dismiss(object) }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [pick?.id, scene?.revision, props.bare])

  useEffect(() => {
    if (scene?.awaiting?.kind === "strokes") setPen(true)
  }, [scene?.awaiting?.id])

  useEffect(() => {
    const element = scroller.current
    if (!element) return
    const observer = new ResizeObserver(() => { if (element.isConnected && element.clientWidth) setWidth(element.clientWidth) })
    observer.observe(element)
    return () => observer.disconnect()
  }, [scene === null, flowing])
  const contentRight = Math.max(640, ...(scene?.objects ?? []).map((object) => object.x + (object.w ?? DEFAULT_SIZE[object.type]?.w ?? 300) + 40))
  const scale = fit && width ? Math.max(props.bare ? 0.4 : 0.6, Math.min(1.25, width / contentRight)) : 1
  const point = (event: ReactPointerEvent): [number, number] => {
    const box = stage.current?.getBoundingClientRect()
    return [Math.round((event.clientX - (box?.left ?? 0)) / scale), Math.round((event.clientY - (box?.top ?? 0)) / scale)]
  }
  const finishStroke = () => {
    if (!stroke || stroke.length < 2) {
      setStroke(null)
      return
    }
    const points = stroke
    setStroke(null)
    void api(`/canvas/${props.sceneId}/events`, { body: { kind: "strokes", points, ...(scene?.awaiting?.target ? { target: scene.awaiting.target } : {}) } })
  }
  const edit = (body: Record<string, unknown>) => apiParsed(editResultSchema, `/canvas/${props.sceneId}/edit`, { body }).then((result) => { setScene(result.scene); return result }, (cause: unknown) => { setError(cause instanceof Error ? cause.message : String(cause)); return null })
  const dismiss = (object: CanvasObject) => {
    setPick(null)
    setSelected((current) => current.filter((id) => id !== object.id))
    void edit({ kind: "dismiss", id: object.id }).then((result) => { if (result) setUndo({ object, label: objectLabel(object, props.appTitle) }) })
  }
  const restore = () => {
    if (!undo) return
    const object = undo.object
    setUndo(null)
    void edit({ kind: "restore", object })
  }
  const startDrag = (event: ReactPointerEvent, object: CanvasObject) => {
    if (!props.bare || pen || event.button !== 0) return
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return
    dragged.current = false
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ id: object.id, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0 })
  }
  const moveDrag = (event: ReactPointerEvent) => {
    if (!drag) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (Math.abs(dx) + Math.abs(dy) > 4) dragged.current = true
    if (dragged.current) setDrag({ ...drag, dx, dy })
  }
  const endDrag = (object: CanvasObject) => {
    if (!drag) return
    const { dx, dy } = drag
    setDrag(null)
    if (!dragged.current) return
    void edit({ kind: "move", id: object.id, x: Math.max(0, object.x + dx / scale), y: Math.max(0, object.y + dy / scale) })
  }
  const askAboutSelection = () => {
    if (!selected.length) return
    void api(`/canvas/${props.sceneId}/events`, { body: { kind: "selection", ids: selected, question: question.trim() || "Explain these" } }).then(() => {
      setQuestion("")
      setSelected([])
    })
  }
  const keepInBook = (file: string) => {
    const objects = scene?.objects.filter((object) => selected.includes(object.id)) ?? []
    const html = objects.map((object) => {
      if (object.type === "view") return `<ol-${object.spec.kind} data-spec='${JSON.stringify(object.spec).replace(/'/g, "&#39;")}'></ol-${object.spec.kind}>`
      if (object.type === "math") return `<p>\\[${object.latex}\\]</p>`
      if (object.type === "text") return `<p>${object.text.replace(/</g, "&lt;")}</p>`
      if (object.type === "excerpt") return `<blockquote data-cite="${object.citation.replace(/"/g, "")}">${object.text.replace(/</g, "&lt;")}</blockquote>`
      if (object.type === "web") return object.html
      return ""
    }).filter(Boolean).join("\n")
    if (!html) return
    void api(`/book/${encodeURIComponent(file)}/keep`, { body: { afterId: "", html, action: "canvas", localHour: new Date().getHours() } }).then(() => setSelected([]))
  }

  const askPick = (event: FormEvent) => {
    event.preventDefault()
    const object = pick ? scene?.objects.find((entry) => entry.id === pick.id) : undefined
    if (!object || !pickQuestion.trim() || !props.onAsk) return
    props.onAsk({ scene: props.sceneId, id: object.id, label: objectLabel(object, props.appTitle), ...(pick?.detail ? { detail: pick.detail } : {}) }, pickQuestion.trim())
    setPickQuestion("")
    setPick(null)
  }
  const fromApp = (objectId: string) => (selection: AppSelection) => setPick({ id: objectId, detail: selection.label })

  if (error && !scene) return <p className="status">{error}</p>
  if (!scene) return <p className="status">Loading the canvas…</p>
  const ink = scene.objects.filter((object) => object.type === "ink" || object.type === "arrow")
  const toast = undo ? <div className="undo-toast" role="status"><span>Removed {undo.label}</span><button type="button" onClick={restore}>Undo</button></div> : null
  if (flowing) {
    const column = width
    const flow = scene.objects.filter((object) => object.type !== "ink" && object.type !== "arrow" && !effects.hidden.has(object.id)).sort((left, right) => left.y - right.y || left.x - right.x)
    return (
      <div className="canvas bare flow">
        <div className="stage-scroll" ref={scroller}>
          <div className="flow-list">
            {flow.map((object) => {
              const size = DEFAULT_SIZE[object.type]
              const w = object.w ?? size?.w ?? column
              const h = object.h ?? size?.h
              const fixed = object.type === "app" || object.type === "artifact" || object.type === "web" || object.type === "view"
              const height = fixed && h ? Math.round(Math.min(h * (column / w), 520)) : undefined
              const picked = pick?.id === object.id
              return (
                <div key={object.id} className={`flow-item flow-${object.type}${picked ? " selected" : ""}`} data-id={object.id} onClick={(event) => {
                  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement || event.target instanceof HTMLTextAreaElement) return
                  if (props.onAsk) setPick(picked && !pick?.detail ? null : { id: object.id })
                }}>
                  {object.type !== "excerpt" && (object.name || object.type === "app" || object.type === "artifact") ? <span className="object-name">{objectLabel(object, props.appTitle)}</span> : null}
                  {picked ? <button type="button" className="object-dismiss" aria-label={`Remove ${objectLabel(object, props.appTitle)}`} onClick={(event) => { event.stopPropagation(); dismiss(object) }}>×</button> : null}
                  <div className="flow-body" style={height ? { height } : undefined}>
                    {object.type === "app" ? <AppSelectContext.Provider value={fromApp(object.id)}><ObjectBody object={object} scene={props.sceneId} /></AppSelectContext.Provider> : <ObjectBody object={object} scene={props.sceneId} />}
                  </div>
                  {picked && props.onAsk ? (
                    <form className="pick-ask flow-ask" onSubmit={askPick} onClick={(event) => event.stopPropagation()}>
                      <span className="pick-chip">{pick?.detail ?? objectLabel(object, props.appTitle)}</span>
                      <input autoFocus aria-label={`Ask about ${objectLabel(object, props.appTitle)}`} value={pickQuestion} onChange={(event) => setPickQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setPick(null) }} />
                    </form>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
        {toast}
        {scene.caption && captionShown ? <button type="button" className="caption-toast" role="status" aria-live="polite" onClick={() => setCaptionShown(false)}>{scene.caption.text}</button> : null}
      </div>
    )
  }
  return (
    <div className={props.bare ? "canvas bare" : "canvas"}>
      <div className="canvas-tools">
        <strong>{scene.title}</strong>
        <button type="button" className={pen ? "active" : ""} aria-pressed={pen} onClick={() => setPen(!pen)}>Pen</button>
        <button type="button" className="zoom" aria-pressed={fit} onClick={() => setFit(!fit)}>{fit ? `${Math.round(scale * 100)}%` : "Fit"}</button>
        {selected.length ? (
          <>
            <span>{selected.length} selected</span>
            <input aria-label="Ask about the selection" placeholder="Ask…" value={question} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") askAboutSelection() }} />
            <button type="button" onClick={askAboutSelection}>Ask</button>
            {props.chapters.length ? (
              <select aria-label="Keep in book" value="" onChange={(event) => { if (event.target.value) keepInBook(event.target.value) }}>
                <option value="">Keep in book…</option>
                {props.chapters.map((chapter) => <option key={chapter.file} value={chapter.file}>{chapter.title}</option>)}
              </select>
            ) : null}
            <button type="button" onClick={() => setSelected([])}>Clear</button>
          </>
        ) : null}
      </div>
      {scene.awaiting ? <div className="awaiting" role="status">{scene.awaiting.prompt ?? (scene.awaiting.kind === "strokes" ? "Your turn: write on the board." : "Your turn.")}</div> : null}
      <div className="stage-scroll" ref={scroller}>
        <div className="stage-size" style={{ width: STAGE.width * scale, height: STAGE.height * scale }}>
        <div ref={stage} className={pen ? "stage pen" : "stage"} style={{ ...STAGE, transform: `scale(${scale})`, transformOrigin: "0 0" }}
          onPointerDown={(event) => { if (pen) { event.currentTarget.setPointerCapture(event.pointerId); setStroke([point(event)]) } }}
          onPointerMove={(event) => { if (pen && stroke) setStroke([...stroke, point(event)]) }}
          onPointerUp={finishStroke}>
          <svg className="ink-layer" width={STAGE.width} height={STAGE.height} aria-hidden="true">
            <defs><marker id="arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" /></marker></defs>
            {ink.map((object) => object.type === "ink"
              ? <polyline key={object.id} className={object.owner === "student" ? "ink student" : "ink"} points={object.points.map(([x, y]) => `${x + object.x},${y + object.y}`).join(" ")} style={object.color ? { stroke: object.color } : undefined} />
              : object.type === "arrow" ? <g key={object.id}><line className="arrow" x1={object.x} y1={object.y} x2={object.x2} y2={object.y2} markerEnd="url(#arrowhead)" />{object.label ? <text x={(object.x + object.x2) / 2 + 6} y={(object.y + object.y2) / 2 - 6}>{object.label}</text> : null}</g> : null)}
            {stroke ? <polyline className="ink student" points={stroke.map(([x, y]) => `${x},${y}`).join(" ")} /> : null}
          </svg>
          {scene.objects.filter((object) => object.type !== "ink" && object.type !== "arrow").sort((left, right) => left.layer - right.layer).map((object) => {
            const moved = effects.moved.get(object.id)
            const size = DEFAULT_SIZE[object.type]
            const classes = ["object", `object-${object.type}`, selected.includes(object.id) || pick?.id === object.id ? "selected" : "", effects.highlighted.has(object.id) ? "highlight" : "", effects.faded.has(object.id) ? "faded" : "", effects.hidden.has(object.id) ? "hidden" : "", scene.awaiting?.target === object.id ? "awaiting-target" : ""].filter(Boolean).join(" ")
            const shift = drag?.id === object.id ? { x: drag.dx / scale, y: drag.dy / scale } : { x: 0, y: 0 }
            return (
              <div key={object.id} className={drag?.id === object.id && dragged.current ? `${classes} dragging` : classes} data-id={object.id}
                style={{ left: (moved?.x ?? object.x) + shift.x, top: (moved?.y ?? object.y) + shift.y, width: object.w ?? size?.w, height: object.h ?? size?.h }}
                onPointerDown={(event) => startDrag(event, object)}
                onPointerMove={moveDrag}
                onPointerUp={() => endDrag(object)}
                onPointerCancel={() => setDrag(null)}
                onClick={(event) => {
                  if (dragged.current) { dragged.current = false; return }
                  if (pen || event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement || event.target instanceof HTMLTextAreaElement) return
                  if (props.onAsk && !event.shiftKey) { setPick(pick?.id === object.id && !pick.detail ? null : { id: object.id }); return }
                  setSelected((current) => current.includes(object.id) ? current.filter((id) => id !== object.id) : [...current, object.id])
                }}>
                {object.type !== "excerpt" && (object.name || object.type === "app" || object.type === "artifact") ? <span className="object-name">{objectLabel(object, props.appTitle)}</span> : null}
                {props.bare && (pick?.id === object.id || selected.includes(object.id)) ? <button type="button" className="object-dismiss" aria-label={`Remove ${objectLabel(object, props.appTitle)}`} title="Remove" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); dismiss(object) }}>×</button> : null}
                {object.type === "app" ? <AppSelectContext.Provider value={fromApp(object.id)}><ObjectBody object={object} scene={props.sceneId} /></AppSelectContext.Provider> : <ObjectBody object={object} scene={props.sceneId} />}
              </div>
            )
          })}
          {ghosts.map((ghost) => <div key={`ghost-${ghost.id}`} className="object-ghost" aria-hidden="true" style={{ left: ghost.box.x, top: ghost.box.y, width: ghost.box.w ?? 300, height: ghost.box.h ?? 160 }} />)}
          {pick && props.onAsk ? (() => {
            const object = scene.objects.find((entry) => entry.id === pick.id)
            if (!object) return null
            const size = DEFAULT_SIZE[object.type]
            const top = object.y + (object.h ?? size?.h ?? 160) + 12
            return (
              <form className="pick-ask" style={{ left: object.x, top, transform: `scale(${1 / scale})` }} onSubmit={askPick} onClick={(event) => event.stopPropagation()}>
                <span className="pick-chip">{pick.detail ?? objectLabel(object, props.appTitle)}</span>
                <input autoFocus aria-label={`Ask about ${objectLabel(object, props.appTitle)}`} value={pickQuestion} onChange={(event) => setPickQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setPick(null) }} />
              </form>
            )
          })() : null}
        </div>
        </div>
      </div>
      {toast}
      {scene.caption && captionShown ? <button type="button" className="caption-toast" role="status" aria-live="polite" onClick={() => setCaptionShown(false)}>{scene.caption.text}</button> : null}
    </div>
  )
}
