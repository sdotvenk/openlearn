import { useMemo, useState } from "react"
import type { GraphSpec } from "../spec.js"
import { fitRange, niceTicks, sampleFunction, type Point } from "../layout.js"

const WIDTH = 640
const HEIGHT = 380
const LEFT = 48
const RIGHT = 16
const TOP = 12
const BOTTOM = 40
const colours = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)"]

function format(value: number): string {
  if (value === 0) return "0"
  const rounded = Number(value.toPrecision(4))
  return Math.abs(rounded) >= 1e4 || Math.abs(rounded) < 1e-3 ? rounded.toExponential(1) : String(rounded)
}

export function GraphView({ spec }: { spec: GraphSpec }) {
  const [values, setValues] = useState<Record<string, number>>(() => Object.fromEntries(spec.params.map((param) => [param.name, param.value])))
  const curves = useMemo(() => spec.functions.map((fn) => {
    try {
      return sampleFunction(fn.expr, values, spec.domain)
    } catch {
      return []
    }
  }), [spec.functions, spec.domain, values])
  const [xLow, xHigh] = spec.domain
  const [yLow, yHigh] = useMemo(() => spec.range ?? fitRange([
    ...curves.flatMap((segments) => segments.flatMap((segment) => segment.map(([, y]) => y))),
    ...spec.points.map((point) => point.y),
    ...spec.series.flatMap((series) => series.points.map(([, y]) => y)),
  ]), [spec.range, spec.points, spec.series, curves])
  const sx = (x: number) => LEFT + ((x - xLow) / (xHigh - xLow)) * (WIDTH - LEFT - RIGHT)
  const sy = (y: number) => TOP + (1 - (y - yLow) / (yHigh - yLow)) * (HEIGHT - TOP - BOTTOM)
  const clampY = (y: number) => Math.min(HEIGHT + 200, Math.max(-200, sy(y)))
  const path = (points: Point[]) => points.map(([x, y], index) => `${index ? "L" : "M"}${sx(x).toFixed(1)} ${clampY(y).toFixed(1)}`).join("")
  const xTicks = niceTicks(xLow, xHigh, 8)
  const yTicks = niceTicks(yLow, yHigh, 6)
  const legend = [
    ...spec.functions.map((fn, index) => ({ label: fn.label ?? `y = ${fn.expr}`, colour: colours.at(index % colours.length) ?? "" })),
    ...spec.series.map((series, index) => ({ label: series.label ?? `Series ${index + 1}`, colour: colours.at((spec.functions.length + index) % colours.length) ?? "" })),
  ]
  return (
    <figure style={{ margin: 0 }}>
      <h1>{spec.title}</h1>
      {legend.length > 1 || spec.params.length ? (
        <div className="legend">{legend.map((item) => <span key={item.label}><i className="swatch" style={{ background: item.colour }} />{item.label}</span>)}</div>
      ) : null}
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={spec.title}>
        <defs><clipPath id="plot"><rect x={LEFT} y={TOP} width={WIDTH - LEFT - RIGHT} height={HEIGHT - TOP - BOTTOM} /></clipPath></defs>
        <g>
          {xTicks.map((tick) => <line key={`x${tick}`} x1={sx(tick)} x2={sx(tick)} y1={TOP} y2={HEIGHT - BOTTOM} stroke="var(--grid)" />)}
          {yTicks.map((tick) => <line key={`y${tick}`} x1={LEFT} x2={WIDTH - RIGHT} y1={sy(tick)} y2={sy(tick)} stroke="var(--grid)" />)}
          {yLow < 0 && yHigh > 0 ? <line x1={LEFT} x2={WIDTH - RIGHT} y1={sy(0)} y2={sy(0)} stroke="var(--muted)" strokeWidth={1} /> : null}
          {xLow < 0 && xHigh > 0 ? <line x1={sx(0)} x2={sx(0)} y1={TOP} y2={HEIGHT - BOTTOM} stroke="var(--muted)" strokeWidth={1} /> : null}
          {xTicks.map((tick) => <text key={`xt${tick}`} className="tick" x={sx(tick)} y={HEIGHT - BOTTOM + 16} textAnchor="middle">{format(tick)}</text>)}
          {yTicks.map((tick) => <text key={`yt${tick}`} className="tick" x={LEFT - 6} y={sy(tick) + 4} textAnchor="end">{format(tick)}</text>)}
          {spec.xLabel ? <text className="axis-label" x={(LEFT + WIDTH - RIGHT) / 2} y={HEIGHT - 6} textAnchor="middle">{spec.xLabel}</text> : null}
          {spec.yLabel ? <text className="axis-label" x={12} y={(TOP + HEIGHT - BOTTOM) / 2} textAnchor="middle" transform={`rotate(-90 12 ${(TOP + HEIGHT - BOTTOM) / 2})`}>{spec.yLabel}</text> : null}
        </g>
        <g clipPath="url(#plot)">
          {curves.map((segments, index) => (
            <path key={`f${index}`} d={segments.map(path).join("")} fill="none" stroke={colours.at(index % colours.length)} strokeWidth={2} strokeLinejoin="round" />
          ))}
          {spec.series.map((series, index) => (
            <path key={`s${index}`} d={path(series.points)} fill="none" stroke={colours.at((spec.functions.length + index) % colours.length)} strokeWidth={2} />
          ))}
          {spec.points.map((point, index) => (
            <g key={`p${index}`}>
              <circle cx={sx(point.x)} cy={sy(point.y)} r={4} fill="var(--ink)" />
              {point.label ? <text x={sx(point.x) + 7} y={sy(point.y) - 7} fontSize={12}>{point.label}</text> : null}
            </g>
          ))}
        </g>
      </svg>
      {spec.params.length ? (
        <div className="sliders">
          {spec.params.map((param) => {
            const value = values[param.name] ?? param.value
            return (
              <label key={param.name} className="slider">
                <span>{param.name}</span>
                <input type="range" min={param.min} max={param.max} step={param.step ?? (param.max - param.min) / 100} value={value}
                  onChange={(event) => setValues((previous) => ({ ...previous, [param.name]: Number(event.currentTarget.value) }))} />
                <output>{format(value)}</output>
              </label>
            )
          })}
        </div>
      ) : null}
      {spec.caption ? <figcaption className="caption">{spec.caption}</figcaption> : null}
    </figure>
  )
}
