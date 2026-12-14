import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import katex from "katex"
import { z } from "zod"
import { apiDownload, apiParsed } from "./api.js"

const sectionSchema = z.object({ olId: z.string(), level: z.union([z.literal(2), z.literal(3)]), number: z.string(), title: z.string() })
const equationSchema = z.object({ olId: z.string(), tex: z.string(), number: z.string(), section: z.string() })
const outlineChapterSchema = z.object({ file: z.string(), number: z.number(), title: z.string(), sections: z.array(sectionSchema), equations: z.array(equationSchema) })
const outlineSchema = z.object({ chapters: z.array(outlineChapterSchema) })
const bookHitSchema = z.object({ kind: z.enum(["chapter", "section", "equation", "passage"]), file: z.string(), olId: z.string(), chapter: z.string(), number: z.string(), title: z.string(), snippet: z.string(), tex: z.string().optional() })
const materialHitSchema = z.object({ path: z.string(), locator: z.string(), label: z.string(), snippet: z.string() })
const searchSchema = z.object({ book: z.array(bookHitSchema), materials: z.array(materialHitSchema) })
const materialFileSchema = z.object({ path: z.string(), name: z.string(), folder: z.string(), kind: z.enum(["pdf", "slides", "document", "image", "text"]), units: z.array(z.object({ locator: z.string(), label: z.string() })), note: z.string().optional() })
const materialsSchema = z.object({ files: z.array(materialFileSchema) })
const unitSchema = z.object({ label: z.string(), text: z.string() })

export type OutlineChapter = z.infer<typeof outlineChapterSchema>
export type BookHit = z.infer<typeof bookHitSchema>
export type MaterialHit = z.infer<typeof materialHitSchema>
export type MaterialFile = z.infer<typeof materialFileSchema>
export type Spot = { file: string; olId?: string }
export type MaterialSpot = { path: string; locator?: string }

export function useOutline(revision = 0): OutlineChapter[] {
  const [chapters, setChapters] = useState<OutlineChapter[]>([])
  useEffect(() => { apiParsed(outlineSchema, "/outline").then((result) => setChapters(result.chapters), () => setChapters([])) }, [revision])
  return chapters
}

export function useMaterials(): MaterialFile[] | null {
  const [files, setFiles] = useState<MaterialFile[] | null>(null)
  useEffect(() => { apiParsed(materialsSchema, "/materials").then((result) => setFiles(result.files), () => setFiles([])) }, [])
  return files
}

export function Tex(props: { tex: string; display?: boolean }) {
  const html = useMemo(() => katex.renderToString(props.tex, { displayMode: props.display ?? false, throwOnError: false, output: "html" }), [props.tex, props.display])
  return <span className="tex" dangerouslySetInnerHTML={{ __html: html }} />
}

const chevron = (d: string) => <svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
const GLYPH = <svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
export const SearchGlyph = () => GLYPH

export function pageOf(locator: string | undefined): number | null {
  const match = /^(?:page|slide)=(\d+)/.exec(locator ?? "")
  return match ? Number(match[1]) : null
}

function unitName(file: MaterialFile | undefined, locator: string): string {
  const page = pageOf(locator)
  if (page !== null) return `${file?.kind === "slides" ? "Slide" : "Page"} ${page}`
  return file?.units.find((unit) => unit.locator === locator)?.label ?? locator
}

type Row = { key: string; group: string; body: ReactNode; run: () => void }

export function SearchPalette(props: { outline: OutlineChapter[]; files: MaterialFile[] | null; apps: { id: string; title: string; glyph: string }[]; onBook: (spot: Spot) => void; onMaterial: (spot: MaterialSpot) => void; onApp: (id: string) => void; onAsk: (text: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("")
  const [result, setResult] = useState<z.infer<typeof searchSchema> | null>(null)
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const text = query.trim()
    if (!text) { setResult(null); return }
    const timer = window.setTimeout(() => { apiParsed(searchSchema, `/search?${new URLSearchParams({ q: text }).toString()}`).then(setResult, () => setResult({ book: [], materials: [] })) }, 140)
    return () => window.clearTimeout(timer)
  }, [query])
  useEffect(() => setActive(0), [result, query])

  const lower = query.trim().toLowerCase()
  const rows: Row[] = []
  if (!lower) {
    for (const chapter of props.outline) rows.push({ key: `c${chapter.file}`, group: "Chapters", run: () => props.onBook({ file: chapter.file }), body: <><span className="hit-n">{chapter.number}</span><span className="hit-title">{chapter.title}</span></> })
  }
  for (const hit of result?.book.filter((entry) => entry.kind !== "equation" && entry.kind !== "passage") ?? []) {
    rows.push({ key: `b${hit.file}${hit.olId}`, group: "Book", run: () => props.onBook({ file: hit.file, olId: hit.olId || undefined }), body: <><span className="hit-n">{hit.number}</span><span className="hit-title">{hit.title}</span>{hit.kind === "section" ? <span className="hit-where">{hit.chapter}</span> : null}</> })
  }
  for (const hit of result?.book.filter((entry) => entry.kind === "equation") ?? []) {
    rows.push({ key: `e${hit.file}${hit.olId}`, group: "Equations", run: () => props.onBook({ file: hit.file, olId: hit.olId }), body: <><span className="hit-n">{hit.number}</span><span className="hit-tex">{hit.tex ? <Tex tex={hit.tex} /> : null}</span><span className="hit-where">{hit.title}</span></> })
  }
  for (const hit of result?.book.filter((entry) => entry.kind === "passage").slice(0, 6) ?? []) {
    rows.push({ key: `p${hit.file}${hit.olId}`, group: "In the text", run: () => props.onBook({ file: hit.file, olId: hit.olId }), body: <><span className="hit-n">{hit.number}</span><span className="hit-snippet">{hit.snippet}</span></> })
  }
  for (const hit of result?.materials ?? []) {
    const file = props.files?.find((entry) => entry.path === hit.path)
    rows.push({ key: `m${hit.path}${hit.locator}`, group: "Lectures and files", run: () => props.onMaterial({ path: hit.path, locator: hit.locator }), body: <><span className="hit-file">{file?.name ?? hit.path.split("/").at(-1)}</span><span className="hit-n wide">{unitName(file, hit.locator)}</span><span className="hit-snippet">{hit.snippet}</span></> })
  }
  if (lower) {
    for (const file of props.files?.filter((entry) => entry.name.toLowerCase().includes(lower)).slice(0, 5) ?? []) {
      if (rows.some((row) => row.key.startsWith(`m${file.path}`))) continue
      rows.push({ key: `f${file.path}`, group: "Lectures and files", run: () => props.onMaterial({ path: file.path }), body: <><span className="hit-file">{file.name}</span><span className="hit-where">{file.folder}</span></> })
    }
    for (const app of props.apps.filter((entry) => entry.title.toLowerCase().includes(lower)).slice(0, 4)) {
      rows.push({ key: `a${app.id}`, group: "Apps", run: () => props.onApp(app.id), body: <><span className="app-glyph">{app.glyph}</span><span className="hit-title">{app.title}</span></> })
    }
    rows.push({ key: "ask", group: "", run: () => props.onAsk(query.trim()), body: <><span className="hit-ask">Ask</span><span className="hit-title">{query.trim()}</span></> })
  }
  const pick = (row: Row | undefined) => { if (row) { row.run(); props.onClose() } }
  useEffect(() => { list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }) }, [active])

  let lastGroup = ""
  return (
    <div className="search-scrim" role="presentation" onClick={props.onClose}>
      <div className="search sheet" role="dialog" aria-label="Search" onClick={(event) => event.stopPropagation()}>
        <div className="search-input">
          {GLYPH}
          <input
            autoFocus
            aria-label="Search"
            placeholder="Search the course"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") props.onClose()
              if (event.key === "ArrowDown") { event.preventDefault(); setActive(Math.min(rows.length - 1, active + 1)) }
              if (event.key === "ArrowUp") { event.preventDefault(); setActive(Math.max(0, active - 1)) }
              if (event.key === "Enter") { event.preventDefault(); pick(rows[active]) }
            }}
          />
        </div>
        <div className="search-results" ref={list} role="listbox" aria-label="Results">
          {rows.map((row, index) => {
            const head = row.group && row.group !== lastGroup ? <p className="mini-head">{row.group}</p> : null
            lastGroup = row.group || lastGroup
            return (
              <div key={row.key}>
                {head}
                <button type="button" role="option" data-index={index} aria-selected={index === active} className={index === active ? "hit active" : "hit"} onMouseEnter={() => setActive(index)} onClick={() => pick(row)}>{row.body}</button>
              </div>
            )
          })}
          {lower && result && rows.length === 1 ? <p className="dim search-none">No matches</p> : null}
        </div>
      </div>
    </div>
  )
}

export function Contents(props: { outline: OutlineChapter[]; file: string; current?: string; onGo: (spot: Spot) => void; onCollapse: () => void }) {
  const [mode, setMode] = useState<"sections" | "equations">("sections")
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => { active.current?.scrollIntoView({ block: "nearest" }) }, [props.current, props.file])
  return (
    <nav className="contents" aria-label="Contents">
      <div className="contents-head">
        <div className="seg small" role="tablist">
          <button type="button" role="tab" aria-selected={mode === "sections"} onClick={() => setMode("sections")}>Contents</button>
          <button type="button" role="tab" aria-selected={mode === "equations"} onClick={() => setMode("equations")}>Equations</button>
        </div>
        <button type="button" className="icon-only" aria-label="Hide contents" title="Hide contents" onClick={props.onCollapse}><svg className="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg></button>
      </div>
      <div className="contents-list">
        {props.outline.map((chapter) => {
          const here = chapter.file === props.file
          if (mode === "equations") {
            if (!chapter.equations.length) return null
            return (
              <div key={chapter.file} className="toc-chapter">
                <p className="toc-group"><span className="toc-n">{chapter.number}</span>{chapter.title}</p>
                {chapter.equations.map((equation) => (
                  <button key={`${equation.olId}${equation.number}`} type="button" className="toc-eq" title={equation.section} onClick={() => props.onGo({ file: chapter.file, olId: equation.olId })}>
                    <span className="toc-n">{equation.number}</span><span className="toc-tex"><Tex tex={equation.tex} /></span>
                  </button>
                ))}
              </div>
            )
          }
          return (
            <div key={chapter.file} className={here ? "toc-chapter here" : "toc-chapter"}>
              <button type="button" ref={here && !props.current ? active : undefined} className={here ? "toc-row chapter active" : "toc-row chapter"} aria-current={here ? "page" : undefined} onClick={() => props.onGo({ file: chapter.file })}>
                <span className="toc-n">{chapter.number}</span><span>{chapter.title}</span>
              </button>
              {here ? chapter.sections.map((section) => (
                <button key={section.olId} type="button" ref={props.current === section.olId ? active : undefined} className={`toc-row level-${section.level}${props.current === section.olId ? " active" : ""}`} onClick={() => props.onGo({ file: chapter.file, olId: section.olId })}>
                  <span className="toc-n">{section.number}</span><span>{section.title}</span>
                </button>
              )) : null}
            </div>
          )
        })}
      </div>
    </nav>
  )
}

function useVisible<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (!node || seen) return
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setSeen(true) }, { rootMargin: "600px 0px" })
    observer.observe(node)
    return () => observer.disconnect()
  }, [seen])
  return [ref, seen]
}

function PageImage(props: { path: string; page: number }) {
  const [ref, seen] = useVisible<HTMLDivElement>()
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!seen) return
    let made = ""
    apiDownload(`/materials/page?${new URLSearchParams({ path: props.path, page: String(props.page) }).toString()}`).then(({ blob }) => { made = URL.createObjectURL(blob); setUrl(made) }, () => setFailed(true))
    return () => { if (made) URL.revokeObjectURL(made) }
  }, [seen, props.path, props.page])
  return <div ref={ref} className={url ? "m-page" : "m-page loading"}>{url ? <img src={url} alt={`Page ${props.page}`} /> : failed ? <span className="dim">Page {props.page}</span> : null}</div>
}

function UnitText(props: { path: string; locator: string }) {
  const [ref, seen] = useVisible<HTMLDivElement>()
  const [unit, setUnit] = useState<{ label: string; text: string } | null>(null)
  useEffect(() => {
    if (!seen) return
    apiParsed(unitSchema, `/materials/unit?${new URLSearchParams({ path: props.path, locator: props.locator }).toString()}`).then(setUnit, () => setUnit({ label: props.locator, text: "" }))
  }, [seen, props.path, props.locator])
  return <div ref={ref} className="m-unit">{unit ? <><h3>{unit.label}</h3><p>{unit.text}</p></> : <div className="m-unit-wait" />}</div>
}

export function MaterialViewer(props: { file: MaterialFile; locator?: string; nonce?: number; files?: MaterialFile[]; onPick?: (path: string) => void; tools?: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(props.locator ?? props.file.units[0]?.locator ?? "")
  useEffect(() => {
    const target = props.locator ?? props.file.units[0]?.locator
    if (!target) return
    setAt(target)
    const timer = window.setTimeout(() => scroller.current?.querySelector(`[data-locator="${CSS.escape(target)}"]`)?.scrollIntoView({ block: "start" }), 40)
    return () => window.clearTimeout(timer)
  }, [props.file.path, props.locator, props.nonce])
  const jump = (locator: string) => {
    setAt(locator)
    scroller.current?.querySelector(`[data-locator="${CSS.escape(locator)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" })
  }
  const onScroll = () => {
    const box = scroller.current?.getBoundingClientRect()
    if (!box) return
    const items = scroller.current?.querySelectorAll<HTMLElement>("[data-locator]") ?? []
    for (const item of items) {
      if (item.getBoundingClientRect().bottom > box.top + 80) { if (item.dataset.locator && item.dataset.locator !== at) setAt(item.dataset.locator); break }
    }
  }
  const download = () => apiDownload(`/materials/file?${new URLSearchParams({ path: props.file.path }).toString()}`).then(({ blob, fileName }) => {
    const link = document.createElement("a")
    link.href = URL.createObjectURL(blob)
    link.download = fileName
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
  }, () => undefined)
  const units = props.file.units
  const index = Math.max(0, units.findIndex((unit) => unit.locator === at))
  return (
    <div className="m-viewer">
      <div className="m-head">
        {props.files && props.onPick ? (
          <select className="m-file-select" aria-label="File" value={props.file.path} onChange={(event) => props.onPick?.(event.target.value)}>
            {props.files.map((file) => <option key={file.path} value={file.path}>{file.name}</option>)}
          </select>
        ) : <h2 className="m-title">{props.file.name}</h2>}
        <span className="push" />
        {units.length > 1 ? (
          <div className="m-pager">
            <button type="button" className="icon-only" aria-label="Previous" disabled={index === 0} onClick={() => jump(units[index - 1]?.locator ?? at)}>{chevron("M15 6l-6 6 6 6")}</button>
            <select aria-label="Go to" value={at} onChange={(event) => jump(event.target.value)}>
              {units.map((unit) => <option key={unit.locator} value={unit.locator}>{pageOf(unit.locator) !== null ? `${unitName(props.file, unit.locator)} of ${units.length}` : unit.label}</option>)}
            </select>
            <button type="button" className="icon-only" aria-label="Next" disabled={index >= units.length - 1} onClick={() => jump(units[index + 1]?.locator ?? at)}>{chevron("M9 6l6 6-6 6")}</button>
          </div>
        ) : null}
        {props.tools}
        <button type="button" className="icon-only" aria-label="Download the original" title="Download the original" onClick={() => void download()}><svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg></button>
      </div>
      <div className="m-scroll" ref={scroller} onScroll={onScroll}>
        {props.file.kind === "pdf"
          ? units.map((unit) => <div key={unit.locator} data-locator={unit.locator}><PageImage path={props.file.path} page={pageOf(unit.locator) ?? 1} /></div>)
          : units.map((unit) => <div key={unit.locator} data-locator={unit.locator}><UnitText path={props.file.path} locator={unit.locator} /></div>)}
        {!units.length ? <p className="dim m-empty">{props.file.note ?? props.file.name}</p> : null}
      </div>
    </div>
  )
}

const KIND_ICON: Record<MaterialFile["kind"], ReactNode> = {
  pdf: <path d="M6 3h9l4 4v14H6zM14 3v5h5" />,
  slides: <><rect x="3" y="5" width="18" height="12" rx="1.5" /><path d="M12 17v3M8 21h8" /></>,
  document: <path d="M6 3h9l4 4v14H6zM9 12h6M9 16h6" />,
  image: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M21 16l-5-5-8 8" /></>,
  text: <path d="M6 3h12v18H6zM9 8h6M9 12h6M9 16h4" />,
}

export function MaterialsView(props: { files: MaterialFile[] | null; spot: MaterialSpot | null; nonce: number; onSpot: (spot: MaterialSpot) => void; onBeside?: (spot: MaterialSpot) => void }) {
  const files = props.files ?? []
  const file = files.find((entry) => entry.path === props.spot?.path) ?? files[0]
  const folders = [...new Set(files.map((entry) => entry.folder))]
  if (props.files && !files.length) return <div className="empty"><h2>No course files yet</h2></div>
  return (
    <div className="materials">
      <nav className="m-list" aria-label="Course files">
        {folders.map((folder) => (
          <div key={folder || "top"}>
            {folder ? <p className="mini-head">{folder.replace(/[-_]/g, " ")}</p> : null}
            {files.filter((entry) => entry.folder === folder).map((entry) => (
              <button key={entry.path} type="button" className={entry.path === file?.path ? "m-row active" : "m-row"} aria-current={entry.path === file?.path ? "true" : undefined} onClick={() => props.onSpot({ path: entry.path })}>
                <svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{KIND_ICON[entry.kind]}</svg>
                <span className="m-name">{entry.name.replace(/\.[a-z0-9]+$/i, "")}</span>
                {entry.units.length > 1 ? <span className="m-count">{entry.units.length}</span> : null}
              </button>
            ))}
          </div>
        ))}
      </nav>
      {file ? (
        <MaterialViewer
          file={file}
          locator={file.path === props.spot?.path ? props.spot.locator : undefined}
          nonce={props.nonce}
          tools={props.onBeside ? <button type="button" className="icon-only" aria-label="Open beside the book" title="Beside the book" onClick={() => props.onBeside?.({ path: file.path, locator: props.spot?.path === file.path ? props.spot.locator : undefined })}><svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M10 4v16" /></svg></button> : null}
        />
      ) : <p className="status">Loading…</p>}
    </div>
  )
}
