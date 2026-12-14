import { useEffect, useMemo, useState } from "react"
import { apiParsed, type Chapter, type StudioState } from "./api.js"
import { mapViewSchema, statusSchema, type MapViewData } from "./map.js"
import { UNIT_COLORS, type CssVars } from "./theme.js"

export type RowState = "done" | "here" | "learning" | "todo" | "skip"

export type OutlineRow = {
  id: string
  n: number
  title: string
  unitIndex: number
  unit: string
  state: RowState
  level?: number
  target: number
  chapter?: string
  summary?: string
  mastery?: string
  requires: string[]
  cites: string[]
  ready: boolean
  bridge: boolean
  next: boolean
  due?: Upcoming
}

export type OutlineUnit = { id: string; title: string; index: number; color: string; rows: OutlineRow[] }
export type Upcoming = StudioState["state"]["upcoming"][number]
export type Outline = { title: string; goal?: string; units: OutlineUnit[]; rows: OutlineRow[]; fromMap: boolean }

const DAY_MS = 86_400_000

export function unitColor(index: number): string {
  return UNIT_COLORS[index % UNIT_COLORS.length] ?? "#4D8BFF"
}

export function dueLabel(item: Upcoming, now = new Date()): string {
  const date = new Date(item.date)
  if (Number.isNaN(date.getTime())) return item.title
  const days = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / DAY_MS)
  const when = days === 0 ? "today" : days === 1 ? "tomorrow" : days > 1 && days < 7 ? date.toLocaleDateString([], { weekday: "short" }) : date.toLocaleDateString([], { month: "short", day: "numeric" })
  const kind = item.kind.toLowerCase()
  const noun = /exam|midterm|final/.test(kind) ? "Exam" : /quiz/.test(kind) ? "Quiz" : /lecture|class/.test(kind) ? "Lecture" : "Due"
  return `${noun} ${when}`
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 3)
}

function matchUpcoming(row: { title: string; chapter?: string }, upcoming: Upcoming[]): Upcoming | undefined {
  const own = new Set([...words(row.title), ...(row.chapter ? words(row.chapter.replace(/\.[a-z]+$/, "")) : [])])
  const now = Date.now()
  return upcoming
    .filter((item) => new Date(item.date).getTime() >= now - DAY_MS)
    .sort((a, b) => a.date.localeCompare(b.date))
    .find((item) => {
      const theirs = words(`${item.title} ${typeof item.covers === "string" ? item.covers : Array.isArray(item.covers) ? item.covers.join(" ") : ""}`)
      return theirs.filter((word) => own.has(word)).length >= Math.min(2, own.size)
    })
}

export function buildOutline(view: MapViewData | null, chapters: Chapter[], upcoming: Upcoming[], courseTitle: string): Outline {
  if (view?.map) {
    const info = new Map(view.concepts.map((concept) => [concept.id, concept]))
    const next = new Set(view.next)
    const titleOf = new Map(view.map.units.flatMap((unit) => unit.concepts.map((concept) => [concept.id, concept.title] as const)))
    let n = 0
    let here = false
    const units = view.map.units.map((unit, index): OutlineUnit => ({
      id: unit.id,
      title: unit.title,
      index,
      color: unitColor(index),
      rows: unit.concepts.map((concept): OutlineRow => {
        n += 1
        const known = info.get(concept.id)
        let state: RowState = concept.status === "done" ? "done" : concept.status === "skip" ? "skip" : concept.status === "learning" ? "learning" : "todo"
        if (!here && (state === "learning" || (state === "todo" && next.has(concept.id) && !view.concepts.some((entry) => entry.status === "learning")))) {
          state = "here"
          here = true
        }
        const row: OutlineRow = {
          id: concept.id,
          n,
          title: concept.title,
          unitIndex: index,
          unit: unit.title,
          state,
          level: known?.level,
          target: known?.target ?? 5,
          chapter: concept.chapter,
          summary: concept.summary,
          mastery: concept.mastery,
          requires: concept.requires.map((id) => titleOf.get(id) ?? id),
          cites: concept.cites,
          ready: known?.ready ?? true,
          bridge: concept.bridge,
          next: next.has(concept.id),
        }
        row.due = matchUpcoming(row, upcoming)
        return row
      }),
    }))
    return { title: view.map.title, goal: view.map.goal, units, rows: units.flatMap((unit) => unit.rows), fromMap: true }
  }
  const rows = chapters.map((chapter, index): OutlineRow => ({
    id: chapter.file,
    n: index + 1,
    title: chapter.title,
    unitIndex: 0,
    unit: "Chapters",
    state: index === 0 ? "here" : "todo",
    target: 5,
    chapter: chapter.file,
    requires: [],
    cites: [],
    ready: true,
    bridge: false,
    next: index === 0,
    due: matchUpcoming({ title: chapter.title, chapter: chapter.file }, upcoming),
  }))
  return { title: courseTitle, units: rows.length ? [{ id: "chapters", title: "Chapters", index: 0, color: unitColor(0), rows }] : [], rows, fromMap: false }
}

type Chip = { label: string; tone: "hl" | "weak" | "soft" | "next" }

function chipFor(row: OutlineRow): Chip | null {
  if (row.due && row.state !== "done") return { label: dueLabel(row.due), tone: "hl" }
  if (row.state === "done" && row.level !== undefined && row.level <= Math.max(1, Math.floor(row.target * 0.4))) return { label: "Weak spot", tone: "weak" }
  if (row.next && row.state !== "here") return { label: "Ready next", tone: "next" }
  if (row.bridge) return { label: "Bridge", tone: "soft" }
  if (!row.ready && row.state === "todo") return { label: "Needs earlier work", tone: "soft" }
  return null
}

function stateLabel(row: OutlineRow): string {
  switch (row.state) {
    case "done": return row.level !== undefined ? `Done · mastery ${row.level} of ${row.target}` : "Done"
    case "here": return "You are here"
    case "learning": return "Learning"
    case "skip": return "Skipped"
    default: return row.ready ? "Not started" : `Not started · after ${row.requires.join(", ")}`
  }
}

function Row(props: { row: OutlineRow; selected: boolean; onSelect: () => void; onOpen: () => void; showUnit?: boolean }) {
  const { row } = props
  const chip = chipFor(row)
  const color = unitColor(row.unitIndex)
  const fill = row.level !== undefined ? Math.min(1, row.level / Math.max(1, row.target)) : row.state === "done" ? 1 : 0
  const weak = row.state === "done" && chip?.tone === "weak"
  return (
    <div className={`ol-row state-${row.state}${props.selected ? " selected" : ""}`} style={unitVars(color)}>
      {props.showUnit ? <span className="ol-row-unit" style={{ color }}>{row.unit}</span> : null}
      <button
        type="button"
        className="ol-row-main"
        aria-pressed={props.selected}
        aria-label={`${row.n}, ${row.title}, ${stateLabel(row)}`}
        onClick={props.onSelect}
        onDoubleClick={props.onOpen}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); props.onOpen() } }}
      >
        <span className="ol-dot" aria-hidden="true" />
        <span className="ol-num">{row.n}</span>
        <span className="ol-title">{row.title}</span>
      </button>
      {chip ? <span className={`ol-chip tone-${chip.tone}`}>{chip.label}</span> : null}
      <span className="ol-bar" aria-hidden="true">
        <span className="ol-bar-fill" style={{ width: `${fill * 100}%`, background: weak ? "var(--unit-4)" : color }} />
        <span className="ol-bar-target" style={{ left: `${Math.min(100, (4 / 5) * 100)}%` }} />
      </span>
      <span className="ol-level">{row.level !== undefined ? `${row.level}/${row.target}` : "–"}</span>
    </div>
  )
}

const ROW_H = 36

function unitVars(color: string): CssVars {
  return { "--u": color }
}

function UnitBlock(props: { unit: OutlineUnit; folded: boolean; onToggle: () => void; selected: string | null; onSelect: (row: OutlineRow) => void; onOpen: (row: OutlineRow) => void }) {
  const { unit } = props
  const done = unit.rows.filter((row) => row.state === "done").length
  const active = unit.rows.some((row) => row.state === "done" || row.state === "here" || row.state === "learning")
  const count = props.folded ? 1 : unit.rows.length
  const height = count * ROW_H
  const levels = unit.rows.filter((row) => row.level !== undefined)
  const average = levels.length ? (levels.reduce((sum, row) => sum + (row.level ?? 0), 0) / levels.length).toFixed(1) : null
  return (
    <div className="ol-unit" style={unitVars(unit.color)}>
      <span className="ol-unit-tick" aria-hidden="true" style={{ top: height / 2 - 1 }} />
      <div className="ol-unit-pill-col">
        <button type="button" className={active ? "ol-unit-pill filled" : "ol-unit-pill"} aria-expanded={!props.folded} onClick={props.onToggle}>
          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" style={{ transform: props.folded ? "none" : "rotate(90deg)" }}><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>{unit.title}</span>
        </button>
      </div>
      <svg className="ol-branches" width="44" height={height} viewBox={`0 0 44 ${height}`} aria-hidden="true">
        {Array.from({ length: count }, (_, index) => {
          const y = ROW_H / 2 + index * ROW_H
          return <path key={index} d={`M0 ${height / 2} C 22 ${height / 2}, 22 ${y}, 44 ${y}`} fill="none" stroke={unit.color} strokeWidth="2" opacity={props.folded ? 0.5 : 0.85} />
        })}
      </svg>
      <div className="ol-rows">
        {props.folded ? (
          <button type="button" className="ol-folded" onClick={props.onToggle}>
            <span className="ol-minis" aria-hidden="true">{unit.rows.map((row) => <span key={row.id} className={row.state === "done" ? "on" : ""} />)}</span>
            {unit.rows.length} {unit.rows.length === 1 ? "item" : "items"} · {done === unit.rows.length ? "all done" : `${done} done`}{average ? ` · average ${average}` : ""}
          </button>
        ) : unit.rows.map((row) => <Row key={row.id} row={row} selected={props.selected === row.id} onSelect={() => props.onSelect(row)} onOpen={() => props.onOpen(row)} />)}
      </div>
    </div>
  )
}

export function HomeView(props: {
  state: StudioState
  courseTitle: string
  onOpenChapter: (file: string) => void
  onPractice: () => void
  onEditMap: () => void
  onPlan: () => void
}) {
  const [view, setView] = useState<MapViewData | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [folds, setFolds] = useState<Record<string, boolean>>({})
  const [order, setOrder] = useState<"course" | "weak">("course")
  const [error, setError] = useState<string | null>(null)

  const load = () => apiParsed(mapViewSchema, "/map").then((next) => { setView(next); setLoaded(true) }, () => setLoaded(true))
  useEffect(() => { void load() }, [])

  const outline = useMemo(() => buildOutline(view, props.state.chapters, props.state.state.upcoming, props.courseTitle), [view, props.state])
  const big = outline.rows.length > 30
  const isFolded = (unit: OutlineUnit) => folds[unit.id] ?? (big && unit.rows.every((row) => row.state === "done" || row.state === "skip"))
  const here = outline.rows.find((row) => row.state === "here") ?? outline.rows.find((row) => row.state === "learning") ?? outline.rows[0]
  const current = outline.rows.find((row) => row.id === selected) ?? here
  const done = outline.rows.filter((row) => row.state === "done").length
  const anyOpen = outline.units.some((unit) => !isFolded(unit))

  const spineUnits = outline.units.filter((unit) => unit.rows.some((row) => row.state !== "todo"))
  let spine = 0
  for (const unit of outline.units) {
    const height = (isFolded(unit) ? 1 : unit.rows.length) * ROW_H
    if (spineUnits.at(-1) === unit) { spine += height / 2; break }
    spine += height + 12
  }

  const setStatus = (id: string, status: "todo" | "learning" | "done" | "skip") => {
    setError(null)
    apiParsed(mapViewSchema, "/map/status", { body: { changes: [{ id, status }] } }).then(setView, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }
  const open = (row: OutlineRow) => { if (row.chapter) props.onOpenChapter(row.chapter) }
  const weakFirst = outline.rows
    .filter((row) => row.state === "done" || row.state === "here" || row.state === "learning")
    .sort((a, b) => (a.level ?? (a.state === "done" ? 3 : 1)) - (b.level ?? (b.state === "done" ? 3 : 1)) || a.n - b.n)
  const noticed = props.state.state.learner.preferences.filter((entry) => entry.source === "learned")
  const coming = [...props.state.state.upcoming].filter((item) => new Date(item.date).getTime() >= Date.now() - DAY_MS).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4)

  if (!loaded) return <p className="status pad">Loading your course…</p>
  if (!outline.rows.length) {
    return (
      <div className="home-empty">
        <h2>Nothing to map yet</h2>
        <p>Add your syllabus or a book in Sources, or ask the tutor to build a learning map. Your chapters will grow here as a tree you can read.</p>
      </div>
    )
  }
  const color = current ? unitColor(current.unitIndex) : unitColor(0)
  return (
    <div className="home">
      <section className="board-panel outline" aria-label="Course outline">
        <div className="outline-head">
          <div>
            <h2>{outline.title} · {done} of {outline.rows.length} done</h2>
            <p>{big ? "Finished units fold away on their own at this size. Click any unit to open it." : "Click a row to see it on the right. Double-click to open it. Click a unit to fold it."}</p>
          </div>
          <div className="outline-tools">
            <div className="seg" role="group" aria-label="Order">
              <button type="button" aria-pressed={order === "course"} onClick={() => setOrder("course")}>Course order</button>
              <button type="button" aria-pressed={order === "weak"} onClick={() => setOrder("weak")}>Needs work</button>
            </div>
            {order === "course" ? <button type="button" className="ghost" onClick={() => setFolds(Object.fromEntries(outline.units.map((unit) => [unit.id, anyOpen])))}>{anyOpen ? "Fold all" : "Unfold all"}</button> : null}
          </div>
        </div>
        {order === "course" ? (
          <div className="ol-tree">
            <span className="ol-spine" aria-hidden="true" />
            <span className="ol-spine done" aria-hidden="true" style={{ height: spine }} />
            {outline.units.map((unit) => (
              <UnitBlock key={unit.id} unit={unit} folded={isFolded(unit)} onToggle={() => setFolds({ ...folds, [unit.id]: !isFolded(unit) })} selected={current?.id ?? null} onSelect={(row) => setSelected(row.id)} onOpen={open} />
            ))}
          </div>
        ) : (
          <div className="ol-flat">
            <p className="hint-on-board">Started work, weakest first. The same rows without branches, so the order is the point.</p>
            {weakFirst.length ? weakFirst.map((row) => <Row key={row.id} row={row} showUnit selected={current?.id === row.id} onSelect={() => setSelected(row.id)} onOpen={() => open(row)} />) : <p className="hint-on-board">Nothing started yet.</p>}
          </div>
        )}
      </section>

      <aside className="home-side">
        {current ? (
          <section className="sheet chapter-panel" aria-label="Selected">
            <div className="chapter-panel-head" style={{ background: color }}>
              <p className="kicker">{current.unit.toUpperCase()} · {current.n}</p>
              <h3>{current.title}</h3>
              <p className="state">{stateLabel(current)}</p>
            </div>
            <div className="chapter-panel-body">
              {current.summary ? <p className="summary">{current.summary}</p> : null}
              {current.level !== undefined ? (
                <div className="mastery">
                  <div className="mastery-row"><span>Mastery</span><span>{current.level}/{current.target}</span></div>
                  <div className="bar"><div className={current.level >= current.target ? "bar-fill done" : "bar-fill"} style={{ width: `${(current.level / current.target) * 100}%` }} /><div className="bar-target" style={{ left: "80%" }} /></div>
                  {current.mastery ? <p className="hint">Target: {current.mastery}</p> : null}
                </div>
              ) : current.mastery ? <p className="hint">Mastery means: {current.mastery}</p> : null}
              <div className="actions">
                {current.chapter ? <button type="button" className="action primary" onClick={() => open(current)}>{current.state === "done" ? "Reread" : current.state === "here" || current.state === "learning" ? "Continue reading" : "Preview"}<span>Book</span></button> : null}
                <button type="button" className="action" onClick={props.onPractice}>{current.state === "done" && chipFor(current)?.tone === "weak" ? "Fix the weak spot" : "Practice this"}<span>Practice</span></button>
                {current.due ? <button type="button" className="action" onClick={props.onPlan}>{current.due.title}<span>{dueLabel(current.due)}</span></button> : null}
              </div>
              {outline.fromMap ? (
                <label className="status-pick">Status
                  <select value={current.state === "here" ? (view?.concepts.find((entry) => entry.id === current.id)?.status ?? "todo") : current.state === "learning" ? "learning" : current.state} onChange={(event) => { const next = statusSchema.safeParse(event.target.value); if (next.success) setStatus(current.id, next.data) }}>
                    <option value="todo">To do</option>
                    <option value="learning">Learning</option>
                    <option value="done">Done</option>
                    <option value="skip">Skip</option>
                  </select>
                </label>
              ) : null}
              {error ? <p className="voice-error" role="alert">{error}</p> : null}
              {current.requires.length ? <p className="hint">Builds on: {current.requires.join(", ")}</p> : null}
              {current.cites.length ? (
                <>
                  <p className="mini-head">Sources for this</p>
                  <div className="cite-chips">{current.cites.slice(0, 6).map((cite) => <span key={cite} className="cite-chip">{cite}</span>)}</div>
                </>
              ) : null}
              {outline.fromMap ? <button type="button" className="link-button" onClick={props.onEditMap}>Edit the learning map</button> : null}
            </div>
          </section>
        ) : null}
        {coming.length ? (
          <section className="sheet small">
            <p className="mini-head">Coming up</p>
            <ul className="coming">
              {coming.map((item) => <li key={`${item.title}-${item.date}`}><span className="coming-when">{dueLabel(item)}</span><span>{item.title}</span></li>)}
            </ul>
            <button type="button" className="link-button" onClick={props.onPlan}>Plan the week</button>
          </section>
        ) : null}
        {noticed.length ? (
          <section className="sheet small noticed-card">
            <p className="mini-head">What I've noticed</p>
            <p className="read">{noticed[0]?.statement}</p>
          </section>
        ) : null}
      </aside>
    </div>
  )
}
