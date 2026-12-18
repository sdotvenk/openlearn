import { z } from "zod"

type Kind = "string" | "number" | "boolean" | "pair"

type Child = {
  key: string
  many?: boolean
  shape?: Shape
  plain?: boolean
}

export type Shape = {
  kinds?: Record<string, Kind>
  children?: Record<string, Child>
  content?: string
  plain?: boolean
  finish?: (spec: Record<string, unknown>, element: Element) => Record<string, unknown>
}

const camel = (name: string) => name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())

function coerce(value: string, kind: Kind): unknown {
  const trimmed = value.trim()
  if (kind === "boolean") return trimmed === "" || trimmed.toLowerCase() === "true"
  if (kind === "number") {
    const number = Number(trimmed)
    return trimmed !== "" && Number.isFinite(number) ? number : trimmed
  }
  if (kind === "pair") {
    const parts = trimmed.replace(/^\[|\]$/g, "").split(/[\s,]+/).filter(Boolean).map(Number)
    return parts.length === 2 && parts.every(Number.isFinite) ? parts : trimmed
  }
  return value
}

function fieldFor(name: string, shape: Shape): string {
  const key = camel(name)
  const known = Object.keys(shape.kinds ?? {}).find((field) => field.toLowerCase() === key.toLowerCase())
  return known ?? key
}

function contentOf(element: Element, plain: boolean | undefined): string {
  return (plain ? element.textContent ?? "" : element.innerHTML).trim()
}

export function readMarkup(element: Element, shape: Shape): Record<string, unknown> {
  const spec: Record<string, unknown> = {}
  for (const attribute of Array.from(element.attributes)) {
    if (attribute.name.startsWith("data-") || attribute.name === "class" || attribute.name === "style") continue
    const key = fieldFor(attribute.name, shape)
    spec[key] = coerce(attribute.value, shape.kinds?.[key] ?? "string")
  }
  const rest = element.cloneNode(true)
  if (!(rest instanceof Element)) return spec
  for (const child of Array.from(rest.children)) {
    const rule = shape.children?.[child.tagName.toLowerCase()]
    if (!rule) continue
    const value = rule.shape ? readMarkup(child, rule.shape) : contentOf(child, rule.plain)
    if (rule.many) {
      const existing = spec[rule.key]
      spec[rule.key] = [...(Array.isArray(existing) ? existing : []), value]
    } else {
      spec[rule.key] = value
    }
    child.remove()
  }
  if (shape.content && spec[shape.content] === undefined) {
    const content = contentOf(rest, shape.plain)
    if (content) spec[shape.content] = content
  }
  return shape.finish ? shape.finish(spec, element) : spec
}

const step = (plain: boolean): Shape => ({ content: "body", plain, children: { "ol-work": { key: "work", plain } } })

const choiceList = z.array(z.object({ text: z.string().default(""), correct: z.boolean().optional() }))

function finishQuestion(spec: Record<string, unknown>): Record<string, unknown> {
  const choices = choiceList.catch([]).parse(spec.choices ?? [])
  const next: Record<string, unknown> = { ...spec, choices: choices.map((choice) => choice.text) }
  const right = choices.findIndex((choice) => choice.correct)
  if (next.answer === undefined && right >= 0) next.answer = right
  if (next.kind === undefined) next.kind = choices.length ? "choice" : next.modelAnswer !== undefined ? "short" : "numeric"
  return next
}

function finishTable(spec: Record<string, unknown>, element: Element): Record<string, unknown> {
  const table = element.querySelector("table")
  if (!table || spec.rows) return spec
  const rows = Array.from(table.querySelectorAll("tr"))
  const head = table.querySelector("thead tr") ?? (rows[0]?.querySelector("td") ? null : rows[0]) ?? null
  const cells = (row: Element) => Array.from(row.children).filter((cell) => cell.tagName === "TD" || cell.tagName === "TH").map((cell) => cell.innerHTML.trim())
  const caption = table.querySelector("caption")?.innerHTML.trim()
  return {
    ...spec,
    ...(caption && spec.caption === undefined ? { caption } : {}),
    ...(head ? { columns: cells(head) } : {}),
    rows: rows.filter((row) => row !== head).map(cells),
  }
}

function finishDialogue(spec: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(spec.roles) || !Array.isArray(spec.lines)) return spec
  const roles = z.array(z.object({ role: z.string() }).passthrough()).catch([]).parse(spec.lines)
  const names = [...new Set(roles.map((line) => line.role))]
  return { ...spec, roles: names.map((name) => ({ name })) }
}

function finishCode(spec: Record<string, unknown>, element: Element): Record<string, unknown> {
  if (spec.code !== undefined) return spec
  const pre = element.querySelector(":scope > pre")
  return { ...spec, code: (pre ?? element).textContent?.replace(/^\n+|\s+$/g, "") ?? "" }
}

const side: Shape = { content: "text" }

export const MARKUP: Record<string, Shape> = {
  "ol-graph": {
    kinds: { domain: "pair", range: "pair", xLabel: "string", yLabel: "string" },
    children: {
      "ol-fn": { key: "functions", many: true, shape: { content: "expr", plain: true } },
      "ol-param": { key: "params", many: true, shape: { kinds: { min: "number", max: "number", value: "number", step: "number" } } },
      "ol-point": { key: "points", many: true, shape: { kinds: { x: "number", y: "number" }, content: "label", plain: true } },
    },
  },
  "ol-steps": {
    children: {
      "ol-problem": { key: "problem", plain: true },
      "ol-step": { key: "steps", many: true, shape: step(true) },
      "ol-conclusion": { key: "conclusion", plain: true },
    },
  },
  "ol-quiz": {
    children: {
      "ol-instructions": { key: "instructions", plain: true },
      "ol-question": {
        key: "questions",
        many: true,
        shape: {
          kinds: { answer: "number", tolerance: "number" },
          content: "prompt",
          plain: true,
          children: {
            "ol-choice": { key: "choices", many: true, shape: { kinds: { correct: "boolean" }, content: "text", plain: true } },
            "ol-explain": { key: "explanation", plain: true },
            "ol-model-answer": { key: "modelAnswer", plain: true },
          },
          finish: finishQuestion,
        },
      },
    },
  },
  "ol-diagram": {
    children: {
      "ol-node": { key: "nodes", many: true, shape: { kinds: { emphasis: "boolean" }, content: "label", plain: true } },
      "ol-edge": { key: "edges", many: true, shape: { content: "label", plain: true } },
    },
  },
  "ol-table": { kinds: { rowHeaders: "boolean", recall: "boolean" }, finish: finishTable },
  "ol-match": {
    children: {
      "ol-pair": { key: "pairs", many: true, shape: { children: { "ol-left": { key: "left", shape: side }, "ol-right": { key: "right", shape: side } } } },
      "ol-prompt": { key: "prompt" },
    },
  },
  "ol-cards": {
    children: { "ol-card": { key: "cards", many: true, shape: { children: { "ol-front": { key: "front" }, "ol-back": { key: "back" } } } } },
  },
  "ol-example": {
    kinds: { tryFirst: "boolean" },
    children: {
      "ol-problem": { key: "problem" },
      "ol-step": { key: "steps", many: true, shape: step(false) },
      "ol-answer": { key: "answer" },
    },
  },
  "ol-figure": {
    kinds: { quiz: "boolean" },
    children: { "ol-region": { key: "regions", many: true, shape: { kinds: { x: "number", y: "number", w: "number", h: "number" }, content: "label", plain: true } } },
  },
  "ol-code": {
    kinds: { editable: "boolean" },
    children: { "ol-output": { key: "output", plain: true }, "ol-note": { key: "note" } },
    finish: finishCode,
  },
  "ol-audio": { kinds: { rate: "number", repeat: "boolean" }, content: "text", plain: true },
  "ol-dialogue": {
    kinds: { practice: "boolean" },
    children: {
      "ol-role": { key: "roles", many: true, shape: { kinds: { voice: "number" }, content: "name", plain: true } },
      "ol-line": { key: "lines", many: true, shape: { content: "text", plain: true } },
    },
    finish: finishDialogue,
  },
}

export function blockSpec(element: HTMLElement): { ok: true; value: unknown } | { ok: false; error: string } {
  const tag = element.tagName.toLowerCase()
  if (element.dataset.spec !== undefined) {
    try {
      return { ok: true, value: JSON.parse(element.dataset.spec) }
    } catch {
      return { ok: false, error: `This ${tag.slice(3)} block's data is not valid JSON.` }
    }
  }
  const shape = MARKUP[tag]
  return shape ? { ok: true, value: readMarkup(element, shape) } : { ok: true, value: {} }
}
