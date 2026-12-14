import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { z } from "zod"
import { EditorState, type Extension } from "@codemirror/state"
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, drawSelection } from "@codemirror/view"
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import { HighlightStyle, StreamLanguage, bracketMatching, indentOnInput, syntaxHighlighting, type StreamParser } from "@codemirror/language"
import { python } from "@codemirror/lang-python"
import { javascript } from "@codemirror/lang-javascript"
import { markdown } from "@codemirror/lang-markdown"
import { css } from "@codemirror/lang-css"
import { html } from "@codemirror/lang-html"
import { c, cpp, csharp, java, kotlin, scala } from "@codemirror/legacy-modes/mode/clike"
import { rust } from "@codemirror/legacy-modes/mode/rust"
import { go } from "@codemirror/legacy-modes/mode/go"
import { julia } from "@codemirror/legacy-modes/mode/julia"
import { r } from "@codemirror/legacy-modes/mode/r"
import { shell } from "@codemirror/legacy-modes/mode/shell"
import { octave } from "@codemirror/legacy-modes/mode/octave"
import { yaml } from "@codemirror/legacy-modes/mode/yaml"
import { toml } from "@codemirror/legacy-modes/mode/toml"
import { standardSQL } from "@codemirror/legacy-modes/mode/sql"
import { lua } from "@codemirror/legacy-modes/mode/lua"
import { haskell } from "@codemirror/legacy-modes/mode/haskell"
import { ruby } from "@codemirror/legacy-modes/mode/ruby"
import { swift } from "@codemirror/legacy-modes/mode/swift"
import { cmake } from "@codemirror/legacy-modes/mode/cmake"
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile"
import { tags } from "@lezer/highlight"
import { api, apiDownload, apiParsed, StudioApiError } from "./api.js"
import { PageImage } from "./library.js"
import { Markdown } from "./chat.js"

const fileSchema = z.object({ path: z.string(), size: z.number(), kind: z.enum(["text", "pdf", "image", "notebook", "other"]) })
const pdfSchema = z.object({ path: z.string(), pages: z.number() })
const testSchema = z.object({ partId: z.string(), title: z.string(), command: z.string() })
const projectSchema = z.object({ folder: z.string(), title: z.string(), activityId: z.string().optional(), tests: z.array(testSchema), files: z.array(fileSchema) })
const projectsSchema = z.object({ projects: z.array(projectSchema) })
const contentSchema = z.object({ path: z.string(), content: z.string() })
const notebookOutputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string(), stream: z.string().optional() }),
  z.object({ type: z.literal("error"), text: z.string() }),
  z.object({ type: z.literal("image"), mime: z.string(), data: z.string() }),
])
const notebookSchema = z.object({ path: z.string(), language: z.string(), kernel: z.string().optional(), cells: z.array(z.object({ kind: z.enum(["code", "markdown", "raw"]), source: z.string(), count: z.number().optional(), outputs: z.array(notebookOutputSchema) })) })
const editorSchema = z.object({ command: z.array(z.string()).nullable(), system: z.array(z.string()) })
const openSchema = z.union([z.object({ opened: z.literal(true), command: z.array(z.string()) }), z.object({ needsApproval: z.literal(true), command: z.array(z.string()), folder: z.string() })])
const approvalSchema = z.object({ needsApproval: z.literal(true), command: z.array(z.string()), folder: z.string() })
const runSchema = z.object({ attempts: z.array(z.object({ partId: z.string(), score: z.number(), max: z.number(), feedback: z.string() }).passthrough()) }).passthrough()

export type CodeProject = z.infer<typeof projectSchema>
export type CodeSelection = { path: string; from: number; to: number; text: string; cell?: number }
type Output = { title: string; passed?: boolean; text: string; approval?: z.infer<typeof approvalSchema>; partId?: string; activityId?: string }

export function useCode(revision: number): CodeProject[] | null {
  const [projects, setProjects] = useState<CodeProject[] | null>(null)
  useEffect(() => {
    apiParsed(projectsSchema, "/code").then((result) => setProjects(result.projects), () => setProjects([]))
  }, [revision])
  return projects
}

const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword], color: "var(--code-keyword)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--code-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--code-number)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "var(--code-comment)", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.definition(tags.function(tags.variableName))], color: "var(--code-function)" },
  { tag: [tags.className, tags.typeName, tags.definition(tags.className)], color: "var(--code-type)" },
  { tag: [tags.self, tags.special(tags.variableName)], color: "var(--code-keyword)" },
])

const editorTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "13.5px", backgroundColor: "transparent", color: "var(--ink)" },
  ".cm-scroller": { fontFamily: "var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace)", lineHeight: "1.6" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--ink-3)", border: "none" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--accent) 6%, transparent)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "color-mix(in srgb, var(--accent) 22%, transparent) !important" },
  ".cm-cursor": { borderLeftColor: "var(--accent)" },
  "&.cm-focused": { outline: "none" },
})

const LEGACY: [RegExp, StreamParser<unknown>][] = [
  [/\.(c|h)$/, c], [/\.(cc|cpp|cxx|hpp|hh|hxx|cu|cuh|ino)$/, cpp], [/\.cs$/, csharp], [/\.java$/, java], [/\.kts?$/, kotlin], [/\.scala$/, scala],
  [/\.rs$/, rust], [/\.go$/, go], [/\.jl$/, julia], [/\.r$/i, r], [/\.(sh|bash|zsh)$/, shell], [/\.m$/, octave],
  [/\.ya?ml$/, yaml], [/\.toml$/, toml], [/\.sql$/, standardSQL], [/\.lua$/, lua], [/\.hs$/, haskell], [/\.rb$/, ruby], [/\.swift$/, swift],
  [/(^|\/)CMakeLists\.txt$|\.cmake$/, cmake], [/(^|\/)Dockerfile$/, dockerFile],
]

export function language(path: string): Extension {
  if (path.endsWith(".py") || path.endsWith(".pyi")) return python()
  if (/\.(m?js|cjs|jsx|json)$/.test(path)) return javascript({ jsx: path.endsWith("x") })
  if (/\.tsx?$/.test(path)) return javascript({ typescript: true, jsx: path.endsWith("x") })
  if (/\.(md|markdown)$/.test(path)) return markdown()
  if (/\.(css|scss)$/.test(path)) return css()
  if (/\.html?$/.test(path)) return html()
  const legacy = LEGACY.find(([test]) => test.test(path))
  return legacy ? StreamLanguage.define(legacy[1]) : []
}

export function languageByName(name: string): Extension {
  const key = name.toLowerCase()
  if (key.startsWith("python")) return python()
  if (key === "julia") return StreamLanguage.define(julia)
  if (key === "r") return StreamLanguage.define(r)
  if (key === "c++" || key.startsWith("cpp") || key === "xeus-cling") return StreamLanguage.define(cpp)
  if (key === "javascript" || key === "typescript") return javascript({ typescript: key === "typescript" })
  if (key === "octave" || key === "matlab") return StreamLanguage.define(octave)
  if (key === "rust") return StreamLanguage.define(rust)
  if (key === "go") return StreamLanguage.define(go)
  if (key === "scala") return StreamLanguage.define(scala)
  if (key === "java") return StreamLanguage.define(java)
  if (key === "bash" || key === "shell") return StreamLanguage.define(shell)
  return []
}

function baseName(path: string): string {
  return path.split("/").pop() ?? path
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

type TreeNode = { name: string; path: string; folder: boolean; kind: CodeProject["files"][number]["kind"]; children: TreeNode[] }

function buildTree(project: CodeProject): TreeNode[] {
  const root: TreeNode = { name: "", path: project.folder, folder: true, kind: "other", children: [] }
  for (const file of project.files) {
    const parts = file.path.slice(project.folder.length + 1).split("/")
    let node = root
    parts.forEach((part, index) => {
      const last = index === parts.length - 1
      const path = `${node.path}/${part}`
      let child = node.children.find((entry) => entry.name === part && entry.folder === !last)
      if (!child) {
        child = { name: part, path, folder: !last, kind: last ? file.kind : "other", children: [] }
        node.children.push(child)
      }
      node = child
    })
  }
  const sort = (nodes: TreeNode[]): TreeNode[] => nodes.sort((left, right) => Number(right.folder) - Number(left.folder) || left.name.localeCompare(right.name, undefined, { numeric: true })).map((node) => ({ ...node, children: sort(node.children) }))
  return sort(root.children)
}

const FILE_ICON: Record<string, ReactNode> = {
  text: <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />,
  pdf: <path d="M6 3h8l4 4v14H6zM14 3v4h4M8.5 16.5h7M8.5 12.5h4" />,
  image: <path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5h.01" />,
  notebook: <path d="M6 3h12v18H6zM9 3v18M12 8h3M12 12h3" />,
  other: <path d="M6 3h8l4 4v14H6zM14 3v4h4" />,
}

function TreeRows(props: { nodes: TreeNode[]; depth: number; open: string | null; closed: Set<string>; onToggle: (path: string) => void; onOpen: (path: string, kind: TreeNode["kind"]) => void }) {
  return (
    <>
      {props.nodes.map((node) => node.folder ? (
        <li key={node.path} role="treeitem" aria-expanded={!props.closed.has(node.path)}>
          <button type="button" className="code-file code-dir" style={{ paddingLeft: `${props.depth * 14 + 8}px` }} onClick={() => props.onToggle(node.path)}>
            <svg className={props.closed.has(node.path) ? "caret" : "caret open"} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            {node.name}
          </button>
          {props.closed.has(node.path) ? null : <ul role="group"><TreeRows {...props} nodes={node.children} depth={props.depth + 1} /></ul>}
        </li>
      ) : (
        <li key={node.path} role="treeitem" aria-selected={props.open === node.path}>
          <button type="button" className={`${props.open === node.path ? "code-file on" : "code-file"} kind-${node.kind}`} style={{ paddingLeft: `${props.depth * 14 + 22}px` }} disabled={node.kind === "other"} title={node.kind === "other" ? "This file can't be shown here" : undefined} onClick={() => props.onOpen(node.path, node.kind)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{FILE_ICON[node.kind]}</svg>
            {node.name}
          </button>
        </li>
      ))}
    </>
  )
}

function Tree(props: { project: CodeProject; open: string | null; onOpen: (path: string) => void }) {
  const nodes = useMemo(() => buildTree(props.project), [props.project])
  const [closed, setClosed] = useState<Set<string>>(() => {
    const deep = new Set<string>()
    const walk = (list: TreeNode[], depth: number) => list.forEach((node) => { if (node.folder) { if (depth > 0 && !props.open?.startsWith(`${node.path}/`)) deep.add(node.path); walk(node.children, depth + 1) } })
    walk(nodes, 0)
    return deep
  })
  const toggle = (path: string) => setClosed((current) => { const next = new Set(current); if (next.has(path)) next.delete(path); else next.add(path); return next })
  return <ul className="code-tree" role="tree"><TreeRows nodes={nodes} depth={0} open={props.open} closed={closed} onToggle={toggle} onOpen={(path) => props.onOpen(path)} /></ul>
}

function PdfView(props: { path: string }) {
  const [pages, setPages] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setPages(null)
    setError(null)
    apiParsed(pdfSchema, `/code/pdf?path=${encodeURIComponent(props.path)}`).then((result) => setPages(result.pages), (cause: unknown) => setError(message(cause)))
  }, [props.path])
  if (error) return <p className="error code-error">{error}</p>
  return <div className="code-doc m-scroll">{pages === null ? <div className="m-page loading" /> : Array.from({ length: pages }, (_, index) => <PageImage key={index} path={props.path} page={index + 1} endpoint="/code/pdf/page" />)}</div>
}

function ImageView(props: { path: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let made = ""
    setUrl(null)
    apiDownload(`/code/image?path=${encodeURIComponent(props.path)}`).then(({ blob }) => { made = URL.createObjectURL(blob); setUrl(made) }, (cause: unknown) => setError(message(cause)))
    return () => { if (made) URL.revokeObjectURL(made) }
  }, [props.path])
  if (error) return <p className="error code-error">{error}</p>
  return <div className="code-doc code-image">{url ? <img src={url} alt={baseName(props.path)} /> : null}</div>
}

function CellCode(props: { source: string; lang: Extension }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!host.current) return
    const view = new EditorView({ parent: host.current, state: EditorState.create({ doc: props.source, extensions: [EditorState.readOnly.of(true), EditorView.editable.of(false), syntaxHighlighting(highlight), editorTheme, props.lang, EditorView.lineWrapping] }) })
    return () => view.destroy()
  }, [props.source, props.lang])
  return <div className="nb-code" ref={host} />
}

function NotebookView(props: { path: string; onAsk: (text: string, code: CodeSelection) => void; onAttach: (code: CodeSelection) => void }) {
  const [notebook, setNotebook] = useState<z.infer<typeof notebookSchema> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setNotebook(null)
    setError(null)
    apiParsed(notebookSchema, `/code/notebook?path=${encodeURIComponent(props.path)}`).then(setNotebook, (cause: unknown) => setError(message(cause)))
  }, [props.path])
  const lang = useMemo(() => languageByName(notebook?.language ?? "python"), [notebook?.language])
  if (error) return <p className="error code-error">{error}</p>
  if (!notebook) return <div className="code-doc" />
  let codeIndex = 0
  return (
    <div className="code-doc nb">
      <div className="nb-column">
        {notebook.kernel ? <p className="nb-kernel">{notebook.kernel}</p> : null}
        {notebook.cells.map((cell, index) => {
          if (cell.kind === "markdown") return <div key={index} className="nb-cell nb-md md"><Markdown text={cell.source} /></div>
          if (cell.kind === "raw") return <pre key={index} className="nb-cell nb-raw">{cell.source}</pre>
          codeIndex += 1
          const selection: CodeSelection = { path: notebook.path, from: 1, to: Math.max(1, cell.source.split("\n").length), text: cell.source.slice(0, 8000), cell: index + 1 }
          return (
            <section key={index} className="nb-cell nb-code-cell" aria-label={`Cell ${codeIndex}`}>
              <div className="nb-input">
                <span className="nb-count" aria-hidden="true">[{cell.count ?? " "}]</span>
                <CellCode source={cell.source} lang={lang} />
                <div className="nb-tools">
                  <button type="button" onClick={() => props.onAsk("Explain this cell.", selection)}>Explain</button>
                  <button type="button" onClick={() => props.onAttach(selection)}>Ask…</button>
                </div>
              </div>
              {cell.outputs.length ? (
                <div className="nb-outputs">
                  {cell.outputs.map((output, at) => output.type === "image"
                    ? <img key={at} className="nb-image" alt={`Output of cell ${codeIndex}`} src={`data:${output.mime};base64,${output.data}`} />
                    : <pre key={at} className={output.type === "error" ? "nb-out error" : output.stream === "stderr" ? "nb-out stderr" : "nb-out"}>{output.text}</pre>)}
                </div>
              ) : null}
            </section>
          )
        })}
      </div>
    </div>
  )
}

const EDITOR_PRESETS = [["code"], ["cursor"], ["zed"], ["subl"], ["idea"], ["jupyter", "lab"]]

function splitCommand(text: string): string[] {
  return (text.match(/"[^"]*"|\S+/g) ?? []).map((part) => part.replace(/^"|"$/g, ""))
}

function EditorButton(props: { folder: string }) {
  const [settings, setSettings] = useState<z.infer<typeof editorSchema> | null>(null)
  const [menu, setMenu] = useState(false)
  const [draft, setDraft] = useState("")
  const [notice, setNotice] = useState<{ approval?: string[]; error?: string } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { apiParsed(editorSchema, "/code/editor").then(setSettings, () => setSettings({ command: null, system: [] })) }, [])
  useEffect(() => {
    if (!menu && !notice) return
    const close = (event: PointerEvent) => { if (event.target instanceof Node && !box.current?.contains(event.target)) { setMenu(false); setNotice(null) } }
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setMenu(false); setNotice(null) } }
    document.addEventListener("pointerdown", close)
    document.addEventListener("keydown", escape)
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape) }
  }, [menu, notice])

  const open = (approve: boolean) => {
    setNotice(null)
    api("/code/open", { body: { folder: props.folder, approve } }).then(() => setNotice(null), (cause: unknown) => {
      if (cause instanceof StudioApiError) {
        const parsed = openSchema.safeParse(cause.data)
        if (parsed.success && "needsApproval" in parsed.data) { setNotice({ approval: parsed.data.command }); return }
      }
      setNotice({ error: message(cause) })
    })
  }
  const choose = (command: string[] | null) => {
    apiParsed(editorSchema, "/code/editor", { method: "PUT", body: { command } }).then((next) => { setSettings(next); setMenu(false) }, (cause: unknown) => setNotice({ error: message(cause) }))
  }
  const current = settings?.command
  const name = current ? current.join(" ") : "System default"
  return (
    <div className="editor-open" ref={box}>
      <div className="split-button">
        <button type="button" title={`Open this project with ${name}`} onClick={() => open(false)}>
          <svg className="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
          Open in editor
        </button>
        <button type="button" className="split-more" aria-label="Choose editor" aria-expanded={menu} onClick={() => { setMenu(!menu); setDraft(current?.join(" ") ?? "") }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
      </div>
      {menu ? (
        <div className="editor-menu" role="dialog" aria-label="Editor">
          <p className="mini-head">Open with</p>
          <button type="button" className="model-row" onClick={() => choose(null)}><span>System default</span>{current ? null : CHECK}</button>
          {EDITOR_PRESETS.map((preset) => (
            <button key={preset.join(" ")} type="button" className="model-row" onClick={() => choose(preset)}><span className="mono">{preset.join(" ")}</span>{current?.join(" ") === preset.join(" ") ? CHECK : null}</button>
          ))}
          <form className="editor-custom" onSubmit={(event) => { event.preventDefault(); const parts = splitCommand(draft); if (parts.length) choose(parts) }}>
            <input aria-label="Editor command" placeholder="Another command" value={draft} onChange={(event) => setDraft(event.target.value)} />
            <button type="submit" disabled={!splitCommand(draft).length}>Use</button>
          </form>
        </div>
      ) : null}
      {notice ? (
        <div className="editor-menu editor-notice" role="alertdialog" aria-label={notice.approval ? "Allow this command?" : "Couldn't open"}>
          {notice.approval ? (
            <>
              <p className="mini-head">Allow this command?</p>
              <pre className="output">{notice.approval.join(" ")}</pre>
              <div className="editor-notice-row"><button type="button" onClick={() => setNotice(null)}>Cancel</button><button type="button" className="primary" onClick={() => open(true)}>Open</button></div>
            </>
          ) : <p className="error">{notice.error}</p>}
        </div>
      ) : null}
    </div>
  )
}

const CHECK = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>

export function CodeView(props: { projects: CodeProject[]; initial?: string; onAsk: (text: string, code: CodeSelection) => void; onAttach: (code: CodeSelection) => void }) {
  const first = props.initial ?? props.projects[0]?.files.find((file) => file.kind === "text" && !/(^|\/)(test|README)/i.test(file.path.split("/").pop() ?? ""))?.path ?? props.projects[0]?.files[0]?.path ?? null
  const [path, setPath] = useState<string | null>(first)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pick, setPick] = useState<(CodeSelection & { x: number; y: number }) | null>(null)
  const [output, setOutput] = useState<Output | null>(null)
  const [running, setRunning] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const log = useRef<HTMLPreElement>(null)
  const view = useRef<EditorView | null>(null)
  const pathRef = useRef(path)
  pathRef.current = path

  const project = props.projects.find((entry) => path?.startsWith(`${entry.folder}/`)) ?? props.projects[0]
  const kind = props.projects.flatMap((entry) => entry.files).find((file) => file.path === path)?.kind ?? "text"

  const save = () => {
    const current = view.current
    const target = pathRef.current
    if (!current || !target) return
    const content = current.state.doc.toString()
    api("/code/file", { method: "PUT", body: { path: target, content } }).then(() => { setDirty(false) }, (cause: unknown) => setError(message(cause)))
  }
  const saveRef = useRef(save)
  saveRef.current = save

  useEffect(() => {
    if (!path || !host.current || kind !== "text") { setPick(null); return }
    let cancelled = false
    setError(null)
    setPick(null)
    apiParsed(contentSchema, `/code/file?path=${encodeURIComponent(path)}`).then((file) => {
      if (cancelled || !host.current) return
      view.current?.destroy()
      setDirty(false)
      view.current = new EditorView({
        parent: host.current,
        state: EditorState.create({
          doc: file.content,
          extensions: [
            lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), drawSelection(), history(), indentOnInput(), bracketMatching(),
            keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { saveRef.current(); return true } }, indentWithTab, ...defaultKeymap, ...historyKeymap]),
            syntaxHighlighting(highlight), editorTheme, language(file.path),
            EditorView.updateListener.of((update) => {
              if (update.docChanged) setDirty(true)
              if (!update.selectionSet && !update.docChanged) return
              const range = update.state.selection.main
              if (range.empty) { setPick(null); return }
              const box = host.current?.getBoundingClientRect()
              const at = update.view.coordsAtPos(range.head)
              const text = update.state.sliceDoc(range.from, range.to)
              if (!box || !at || !text.trim()) { setPick(null); return }
              setPick({ path: file.path, from: update.state.doc.lineAt(range.from).number, to: update.state.doc.lineAt(range.to).number, text, x: Math.min(at.left - box.left, box.width - 280), y: at.bottom - box.top + 6 })
            }),
          ],
        }),
      })
    }, (cause: unknown) => { if (!cancelled) setError(message(cause)) })
    return () => { cancelled = true }
  }, [path, kind])

  useEffect(() => () => view.current?.destroy(), [])
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [output])

  const run = (activityId: string, partId: string, title: string, approve: boolean) => {
    if (dirty) save()
    setRunning(true)
    setOutput({ title, text: "" })
    api(`/activities/${activityId}/parts/${partId}/run`, { body: { approve } }).then((result) => {
      const attempt = runSchema.parse(result).attempts.filter((entry) => entry.partId === partId).pop()
      setOutput({ title, passed: attempt ? attempt.score >= attempt.max : undefined, text: attempt?.feedback || "No output." })
    }, (cause: unknown) => {
      if (cause instanceof StudioApiError) {
        const parsed = approvalSchema.safeParse(cause.data)
        if (parsed.success) { setOutput({ title, text: "", approval: parsed.data, partId, activityId }); return }
      }
      setOutput({ title, passed: false, text: message(cause) })
    }).finally(() => setRunning(false))
  }

  const askAbout = (text: string) => {
    if (!pick) return
    props.onAsk(text, { path: pick.path, from: pick.from, to: pick.to, text: pick.text })
  }

  if (!props.projects.length) return <div className="code-empty"><p className="dim">No code projects yet</p></div>

  return (
    <div className={output ? "code-view with-output" : "code-view"}>
      <aside className="code-side" aria-label="Files">
        {props.projects.map((entry) => (
          <section key={entry.folder} className="code-project">
            <h3>{entry.title}</h3>
            <Tree project={entry} open={path} onOpen={(next) => { if (dirty) save(); setPath(next) }} />
          </section>
        ))}
      </aside>
      <section className="code-main">
        <div className="code-head">
          <span className="code-path">{path ? path.slice((project?.folder.length ?? -1) + 1) : ""}</span>
          {dirty ? <span className="code-dirty" aria-label="Unsaved" title="Unsaved" /> : null}
          <span className="push" />
          {kind === "text" ? <button type="button" disabled={!dirty} onClick={save}>Save</button> : null}
          {project ? <EditorButton folder={project.folder} /> : null}
          {project?.activityId && project.tests.length ? project.tests.map((test) => (
            <button key={test.partId} type="button" className="primary" disabled={running} title={test.command} onClick={() => run(project.activityId ?? "", test.partId, test.title, false)}>
              <svg className="icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5v14l12-7z" /></svg>{project.tests.length > 1 ? test.title : "Run tests"}
            </button>
          )) : null}
        </div>
        {kind === "pdf" && path ? <PdfView path={path} /> : null}
        {kind === "image" && path ? <ImageView path={path} /> : null}
        {kind === "notebook" && path ? <NotebookView path={path} onAsk={props.onAsk} onAttach={props.onAttach} /> : null}
        <div className="code-editor" ref={host} hidden={kind !== "text"}>
          {pick ? (
            <div className="code-pick" style={{ left: `${Math.max(8, pick.x)}px`, top: `${pick.y}px` }} role="menu">
              <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => askAbout("Explain this code.")}>Explain</button>
              <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => askAbout("Why might this be wrong?")}>Find the bug</button>
              <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => props.onAttach({ path: pick.path, from: pick.from, to: pick.to, text: pick.text })}>Ask…</button>
            </div>
          ) : null}
        </div>
        {error ? <p className="error code-error">{error}</p> : null}
      </section>
      {output ? (
        <section className="code-output" aria-label="Output">
          <div className="code-head">
            <span className={output.passed === undefined ? "code-status" : output.passed ? "code-status pass" : "code-status fail"}>{running ? "Running…" : output.approval ? "Allow this command?" : output.passed ? "Passed" : output.passed === false ? "Failed" : output.title}</span>
            <span className="push" />
            <button type="button" aria-label="Close" title="Close" onClick={() => setOutput(null)}>
              <svg className="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          {output.approval ? (
            <div className="code-approve">
              <pre className="output">{output.approval.command.join(" ")}</pre>
              <p className="dim">in {output.approval.folder}</p>
              <button type="button" className="primary" onClick={() => run(output.activityId ?? "", output.partId ?? "", output.title, true)}>Run</button>
            </div>
          ) : <pre ref={log} className="output">{output.text}</pre>}
        </section>
      ) : null}
    </div>
  )
}
