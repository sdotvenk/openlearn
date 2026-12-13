import katex from "katex"
import katexCss from "katex/dist/katex.min.css?inline"
import { createRoot } from "react-dom/client"
import { viewSpecSchema } from "@openwork/learn-mcp/spec"
import { SpecView } from "@openwork/learn-mcp/view"
import viewCss from "@openwork/learn-mcp/view/theme.css?inline"
import runtimeCss from "./runtime.css?inline"

const ELEMENT_KINDS: Record<string, string> = { "ol-graph": "graph", "ol-steps": "steps", "ol-quiz": "quiz", "ol-diagram": "diagram", "ol-progress": "progress" }
const SOURCE = "openlearn-book"

function post(message: Record<string, unknown>) {
  window.parent.postMessage({ source: SOURCE, ...message }, "*")
}

function installStyles() {
  const style = document.createElement("style")
  style.textContent = `${katexCss}\n${viewCss}\n${runtimeCss}`
  document.head.prepend(style)
}

function renderMath(root: ParentNode) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const targets: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text && /\\\(|\\\[/.test(node.data) && !node.parentElement?.closest("script,style,textarea,code,pre,.katex")) targets.push(node)
  }
  for (const node of targets) {
    const parts = node.data.split(/(\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/)
    const fragment = document.createDocumentFragment()
    for (const part of parts) {
      const display = part.startsWith("\\[")
      if (part.startsWith("\\(") || display) {
        const holder = document.createElement(display ? "div" : "span")
        katex.render(part.slice(2, -2), holder, { displayMode: display, throwOnError: false })
        fragment.append(holder)
      } else if (part) {
        fragment.append(part)
      }
    }
    node.replaceWith(fragment)
  }
}

function sendQuizResults(text: string) {
  post({ type: "quiz-results", text })
  return Promise.resolve()
}

function mountElements(root: ParentNode) {
  for (const [tag, kind] of Object.entries(ELEMENT_KINDS)) {
    for (const element of root.querySelectorAll<HTMLElement>(`${tag}:not([data-ol-mounted])`)) {
      element.dataset.olMounted = "true"
      let raw: unknown
      try {
        raw = JSON.parse(element.dataset.spec ?? "{}")
      } catch {
        element.textContent = "This element's data is not valid JSON."
        continue
      }
      const parsed = viewSpecSchema.safeParse(raw && typeof raw === "object" ? { ...raw, kind } : raw)
      if (!parsed.success) {
        element.textContent = `This ${kind} could not be drawn: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`
        continue
      }
      createRoot(element).render(<SpecView spec={parsed.data} onSendResults={sendQuizResults} />)
    }
  }
}

function enhance(root: ParentNode) {
  renderMath(root)
  mountElements(root)
}

function reportSelection() {
  const selection = document.getSelection()
  const text = selection?.toString().trim() ?? ""
  if (!selection || selection.rangeCount === 0 || text.length < 2) {
    post({ type: "clear" })
    return
  }
  const anchor = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement
  const passage = anchor?.closest<HTMLElement>("[data-ol-id]")
  if (!passage || passage.closest(".ol-preview")) return
  const rect = selection.getRangeAt(0).getBoundingClientRect()
  post({ type: "selection", text: text.slice(0, 4000), olId: passage.dataset.olId, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom } })
}

function previewFor(requestId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.ol-preview[data-request="${CSS.escape(requestId)}"]`)
}

function showPreview(message: { requestId: string; olId: string; state: string; html?: string; error?: string; label?: string }) {
  let preview = previewFor(message.requestId)
  if (!preview) {
    const passage = document.querySelector(`[data-ol-id="${CSS.escape(message.olId)}"]`)
    if (!passage) return
    preview = document.createElement("aside")
    preview.className = "ol-preview"
    preview.dataset.request = message.requestId
    passage.after(preview)
  }
  preview.replaceChildren()
  const head = document.createElement("div")
  head.className = "ol-preview-head"
  head.textContent = message.label ?? "OpenLearn"
  preview.append(head)
  const body = document.createElement("div")
  body.className = "ol-preview-body"
  if (message.state === "loading") body.textContent = "Working on it…"
  else if (message.state === "error") body.textContent = message.error ?? "That did not work."
  else body.innerHTML = message.html ?? ""
  preview.append(body)
  if (message.state === "ready") {
    enhance(body)
    const actions = document.createElement("div")
    actions.className = "ol-preview-actions"
    const keep = document.createElement("button")
    keep.textContent = "Keep in book"
    keep.className = "primary"
    keep.onclick = () => post({ type: "keep", requestId: message.requestId })
    const dismiss = document.createElement("button")
    dismiss.textContent = "Dismiss"
    dismiss.onclick = () => post({ type: "dismiss", requestId: message.requestId })
    actions.append(keep, dismiss)
    preview.append(actions)
  }
  if (message.state === "error") {
    const close = document.createElement("button")
    close.textContent = "Close"
    close.onclick = () => preview?.remove()
    preview.append(close)
  }
  preview.scrollIntoView({ block: "nearest", behavior: "smooth" })
}

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return
  const data: unknown = event.data
  if (!data || typeof data !== "object" || !("type" in data)) return
  if (data.type === "preview" && "requestId" in data && "olId" in data && "state" in data) {
    showPreview({
      requestId: String(data.requestId),
      olId: String(data.olId),
      state: String(data.state),
      html: "html" in data && typeof data.html === "string" ? data.html : undefined,
      error: "error" in data && typeof data.error === "string" ? data.error : undefined,
      label: "label" in data && typeof data.label === "string" ? data.label : undefined,
    })
  }
  if (data.type === "remove-preview" && "requestId" in data) previewFor(String(data.requestId))?.remove()
})

document.addEventListener("mouseup", () => setTimeout(reportSelection, 0))
document.addEventListener("touchend", () => setTimeout(reportSelection, 0))
document.addEventListener("keyup", (event) => {
  if (event.shiftKey || event.key.startsWith("Arrow")) reportSelection()
})

installStyles()
enhance(document.body)
post({ type: "ready" })
