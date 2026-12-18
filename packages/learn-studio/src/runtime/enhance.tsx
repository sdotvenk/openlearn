import { createRoot } from "react-dom/client"
import { viewSpecSchema } from "@openwork/learn-mcp/spec"
import { SpecView } from "@openwork/learn-mcp/view"
import { mountBlocks } from "./blocks.js"
import { post } from "./bridge.js"
import { mountKit } from "./kit.js"
import { blockSpec } from "./markup.js"
import { renderMath } from "./math.js"

const ELEMENT_KINDS: Record<string, string> = { "ol-graph": "graph", "ol-steps": "steps", "ol-quiz": "quiz", "ol-diagram": "diagram", "ol-progress": "progress" }

function sendQuizResults(text: string) {
  post({ type: "quiz-results", text })
  return Promise.resolve()
}

function mountElements(root: ParentNode) {
  for (const [tag, kind] of Object.entries(ELEMENT_KINDS)) {
    for (const element of root.querySelectorAll<HTMLElement>(`${tag}:not([data-ol-mounted])`)) {
      element.dataset.olMounted = "true"
      const raw = blockSpec(element)
      if (!raw.ok) {
        element.textContent = raw.error
        continue
      }
      const parsed = viewSpecSchema.safeParse(raw.value && typeof raw.value === "object" ? { ...raw.value, kind } : raw.value)
      if (!parsed.success) {
        element.textContent = `This ${kind} could not be drawn: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`
        continue
      }
      createRoot(element).render(<SpecView spec={parsed.data} onSendResults={sendQuizResults} />)
    }
  }
}

/** Draws every block, control and formula under root that is not drawn yet. Blocks read their markup before math is typeset over it. */
export function enhance(root: ParentNode) {
  mountKit(root)
  mountBlocks(root)
  mountElements(root)
  renderMath(root)
}

const sources = new WeakMap<Node, string>()

function sourceOf(node: Node): string {
  return node instanceof Element ? node.outerHTML : `#${node.nodeType}:${node.textContent ?? ""}`
}

export function patchChildren(container: Element, html: string) {
  const template = document.createElement("template")
  template.innerHTML = html
  const incoming = Array.from(template.content.childNodes)
  const current = Array.from(container.childNodes)
  let same = 0
  while (same < incoming.length && same < current.length) {
    const node = current[same]
    const next = incoming[same]
    if (!node || !next || sources.get(node) !== sourceOf(next)) break
    same += 1
  }
  for (const stale of current.slice(same)) stale.remove()
  for (const node of incoming.slice(same)) {
    sources.set(node, sourceOf(node))
    container.append(node)
  }
}
