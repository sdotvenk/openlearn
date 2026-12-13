import { CodeMode, Tool } from "@openwork/codemode"
import { Effect } from "effect"
import { z } from "zod"
import { applyCanvasOps, describeScene, timelineStepSchema, type Scene, type StudentEvent } from "./canvas.js"
import { expressionsEquivalent } from "./expression.js"

export type CanvasHost = {
  readScene: () => Promise<Scene>
  writeScene: (scene: Scene) => Promise<void>
  waitForEvent: (input: { kind: "answer" | "strokes" | "selection" | "any"; target?: string; timeoutMs: number }) => Promise<StudentEvent | null>
}

export const CANVAS_PROGRAM_LIMITS = { timeoutMs: 10 * 60_000, maxToolCalls: 300, maxOutputBytes: 64 * 1024 }
const MAX_AWAIT_SECONDS = 300

const regionSchema = z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() })
const readInput = z.object({ region: regionSchema.optional() })
const applyInput = z.object({ ops: z.array(z.unknown()).min(1) })
const animateInput = z.object({ steps: z.array(timelineStepSchema).min(1).max(400) })
const awaitInput = z.object({
  kind: z.enum(["answer", "strokes", "selection", "any"]).default("any"),
  target: z.string().optional(),
  prompt: z.string().max(400).optional(),
  timeoutSeconds: z.number().min(1).max(MAX_AWAIT_SECONDS).default(120),
})
const sayInput = z.object({ text: z.string().min(1).max(1200), speak: z.boolean().default(true) })
const numericInput = z.object({ answer: z.string(), expected: z.number(), tolerance: z.number().min(0).default(1e-6) })
const equivalentInput = z.object({ answer: z.string(), expected: z.string(), variables: z.array(z.string()).default(["x"]) })

const object = (properties: Record<string, Tool.JsonSchema>, required: string[] = []): Tool.JsonSchema => ({ type: "object", properties, required })

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input ?? {})
  if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "))
  return parsed.data
}

function stamp(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

export function canvasTools(host: CanvasHost) {
  const update = async (change: (scene: Scene) => Scene) => {
    const next = change(await host.readScene())
    await host.writeScene(next)
    return next
  }
  return {
    canvas: {
      read: Tool.make({
        description: "Read the canvas (or one region) as structured objects with coordinates, including what the student wrote or answered.",
        input: object({ region: object({ x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } }) }),
        run: (input) => Effect.promise(async () => describeScene(await host.readScene(), parse(readInput, input).region)),
      }),
      apply: Tool.make({
        description: "Add, update or remove canvas objects in one batch (one undo step). ops: [{op:'add', object}, {op:'update', id, set}, {op:'remove', id}, {op:'clear'}]. Object types: text, math, shape, arrow, ink, view (a graph, diagram, steps, quiz or progress spec), web (sandboxed HTML), input, excerpt.",
        input: object({ ops: { type: "array", items: { type: "object" } } }, ["ops"]),
        run: (input) => Effect.promise(async () => {
          const { ops } = parse(applyInput, input)
          const current = await host.readScene()
          const result = applyCanvasOps(current, ops)
          if (result.errors.length) return { ok: false, errors: result.errors }
          await host.writeScene(result.scene)
          return { ok: true, revision: result.scene.revision }
        }),
      }),
      animate: Tool.make({
        description: "Play a timeline on the canvas: objects appear, move, fade or highlight at set times, each step with an optional narration cue.",
        input: object({ steps: { type: "array", items: { type: "object" } } }, ["steps"]),
        run: (input) => Effect.promise(async () => {
          const { steps } = parse(animateInput, input)
          const scene = await host.readScene()
          const ids = new Set(scene.objects.map((entry) => entry.id))
          const missing = steps.filter((step) => !ids.has(step.target)).map((step) => step.target)
          if (missing.length) return { ok: false, errors: [`No objects: ${[...new Set(missing)].join(", ")}`] }
          await update((current) => ({ ...current, timeline: { id: stamp(), steps }, revision: current.revision + 1 }))
          return { ok: true, durationMs: Math.max(...steps.map((step) => step.at + step.duration)) }
        }),
      }),
      await: Tool.make({
        description: "Wait for the student to act: an answer in an input, strokes, a selection, or anything. Returns the event, or null after the timeout. Return to the student's turn quickly; never wait longer than needed.",
        input: object({ kind: { type: "string", enum: ["answer", "strokes", "selection", "any"] }, target: { type: "string" }, prompt: { type: "string" }, timeoutSeconds: { type: "number" } }),
        run: (input) => Effect.promise(async () => {
          const args = parse(awaitInput, input)
          await update((current) => ({ ...current, awaiting: { id: stamp(), kind: args.kind, target: args.target, prompt: args.prompt }, revision: current.revision + 1 }))
          try {
            return await host.waitForEvent({ kind: args.kind, target: args.target, timeoutMs: args.timeoutSeconds * 1000 })
          } finally {
            await update((current) => ({ ...current, awaiting: null, revision: current.revision + 1 }))
          }
        }),
      }),
      say: Tool.make({
        description: "Speak a line to the student (or show it as a caption when sound is off).",
        input: object({ text: { type: "string" }, speak: { type: "boolean" } }, ["text"]),
        run: (input) => Effect.promise(async () => {
          const args = parse(sayInput, input)
          await update((current) => ({ ...current, caption: { id: stamp(), text: args.text, speak: args.speak }, revision: current.revision + 1 }))
          return { ok: true }
        }),
      }),
    },
    check: {
      numeric: Tool.make({
        description: "Check a numeric answer against the expected value within a tolerance.",
        input: object({ answer: { type: "string" }, expected: { type: "number" }, tolerance: { type: "number" } }, ["answer", "expected"]),
        run: (input) => Effect.sync(() => {
          const args = parse(numericInput, input)
          const value = Number.parseFloat(args.answer.replace(/,/g, ""))
          return { right: Number.isFinite(value) && Math.abs(value - args.expected) <= args.tolerance, value }
        }),
      }),
      equivalent: Tool.make({
        description: "Check whether two algebraic expressions are equal for all values (sampled), for example '2(x+1)' and '2x+2'.",
        input: object({ answer: { type: "string" }, expected: { type: "string" }, variables: { type: "array", items: { type: "string" } } }, ["answer", "expected"]),
        run: (input) => Effect.sync(() => {
          const args = parse(equivalentInput, input)
          try {
            return { right: expressionsEquivalent(args.answer, args.expected, args.variables) }
          } catch (error) {
            return { right: false, error: error instanceof Error ? error.message : String(error) }
          }
        }),
      }),
    },
  }
}

export type CanvasProgramResult = { ok: true; value: unknown; logs: string[]; toolCalls: number } | { ok: false; error: string; logs: string[]; toolCalls: number }

export async function runCanvasProgram(host: CanvasHost, code: string): Promise<CanvasProgramResult> {
  const result = await Effect.runPromise(CodeMode.execute({ tools: canvasTools(host), code, limits: CANVAS_PROGRAM_LIMITS }))
  const logs = [...(result.logs ?? [])]
  if (result.ok) return { ok: true, value: result.value, logs, toolCalls: result.toolCalls.length }
  return { ok: false, error: `${result.error.kind}: ${result.error.message}`, logs, toolCalls: result.toolCalls.length }
}
