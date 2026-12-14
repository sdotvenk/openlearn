import { useEffect, useState } from "react"
import { z } from "zod"
import { api, apiParsed } from "./api.js"

const statusSchema = z.enum(["todo", "learning", "done", "skip"])
const conceptSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string().optional(),
  mastery: z.string().optional(),
  requires: z.array(z.string()),
  cites: z.array(z.string()),
  bridge: z.boolean(),
  chapter: z.string().optional(),
  status: statusSchema,
}).passthrough()
const unitSchema = z.object({ id: z.string(), title: z.string(), concepts: z.array(conceptSchema) })
const mapSchema = z.object({ version: z.literal(1), title: z.string(), goal: z.string().optional(), sources: z.array(z.string()), units: z.array(unitSchema) }).passthrough()
const viewSchema = z.object({
  map: mapSchema.nullable(),
  concepts: z.array(conceptSchema.extend({ unit: z.string(), ready: z.boolean(), level: z.number().optional(), target: z.number().optional() })),
  next: z.array(z.string()),
})

type LearningMap = z.infer<typeof mapSchema>
type View = z.infer<typeof viewSchema>
type Status = z.infer<typeof statusSchema>

const STATUS_LABELS: Record<Status, string> = { todo: "To do", learning: "Learning", done: "Done", skip: "Skip" }

function slug(text: string, taken: Set<string>): string {
  const base = text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "concept"
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

export function MapView(props: { onOpenChapter: (file: string) => void }) {
  const [view, setView] = useState<View | null>(null)
  const [draft, setDraft] = useState<LearningMap | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState<Record<string, string>>({})

  const load = () => apiParsed(viewSchema, "/map").then((next) => { setView(next); setDraft(null) }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  useEffect(() => { void load() }, [])

  if (error && !view) return <div className="empty"><p className="status">{error}</p></div>
  if (!view) return <p className="status pad">Loading the map…</p>
  if (!view.map) {
    return (
      <div className="empty">
        <h2>No learning map yet</h2>
        <p>A learning map lays out what there is to learn in your material: units, the ideas in each, what comes before what, and what mastering each one means for you. Ask the tutor to draft one from your book or notes, then shape it here: rename, reorder, skip what you already know, or add what is missing.</p>
      </div>
    )
  }

  const map = draft ?? view.map
  const edit = (change: (copy: LearningMap) => void) => {
    const copy: LearningMap = JSON.parse(JSON.stringify(map))
    change(copy)
    setDraft(copy)
  }
  const info = new Map(view.concepts.map((concept) => [concept.id, concept]))
  const titleOf = new Map(map.units.flatMap((unit) => unit.concepts.map((concept) => [concept.id, concept.title] as const)))
  const setStatus = (id: string, status: Status) => {
    if (draft) {
      edit((copy) => { for (const unit of copy.units) for (const concept of unit.concepts) if (concept.id === id) concept.status = status })
      return
    }
    apiParsed(viewSchema, "/map/status", { body: { changes: [{ id, status }] } }).then(setView, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }
  const save = () => {
    if (!draft) return
    setError(null)
    api("/map", { method: "PUT", body: draft }).then((result) => { setView(viewSchema.parse(result)); setDraft(null) }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }
  const counts = { todo: 0, learning: 0, done: 0, skip: 0 }
  for (const unit of map.units) for (const concept of unit.concepts) counts[concept.status] += 1

  return (
    <div className="map">
      <div className="map-head">
        <div>
          <h2>{map.title}</h2>
          {map.goal ? <p className="hint">Goal: {map.goal}</p> : null}
          <p className="hint">{counts.done} done · {counts.learning} learning · {counts.todo} to do{counts.skip ? ` · ${counts.skip} skipped` : ""}{view.next.length && !draft ? ` · Ready next: ${view.next.map((id) => titleOf.get(id) ?? id).join(", ")}` : ""}</p>
        </div>
        {draft ? <div className="map-save"><span className="hint">Unsaved changes</span><button type="button" onClick={() => setDraft(null)}>Discard</button><button type="button" className="primary" onClick={save}>Save map</button></div> : null}
      </div>
      {error ? <p className="voice-error" role="alert">{error}</p> : null}
      <div className="map-units">
        {map.units.map((unit, u) => (
          <section key={unit.id} className="map-unit">
            <h3><input aria-label="Unit title" value={unit.title} onChange={(event) => edit((copy) => { const target = copy.units[u]; if (target) target.title = event.target.value })} /></h3>
            <ol>
              {unit.concepts.map((concept, c) => {
                const known = info.get(concept.id)
                return (
                  <li key={concept.id} className={`map-concept status-${concept.status}${known && !known.ready && concept.status === "todo" ? " blocked" : ""}`}>
                    <div className="map-row">
                      <select aria-label={`Status of ${concept.title}`} value={concept.status} onChange={(event) => setStatus(concept.id, statusSchema.parse(event.target.value))}>
                        {statusSchema.options.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
                      </select>
                      <input className="map-title" aria-label="Concept title" value={concept.title} onChange={(event) => edit((copy) => { const target = copy.units[u]?.concepts[c]; if (target) target.title = event.target.value })} />
                      {concept.bridge ? <span className="chip" title="A prerequisite your material assumes">Bridge</span> : null}
                      {known?.level !== undefined ? <span className="chip" title="Tutor's mastery level">Level {known.level}/{known.target ?? 5}</span> : null}
                      {concept.chapter ? <button type="button" onClick={() => props.onOpenChapter(concept.chapter ?? "")}>Read</button> : null}
                      <span className="map-move">
                        <button type="button" aria-label="Move up" disabled={c === 0} onClick={() => edit((copy) => { const list = copy.units[u]?.concepts; if (list) list.splice(c - 1, 0, ...list.splice(c, 1)) })}>↑</button>
                        <button type="button" aria-label="Move down" disabled={c === unit.concepts.length - 1} onClick={() => edit((copy) => { const list = copy.units[u]?.concepts; if (list) list.splice(c + 1, 0, ...list.splice(c, 1)) })}>↓</button>
                        <button type="button" aria-label={`Remove ${concept.title}`} onClick={() => edit((copy) => {
                          const list = copy.units[u]?.concepts
                          if (!list) return
                          list.splice(c, 1)
                          for (const other of copy.units) for (const item of other.concepts) item.requires = item.requires.filter((need) => need !== concept.id)
                        })}>✕</button>
                      </span>
                    </div>
                    {concept.summary ? <p className="map-summary">{concept.summary}</p> : null}
                    <p className="map-meta">
                      {concept.mastery ? <span>Mastery: {concept.mastery}</span> : null}
                      {concept.requires.length ? <span>After: {concept.requires.map((id) => titleOf.get(id) ?? id).join(", ")}</span> : null}
                      {concept.cites.length ? <span>Source: {concept.cites.join("; ")}</span> : null}
                    </p>
                  </li>
                )
              })}
            </ol>
            <form className="map-add" onSubmit={(event) => {
              event.preventDefault()
              const title = adding[unit.id]?.trim()
              if (!title) return
              edit((copy) => {
                const taken = new Set(copy.units.flatMap((entry) => entry.concepts.map((concept) => concept.id)))
                copy.units[u]?.concepts.push({ id: slug(title, taken), title, requires: [], cites: [], bridge: false, status: "todo" })
              })
              setAdding({ ...adding, [unit.id]: "" })
            }}>
              <input aria-label={`Add a concept to ${unit.title}`} placeholder="Add something to learn…" value={adding[unit.id] ?? ""} onChange={(event) => setAdding({ ...adding, [unit.id]: event.target.value })} />
            </form>
          </section>
        ))}
      </div>
    </div>
  )
}
