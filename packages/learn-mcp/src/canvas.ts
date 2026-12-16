import { z } from "zod"
import { viewSpecSchema } from "./spec.js"

export const CANVAS_VERSION = 1
export const MAX_CANVAS_OBJECTS = 500
export const MAX_OPS_PER_APPLY = 200

const finite = z.number().finite()
const objectId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Ids use letters, digits, - and _, up to 64 characters.")

const placement = {
  id: objectId,
  x: finite,
  y: finite,
  w: finite.positive().optional(),
  h: finite.positive().optional(),
  group: z.string().max(64).optional(),
  layer: z.number().int().min(0).max(100).default(1),
  owner: z.enum(["agent", "student"]).default("agent"),
  name: z.string().max(80).optional().describe("What the student calls it, such as 'the attention map'. Voice and chat refer to objects by name."),
  data: z.record(z.string(), z.unknown()).optional().describe("Results an activity leaves behind, such as answers or scores."),
}

export const canvasObjectSchema = z.discriminatedUnion("type", [
  z.object({ ...placement, type: z.literal("text"), text: z.string().max(4000), size: z.number().min(8).max(96).default(16), emphasis: z.boolean().default(false) }),
  z.object({ ...placement, type: z.literal("math"), latex: z.string().max(2000), size: z.number().min(8).max(96).default(20) }),
  z.object({ ...placement, type: z.literal("shape"), shape: z.enum(["rect", "ellipse"]).default("rect"), label: z.string().max(400).optional(), tone: z.enum(["plain", "accent", "good", "warn"]).default("plain") }),
  z.object({ ...placement, type: z.literal("arrow"), x2: finite, y2: finite, label: z.string().max(200).optional() }),
  z.object({ ...placement, type: z.literal("ink"), points: z.array(z.tuple([finite, finite])).max(4000), color: z.string().max(32).optional() }),
  z.object({ ...placement, type: z.literal("view"), spec: viewSpecSchema }),
  z.object({ ...placement, type: z.literal("web"), html: z.string().max(200_000).describe("A self-contained page: HTML, SVG, canvas or WebGL. Runs sandboxed with no network.") }),
  z.object({ ...placement, type: z.literal("input"), prompt: z.string().max(1200), answer: z.enum(["text", "number", "choice", "ink"]).default("text"), choices: z.array(z.string().max(300)).max(8).default([]) }),
  z.object({ ...placement, type: z.literal("excerpt"), path: z.string().max(300), citation: z.string().max(300), text: z.string().max(4000) }),
  z.object({ ...placement, type: z.literal("artifact"), ref: z.string().regex(/^(media|deck|file):[^\0]{1,300}$/).describe("Something made for the course: media:<id> (a media_save lesson), deck:<id> (flashcards) or file:artifacts/<path> (a rendered video, audio, image or document).") }),
  z.object({ ...placement, type: z.literal("app"), appId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/).describe("A course app saved with app_save, running live on the canvas.") }),
])

export type CanvasObject = z.infer<typeof canvasObjectSchema>
export type CanvasObjectType = CanvasObject["type"]

export const timelineStepSchema = z.object({
  at: z.number().min(0).max(600_000).describe("Milliseconds from the start of the animation."),
  target: objectId,
  effect: z.enum(["appear", "highlight", "move", "fade"]),
  to: z.object({ x: finite, y: finite }).optional(),
  duration: z.number().min(0).max(10_000).default(400),
  cue: z.string().max(600).optional().describe("Narration spoken or captioned when this step plays."),
})

export const sceneSchema = z.object({
  version: z.literal(CANVAS_VERSION).default(CANVAS_VERSION),
  id: objectId,
  title: z.string().max(160).default("Canvas"),
  revision: z.number().int().min(0).default(0),
  objects: z.array(canvasObjectSchema).max(MAX_CANVAS_OBJECTS).default([]),
  timeline: z.object({ id: z.string(), steps: z.array(timelineStepSchema).max(400) }).nullable().default(null),
  caption: z.object({ id: z.string(), text: z.string().max(1200), speak: z.boolean().default(true) }).nullable().default(null),
  awaiting: z.object({ id: z.string(), kind: z.enum(["answer", "strokes", "selection", "any"]), target: z.string().optional(), prompt: z.string().max(400).optional() }).nullable().default(null),
  updatedAt: z.string().optional(),
})

export type Scene = z.infer<typeof sceneSchema>

export const canvasOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), object: canvasObjectSchema }),
  z.object({ op: z.literal("update"), id: objectId, set: z.record(z.string(), z.unknown()) }),
  z.object({ op: z.literal("remove"), id: objectId }),
  z.object({ op: z.literal("clear"), keepStudent: z.boolean().default(true) }),
])

export type CanvasOp = z.input<typeof canvasOpSchema>

export const studentEventSchema = z.object({
  kind: z.enum(["answer", "strokes", "selection", "tap"]),
  target: z.string().max(64).optional(),
  value: z.string().max(4000).optional(),
  points: z.array(z.tuple([finite, finite])).max(4000).optional(),
  ids: z.array(z.string().max(64)).max(100).optional(),
  question: z.string().max(1000).optional(),
})

export type StudentEventInput = z.infer<typeof studentEventSchema>
export type StudentEvent = StudentEventInput & { id: string; at: string; scene: string }

function editDistance(left: string, right: string): number {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i++) {
    let previous = row[0] ?? 0
    row[0] = i
    for (let j = 1; j <= right.length; j++) {
      const current = row[j] ?? 0
      row[j] = Math.min(current + 1, (row[j - 1] ?? 0) + 1, previous + (left[i - 1] === right[j - 1] ? 0 : 1))
      previous = current
    }
  }
  return row[right.length] ?? 0
}

function didYouMean(id: string, ids: string[]): string {
  const best = ids.map((candidate) => ({ candidate, distance: editDistance(id, candidate) })).sort((left, right) => left.distance - right.distance)[0]
  return best && best.distance <= Math.max(2, Math.floor(id.length / 3)) ? ` Did you mean "${best.candidate}"?` : ""
}

function issues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "value"}: ${issue.message}`).join("; ")
}

export type ApplyResult = { scene: Scene; errors: string[] }

export function applyCanvasOps(scene: Scene, rawOps: unknown[]): ApplyResult {
  if (rawOps.length > MAX_OPS_PER_APPLY) return { scene, errors: [`At most ${MAX_OPS_PER_APPLY} ops per apply; split the change.`] }
  const objects = [...scene.objects]
  const errors: string[] = []
  rawOps.forEach((raw, index) => {
    const parsed = canvasOpSchema.safeParse(raw)
    if (!parsed.success) {
      errors.push(`op ${index}: ${issues(parsed.error)}`)
      return
    }
    const op = parsed.data
    if (op.op === "clear") {
      const kept = op.keepStudent ? objects.filter((object) => object.owner === "student") : []
      objects.splice(0, objects.length, ...kept)
      return
    }
    if (op.op === "add") {
      if (objects.some((object) => object.id === op.object.id)) {
        errors.push(`op ${index}: an object "${op.object.id}" already exists; use update.`)
        return
      }
      if (objects.length >= MAX_CANVAS_OBJECTS) {
        errors.push(`op ${index}: the canvas holds at most ${MAX_CANVAS_OBJECTS} objects.`)
        return
      }
      objects.push(op.object)
      return
    }
    const position = objects.findIndex((object) => object.id === op.id)
    if (position < 0) {
      errors.push(`op ${index}: no object "${op.id}".${didYouMean(op.id, objects.map((object) => object.id))}`)
      return
    }
    if (op.op === "remove") {
      objects.splice(position, 1)
      return
    }
    const current = objects[position]
    const next = canvasObjectSchema.safeParse({ ...current, ...op.set, id: current?.id, type: current?.type })
    if (!next.success) {
      errors.push(`op ${index}: ${issues(next.error)}`)
      return
    }
    objects[position] = next.data
  })
  if (errors.length) return { scene, errors }
  return { scene: { ...scene, objects, revision: scene.revision + 1 }, errors }
}

export function describeScene(scene: Scene, region?: { x: number; y: number; w: number; h: number }): { title: string; revision: number; objects: CanvasObject[] } {
  const inside = (object: CanvasObject) => !region || (object.x >= region.x && object.y >= region.y && object.x <= region.x + region.w && object.y <= region.y + region.h)
  return { title: scene.title, revision: scene.revision, objects: scene.objects.filter(inside) }
}

export const DEFAULT_SIZE: Record<CanvasObjectType, { w: number; h: number }> = {
  text: { w: 320, h: 80 }, math: { w: 320, h: 80 }, shape: { w: 160, h: 100 }, arrow: { w: 1, h: 1 }, ink: { w: 1, h: 1 },
  view: { w: 480, h: 320 }, web: { w: 480, h: 360 }, input: { w: 360, h: 140 }, excerpt: { w: 460, h: 220 },
  artifact: { w: 400, h: 260 }, app: { w: 480, h: 360 },
}

export const LAYOUT_GAP = 40
const objectRef = z.string().trim().min(1).max(80).describe("An object id or its name.")

export const layoutOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("place"), id: objectRef, beside: objectRef, side: z.enum(["right", "left", "below", "above"]).default("right"), align: z.enum(["start", "center"]).default("start") }),
  z.object({ op: z.literal("resize"), id: objectRef, scale: z.number().min(0.2).max(5).optional(), w: finite.positive().optional(), h: finite.positive().optional() }),
  z.object({ op: z.literal("move"), id: objectRef, x: finite, y: finite }),
  z.object({ op: z.literal("arrange"), ids: z.array(objectRef).min(1).max(60), as: z.enum(["row", "column", "grid"]).default("row"), x: finite.optional(), y: finite.optional(), columns: z.number().int().min(1).max(12).optional() }),
  z.object({ op: z.literal("front"), id: objectRef }),
  z.object({ op: z.literal("rename"), id: objectRef, name: z.string().trim().min(1).max(80) }),
])

export type LayoutOp = z.input<typeof layoutOpSchema>

export function boxOf(object: CanvasObject): { x: number; y: number; w: number; h: number } {
  const size = DEFAULT_SIZE[object.type]
  return { x: object.x, y: object.y, w: object.w ?? size.w, h: object.h ?? size.h }
}

/** Finds an object by id or by the name the student uses for it. */
export function findObject(scene: Scene, ref: string): CanvasObject | undefined {
  const lowered = ref.toLowerCase()
  return scene.objects.find((object) => object.id === ref) ?? scene.objects.find((object) => object.name?.toLowerCase() === lowered)
}

/**
 * Turns layout intent ("put the map beside the paper and make it bigger")
 * into plain canvas updates, so the agent never has to work out coordinates.
 */
export function layoutToOps(scene: Scene, rawOps: unknown[]): { ops: CanvasOp[]; errors: string[] } {
  const boxes = new Map(scene.objects.map((object) => [object.id, boxOf(object)]))
  const ops: CanvasOp[] = []
  const errors: string[] = []
  const resolve = (ref: string, index: number): string | undefined => {
    const found = findObject(scene, ref)
    if (!found) errors.push(`layout ${index}: no object "${ref}".${didYouMean(ref, scene.objects.flatMap((object) => [object.id, ...(object.name ? [object.name] : [])]))}`)
    return found?.id
  }
  const set = (id: string, change: Record<string, unknown>) => {
    const box = boxes.get(id)
    if (box) boxes.set(id, { ...box, ...(change as Partial<typeof box>) })
    ops.push({ op: "update", id, set: change })
  }
  rawOps.forEach((raw, index) => {
    const parsed = layoutOpSchema.safeParse(raw)
    if (!parsed.success) {
      errors.push(`layout ${index}: ${issues(parsed.error)}`)
      return
    }
    const op = parsed.data
    if (op.op === "arrange") {
      const ids = op.ids.map((ref) => resolve(ref, index)).filter((id): id is string => Boolean(id))
      if (ids.length !== op.ids.length) return
      const first = boxes.get(ids[0] ?? "")
      let x = op.x ?? first?.x ?? 0
      let y = op.y ?? first?.y ?? 0
      const startX = x
      const columns = op.as === "grid" ? op.columns ?? Math.ceil(Math.sqrt(ids.length)) : op.as === "row" ? ids.length : 1
      let rowHeight = 0
      ids.forEach((id, position) => {
        const box = boxes.get(id)
        if (!box) return
        if (position > 0 && position % columns === 0) {
          x = startX
          y += rowHeight + LAYOUT_GAP
          rowHeight = 0
        }
        set(id, { x, y })
        rowHeight = Math.max(rowHeight, box.h)
        x += box.w + LAYOUT_GAP
      })
      return
    }
    const id = resolve(op.id, index)
    if (!id) return
    const box = boxes.get(id)
    if (!box) return
    if (op.op === "move") set(id, { x: op.x, y: op.y })
    if (op.op === "rename") set(id, { name: op.name })
    if (op.op === "front") set(id, { layer: Math.min(100, Math.max(...scene.objects.map((object) => object.layer)) + 1) })
    if (op.op === "resize") {
      const w = op.w ?? box.w * (op.scale ?? 1)
      const h = op.h ?? box.h * (op.scale ?? 1)
      set(id, { w: Math.round(w), h: Math.round(h) })
    }
    if (op.op === "place") {
      const anchorId = resolve(op.beside, index)
      const anchor = anchorId ? boxes.get(anchorId) : undefined
      if (!anchor) return
      const horizontal = op.side === "right" || op.side === "left"
      const x = op.side === "right" ? anchor.x + anchor.w + LAYOUT_GAP : op.side === "left" ? anchor.x - box.w - LAYOUT_GAP : op.align === "center" ? anchor.x + (anchor.w - box.w) / 2 : anchor.x
      const y = op.side === "below" ? anchor.y + anchor.h + LAYOUT_GAP : op.side === "above" ? anchor.y - box.h - LAYOUT_GAP : op.align === "center" && horizontal ? anchor.y + (anchor.h - box.h) / 2 : anchor.y
      set(id, { x: Math.round(x), y: Math.round(y) })
    }
  })
  return { ops, errors }
}

function label(object: CanvasObject): string {
  switch (object.type) {
    case "text": return object.text.slice(0, 60)
    case "math": return object.latex.slice(0, 60)
    case "shape": return object.label ?? object.shape
    case "excerpt": return object.citation || object.text.slice(0, 60)
    case "app": return object.appId
    case "artifact": return object.ref
    case "input": return object.prompt.slice(0, 60)
    case "view": return object.spec.kind
    default: return ""
  }
}

/** A few tokens per object: enough to lay out the canvas without reading it all. */
export function sceneOutline(scene: Scene): string {
  if (!scene.objects.length) return `Canvas ${scene.id} is empty.`
  const lines = scene.objects.filter((object) => object.type !== "ink" && object.type !== "arrow").slice(0, 60).map((object) => {
    const box = boxOf(object)
    const name = object.name ? ` "${object.name}"` : ""
    return `- ${object.id}${name} ${object.type} (${label(object).replace(/\s+/g, " ")}) at ${Math.round(box.x)},${Math.round(box.y)} size ${Math.round(box.w)}x${Math.round(box.h)}`
  })
  return [`Canvas ${scene.id} (revision ${scene.revision}):`, ...lines].join("\n")
}
