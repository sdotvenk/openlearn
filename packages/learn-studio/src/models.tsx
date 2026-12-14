import { useEffect, useMemo, useRef, useState } from "react"
import { z } from "zod"
import { apiParsed } from "./api.js"

const modelSchema = z.object({ providerID: z.string(), providerName: z.string(), modelID: z.string(), name: z.string() })
const currentSchema = z.object({ providerID: z.string(), modelID: z.string() }).passthrough().nullable()
const listSchema = z.object({ current: currentSchema, models: z.array(modelSchema), error: z.string().optional() })
const setSchema = z.object({ current: currentSchema })

type Model = z.infer<typeof modelSchema>

function same(model: Model, current: z.infer<typeof currentSchema>): boolean {
  return Boolean(current && current.providerID === model.providerID && current.modelID === model.modelID)
}

export function ModelChip() {
  const [list, setList] = useState<z.infer<typeof listSchema> | null>(null)
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    apiParsed(listSchema, "/models").then(setList, () => setList({ current: null, models: [] }))
  }, [])
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => { if (event.target instanceof Node && !box.current?.contains(event.target)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false) }
    document.addEventListener("pointerdown", close)
    document.addEventListener("keydown", escape)
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape) }
  }, [open])

  const groups = useMemo(() => {
    const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const shown = (list?.models ?? []).filter((model) => words.every((word) => `${model.name} ${model.modelID} ${model.providerName}`.toLowerCase().includes(word)))
    const byProvider = new Map<string, Model[]>()
    for (const model of shown) byProvider.set(model.providerName, [...(byProvider.get(model.providerName) ?? []), model])
    return [...byProvider.entries()]
  }, [list, filter])

  if (!list || (!list.models.length && !list.current)) return null
  const current = list.models.find((model) => same(model, list.current))
  const label = current?.name ?? list.current?.modelID ?? "Choose a model"

  const choose = (model: Model) => {
    setSaving(true)
    setError(null)
    apiParsed(setSchema, "/models/current", { method: "PUT", body: { providerID: model.providerID, modelID: model.modelID } }).then((result) => {
      setList({ ...list, current: result.current })
      setOpen(false)
    }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setSaving(false))
  }

  return (
    <div className="model-chip-wrap" ref={box}>
      <button type="button" className={open ? "model-chip on" : "model-chip"} aria-haspopup="listbox" aria-expanded={open} title="Model" onClick={() => setOpen(!open)} disabled={!list.models.length}>
        <span className="model-chip-name">{label}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open ? (
        <div className="model-menu" role="listbox" aria-label="Model">
          {list.models.length > 8 ? <input className="model-filter" aria-label="Find a model" placeholder="Find a model" value={filter} autoFocus onChange={(event) => setFilter(event.target.value)} /> : null}
          <div className="model-scroll">
            {groups.map(([provider, models]) => (
              <div key={provider} className="model-group">
                <p className="mini-head">{provider}</p>
                {models.map((model) => (
                  <button key={`${model.providerID}/${model.modelID}`} type="button" role="option" aria-selected={same(model, list.current)} className="model-row" disabled={saving} onClick={() => choose(model)}>
                    <span>{model.name}</span>
                    {same(model, list.current) ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg> : null}
                  </button>
                ))}
              </div>
            ))}
            {!groups.length ? <p className="dim model-none">No match</p> : null}
          </div>
          {error ? <p className="error model-error">{error}</p> : null}
        </div>
      ) : null}
    </div>
  )
}
