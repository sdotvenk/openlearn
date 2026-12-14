import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Tex, type OutlineChapter, type Spot } from "./library.js"
import type { CssVars } from "./theme.js"

const chipVars = (value: string | undefined): CssVars => ({ "--chip": value ?? "var(--series-1)" })

type Node = { id: string; label: string; number?: string; tex?: string; list?: string; depth: number; spot?: Spot; children: Node[] }
type Placed = { node: Node; x: number; y: number; width: number; parent?: Placed }

const ROW = 46
const GAP = 64
const PAD = 28
const LIST_COLORS = ["var(--series-1)", "var(--series-3)", "var(--series-2)", "var(--series-4)", "var(--series-5)"]

const MAX_WIDTH = 320

function guess(node: Node): number {
  return Math.min(MAX_WIDTH, 40 + (node.tex ? node.tex.length * 5 : node.label.length * 8.5) + (node.number ? 36 : 0))
}

function build(title: string, outline: OutlineChapter[], lists: Set<string>): Node {
  const root: Node = { id: "root", label: title, depth: 0, children: [] }
  for (const chapter of outline) {
    const node: Node = { id: chapter.file, label: chapter.title, number: String(chapter.number), depth: 1, spot: { file: chapter.file }, children: [] }
    const byTitle = new Map<string, Node>()
    let major: Node | null = null
    for (const section of chapter.sections) {
      const child: Node = { id: `${chapter.file}#${section.olId}`, label: section.title, number: section.number, depth: 0, spot: { file: chapter.file, olId: section.olId }, children: [] }
      if (section.level === 3 && major) major.children.push(child)
      else {
        node.children.push(child)
        major = child
      }
      byTitle.set(section.title, child)
    }
    for (const index of chapter.indexes) {
      if (!lists.has(index.name)) continue
      for (const entry of index.entries) {
        const owner = byTitle.get(entry.section) ?? node
        owner.children.push({ id: `${chapter.file}#${entry.olId}#${index.name}`, label: entry.label, tex: entry.tex, list: index.name, depth: 0, spot: { file: chapter.file, olId: entry.olId }, children: [] })
      }
    }
    root.children.push(node)
  }
  const depth = (node: Node, level: number) => { node.depth = level; for (const child of node.children) depth(child, level + 1) }
  depth(root, 0)
  return root
}

function layout(root: Node, open: Set<string>, widths: Map<string, number>): { placed: Placed[]; width: number; height: number } {
  const widthOf = (node: Node) => Math.min(MAX_WIDTH, widths.get(node.id) ?? guess(node)) + (node.depth > 0 && node.children.length ? 30 : 0)
  const visible = (node: Node) => (node.depth === 0 || open.has(node.id) ? node.children : [])
  const columns: number[] = []
  const measure = (node: Node) => {
    columns[node.depth] = Math.max(columns[node.depth] ?? 0, widthOf(node))
    for (const child of visible(node)) measure(child)
  }
  measure(root)
  const left: number[] = [PAD]
  for (let depth = 1; depth < columns.length; depth += 1) left[depth] = (left[depth - 1] ?? PAD) + (columns[depth - 1] ?? 0) + GAP
  const placed: Placed[] = []
  let row = 0
  const place = (node: Node, parent?: Placed): Placed => {
    const item: Placed = { node, x: left[node.depth] ?? PAD, y: 0, width: widthOf(node), parent }
    placed.push(item)
    const children = visible(node).map((child) => place(child, item))
    if (children.length) item.y = ((children[0]?.y ?? 0) + (children.at(-1)?.y ?? 0)) / 2
    else {
      item.y = PAD + row * ROW + ROW / 2
      row += 1
    }
    return item
  }
  place(root)
  const width = Math.max(...placed.map((item) => item.x + item.width)) + PAD
  return { placed, width, height: PAD * 2 + row * ROW }
}

function count(node: Node): number {
  return node.children.length
}

export function MindMap(props: { title: string; outline: OutlineChapter[]; file?: string; onGo: (spot: Spot) => void }) {
  const names = [...new Set(props.outline.flatMap((chapter) => chapter.indexes.map((index) => index.name)))]
  const [lists, setLists] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Set<string>>(() => new Set(props.file ? [props.file] : []))
  const root = useMemo(() => build(props.title, props.outline, lists), [props.outline, props.title, lists])
  const [widths, setWidths] = useState<Map<string, number>>(new Map())
  const measureBox = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  const { placed, width, height } = useMemo(() => layout(root, open, widths), [root, open, widths])
  useLayoutEffect(() => {
    const next = new Map(widths)
    let changed = false
    for (const element of measureBox.current?.querySelectorAll<HTMLElement>("[data-id]") ?? []) {
      const id = element.dataset.id ?? ""
      const measured = Math.ceil(element.getBoundingClientRect().width) + 2
      if (next.get(id) !== measured) { next.set(id, measured); changed = true }
    }
    if (changed) setWidths(next)
  }, [placed.length, root])
  useEffect(() => {
    const element = scroller.current
    if (!element) return
    const observer = new ResizeObserver(() => setRoom(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const scale = room && width > room ? Math.max(0.62, room / width) : 1
  const color = (list?: string) => LIST_COLORS[Math.max(0, names.indexOf(list ?? "")) % LIST_COLORS.length]
  const toggle = (id: string) => {
    const next = new Set(open)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpen(next)
  }
  const showList = (name: string) => {
    const nextLists = new Set(lists)
    if (nextLists.has(name)) {
      nextLists.delete(name)
      setLists(nextLists)
      return
    }
    nextLists.add(name)
    setLists(nextLists)
    const nextOpen = new Set(open)
    for (const chapter of props.outline) {
      const index = chapter.indexes.find((entry) => entry.name === name)
      if (!index?.entries.length) continue
      nextOpen.add(chapter.file)
      for (const entry of index.entries) {
        const section = chapter.sections.find((candidate) => candidate.title === entry.section)
        if (!section) continue
        nextOpen.add(`${chapter.file}#${section.olId}`)
        if (section.level === 3) {
          const parent = [...chapter.sections].reverse().find((candidate) => candidate.level === 2 && chapter.sections.indexOf(candidate) < chapter.sections.indexOf(section))
          if (parent) nextOpen.add(`${chapter.file}#${parent.olId}`)
        }
      }
    }
    setOpen(nextOpen)
  }
  const everything = () => {
    const all = new Set<string>()
    const walk = (node: Node) => { if (node.children.length) all.add(node.id); node.children.forEach(walk) }
    walk(root)
    setOpen(open.size >= all.size ? new Set() : all)
  }
  return (
    <div className="mindmap">
      <div className="mindmap-bar">
        {names.map((name) => (
          <button key={name} type="button" className="list-chip" aria-pressed={lists.has(name)} style={chipVars(color(name))} onClick={() => showList(name)}>
            <span className="chip-dot" />{name}<span className="chip-n">{props.outline.reduce((total, chapter) => total + (chapter.indexes.find((index) => index.name === name)?.entries.length ?? 0), 0)}</span>
          </button>
        ))}
        <span className="push" />
        <button type="button" className="ghost" onClick={everything}>{open.size ? "Fold all" : "Unfold all"}</button>
      </div>
      <div className="mm-measure" ref={measureBox} aria-hidden="true">
        {placed.map((item) => (
          <div key={item.node.id} data-id={item.node.id} className={`mm-label depth-${Math.min(item.node.depth, 3)}`}>
            {item.node.number ? <span className="mm-n">{item.node.number}</span> : null}
            {item.node.tex ? <span className="mm-tex"><Tex tex={item.node.tex} /></span> : <span className="mm-text">{item.node.label}</span>}
          </div>
        ))}
      </div>
      <div className="mindmap-scroll" ref={scroller}>
        <div className="mindmap-size" style={{ width: width * scale, height: height * scale }}>
        <div className="mindmap-stage" style={{ width, height, transform: scale < 1 ? `scale(${scale})` : undefined }}>
          <svg className="mindmap-lines" width={width} height={height} aria-hidden="true">
            {placed.filter((item) => item.parent).map((item) => {
              const parent = item.parent
              if (!parent) return null
              const fromX = parent.x + parent.width + 6
              const middle = (fromX + item.x) / 2
              return <path key={item.node.id} d={`M ${fromX} ${parent.y} C ${middle} ${parent.y}, ${middle} ${item.y}, ${item.x} ${item.y}`} style={item.node.list ? { stroke: color(item.node.list) } : undefined} />
            })}
          </svg>
          {placed.map((item) => {
            const node = item.node
            const here = node.spot?.file === props.file && node.depth === 1
            return (
              <div key={node.id} className={`mm-node depth-${Math.min(node.depth, 3)}${node.list ? " entry" : ""}${here ? " here" : ""}`} style={{ ...chipVars(node.list ? color(node.list) : undefined), left: item.x, top: item.y, width: item.width }}>
                <button type="button" className="mm-label" disabled={!node.spot} title={node.list ? `${node.list} ${node.number ?? ""}` : node.label} onClick={() => { if (node.spot) props.onGo(node.spot) }}>
                  {node.number ? <span className="mm-n">{node.number}</span> : null}
                  {node.tex ? <span className="mm-tex"><Tex tex={node.tex} /></span> : <span className="mm-text">{node.label}</span>}
                </button>
                {count(node) && node.depth > 0 ? <button type="button" className="mm-toggle" aria-expanded={open.has(node.id)} aria-label={open.has(node.id) ? "Fold" : "Unfold"} onClick={() => toggle(node.id)}>{open.has(node.id) ? "‹" : count(node)}</button> : null}
              </div>
            )
          })}
        </div>
        </div>
      </div>
    </div>
  )
}
