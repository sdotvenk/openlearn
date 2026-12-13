import assert from "node:assert/strict"
import { test } from "node:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { learnViewHtml } from "../dist/view-html.js"
import { VIEW_RESOURCE_URI, checkExpression, createLearnMcpServer, evaluate, layerNodes, layoutDiagram, niceTicks, parseExpression, sampleFunction, diagramSpecSchema } from "../src/index.js"

async function connect(readProgressFile?: (file: string) => Promise<unknown>) {
  const server = createLearnMcpServer({ viewHtml: learnViewHtml, readProgressFile })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: "test", version: "1.0.0" })
  await client.connect(clientTransport)
  return client
}

test("expressions support the usual math, implicit multiplication and parameters, and nothing else", () => {
  const at = (source: string, x: number, scope: Record<string, number> = {}) => evaluate(parseExpression(source), { ...scope, x })
  assert.equal(at("2x^2 + 3x - 1", 2), 13)
  assert.equal(at("-x^2", 3), -9)
  assert.equal(at("2^3^2", 0), 512)
  assert.ok(Math.abs(at("a*sin(k*x)", Math.PI / 2, { a: 2, k: 1 }) - 2) < 1e-12)
  assert.equal(at("max(x, 1, 5)", 3), 5)
  assert.equal(at("2(x+1)", 1), 4)
  assert.equal(at("x**2", 4), 16)
  assert.equal(checkExpression("sin(k*x)", ["k"]), null)
  assert.match(checkExpression("sin(k*x)", []) ?? "", /Unknown name "k"/)
  assert.match(checkExpression("alert(1)", []) ?? "", /Unknown function/)
  assert.match(checkExpression("x; process.exit()", []) ?? "", /Unexpected character/)
  assert.match(checkExpression("sin(x", []) ?? "", /Expected/)
})

test("sampling breaks curves at asymptotes and gaps", () => {
  const segments = sampleFunction("1/x", {}, [-1, 1], 200)
  assert.equal(segments.length, 2)
  assert.equal(sampleFunction("sqrt(x)", {}, [-1, 1], 200).length, 1)
  assert.deepEqual(niceTicks(0, 10, 5), [0, 2, 4, 6, 8, 10])
})

test("diagram layout layers nodes by dependency and survives cycles", () => {
  const spec = diagramSpecSchema.parse({ kind: "diagram", title: "Loop", nodes: [{ id: "a", label: "Read" }, { id: "b", label: "Eval" }, { id: "c", label: "Print" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a", label: "loop" }] })
  assert.deepEqual([...layerNodes(spec).entries()], [["a", 0], ["b", 1], ["c", 2]])
  const layout = layoutDiagram(spec)
  assert.equal(layout.nodes.length, 3)
  assert.equal(layout.edges.length, 3)
  assert.ok(layout.nodes.every((node) => node.x >= 0 && node.y >= 0 && node.x + node.width <= layout.width && node.y + node.height <= layout.height))
  assert.equal(diagramSpecSchema.safeParse({ kind: "diagram", title: "Bad", nodes: [{ id: "a", label: "A" }], edges: [{ from: "a", to: "z" }] }).success, false)
})

test("the server exposes four read-only view tools linked to one MCP App resource", async () => {
  const client = await connect()
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ["show_diagram", "show_graph", "show_progress", "show_quiz", "show_steps"])
  for (const tool of tools) {
    assert.equal(tool.annotations?.readOnlyHint, true)
    assert.deepEqual(tool._meta?.ui, { resourceUri: VIEW_RESOURCE_URI })
  }
  const resource = await client.readResource({ uri: VIEW_RESOURCE_URI })
  const content = resource.contents.at(0)
  assert.equal(content?.mimeType, "text/html;profile=mcp-app")
  assert.ok(content && "text" in content && content.text.includes("<div id=\"root\">"))
})

test("view tools return a structured spec with a text fallback, and explain bad input", async () => {
  const client = await connect(async (file) => {
    assert.equal(file, ".openlearn/tutor/recursion.json")
    return { topic: "Recursion", subskills: [{ name: "Base cases", level: 4 }, { name: "Recursion trees", level: 2 }], updatedAt: "2026-12-13T20:00:00Z" }
  })
  const graph = await client.callTool({ name: "show_graph", arguments: { title: "Waves", domain: [-6.28, 6.28], functions: [{ expr: "a*sin(k*x)" }], params: [{ name: "a", min: 0, max: 2, value: 1 }, { name: "k", min: 0.5, max: 4, value: 1 }] } })
  assert.equal(graph.isError, undefined)
  assert.deepEqual(graph.structuredContent, { openlearnView: 1, spec: { kind: "graph", title: "Waves", domain: [-6.28, 6.28], functions: [{ expr: "a*sin(k*x)" }], params: [{ name: "a", min: 0, max: 2, value: 1 }, { name: "k", min: 0.5, max: 4, value: 1 }], points: [], series: [] } })

  const bad = await client.callTool({ name: "show_graph", arguments: { title: "Oops", domain: [0, 1], functions: [{ expr: "k*x" }] } })
  assert.equal(bad.isError, true)
  assert.match(JSON.stringify(bad.content), /Unknown name/)

  const progress = await client.callTool({ name: "show_progress", arguments: { file: ".openlearn/tutor/recursion.json" } })
  assert.match(JSON.stringify(progress.content), /overall 60%/)

  const steps = await client.callTool({ name: "show_steps", arguments: { title: "Solve 2x + 3 = 7", steps: [{ title: "Subtract 3", body: "Both sides.", work: "2x = 4" }, { title: "Divide by 2", body: "", work: "x = 2" }] } })
  assert.match(JSON.stringify(steps.content), /1\. Subtract 3/)
})

test("tutor progress files are read only from .openlearn/tutor inside the course", async () => {
  const { mkdtemp, mkdir, writeFile, symlink } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const { readTutorProgressFile } = await import("../src/index.js")
  const root = await mkdtemp(join(tmpdir(), "openlearn-progress-"))
  await mkdir(join(root, ".openlearn", "tutor"), { recursive: true })
  await writeFile(join(root, ".openlearn", "tutor", "recursion.json"), JSON.stringify({ topic: "Recursion" }))
  await writeFile(join(root, "secret.json"), "{}")
  await symlink(join(root, "secret.json"), join(root, ".openlearn", "tutor", "link.json"))
  assert.deepEqual(await readTutorProgressFile(root, ".openlearn/tutor/recursion.json"), { topic: "Recursion" })
  await assert.rejects(readTutorProgressFile(root, "secret.json"), /Only tutor progress files/)
  await assert.rejects(readTutorProgressFile(root, ".openlearn/tutor/../../secret.json"), /Only tutor progress files/)
  await assert.rejects(readTutorProgressFile(root, ".openlearn/tutor/link.json"), /links outside/)
})

test("the standalone command serves the views over stdio", async () => {
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js")
  const { fileURLToPath } = await import("node:url")
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
  const transport = new StdioClientTransport({ command: process.execPath, args: ["--conditions=development", "--import", "tsx", cli], stderr: "pipe" })
  const client = new Client({ name: "test", version: "1.0.0" })
  await client.connect(transport)
  try {
    const tools = await client.listTools()
    assert.deepEqual(tools.tools.map((tool) => tool.name).sort(), ["show_diagram", "show_graph", "show_progress", "show_quiz", "show_steps"])
    const resource = await client.readResource({ uri: VIEW_RESOURCE_URI })
    assert.ok(resource.contents[0] && "text" in resource.contents[0] && resource.contents[0].text.includes("<html"))
    const noCourse = await client.callTool({ name: "show_progress", arguments: { file: ".openlearn/tutor/x.json" } })
    assert.equal(noCourse.isError, true)
  } finally {
    await client.close()
  }
})

test("quizzes validate their answers and keep them out of the text fallback", async () => {
  const client = await connect()
  const quiz = {
    title: "Limits check",
    questions: [
      { prompt: "lim x->2 of (x^2-4)/(x-2)?", kind: "numeric", answer: 4, explanation: "Factor and cancel.", citation: "materials/lectures/week2.pdf#page=3", topic: "Factoring" },
      { prompt: "Which rule applies to 0/0?", kind: "choice", choices: ["Squeeze", "L'Hopital"], answer: 1, explanation: "0/0 is indeterminate." },
      { prompt: "Define continuity at a point.", kind: "short", modelAnswer: "The limit exists and equals f(a).", explanation: "Three conditions." },
    ],
  }
  const shown = await client.callTool({ name: "show_quiz", arguments: quiz })
  assert.equal(shown.isError, undefined)
  const text = shown.content.map((part) => ("text" in part ? part.text : "")).join("\n")
  assert.match(text, /B\. L'Hopital/)
  assert.doesNotMatch(text, /Factor and cancel|equals f\(a\)/)
  const bad = await client.callTool({ name: "show_quiz", arguments: { title: "Bad", questions: [{ prompt: "Pick", kind: "choice", choices: ["a", "b"], answer: 5, explanation: "x" }, { prompt: "Say", kind: "short", explanation: "x" }] } })
  assert.equal(bad.isError, true)
  const message = bad.content.map((part) => ("text" in part ? part.text : "")).join("\n")
  assert.match(message, /index of the right choice/)
  assert.match(message, /modelAnswer/)
})
