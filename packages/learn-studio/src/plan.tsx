import { useEffect, useMemo, useState, type DragEvent } from "react"
import { z } from "zod"
import { apiParsed, type StudioState } from "./api.js"
import { buildOutline, dueLabel, type Upcoming } from "./home.js"
import { mapViewSchema, type MapViewData } from "./map.js"
import type { CssVars } from "./theme.js"

const activitySchema = z.object({ summaries: z.array(z.object({ id: z.string(), title: z.string(), kind: z.string(), status: z.string(), due: z.boolean(), nextDue: z.string().optional(), parts: z.number(), partsTried: z.number(), milestone: z.object({ part: z.string(), due: z.string() }).optional() }).passthrough()) }).passthrough()
const deckSchema = z.object({ decks: z.array(z.object({ id: z.string(), title: z.string(), cards: z.number(), due: z.number() })) })

export type Column = "suggested" | "week" | "doing" | "done"
export type Kind = "read" | "practice" | "homework" | "exam" | "flashcards" | "review" | "lecture"
export type Target = { tab: "book" | "practice" | "study" | "home"; file?: string; activity?: string }

export type PlanCard = {
  id: string
  course: string
  courseKey: string
  color: string
  kind: Kind
  title: string
  why: string
  minutes: number
  due?: string
  day?: string
  column: Column
  target?: Target
  parts?: { label: string; color: string }[]
}

const columnSchema = z.enum(["suggested", "week", "doing", "done"])
const kindSchema = z.enum(["read", "practice", "homework", "exam", "flashcards", "review", "lecture"])
const targetSchema = z.object({ tab: z.enum(["book", "practice", "study", "home"]), file: z.string().optional(), activity: z.string().optional() })
const cardSchema = z.object({
  id: z.string(), course: z.string(), courseKey: z.string(), color: z.string(), kind: kindSchema, title: z.string(), why: z.string(), minutes: z.number(),
  due: z.string().optional(), day: z.string().optional(), column: columnSchema, target: targetSchema.optional(),
  parts: z.array(z.object({ label: z.string(), color: z.string() })).optional(),
})
const storedSchema = z.object({ columns: z.record(z.string(), columnSchema), days: z.record(z.string(), z.string()), dismissed: z.array(z.string()), available: z.number() }).partial()
const snapshotSchema = z.object({ course: z.string(), color: z.string(), at: z.string(), cards: z.array(cardSchema), events: z.array(z.object({ title: z.string(), date: z.string(), kind: z.string() })), available: z.number() })
type Stored = { columns: Record<string, Column>; days: Record<string, string>; dismissed: string[]; available: number }
type Snapshot = z.infer<typeof snapshotSchema>
const SUGGESTED: Column = "suggested"

function cardVars(color: string): CssVars {
  return { "--c": color }
}

const KIND_LABEL: Record<Kind, string> = { read: "Read", practice: "Practice", homework: "Homework", exam: "Practice exam", flashcards: "Flashcards", review: "Review notes", lecture: "Lecture" }
const COLUMNS: { id: Column; title: string; hint: string }[] = [
  { id: "suggested", title: "Suggested", hint: "The tutor's picks, ranked by what is due and what is weak." },
  { id: "week", title: "This week", hint: "What you agreed to. The day bars above follow this column." },
  { id: "doing", title: "Doing", hint: "Started, with your place saved." },
  { id: "done", title: "Done", hint: "Results feed mastery and the next suggestions." },
]

const storeKey = (course: string) => `openlearn.plan.${course}`
const snapshotKey = (course: string) => `openlearn.plan.snapshot.${course}`
const SNAPSHOT_PREFIX = "openlearn.plan.snapshot."

function readStored(course: string): Stored {
  try {
    const raw = window.localStorage.getItem(storeKey(course))
    const parsed = raw ? storedSchema.safeParse(JSON.parse(raw)) : null
    if (parsed?.success) return { columns: {}, days: {}, dismissed: [], available: 120, ...parsed.data }
  } catch {
    return { columns: {}, days: {}, dismissed: [], available: 120 }
  }
  return { columns: {}, days: {}, dismissed: [], available: 120 }
}

function iso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

/** The tutor's suggestions, made from what the course already knows: deadlines, the learning map, practice and flashcards. */
export function suggest(input: { courseKey: string; course: string; color: string; upcoming: Upcoming[]; map: MapViewData | null; chapters: StudioState["chapters"]; activities: z.infer<typeof activitySchema>["summaries"]; decks: z.infer<typeof deckSchema>["decks"] }): PlanCard[] {
  const today = iso(new Date())
  const base = { course: input.course, courseKey: input.courseKey, color: input.color, column: SUGGESTED }
  const cards: PlanCard[] = []
  const outline = buildOutline(input.map, input.chapters, input.upcoming, input.course)
  for (const item of input.upcoming) {
    if (item.date < today) continue
    const kind = item.kind.toLowerCase()
    if (/exam|midterm|final|quiz|test/.test(kind)) {
      const prepDay = iso(addDays(new Date(item.date), -1))
      cards.push({ ...base, id: `prep:${item.title}:${item.date}`, kind: "exam", title: `Practice for ${item.title}`, why: `${dueLabel(item)}. A timed practice run shows what to review.`, minutes: /quiz/.test(kind) ? 30 : 60, due: item.date, day: prepDay < today ? today : prepDay, target: { tab: "practice" } })
    } else if (/lecture|class/.test(kind)) {
      cards.push({ ...base, id: `lecture:${item.title}:${item.date}`, kind: "review", title: `Skim notes before ${item.title}`, why: "Ten minutes beforehand makes the lecture easier to follow.", minutes: 15, due: item.date, day: iso(new Date(item.date)), target: { tab: "book" } })
    } else {
      cards.push({ ...base, id: `due:${item.title}:${item.date}`, kind: "homework", title: item.title, why: `${dueLabel(item)}.`, minutes: 90, due: item.date, day: iso(addDays(new Date(item.date), -1)) < today ? today : iso(addDays(new Date(item.date), -1)) })
    }
  }
  const here = outline.rows.filter((row) => row.state === "here" || row.state === "learning").slice(0, 2)
  const next = outline.rows.filter((row) => row.next && row.state === "todo").slice(0, 2)
  for (const row of [...here, ...next]) {
    cards.push({ ...base, id: `read:${row.id}`, kind: "read", title: row.state === "todo" ? `Start ${row.title}` : `Finish ${row.title}`, why: row.due ? `${dueLabel(row.due)} covers it.` : row.state === "todo" ? "Ready next on your map." : "You are partway through.", minutes: 25, due: row.due?.date, day: today, target: row.chapter ? { tab: "book", file: row.chapter } : { tab: "home" } })
  }
  const weak = outline.rows.filter((row) => row.state === "done" && row.level !== undefined && row.level <= 2).slice(0, 2)
  for (const row of weak) cards.push({ ...base, id: `weak:${row.id}`, kind: "practice", title: `Problems on ${row.title}`, why: `A weak spot, at ${row.level} of ${row.target}.`, minutes: 20, day: today, target: { tab: "practice" } })
  for (const activity of input.activities) {
    if (activity.status !== "accepted" || (!activity.due && !activity.milestone)) continue
    cards.push({ ...base, id: `activity:${activity.id}`, kind: activity.kind === "exam" ? "exam" : activity.kind === "project" || activity.kind === "assignment" ? "homework" : "practice", title: activity.title, why: activity.milestone ? `Milestone "${activity.milestone.part}" due ${activity.milestone.due}.` : `Due for review: ${activity.partsTried} of ${activity.parts} parts tried.`, minutes: Math.min(90, 10 + activity.parts * 8), due: activity.milestone?.due ?? activity.nextDue, day: today, target: { tab: "practice", activity: activity.id } })
  }
  for (const deck of input.decks) {
    if (!deck.due) continue
    cards.push({ ...base, id: `cards:${deck.id}:${today}`, kind: "flashcards", title: deck.title, why: `${deck.due} ${deck.due === 1 ? "card" : "cards"} due today.`, minutes: Math.max(5, Math.round(deck.due * 0.8)), day: today, target: { tab: "study" } })
  }
  const seen = new Set<string>()
  return cards.filter((card) => (seen.has(card.id) ? false : (seen.add(card.id), true)))
}

/** Small same-day tasks of one kind across courses become one card, so the board shows sessions, not fragments. */
export function condense(cards: PlanCard[]): PlanCard[] {
  const out: PlanCard[] = []
  const groups = new Map<string, PlanCard[]>()
  for (const card of cards) {
    if (card.kind === "flashcards" && card.column !== "done") {
      const key = `${card.column}:${card.day ?? ""}`
      groups.set(key, [...(groups.get(key) ?? []), card])
    } else out.push(card)
  }
  for (const group of groups.values()) {
    const courses = new Set(group.map((card) => card.courseKey))
    if (group.length < 2 || courses.size < 2) {
      out.push(...group)
      continue
    }
    const [first] = group
    if (!first) continue
    out.unshift({
      ...first,
      id: `merged:${group.map((card) => card.id).join("|")}`,
      course: "All courses",
      courseKey: "*",
      color: "var(--hl)",
      title: `One flashcard session, ${group.length} decks`,
      why: "All due the same day. Doing them together saves switching.",
      minutes: group.reduce((sum, card) => sum + card.minutes, 0),
      parts: group.map((card) => ({ label: `${card.course} · ${card.title}`, color: card.color })),
    })
  }
  return out
}

function readSnapshots(): Snapshot[] {
  const out: Snapshot[] = []
  try {
    for (let index = 0; index < window.localStorage.length; index++) {
      const key = window.localStorage.key(index)
      if (!key?.startsWith(SNAPSHOT_PREFIX)) continue
      const raw = window.localStorage.getItem(key)
      const parsed = raw ? snapshotSchema.safeParse(JSON.parse(raw)) : null
      if (parsed?.success) out.push(parsed.data)
    }
  } catch {
    return out
  }
  return out
}

function CardView(props: { card: PlanCard; showCourse: boolean; onMove: (column: Column) => void; onDismiss: () => void; onOpen?: () => void }) {
  const { card } = props
  const drag = (event: DragEvent) => { event.dataTransfer.setData("text/plain", card.id); event.dataTransfer.effectAllowed = "move" }
  return (
    <article className="plan-card" draggable onDragStart={drag} style={cardVars(card.color)} aria-label={`${KIND_LABEL[card.kind]}: ${card.title}`}>
      <div className="plan-card-top">
        {props.showCourse || card.parts ? <span className="plan-course">{card.course}</span> : null}
        <span className="plan-kind">{KIND_LABEL[card.kind]}</span>
        <span className="plan-mins">{card.minutes} min</span>
      </div>
      <p className="plan-title">{card.title}</p>
      <p className="plan-why">{card.why}</p>
      {card.parts ? <div className="plan-parts">{card.parts.map((part) => <span key={part.label} style={{ background: part.color }}>{part.label}</span>)}</div> : null}
      <div className="plan-actions">
        {card.column === "suggested" ? <><button type="button" className="primary" onClick={() => props.onMove("week")}>Add to this week</button><button type="button" onClick={props.onDismiss}>Not now</button></> : null}
        {card.column === "week" ? <><button type="button" className="primary" onClick={() => { props.onMove("doing"); props.onOpen?.() }}>Start</button><button type="button" onClick={() => props.onMove("suggested")}>Later</button></> : null}
        {card.column === "doing" ? <>{props.onOpen ? <button type="button" onClick={props.onOpen}>Open</button> : null}<button type="button" className="primary" onClick={() => props.onMove("done")}>Done</button></> : null}
        {card.column === "done" ? <button type="button" onClick={() => props.onMove("week")}>Undo</button> : null}
      </div>
    </article>
  )
}

export function PlanView(props: { courseKey: string; course: string; color: string; state: StudioState; onOpen: (target: Target) => void }) {
  const [scope, setScope] = useState<"one" | "all">("one")
  const [stored, setStored] = useState<Stored>(() => readStored(props.courseKey))
  const [inputs, setInputs] = useState<{ map: MapViewData | null; activities: z.infer<typeof activitySchema>["summaries"]; decks: z.infer<typeof deckSchema>["decks"] } | null>(null)
  const [over, setOver] = useState<Column | null>(null)

  useEffect(() => {
    void Promise.all([
      apiParsed(mapViewSchema, "/map").catch(() => null),
      apiParsed(activitySchema, "/activities").then((result) => result.summaries, () => []),
      apiParsed(deckSchema, "/study").then((result) => result.decks, () => []),
    ]).then(([map, activities, decks]) => setInputs({ map, activities, decks }))
  }, [])

  const mine = useMemo(() => {
    if (!inputs) return []
    return suggest({ courseKey: props.courseKey, course: props.course, color: props.color, upcoming: props.state.state.upcoming, chapters: props.state.chapters, ...inputs })
      .filter((card) => !stored.dismissed.includes(card.id))
      .map((card) => ({ ...card, column: stored.columns[card.id] ?? card.column, day: stored.days[card.id] ?? card.day }))
  }, [inputs, stored, props.state])

  useEffect(() => {
    if (!inputs) return
    const snapshot: Snapshot = { course: props.course, color: props.color, at: new Date().toISOString(), cards: mine, events: props.state.state.upcoming.map((item) => ({ title: item.title, date: item.date, kind: item.kind })), available: stored.available }
    try {
      window.localStorage.setItem(storeKey(props.courseKey), JSON.stringify(stored))
      window.localStorage.setItem(snapshotKey(props.courseKey), JSON.stringify(snapshot))
    } catch {
      return
    }
  }, [mine, stored])

  const others = scope === "all" ? readSnapshots().filter((snapshot) => snapshot.course !== props.course) : []
  const allCards = scope === "all" ? condense([...mine, ...others.flatMap((snapshot) => snapshot.cards)]) : mine
  const events = [
    ...props.state.state.upcoming.map((item) => ({ ...item, course: props.course, color: props.color })),
    ...others.flatMap((snapshot) => snapshot.events.map((event) => ({ ...event, course: snapshot.course, color: snapshot.color }))),
  ]
  const ownKeys = new Set(mine.map((card) => card.id))
  const move = (id: string, column: Column) => {
    const ids = id.startsWith("merged:") ? id.slice(7).split("|") : [id]
    const local = ids.filter((entry) => ownKeys.has(entry))
    if (!local.length) return
    setStored({ ...stored, columns: { ...stored.columns, ...Object.fromEntries(local.map((entry) => [entry, column])) } })
  }
  const dismiss = (id: string) => {
    const ids = id.startsWith("merged:") ? id.slice(7).split("|") : [id]
    setStored({ ...stored, dismissed: [...stored.dismissed, ...ids.filter((entry) => ownKeys.has(entry))] })
  }
  const openFor = (card: PlanCard) => {
    const target = card.target
    return target && card.courseKey === props.courseKey ? () => props.onOpen(target) : undefined
  }
  const drop = (column: Column) => (event: DragEvent) => {
    event.preventDefault()
    setOver(null)
    const id = event.dataTransfer.getData("text/plain")
    if (id) move(id, column)
  }

  const today = new Date()
  const days = Array.from({ length: 7 }, (_, index) => addDays(today, index))
  const planned = allCards.filter((card) => card.column === "week" || card.column === "doing")
  const available = stored.available * (scope === "all" ? Math.max(1, 1 + others.length) : 1)
  const totals = COLUMNS.map((column) => allCards.filter((card) => card.column === column.id).reduce((sum, card) => sum + card.minutes, 0))
  const format = (minutes: number) => (minutes >= 60 ? `${(minutes / 60).toFixed(1).replace(/\.0$/, "")} h` : `${minutes} min`)

  return (
    <div className="plan">
      <div className="plan-head">
        <div className="seg on-paper" role="group" aria-label="Scope">
          <button type="button" aria-pressed={scope === "one"} onClick={() => setScope("one")}>{props.course}</button>
          <button type="button" aria-pressed={scope === "all"} onClick={() => setScope("all")}>All courses{scope === "all" && others.length ? ` (${others.length + 1})` : ""}</button>
        </div>
        <p className="hint">Made from your deadlines, learning map, practice and flashcards. Drag cards between columns.</p>
        <label className="plan-available">Study time per day
          <select value={stored.available} onChange={(event) => setStored({ ...stored, available: Number(event.target.value) })}>
            {[30, 60, 90, 120, 180, 240].map((minutes) => <option key={minutes} value={minutes}>{format(minutes)}</option>)}
          </select>
        </label>
      </div>
      {scope === "all" && !others.length ? <p className="plan-note">Open each of your other courses once and their boards join this one.</p> : null}
      <section className="sheet week" aria-label="Week ahead">
        {days.map((day) => {
          const key = iso(day)
          const load = planned.filter((card) => (card.day ?? key) === key).reduce((sum, card) => sum + card.minutes, 0)
          const ratio = load / Math.max(1, available)
          const dayEvents = events.filter((event) => event.date.slice(0, 10) === key)
          return (
            <div key={key} className="week-day">
              <p className="week-name">{day.toLocaleDateString([], { weekday: "short", day: "numeric" })}</p>
              <div className="week-load" title={`${format(load)} planned of ${format(available)}`}><span style={{ width: `${Math.min(100, ratio * 100)}%`, background: ratio > 1 ? "var(--unit-4)" : ratio > 0.75 ? "var(--unit-1)" : "var(--unit-3)" }} /></div>
              {dayEvents.map((event) => (
                <span key={`${event.course}-${event.title}`} className={/exam|quiz|midterm|final|test/i.test(event.kind) ? "week-event hot" : /lecture|class/i.test(event.kind) ? "week-event" : "week-event due"} style={scope === "all" ? { boxShadow: `inset 3px 0 0 ${event.color}` } : undefined}>{event.title}</span>
              ))}
            </div>
          )
        })}
        <p className="week-note">The bar under each day is planned study against your time. Amber is nearly full and coral is overloaded, so move a card to an earlier day.</p>
      </section>
      <div className="plan-columns">
        {COLUMNS.map((column, index) => {
          const cards = allCards.filter((card) => card.column === column.id)
          return (
            <section key={column.id} className={`plan-col${index === 0 ? " board-col" : ""}${over === column.id ? " over" : ""}`} aria-label={column.title}
              onDragOver={(event) => { event.preventDefault(); setOver(column.id) }} onDragLeave={() => setOver(null)} onDrop={drop(column.id)}>
              <div className="plan-col-head"><h3>{column.title}</h3><span>{format(totals[index] ?? 0)}</span></div>
              <p className="plan-col-hint">{column.hint}</p>
              <div className="plan-cards">
                {cards.length ? cards.map((card) => (
                  <CardView key={card.id} card={card} showCourse={scope === "all"} onMove={(to) => move(card.id, to)} onDismiss={() => dismiss(card.id)} onOpen={openFor(card)} />
                )) : <p className="plan-empty">{index === 0 ? "Nothing to suggest right now." : "Drop a card here."}</p>}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
