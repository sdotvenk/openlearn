import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import { z } from "zod"
import { apiParsed } from "./api.js"
import { artifactIcon } from "./artifacts.js"
import { Icon, type IconName, type Section } from "./icons.js"

export type WindowKey = string
export type OpenMode = "full" | "split" | "canvas"

const pinsSchema = z.object({ pins: z.array(z.string()) })
const madeSchema = z.object({ id: z.string(), artifact: z.string(), title: z.string(), detail: z.record(z.string(), z.unknown()), updatedAt: z.string() })
const artifactsSchema = z.object({ artifacts: z.array(madeSchema) })
export type Made = z.infer<typeof madeSchema>

export const sectionKey = (section: Section): WindowKey => `section:${section}`
export const appKey = (id: string): WindowKey => `app:${id}`

export type ParsedKey =
  | { kind: "section"; section: string }
  | { kind: "app"; id: string }
  | { kind: "media" | "deck" | "file" | "canvas"; target: string }

export function parseKey(key: WindowKey): ParsedKey | null {
  const section = /^section:([a-z]+)$/.exec(key)
  if (section) return { kind: "section", section: section[1] ?? "" }
  const app = /^app:(.+)$/.exec(key)
  if (app) return { kind: "app", id: app[1] ?? "" }
  const artifact = /^artifact:(media|deck|file|canvas):(.+)$/.exec(key)
  const kind = artifact?.[1]
  if (artifact && (kind === "media" || kind === "deck" || kind === "file" || kind === "canvas")) return { kind, target: artifact[2] ?? "" }
  return null
}

export function madeKey(item: Made): WindowKey | null {
  const detail = item.detail
  if (item.artifact === "book") return sectionKey("book")
  if (item.artifact === "app" && typeof detail.appId === "string") return appKey(detail.appId)
  if (item.artifact === "media" && typeof detail.mediaId === "string") return `artifact:media:${detail.mediaId}`
  if (item.artifact === "deck" && typeof detail.deckId === "string") return `artifact:deck:${detail.deckId}`
  if (item.artifact === "canvas" && typeof detail.sceneId === "string") return `artifact:canvas:${detail.sceneId}`
  if (item.artifact === "file" && typeof detail.path === "string") return `artifact:file:${detail.path}`
  return null
}

export function canPlace(key: WindowKey): boolean {
  const parsed = parseKey(key)
  return parsed !== null && (parsed.kind === "app" || parsed.kind === "media" || parsed.kind === "deck" || parsed.kind === "file")
}

export function placeItem(key: WindowKey): { type: "app"; appId: string } | { type: "artifact"; ref: string } | null {
  const parsed = parseKey(key)
  if (!parsed) return null
  if (parsed.kind === "app") return { type: "app", appId: parsed.id }
  if (parsed.kind === "media" || parsed.kind === "deck" || parsed.kind === "file") return { type: "artifact", ref: `${parsed.kind}:${parsed.target}` }
  return null
}

export function usePins() {
  const [pins, setPins] = useState<WindowKey[]>([])
  useEffect(() => { apiParsed(pinsSchema, "/pins").then((result) => setPins(result.pins), () => undefined) }, [])
  const save = useCallback((next: WindowKey[]) => {
    setPins(next)
    apiParsed(pinsSchema, "/pins", { method: "PUT", body: { pins: next } }).then((result) => setPins(result.pins), () => undefined)
  }, [])
  const toggle = useCallback((key: WindowKey) => save(pins.includes(key) ? pins.filter((entry) => entry !== key) : [...pins, key]), [pins, save])
  return { pins, toggle }
}

export function useArtifacts(revision: number) {
  const [items, setItems] = useState<Made[] | null>(null)
  useEffect(() => { apiParsed(artifactsSchema, "/artifacts").then((result) => setItems(result.artifacts), () => setItems([])) }, [revision])
  return items
}

function useOutside(open: boolean, onClose: () => void, ignore?: string) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && (box.current?.contains(target) || (ignore && target.closest(ignore)))) return
      onClose()
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("pointerdown", onPointer)
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey) }
  }, [open, onClose, ignore])
  return box
}

export function OpenMenu(props: { title: string; pinned: boolean; canSplit: boolean; canCanvas: boolean; current?: boolean; onOpen: (mode: OpenMode) => void; onPin: () => void; onClose: () => void; anchor: string }) {
  const box = useOutside(true, props.onClose, props.anchor)
  const rows: { id: string; label: string; icon: IconName; run: () => void; on?: boolean }[] = [
    ...(props.current ? [] : [{ id: "full", label: "Full window", icon: "full" as const, run: () => props.onOpen("full") }]),
    ...(props.canSplit ? [{ id: "split", label: "Split", icon: "split" as const, run: () => props.onOpen("split") }] : []),
    ...(props.canCanvas ? [{ id: "canvas", label: "On the canvas", icon: "onboard" as const, run: () => props.onOpen("canvas") }] : []),
    { id: "pin", label: props.pinned ? "Unpin" : "Pin", icon: "pin", run: props.onPin, on: props.pinned },
  ]
  return (
    <div ref={box} className="open-menu sheet" role="menu" aria-label={props.title}>
      <p className="open-menu-title">{props.title}</p>
      {rows.map((row) => <button key={row.id} type="button" role="menuitem" className={row.on ? "menu-row on" : "menu-row"} onClick={() => { row.run(); props.onClose() }}><Icon name={row.icon} />{row.label}</button>)}
    </div>
  )
}

const SPLIT_KEY = "openlearn.split"

export function SplitView(props: { main: ReactNode; side: ReactNode; title: string; onFull: () => void; onClose: () => void; pinned: boolean; onPin: () => void }) {
  const [share, setShare] = useState(() => {
    const saved = Number(window.localStorage.getItem(SPLIT_KEY))
    return saved >= 0.25 && saved <= 0.75 ? saved : 0.45
  })
  const box = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const onDown = (event: ReactPointerEvent<HTMLDivElement>) => { dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId) }
  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current || !box.current) return
    const rect = box.current.getBoundingClientRect()
    const next = Math.min(0.75, Math.max(0.25, (rect.right - event.clientX) / rect.width))
    setShare(next)
  }
  const onUp = () => { if (dragging.current) { dragging.current = false; window.localStorage.setItem(SPLIT_KEY, String(share)) } }
  return (
    <div className="split" ref={box} style={{ gridTemplateColumns: `minmax(0, ${1 - share}fr) 14px minmax(0, ${share}fr)` }}>
      <div className="split-main">{props.main}</div>
      <div className="split-handle" role="separator" aria-orientation="vertical" aria-label="Resize" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}><span /></div>
      <section className="split-side" aria-label={props.title}>
        <header className="split-head">
          <strong>{props.title}</strong>
          <span className="push" />
          <button type="button" className={props.pinned ? "split-tool on" : "split-tool"} aria-pressed={props.pinned} aria-label={props.pinned ? "Unpin" : "Pin"} title={props.pinned ? "Unpin" : "Pin"} onClick={props.onPin}><Icon name="pin" /></button>
          <button type="button" className="split-tool" aria-label="Full window" title="Full window" onClick={props.onFull}><Icon name="full" /></button>
          <button type="button" className="split-tool" aria-label="Close" title="Close" onClick={props.onClose}><Icon name="close" /></button>
        </header>
        <div className="split-body">{props.side}</div>
      </section>
    </div>
  )
}

const KINDS: { id: string; label: string }[] = [
  { id: "all", label: "All" },
  { id: "book", label: "Textbook" },
  { id: "app", label: "Apps" },
  { id: "media", label: "Lessons" },
  { id: "file", label: "Files" },
  { id: "deck", label: "Decks" },
  { id: "canvas", label: "Canvases" },
]

function when(iso: string): string {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return ""
  const hours = (Date.now() - then) / 3_600_000
  if (hours < 1) return "now"
  if (hours < 24) return `${Math.round(hours)} h`
  const days = Math.round(hours / 24)
  return days < 30 ? `${days} d` : new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

export function ArtifactBrowser(props: { items: Made[] | null; pins: WindowKey[]; narrow: boolean; onOpen: (key: WindowKey, mode: OpenMode, label: string) => void; onPin: (key: WindowKey) => void; onClose: () => void }) {
  const [kind, setKind] = useState("all")
  const [query, setQuery] = useState("")
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") props.onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [props.onClose])
  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of props.items ?? []) map.set(item.artifact, (map.get(item.artifact) ?? 0) + 1)
    return map
  }, [props.items])
  const shown = (props.items ?? []).filter((item) => (kind === "all" || item.artifact === kind) && item.title.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="theme-scrim" role="presentation" onClick={props.onClose}>
      <section className="sheet browser" role="dialog" aria-label="Artifacts" onClick={(event) => event.stopPropagation()}>
        <header className="browser-head">
          <h2>Artifacts</h2>
          <input className="browser-find" aria-label="Find" placeholder="Find" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button type="button" className="icon-only" aria-label="Close" onClick={props.onClose}><Icon name="close" /></button>
        </header>
        <div className="browser-kinds" role="tablist" aria-label="Kind">
          {KINDS.filter((entry) => entry.id === "all" || counts.get(entry.id)).map((entry) => <button key={entry.id} type="button" role="tab" aria-selected={kind === entry.id} className={kind === entry.id ? "chip on" : "chip"} onClick={() => setKind(entry.id)}>{entry.label}<span>{entry.id === "all" ? props.items?.length ?? 0 : counts.get(entry.id) ?? 0}</span></button>)}
        </div>
        <div className="browser-list">
          {props.items === null ? <p className="status pad">Loading…</p> : null}
          {props.items !== null && !shown.length ? <p className="dim pad">Nothing here</p> : null}
          {shown.map((item) => {
            const key = madeKey(item)
            if (!key) return null
            const pinned = props.pins.includes(key)
            const type = typeof item.detail.type === "string" ? item.detail.type : undefined
            return (
              <div key={item.id} className="browser-row">
                <button type="button" className="browser-open" onClick={() => props.onOpen(key, "full", item.title)}>
                  <span className={`made-glyph kind-${item.artifact}`}>{item.artifact === "app" && typeof item.detail.glyph === "string" ? <span className="app-glyph">{item.detail.glyph}</span> : <Icon name={artifactIcon(item.artifact, type)} />}</span>
                  <span className="browser-text"><strong>{item.title}</strong></span>
                  <span className="dim browser-when">{when(item.updatedAt)}</span>
                </button>
                <span className="browser-tools">
                  {props.narrow ? null : <button type="button" className="split-tool" aria-label={`Split ${item.title}`} title="Split" onClick={() => props.onOpen(key, "split", item.title)}><Icon name="split" /></button>}
                  {canPlace(key) ? <button type="button" className="split-tool" aria-label={`Put ${item.title} on the canvas`} title="On the canvas" onClick={() => props.onOpen(key, "canvas", item.title)}><Icon name="onboard" /></button> : <span className="split-tool-gap" />}
                  <button type="button" className={pinned ? "split-tool on" : "split-tool"} aria-pressed={pinned} aria-label={pinned ? `Unpin ${item.title}` : `Pin ${item.title}`} title={pinned ? "Unpin" : "Pin"} onClick={() => props.onPin(key)}><Icon name="pin" /></button>
                </span>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
