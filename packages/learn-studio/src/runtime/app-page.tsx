import katexCss from "katex/dist/katex.min.css?inline"
import viewCss from "@openwork/learn-mcp/view/theme.css?inline"
import appCss from "./app.css?inline"
import blocksCss from "./blocks.css?inline"
import kitCss from "./kit.css?inline"
import { enhance } from "./enhance.js"
import { kitState } from "./kit.js"

const VIEW_TAGS = "ol-graph, ol-steps, ol-quiz, ol-diagram, ol-progress"

function scopedViewCss(): string {
  return `:where(${VIEW_TAGS}) { ${viewCss.replace(/:root\s*\{[^}]*\}/, "").replace(/(^|\})\s*body\s*\{[^}]*\}/, "$1")} }`
}

function installStyles() {
  const style = document.createElement("style")
  style.textContent = `${katexCss}\n${appCss}\n${scopedViewCss()}\n${blocksCss}\n${kitCss}`
  document.head.prepend(style)
}

function keepState() {
  let timer: number | undefined
  kitState.watch((values) => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => window.parent.postMessage({ source: "openlearn-app", type: "kit-state", value: values }, "*"), 250)
  })
}

function watchPage() {
  const pending = new Set<Element>()
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.target instanceof Element && record.target.closest("[data-ol-mounted]")) continue
      for (const node of record.addedNodes) if (node instanceof Element) pending.add(node)
    }
    if (!pending.size) return
    queueMicrotask(() => {
      for (const node of pending) if (node.isConnected) enhance(node.parentNode ?? node)
      pending.clear()
    })
  }).observe(document.body, { childList: true, subtree: true })
}

function start() {
  enhance(document.body)
  watchPage()
}

export function startApp() {
  installStyles()
  keepState()
  if (document.body) start()
  else document.addEventListener("DOMContentLoaded", start)
}
