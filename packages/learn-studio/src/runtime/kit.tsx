import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react"
import { createRoot } from "react-dom/client"
import { evaluate, parseExpression, type Expression } from "@openwork/learn-mcp/expression"
import { fitRange, niceTicks, sampleFunction, type Point } from "@openwork/learn-mcp/layout"
import { z } from "zod"
import { readMarkup } from "./markup.js"


export type KitValue = number | string | boolean
type Store = { values: Map<string, KitValue>; listeners: Set<() => void>; version: number }

declare global {
  interface Window {
    __olKitState?: Record<string, KitValue>
    olState?: KitState
  }
}

const store: Store = { values: new Map(), listeners: new Set(), version: 0 }
for (const [name, value] of Object.entries(typeof window === "undefined" ? {} : window.__olKitState ?? {})) {
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") store.values.set(name, value)
}

function notify() {
  store.version += 1
  for (const listener of store.listeners) listener()
}

export type KitState = {
  get: (name: string) => KitValue | undefined
  set: (name: string, value: KitValue) => void
  all: () => Record<string, KitValue>
  watch: (listener: (values: Record<string, KitValue>) => void) => () => void
}

export const kitState: KitState = {
  get: (name) => store.values.get(name),
  set: (name, value) => {
    if (store.values.get(name) === value) return
    store.values.set(name, value)
    notify()
  },
  all: () => Object.fromEntries(store.values),
  watch: (listener) => {
    const wrapped = () => listener(kitState.all())
    store.listeners.add(wrapped)
    return () => store.listeners.delete(wrapped)
  },
}

function seed(name: string, value: KitValue) {
  if (!store.values.has(name)) store.values.set(name, value)
}

function useKit(): number {
  return useSyncExternalStore((listener) => {
    store.listeners.add(listener)
    return () => store.listeners.delete(listener)
  }, () => store.version)
}

function scope(): Record<string, number> {
  const numbers: Record<string, number> = {}
  for (const [name, value] of store.values) {
    if (typeof value === "number") numbers[name] = value
    else if (typeof value === "boolean") numbers[name] = value ? 1 : 0
  }
  return numbers
}

const compiled = new Map<string, Expression | Error>()
function compute(source: string): number {
  let expression = compiled.get(source)
  if (!expression) {
    try {
      expression = parseExpression(source)
    } catch (cause) {
      expression = cause instanceof Error ? cause : new Error(String(cause))
    }
    compiled.set(source, expression)
  }
  if (expression instanceof Error) return Number.NaN
  try {
    return evaluate(expression, scope())
  } catch {
    return Number.NaN
  }
}

function format(value: number, digits?: number): string {
  if (!Number.isFinite(value)) return "–"
  if (digits !== undefined) return value.toFixed(digits)
  if (value === 0) return "0"
  const rounded = Number(value.toPrecision(4))
  return Math.abs(rounded) >= 1e6 || Math.abs(rounded) < 1e-3 ? rounded.toExponential(2) : String(rounded)
}

const number = (value: string | null, fallback: number) => {
  const parsed = value === null || value.trim() === "" ? Number.NaN : Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function decimals(step: number): number {
  const text = String(step)
  return text.includes(".") ? text.split(".")[1]?.length ?? 0 : 0
}

function Slider(props: { name: string; label: string; min: number; max: number; step: number; unit?: string }) {
  useKit()
  const value = Number(kitState.get(props.name) ?? props.min)
  return (
    <label className="ol-control ol-slider-row">
      <span className="ol-control-label" title={props.label}>{props.label}</span>
      <input type="range" min={props.min} max={props.max} step={props.step} value={value} data-ol-target={props.name} onChange={(event) => kitState.set(props.name, Number(event.target.value))} />
      <output>{value.toFixed(decimals(props.step))}{props.unit ? ` ${props.unit}` : ""}</output>
    </label>
  )
}

function NumberInput(props: { name: string; label: string; min?: number; max?: number; step?: number; unit?: string }) {
  useKit()
  const value = kitState.get(props.name)
  return (
    <label className="ol-control">
      <span className="ol-control-label" title={props.label}>{props.label}</span>
      <input type="number" min={props.min} max={props.max} step={props.step ?? "any"} value={typeof value === "number" ? value : ""} data-ol-target={props.name} onChange={(event) => { if (event.target.value !== "") kitState.set(props.name, Number(event.target.value)) }} />
      {props.unit ? <span className="ol-control-unit">{props.unit}</span> : null}
    </label>
  )
}

function Toggle(props: { name: string; label: string }) {
  useKit()
  const on = Boolean(kitState.get(props.name))
  return (
    <label className="ol-control ol-toggle-row">
      <input type="checkbox" role="switch" checked={on} data-ol-target={props.name} onChange={(event) => kitState.set(props.name, event.target.checked)} />
      <span className="ol-control-label" title={props.label}>{props.label}</span>
    </label>
  )
}

function Select(props: { name: string; label: string; options: string[] }) {
  useKit()
  const value = String(kitState.get(props.name) ?? props.options[0] ?? "")
  if (props.options.length > 4) {
    return (
      <label className="ol-control">
        <span className="ol-control-label" title={props.label}>{props.label}</span>
        <select value={value} data-ol-target={props.name} onChange={(event) => kitState.set(props.name, event.target.value)}>
          {props.options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>
    )
  }
  return (
    <div className="ol-control" role="radiogroup" aria-label={props.label}>
      <span className="ol-control-label" title={props.label}>{props.label}</span>
      <div className="ol-segments" data-ol-target={props.name}>
        {props.options.map((option) => <button key={option} type="button" role="radio" aria-checked={option === value} className={option === value ? "on" : undefined} onClick={() => kitState.set(props.name, option)}>{option}</button>)}
      </div>
    </div>
  )
}

function Value(props: { expr: string; digits?: number; unit?: string }) {
  useKit()
  const direct = kitState.get(props.expr.trim())
  const text = typeof direct === "string" ? direct : format(compute(props.expr), props.digits)
  return <>{text}{props.unit ? ` ${props.unit}` : ""}</>
}

const LEFT = 44
const RIGHT = 14
const TOP = 10
const BOTTOM = 34
const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)"]

const plotSchema = z.object({
  title: z.string().optional(),
  domain: z.unknown().optional(),
  range: z.unknown().optional(),
  xLabel: z.string().optional(),
  yLabel: z.string().optional(),
  functions: z.array(z.object({ expr: z.string().optional(), label: z.string().optional() })).default([]),
  points: z.array(z.object({ x: z.string().optional(), y: z.string().optional(), label: z.string().optional() })).default([]),
})
type PlotSpec = z.infer<typeof plotSchema>

const pair = (value: unknown): [number, number] | undefined => (Array.isArray(value) && value.length === 2 && typeof value[0] === "number" && typeof value[1] === "number" && value[0] < value[1] ? [value[0], value[1]] : undefined)

function useWidth(): [RefObject<HTMLElement | null>, number] {
  const ref = useRef<HTMLElement | null>(null)
  const [width, setWidth] = useState(560)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => { if (entry && entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width)) })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

function Plot({ spec }: { spec: PlotSpec }) {
  useKit()
  const [box, WIDTH] = useWidth()
  const HEIGHT = Math.round(Math.min(380, Math.max(200, WIDTH * 0.58)))
  const values = scope()
  const domain = pair(spec.domain) ?? [-5, 5]
  const functions = spec.functions.filter((fn) => fn.expr)
  const curves = functions.map((fn) => {
    try {
      return sampleFunction(fn.expr ?? "", values, domain, 320)
    } catch {
      return []
    }
  })
  const points = spec.points.map((point) => ({ x: compute(point.x ?? "0"), y: compute(point.y ?? "0"), label: point.label }))
  const [xLow, xHigh] = domain
  const [yLow, yHigh] = pair(spec.range) ?? fitRange([...curves.flatMap((segments) => segments.flatMap((segment) => segment.map(([, y]) => y))), ...points.map((point) => point.y)])
  const sx = (x: number) => LEFT + ((x - xLow) / (xHigh - xLow)) * (WIDTH - LEFT - RIGHT)
  const sy = (y: number) => TOP + (1 - (y - yLow) / (yHigh - yLow)) * (HEIGHT - TOP - BOTTOM)
  const clampY = (y: number) => Math.min(HEIGHT + 200, Math.max(-200, sy(y)))
  const path = (segment: Point[]) => segment.map(([x, y], index) => `${index ? "L" : "M"}${sx(x).toFixed(1)} ${clampY(y).toFixed(1)}`).join("")
  const legend = functions.length > 1 ? functions.map((fn, index) => ({ label: fn.label ?? `y = ${fn.expr}`, colour: SERIES[index % SERIES.length] })) : []
  return (
    <figure className="ol-plot-figure" ref={(element) => { box.current = element }}>
      {spec.title ? <h1>{spec.title}</h1> : null}
      {legend.length ? <div className="legend">{legend.map((item) => <span key={item.label}><i className="swatch" style={{ background: item.colour }} />{item.label}</span>)}</div> : null}
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} role="img" aria-label={spec.title ?? functions.map((fn) => fn.expr).join(", ")}>
        {niceTicks(xLow, xHigh, Math.max(3, Math.round(WIDTH / 90))).map((tick) => <g key={`x${tick}`}><line x1={sx(tick)} x2={sx(tick)} y1={TOP} y2={HEIGHT - BOTTOM} stroke="var(--grid)" /><text className="tick" x={sx(tick)} y={HEIGHT - BOTTOM + 16} textAnchor="middle">{format(tick)}</text></g>)}
        {niceTicks(yLow, yHigh, 6).map((tick) => <g key={`y${tick}`}><line x1={LEFT} x2={WIDTH - RIGHT} y1={sy(tick)} y2={sy(tick)} stroke="var(--grid)" /><text className="tick" x={LEFT - 6} y={sy(tick) + 4} textAnchor="end">{format(tick)}</text></g>)}
        {yLow < 0 && yHigh > 0 ? <line x1={LEFT} x2={WIDTH - RIGHT} y1={sy(0)} y2={sy(0)} stroke="var(--muted)" /> : null}
        {xLow < 0 && xHigh > 0 ? <line x1={sx(0)} x2={sx(0)} y1={TOP} y2={HEIGHT - BOTTOM} stroke="var(--muted)" /> : null}
        {spec.xLabel ? <text className="axis-label" x={(LEFT + WIDTH - RIGHT) / 2} y={HEIGHT - 4} textAnchor="middle">{spec.xLabel}</text> : null}
        {spec.yLabel ? <text className="axis-label" x={10} y={(TOP + HEIGHT - BOTTOM) / 2} textAnchor="middle" transform={`rotate(-90 10 ${(TOP + HEIGHT - BOTTOM) / 2})`}>{spec.yLabel}</text> : null}
        <svg x={LEFT} y={TOP} width={WIDTH - LEFT - RIGHT} height={HEIGHT - TOP - BOTTOM} viewBox={`${LEFT} ${TOP} ${WIDTH - LEFT - RIGHT} ${HEIGHT - TOP - BOTTOM}`} overflow="hidden">
          {curves.map((segments, index) => <path key={`f${index}`} d={segments.map(path).join("")} fill="none" stroke={SERIES[index % SERIES.length]} strokeWidth={2.2} strokeLinejoin="round" />)}
          {points.map((point, index) => Number.isFinite(point.x) && Number.isFinite(point.y) ? (
            <g key={`p${index}`}>
              <circle cx={sx(point.x)} cy={sy(point.y)} r={5} fill="var(--ink)" />
              {point.label ? <text x={sx(point.x) + 8} y={sy(point.y) - 8} fontSize={12}>{point.label}</text> : null}
            </g>
          ) : null)}
        </svg>
      </svg>
    </figure>
  )
}

const PLOT_SHAPE = {
  kinds: { domain: "pair", range: "pair", xLabel: "string", yLabel: "string" } as const,
  children: {
    "ol-fn": { key: "functions", many: true, shape: { content: "expr", plain: true } },
    "ol-point": { key: "points", many: true, shape: { content: "label", plain: true } },
  },
}

function labelOf(element: HTMLElement, name: string): string {
  const text = Array.from(element.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? "").join(" ").replace(/\s+/g, " ").trim()
  return element.getAttribute("label") ?? (text || name)
}

function mountControl(element: HTMLElement) {
  const name = element.getAttribute("name")?.trim() ?? ""
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name)) {
    element.textContent = "This control needs a name made of letters, digits and _."
    return
  }
  const tag = element.tagName.toLowerCase()
  const label = labelOf(element, name)
  const unit = element.getAttribute("unit") ?? undefined
  if (tag === "ol-slider") {
    const min = number(element.getAttribute("min"), 0)
    const max = number(element.getAttribute("max"), min + 1)
    const step = number(element.getAttribute("step"), Number(((max - min) / 100).toPrecision(1)) || 0.01)
    seed(name, number(element.getAttribute("value"), min))
    createRoot(element).render(<Slider name={name} label={label} min={min} max={Math.max(max, min + step)} step={step} unit={unit} />)
  } else if (tag === "ol-number") {
    const read = (attribute: string) => (element.hasAttribute(attribute) ? number(element.getAttribute(attribute), 0) : undefined)
    seed(name, number(element.getAttribute("value"), 0))
    createRoot(element).render(<NumberInput name={name} label={label} min={read("min")} max={read("max")} step={read("step")} unit={unit} />)
  } else if (tag === "ol-toggle") {
    const value = element.getAttribute("value")
    seed(name, element.hasAttribute("on") || value === "" || value === "true")
    createRoot(element).render(<Toggle name={name} label={label} />)
  } else if (tag === "ol-select") {
    const children = Array.from(element.querySelectorAll("option")).map((option) => option.value || option.textContent?.trim() || "").filter(Boolean)
    const options = children.length ? children : (element.getAttribute("options") ?? "").split(",").map((option) => option.trim()).filter(Boolean)
    seed(name, element.getAttribute("value") ?? options[0] ?? "")
    createRoot(element).render(<Select name={name} label={label} options={options} />)
  }
}

function watchShow(element: HTMLElement) {
  const when = element.getAttribute("when") ?? ""
  const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(==?|!=|<=|>=|<|>)\s*(.+?)\s*$/.exec(when)
  const visible = () => {
    if (match) {
      const [, name = "", op = "", raw = ""] = match
      const current = kitState.get(name)
      const target = raw.replace(/^['"]|['"]$/g, "")
      if (op.startsWith("<") || op.startsWith(">")) {
        const left = typeof current === "number" ? current : Number.NaN
        const right = compute(target)
        return op === "<" ? left < right : op === ">" ? left > right : op === "<=" ? left <= right : left >= right
      }
      const same = typeof current === "number" ? current === compute(target) : String(current ?? "") === target
      return op === "!=" ? !same : same
    }
    const direct = kitState.get(when.trim())
    if (direct !== undefined) return direct !== false && direct !== 0 && direct !== ""
    const value = compute(when)
    return Number.isFinite(value) && value !== 0
  }
  const update = () => { element.hidden = !visible() }
  store.listeners.add(update)
  update()
}

export const KIT_TAGS = ["ol-slider", "ol-number", "ol-toggle", "ol-select", "ol-value", "ol-show", "ol-plot"]

export function mountKit(root: ParentNode) {
  for (const element of root.querySelectorAll<HTMLElement>("ol-slider, ol-number, ol-toggle, ol-select")) {
    if (element.dataset.olMounted) continue
    element.dataset.olMounted = "true"
    mountControl(element)
  }
  for (const element of root.querySelectorAll<HTMLElement>("ol-value:not([data-ol-mounted])")) {
    element.dataset.olMounted = "true"
    const expr = element.getAttribute("expr") ?? element.textContent?.trim() ?? ""
    const digits = element.hasAttribute("digits") ? number(element.getAttribute("digits"), 2) : undefined
    createRoot(element).render(<Value expr={expr} digits={digits} unit={element.getAttribute("unit") ?? undefined} />)
  }
  for (const element of root.querySelectorAll<HTMLElement>("ol-show:not([data-ol-mounted])")) {
    element.dataset.olMounted = "true"
    watchShow(element)
  }
  for (const element of root.querySelectorAll<HTMLElement>("ol-plot:not([data-ol-mounted])")) {
    element.dataset.olMounted = "true"
    const spec = plotSchema.safeParse(readMarkup(element, PLOT_SHAPE))
    if (spec.success) createRoot(element).render(<Plot spec={spec.data} />)
    else element.textContent = "This plot could not be drawn."
  }
}

if (typeof window !== "undefined") window.olState = kitState
