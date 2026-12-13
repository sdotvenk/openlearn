import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server"
import { z } from "zod"
import { checkExpression } from "./expression.js"
import {
  LEVEL_NAMES,
  SPEC_VERSION,
  VIEW_RESOURCE_URI,
  diagramInput,
  diagramSpecSchema,
  graphInput,
  graphSpecSchema,
  progressInput,
  progressSpecSchema,
  quizInput,
  quizSpecSchema,
  stepsInput,
  stepsSpecSchema,
  type DiagramSpec,
  type GraphSpec,
  type ProgressSpec,
  type QuizSpec,
  type StepsSpec,
  type ViewSpec,
} from "./spec.js"

export type LearnMcpOptions = {
  viewHtml: string
  readProgressFile?: (file: string) => Promise<unknown>
  register?: (server: McpServer) => void
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }

function failure(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] }
}

function issues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "spec"}: ${issue.message}`).join("; ")
}

function viewResult(spec: ViewSpec, fallback: string): CallToolResult {
  return {
    content: [{ type: "text", text: fallback }],
    structuredContent: { openlearnView: SPEC_VERSION, spec },
  }
}

export function graphFallback(spec: GraphSpec): string {
  const lines = [`Graph: ${spec.title}`, `x from ${spec.domain[0]} to ${spec.domain[1]}${spec.range ? `, y from ${spec.range[0]} to ${spec.range[1]}` : ""}`]
  for (const fn of spec.functions) lines.push(`- ${fn.label ? `${fn.label}: ` : ""}y = ${fn.expr}`)
  for (const param of spec.params) lines.push(`- slider ${param.name} from ${param.min} to ${param.max} (now ${param.value})`)
  for (const series of spec.series) lines.push(`- data series${series.label ? ` ${series.label}` : ""} with ${series.points.length} points`)
  if (spec.points.length) lines.push(`- marked points: ${spec.points.map((point) => `${point.label ? `${point.label} ` : ""}(${point.x}, ${point.y})`).join(", ")}`)
  if (spec.caption) lines.push(spec.caption)
  return lines.join("\n")
}

export function diagramFallback(spec: DiagramSpec): string {
  const names = new Map(spec.nodes.map((node) => [node.id, node.label]))
  return [
    `Diagram: ${spec.title}`,
    ...spec.nodes.map((node) => `- ${node.label}${node.note ? `: ${node.note}` : ""}`),
    ...spec.edges.map((edge) => `- ${names.get(edge.from)} -> ${names.get(edge.to)}${edge.label ? ` (${edge.label})` : ""}`),
    ...(spec.caption ? [spec.caption] : []),
  ].join("\n")
}

export function stepsFallback(spec: StepsSpec): string {
  return [
    `Steps: ${spec.title}`,
    ...(spec.problem ? [spec.problem] : []),
    ...spec.steps.map((step, index) => `${index + 1}. ${step.title}: ${step.body}${step.work ? `\n   ${step.work}` : ""}`),
    ...(spec.conclusion ? [spec.conclusion] : []),
  ].join("\n")
}

export function quizFallback(spec: QuizSpec): string {
  return [
    `Quiz: ${spec.title}`,
    ...(spec.instructions ? [spec.instructions] : []),
    ...spec.questions.map((question, index) => [
      `${index + 1}. ${question.prompt}`,
      ...question.choices.map((choice, option) => `   ${String.fromCharCode(65 + option)}. ${choice}`),
    ].join("\n")),
    "Answers are hidden until the student answers.",
  ].join("\n")
}

export function progressFallback(spec: ProgressSpec): string {
  const total = spec.subskills.reduce((sum, skill) => sum + skill.level, 0)
  const percent = Math.round((100 * total) / (5 * spec.subskills.length))
  const width = Math.max(...spec.subskills.map((skill) => skill.name.length))
  return [
    `Topic: ${spec.topic}  overall ${percent}%  target ${spec.target}/5`,
    ...spec.subskills.map((skill) => `${skill.name.padEnd(width)}  ${"█".repeat(skill.level * 2)}${"░".repeat(10 - skill.level * 2)}  ${skill.level}/5 ${LEVEL_NAMES.at(skill.level) ?? ""}`),
  ].join("\n")
}

export function validateGraph(spec: GraphSpec): string | null {
  const names = spec.params.map((param) => param.name)
  for (const param of spec.params) {
    if (!(param.min < param.max) || param.value < param.min || param.value > param.max) return `Slider ${param.name} needs min < max and a value between them.`
  }
  for (const fn of spec.functions) {
    const problem = checkExpression(fn.expr, names)
    if (problem) return problem
  }
  return null
}

const progressArgs = z.object({
  file: z.string().optional().describe("Workspace-relative tutor progress file, for example .openlearn/tutor/recursion.json."),
  progress: progressInput.optional().describe("The skill map itself, when there is no file."),
})

export function createLearnMcpServer(options: LearnMcpOptions): McpServer {
  const server = new McpServer({ name: "openlearn", version: "1.0.0" })
  const ui = { ui: { resourceUri: VIEW_RESOURCE_URI } }

  registerAppResource(server, "OpenLearn view", VIEW_RESOURCE_URI, {
    description: "Interactive graphs, diagrams, step-throughs and tutor progress for OpenLearn.",
    _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } },
  }, async () => ({
    contents: [{ uri: VIEW_RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: options.viewHtml }],
  }))

  registerAppTool(server, "show_graph", {
    title: "Show a graph",
    description: "Show an interactive graph in the chat: functions of x, data series and marked points, with optional sliders the student can drag (for example k in sin(k*x)). Use it whenever a picture of a function, relationship or data set would make an explanation clearer.",
    inputSchema: graphInput.shape,
    annotations: READ_ONLY,
    _meta: ui,
  }, async (args) => {
    const parsed = graphSpecSchema.safeParse({ ...args, kind: "graph" })
    if (!parsed.success) return failure(`The graph was not drawn: ${issues(parsed.error)}`)
    const problem = validateGraph(parsed.data)
    if (problem) return failure(`The graph was not drawn: ${problem}`)
    return viewResult(parsed.data, graphFallback(parsed.data))
  })

  registerAppTool(server, "show_diagram", {
    title: "Show a diagram",
    description: "Show a diagram in the chat: boxes and arrows for a process, a hierarchy, a state machine, a data structure or how ideas connect. Nodes are laid out automatically.",
    inputSchema: diagramInput.shape,
    annotations: READ_ONLY,
    _meta: ui,
  }, async (args) => {
    const parsed = diagramSpecSchema.safeParse({ ...args, kind: "diagram" })
    if (!parsed.success) return failure(`The diagram was not drawn: ${issues(parsed.error)}`)
    return viewResult(parsed.data, diagramFallback(parsed.data))
  })

  registerAppTool(server, "show_steps", {
    title: "Show a step-through",
    description: "Show a worked solution, derivation or algorithm trace as steps the student reveals one at a time, so they can try each step before seeing it.",
    inputSchema: stepsInput.shape,
    annotations: READ_ONLY,
    _meta: ui,
  }, async (args) => {
    const parsed = stepsSpecSchema.safeParse({ ...args, kind: "steps" })
    if (!parsed.success) return failure(`The steps were not shown: ${issues(parsed.error)}`)
    return viewResult(parsed.data, stepsFallback(parsed.data))
  })

  registerAppTool(server, "show_quiz", {
    title: "Show a practice quiz",
    description: "Give the student an interactive practice quiz: multiple choice, numeric and short-answer questions they answer in place, with the explanation and citation shown after each answer. Ground every question in the course materials. When the student sends their results, use them to update tutor progress.",
    inputSchema: quizInput.shape,
    annotations: READ_ONLY,
    _meta: ui,
  }, async (args) => {
    const parsed = quizSpecSchema.safeParse({ ...args, kind: "quiz" })
    if (!parsed.success) return failure(`The quiz was not shown: ${issues(parsed.error)}`)
    return viewResult(parsed.data, quizFallback(parsed.data))
  })

  registerAppTool(server, "show_progress", {
    title: "Show tutor progress",
    description: "Show the student's skill map for a tutoring topic: each subskill's level from 0 to 5, the target, and misconceptions. Pass the tutor progress file, or the skill map itself.",
    inputSchema: progressArgs.shape,
    annotations: READ_ONLY,
    _meta: ui,
  }, async (args) => {
    let source: unknown = args.progress
    if (args.file) {
      if (!options.readProgressFile) return failure("This server cannot read workspace files; pass the skill map as progress instead.")
      try {
        source = await options.readProgressFile(args.file)
      } catch (error) {
        return failure(`Could not read ${args.file}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (source === undefined) return failure("Pass a tutor progress file or the skill map.")
    const parsed = progressSpecSchema.safeParse(typeof source === "object" && source !== null ? { ...source, kind: "progress" } : source)
    if (!parsed.success) return failure(`The progress view was not shown: ${issues(parsed.error)}`)
    return viewResult(parsed.data, progressFallback(parsed.data))
  })

  options.register?.(server)
  return server
}
