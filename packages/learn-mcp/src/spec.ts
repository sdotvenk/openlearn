import { z } from "zod"

export const VIEW_RESOURCE_URI = "ui://openlearn/views/v1/view.html"
export const SPEC_VERSION = 1

const text = (max: number) => z.string().trim().min(1).max(max)
const finite = z.number().finite()
const range = z.tuple([finite, finite]).refine(([low, high]) => low < high, "The first value must be below the second.")

export const graphInput = z.object({
  title: text(120),
  caption: z.string().max(400).optional(),
  xLabel: z.string().max(60).optional(),
  yLabel: z.string().max(60).optional(),
  domain: range.describe("Visible x range, for example [-6.28, 6.28]."),
  range: range.optional().describe("Visible y range. Omit to fit the curves."),
  functions: z.array(z.object({
    expr: text(200).describe("A function of x using + - * / ^, parentheses, numbers, pi, e, parameter names, and sin cos tan asin acos atan sinh cosh tanh exp ln log log10 log2 sqrt abs floor ceil round sign min max. Example: a*sin(k*x)."),
    label: z.string().max(60).optional(),
  })).max(6).default([]),
  params: z.array(z.object({
    name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,15}$/).describe("Parameter name used in the expressions."),
    min: finite,
    max: finite,
    value: finite,
    step: z.number().positive().optional(),
  })).max(4).default([]).describe("Sliders the student can drag to change the curves."),
  points: z.array(z.object({ x: finite, y: finite, label: z.string().max(40).optional() })).max(50).default([]),
  series: z.array(z.object({
    label: z.string().max(60).optional(),
    points: z.array(z.tuple([finite, finite])).min(2).max(2000),
  })).max(6).default([]),
})

export const graphSpecSchema = graphInput.extend({ kind: z.literal("graph") })
  .refine((spec) => spec.functions.length + spec.points.length + spec.series.length > 0, "A graph needs at least one function, point or data series.")

export const diagramInput = z.object({
  title: text(120),
  caption: z.string().max(400).optional(),
  direction: z.enum(["LR", "TB"]).default("TB").describe("LR draws left to right, TB top to bottom."),
  nodes: z.array(z.object({
    id: z.string().regex(/^[\w-]{1,40}$/),
    label: text(60),
    note: z.string().max(120).optional(),
    emphasis: z.boolean().optional(),
  })).min(1).max(40),
  edges: z.array(z.object({
    from: z.string(),
    to: z.string(),
    label: z.string().max(40).optional(),
  })).max(80).default([]),
})

export const diagramSpecSchema = diagramInput.extend({ kind: z.literal("diagram") }).superRefine((spec, context) => {
  const ids = new Set(spec.nodes.map((node) => node.id))
  if (ids.size !== spec.nodes.length) context.addIssue({ code: "custom", message: "Node ids must be unique." })
  for (const edge of spec.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) context.addIssue({ code: "custom", message: `Edge ${edge.from} -> ${edge.to} names a node that does not exist.` })
  }
})

export const stepsInput = z.object({
  title: text(120),
  problem: z.string().max(1000).optional(),
  steps: z.array(z.object({
    title: text(120),
    body: z.string().max(1500),
    work: z.string().max(600).optional().describe("The math or code for this step, shown in a monospace block."),
  })).min(1).max(20),
  conclusion: z.string().max(600).optional(),
})

export const stepsSpecSchema = stepsInput.extend({ kind: z.literal("steps") })

export const progressInput = z.object({
  topic: text(120),
  target: z.number().int().min(1).max(5).default(4),
  subskills: z.array(z.object({
    name: text(80),
    level: z.number().int().min(0).max(5),
    checks: z.number().int().min(0).default(0),
    lastReviewed: z.string().max(40).optional(),
    notes: z.string().max(300).optional(),
  })).min(1).max(20),
  misconceptions: z.array(z.string().max(200)).max(10).default([]),
  updatedAt: z.string().max(40).optional(),
})

export const progressSpecSchema = progressInput.extend({ kind: z.literal("progress") })

const quizQuestion = z.object({
  prompt: text(1200),
  kind: z.enum(["choice", "numeric", "short"]).describe("choice: pick one option; numeric: a number checked within tolerance; short: a written answer the student compares with the model answer."),
  choices: z.array(text(300)).max(6).default([]).describe("Options for a choice question, 2 to 6."),
  answer: z.number().finite().optional().describe("choice: the 0-based index of the right option. numeric: the right value."),
  tolerance: z.number().nonnegative().default(0).describe("numeric: how far from the answer still counts as right."),
  unit: z.string().max(20).optional(),
  modelAnswer: z.string().max(1200).optional().describe("short: what a full-credit answer says."),
  explanation: text(1200).describe("Why the answer is right, shown after the student answers."),
  citation: z.string().max(300).optional().describe("Where this is taught, such as materials/lectures/week3.pdf#page=4."),
  topic: z.string().max(80).optional(),
})

export const quizInput = z.object({
  title: text(120),
  instructions: z.string().max(400).optional(),
  questions: z.array(quizQuestion).min(1).max(30),
})

export const quizSpecSchema = quizInput.extend({ kind: z.literal("quiz") }).superRefine((spec, context) => {
  spec.questions.forEach((question, index) => {
    const path = ["questions", index]
    if (question.kind === "choice") {
      if (question.choices.length < 2) context.addIssue({ code: "custom", path, message: "A choice question needs 2 to 6 choices." })
      if (question.answer === undefined || !Number.isInteger(question.answer) || question.answer < 0 || question.answer >= question.choices.length) {
        context.addIssue({ code: "custom", path, message: "A choice question needs answer set to the index of the right choice." })
      }
    }
    if (question.kind === "numeric" && question.answer === undefined) context.addIssue({ code: "custom", path, message: "A numeric question needs an answer." })
    if (question.kind === "short" && !question.modelAnswer?.trim()) context.addIssue({ code: "custom", path, message: "A short question needs a modelAnswer." })
  })
})

export const viewSpecSchema = z.union([graphSpecSchema, diagramSpecSchema, stepsSpecSchema, progressSpecSchema, quizSpecSchema])

export type GraphSpec = z.infer<typeof graphSpecSchema>
export type DiagramSpec = z.infer<typeof diagramSpecSchema>
export type StepsSpec = z.infer<typeof stepsSpecSchema>
export type ProgressSpec = z.infer<typeof progressSpecSchema>
export type QuizSpec = z.infer<typeof quizSpecSchema>
export type QuizQuestion = QuizSpec["questions"][number]
export type ViewSpec = z.infer<typeof viewSpecSchema>

export const viewPayloadSchema = z.object({
  openlearnView: z.literal(SPEC_VERSION),
  spec: viewSpecSchema,
})

export type ViewPayload = z.infer<typeof viewPayloadSchema>

export const LEVEL_NAMES = ["unaware", "heard of it", "can follow along", "can do with help", "can do independently", "can teach it"]
