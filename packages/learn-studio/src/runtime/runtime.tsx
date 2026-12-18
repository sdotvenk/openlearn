import katexCss from "katex/dist/katex.min.css?inline"
import viewCss from "@openwork/learn-mcp/view/theme.css?inline"
import blocksCss from "./blocks.css?inline"
import bookCss from "./book.css?inline"
import kitCss from "./kit.css?inline"
import { enhance, patchChildren } from "./enhance.js"
import { startApp } from "./app-page.js"
import { inApp, post } from "./bridge.js"

function installStyles() {
  const style = document.createElement("style")
  style.textContent = `${katexCss}\n${viewCss}\n${blocksCss}\n${kitCss}\n${bookCss}`
  document.head.prepend(style)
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

function part(preview: HTMLElement, className: string, tag = "div"): HTMLElement {
  const existing = preview.querySelector<HTMLElement>(`:scope > .${className}`)
  if (existing) return existing
  const element = document.createElement(tag)
  element.className = className
  preview.append(element)
  return element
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
  const first = !preview.childElementCount
  part(preview, "ol-preview-head").textContent = message.label ?? "OpenLearn"
  const body = part(preview, "ol-preview-body")
  preview.querySelector(":scope > .ol-preview-actions")?.remove()
  preview.classList.toggle("streaming", message.state === "streaming" || message.state === "loading")
  if (message.state === "loading") body.textContent = "Working on it…"
  else if (message.state === "error") body.textContent = message.error ?? "That did not work."
  else {
    if (body.dataset.streamed !== "true") body.replaceChildren()
    body.dataset.streamed = "true"
    patchChildren(body, message.html ?? "")
    enhance(body)
  }
  if (message.state === "ready") {
    const actions = part(preview, "ol-preview-actions")
    const keep = document.createElement("button")
    keep.textContent = "Keep in book"
    keep.className = "primary"
    keep.onclick = () => post({ type: "keep", requestId: message.requestId })
    const dismiss = document.createElement("button")
    dismiss.textContent = "Dismiss"
    dismiss.onclick = () => post({ type: "dismiss", requestId: message.requestId })
    actions.append(keep, dismiss)
  }
  if (message.state === "error") {
    const actions = part(preview, "ol-preview-actions")
    const close = document.createElement("button")
    close.textContent = "Close"
    close.onclick = () => preview?.remove()
    actions.append(close)
  }
  if (first || message.state !== "streaming") preview.scrollIntoView({ block: "nearest", behavior: "smooth" })
}

function startBook() {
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
    if (data.type === "goto" && "olId" in data) goTo(String(data.olId))
    if (data.type === "theme" && "css" in data && typeof data.css === "string") {
      let theme = document.querySelector<HTMLStyleElement>("style[data-openlearn-theme]")
      if (!theme) {
        theme = document.createElement("style")
        theme.dataset.openlearnTheme = ""
        document.head.append(theme)
      }
      theme.textContent = data.css
    }
    if (data.type === "style" && "css" in data && typeof data.css === "string") {
      let style = document.getElementById("ol-reading")
      if (!style) {
        style = document.createElement("style")
        style.id = "ol-reading"
        document.head.append(style)
      }
      style.textContent = data.css
    }
  })

  function goTo(olId: string) {
    const target = document.querySelector<HTMLElement>(`[data-ol-id="${CSS.escape(olId)}"]`)
    if (!target) return
    target.scrollIntoView({ block: "start", behavior: "smooth" })
    target.classList.remove("ol-flash")
    void target.offsetWidth
    target.classList.add("ol-flash")
    window.setTimeout(() => target.classList.remove("ol-flash"), 1800)
  }

  function watchPosition() {
    const headings = [...document.querySelectorAll<HTMLElement>("h2[data-ol-id], h3[data-ol-id]")]
    if (!headings.length) return
    let last = ""
    const report = () => {
      let current = headings[0]
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top < 120) current = heading
        else break
      }
      const olId = current?.dataset.olId ?? ""
      if (olId && olId !== last) {
        last = olId
        post({ type: "position", olId })
      }
    }
    window.addEventListener("scroll", report, { passive: true })
    report()
  }

  document.addEventListener("mouseup", () => setTimeout(reportSelection, 0))
  document.addEventListener("touchend", () => setTimeout(reportSelection, 0))
  document.addEventListener("keyup", (event) => {
    if (event.shiftKey || event.key.startsWith("Arrow")) reportSelection()
  })

  installStyles()
  enhance(document.body)
  watchPosition()
  post({ type: "ready" })
}

if (inApp()) startApp()
else startBook()
