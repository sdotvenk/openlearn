import { evaluate, parseExpression } from "./expression.js"
import type { DiagramSpec } from "./spec.js"

export type Point = [number, number]

export function sampleFunction(source: string, scope: Record<string, number>, domain: [number, number], samples = 480): Point[][] {
  const expression = parseExpression(source)
  const [low, high] = domain
  const segments: Point[][] = []
  let current: Point[] = []
  let previous: number | null = null
  const span = high - low
  for (let index = 0; index <= samples; index++) {
    const x = low + (span * index) / samples
    const y = evaluate(expression, { ...scope, x })
    const usable = Number.isFinite(y) && Math.abs(y) < 1e9
    const jump = previous !== null && usable && Math.abs(y - previous) > 1e3 * Math.max(1, Math.abs(previous))
    if (!usable || jump) {
      if (current.length > 1) segments.push(current)
      current = usable ? [[x, y]] : []
      previous = usable ? y : null
      continue
    }
    current.push([x, y])
    previous = y
  }
  if (current.length > 1) segments.push(current)
  return segments
}

export function fitRange(values: number[], fallback: [number, number] = [-1, 1]): [number, number] {
  const finite = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
  if (finite.length === 0) return fallback
  const lowIndex = Math.floor(finite.length * 0.02)
  const highIndex = Math.max(lowIndex, Math.ceil(finite.length * 0.98) - 1)
  let low = finite.at(lowIndex) ?? fallback[0]
  let high = finite.at(highIndex) ?? fallback[1]
  if (low === high) {
    low -= 1
    high += 1
  }
  const pad = (high - low) * 0.08
  return [low - pad, high + pad]
}

export function niceTicks(low: number, high: number, count = 6): number[] {
  const span = high - low
  if (!(span > 0)) return [low]
  const raw = span / count
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= raw) ?? raw
  const ticks: number[] = []
  for (let value = Math.ceil(low / step) * step; value <= high + step * 1e-9; value += step) {
    ticks.push(Math.abs(value) < step * 1e-9 ? 0 : Number(value.toPrecision(12)))
  }
  return ticks
}

export type PlacedNode = {
  id: string
  label: string
  noteLines: string[]
  emphasis: boolean
  x: number
  y: number
  width: number
  height: number
}

export type PlacedEdge = {
  from: string
  to: string
  label?: string
  path: string
  labelAt: Point
}

export type DiagramLayout = {
  width: number
  height: number
  nodes: PlacedNode[]
  edges: PlacedEdge[]
}

export function wrapText(text: string, maxChars: number, maxLines = 3): string[] {
  const lines: string[] = []
  let line = ""
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > maxChars) {
      lines.push(line)
      line = word
      if (lines.length === maxLines) break
    } else {
      line = line ? `${line} ${word}` : word
    }
  }
  if (lines.length < maxLines && line) lines.push(line)
  if (lines.join(" ").length < text.trim().length) {
    const last = lines.at(-1) ?? ""
    lines[lines.length - 1] = `${last.slice(0, Math.max(0, maxChars - 1))}…`
  }
  return lines
}

export function layerNodes(spec: Pick<DiagramSpec, "nodes" | "edges">): Map<string, number> {
  const outgoing = new Map<string, string[]>(spec.nodes.map((node) => [node.id, []]))
  const incoming = new Map<string, number>(spec.nodes.map((node) => [node.id, 0]))
  for (const edge of spec.edges) {
    if (edge.from === edge.to) continue
    outgoing.get(edge.from)?.push(edge.to)
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1)
  }
  const layers = new Map<string, number>()
  const onStack = new Set<string>()
  const visit = (id: string, depth: number) => {
    if (onStack.has(id) || (layers.get(id) ?? -1) >= depth) return
    layers.set(id, depth)
    onStack.add(id)
    for (const next of outgoing.get(id) ?? []) visit(next, depth + 1)
    onStack.delete(id)
  }
  for (const node of spec.nodes) if ((incoming.get(node.id) ?? 0) === 0) visit(node.id, 0)
  for (const node of spec.nodes) if (!layers.has(node.id)) visit(node.id, 0)
  return layers
}

export function layoutDiagram(spec: DiagramSpec): DiagramLayout {
  const gapAcross = 24
  const gapAlong = 56
  const margin = 16
  const layers = layerNodes(spec)
  const sized = spec.nodes.map((node) => {
    const width = Math.min(240, Math.max(104, node.label.length * 7.6 + 28, node.note ? Math.min(node.note.length, 30) * 6.4 + 28 : 0))
    const noteLines = node.note ? wrapText(node.note, Math.floor((width - 24) / 6.4)) : []
    return { node, width, height: 38 + noteLines.length * 15, noteLines, layer: layers.get(node.id) ?? 0 }
  })
  const layerCount = Math.max(...sized.map((item) => item.layer)) + 1
  const rows = Array.from({ length: layerCount }, (_, layer) => sized.filter((item) => item.layer === layer))
  const position = new Map<string, number>()
  rows.forEach((row) => row.forEach((item, index) => position.set(item.node.id, index)))
  for (let layer = 1; layer < rows.length; layer++) {
    const row = rows.at(layer) ?? []
    const center = (id: string) => {
      const parents = spec.edges.filter((edge) => edge.to === id && (layers.get(edge.from) ?? 0) < layer).map((edge) => position.get(edge.from) ?? 0)
      return parents.length ? parents.reduce((sum, value) => sum + value, 0) / parents.length : position.get(id) ?? 0
    }
    row.sort((left, right) => center(left.node.id) - center(right.node.id))
    row.forEach((item, index) => position.set(item.node.id, index))
  }
  const horizontal = spec.direction === "LR"
  const along = rows.map((row) => Math.max(...row.map((item) => (horizontal ? item.width : item.height))))
  const across = rows.map((row) => row.reduce((sum, item) => sum + (horizontal ? item.height : item.width), 0) + gapAcross * Math.max(0, row.length - 1))
  const crossSize = Math.max(...across)
  const placed = new Map<string, PlacedNode>()
  let offset = margin
  rows.forEach((row, layer) => {
    let cursor = margin + (crossSize - (across.at(layer) ?? 0)) / 2
    const depth = along.at(layer) ?? 0
    for (const item of row) {
      const x = horizontal ? offset + (depth - item.width) / 2 : cursor
      const y = horizontal ? cursor : offset + (depth - item.height) / 2
      placed.set(item.node.id, { id: item.node.id, label: item.node.label, noteLines: item.noteLines, emphasis: item.node.emphasis ?? false, x, y, width: item.width, height: item.height })
      cursor += (horizontal ? item.height : item.width) + gapAcross
    }
    offset += depth + gapAlong
  })
  const extentAlong = offset - gapAlong + margin
  const extentAcross = crossSize + margin * 2
  const edges: PlacedEdge[] = []
  for (const edge of spec.edges) {
    const from = placed.get(edge.from)
    const to = placed.get(edge.to)
    if (!from || !to) continue
    const forward = (layers.get(edge.to) ?? 0) > (layers.get(edge.from) ?? 0)
    let start: Point
    let end: Point
    if (horizontal) {
      start = forward ? [from.x + from.width, from.y + from.height / 2] : [from.x + from.width / 2, from.y + from.height]
      end = forward ? [to.x, to.y + to.height / 2] : [to.x + to.width / 2, to.y + to.height]
    } else {
      start = forward ? [from.x + from.width / 2, from.y + from.height] : [from.x + from.width, from.y + from.height / 2]
      end = forward ? [to.x + to.width / 2, to.y] : [to.x + to.width, to.y + to.height / 2]
    }
    const bend = forward ? 0 : 40
    const control: Point = horizontal ? [(start[0] + end[0]) / 2, Math.max(start[1], end[1]) + bend] : [Math.max(start[0], end[0]) + bend, (start[1] + end[1]) / 2]
    const path = forward
      ? horizontal
        ? `M${start[0]} ${start[1]} C${start[0] + gapAlong / 2} ${start[1]} ${end[0] - gapAlong / 2} ${end[1]} ${end[0]} ${end[1]}`
        : `M${start[0]} ${start[1]} C${start[0]} ${start[1] + gapAlong / 2} ${end[0]} ${end[1] - gapAlong / 2} ${end[0]} ${end[1]}`
      : `M${start[0]} ${start[1]} Q${control[0]} ${control[1]} ${end[0]} ${end[1]}`
    const labelAt: Point = forward
      ? [(start[0] + end[0]) / 2 + (horizontal ? 0 : 6), (start[1] + end[1]) / 2 - (horizontal ? 6 : 0)]
      : horizontal ? [(start[0] + end[0]) / 2, (Math.max(start[1], end[1]) + control[1]) / 2 + 14] : [(Math.max(start[0], end[0]) + control[0]) / 2 + 6, (start[1] + end[1]) / 2]
    edges.push({ from: edge.from, to: edge.to, label: edge.label, path, labelAt })
  }
  return {
    width: horizontal ? extentAlong : extentAcross + (spec.edges.some((edge) => (layers.get(edge.to) ?? 0) <= (layers.get(edge.from) ?? 0)) ? 72 : 0),
    height: horizontal ? extentAcross + 40 : extentAlong,
    nodes: [...placed.values()],
    edges,
  }
}
