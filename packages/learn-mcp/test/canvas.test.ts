import assert from "node:assert/strict"
import { test } from "node:test"
import { applyCanvasOps, sceneSchema, type Scene, type StudentEvent } from "../src/canvas.js"
import { runCanvasProgram, type CanvasHost } from "../src/canvas-runner.js"
import { expressionsEquivalent } from "../src/expression.js"

function memoryHost(events: StudentEvent[] = []): CanvasHost & { scene: Scene; writes: number } {
  const host = {
    scene: sceneSchema.parse({ id: "s1", title: "Board" }),
    writes: 0,
    readScene: async () => host.scene,
    writeScene: async (scene: Scene) => { host.scene = scene; host.writes++ },
    waitForEvent: async (input: { kind: string; target?: string }) => events.find((event) => (input.kind === "any" || event.kind === input.kind) && (!input.target || event.target === input.target)) ?? null,
  }
  return host
}

test("canvas ops are checked, batched and suggest ids", () => {
  const scene = sceneSchema.parse({ id: "s1" })
  const added = applyCanvasOps(scene, [{ op: "add", object: { id: "problem", type: "text", x: 10, y: 10, text: "Factor x^2-4" } }, { op: "add", object: { id: "answer", type: "input", x: 10, y: 60, prompt: "Your factorization" } }])
  assert.deepEqual(added.errors, [])
  assert.equal(added.scene.revision, 1)
  const typo = applyCanvasOps(added.scene, [{ op: "update", id: "problm", set: { text: "x" } }])
  assert.match(typo.errors[0] ?? "", /Did you mean "problem"/)
  assert.equal(typo.scene, added.scene)
  const badType = applyCanvasOps(added.scene, [{ op: "add", object: { id: "z", type: "hologram", x: 0, y: 0 } }])
  assert.equal(badType.errors.length, 1)
  assert.ok(expressionsEquivalent("(x-2)(x+2)", "x^2-4"))
  assert.ok(!expressionsEquivalent("(x-2)^2", "x^2-4"))
})

test("an agent program poses a problem, waits for the answer, checks it and responds in one run", async () => {
  const host = memoryHost([{ id: "e1", at: "now", scene: "s1", kind: "answer", target: "answer", value: "(x+2)(x-2)" }])
  const result = await runCanvasProgram(host, `
    await tools.canvas.apply({ ops: [
      { op: "add", object: { id: "problem", type: "text", x: 40, y: 40, text: "Factor x^2 - 4" } },
      { op: "add", object: { id: "answer", type: "input", x: 40, y: 90, prompt: "Your factorization" } },
    ] })
    await tools.canvas.say({ text: "Try factoring this one." })
    const event = await tools.canvas.await({ kind: "answer", target: "answer", timeoutSeconds: 30 })
    const verdict = await tools.check.equivalent({ answer: event.value, expected: "x^2-4" })
    await tools.canvas.apply({ ops: [{ op: "add", object: { id: "feedback", type: "text", x: 40, y: 150, text: verdict.right ? "Right: a difference of squares." : "Not yet." } }] })
    return { right: verdict.right, objects: (await tools.canvas.read({})).objects.length }
  `)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(result.ok && result.value, { right: true, objects: 3 })
  assert.equal(host.scene.caption?.text, "Try factoring this one.")
  assert.equal(host.scene.awaiting, null)
  const blocked = await runCanvasProgram(host, `return typeof process + typeof require + typeof fetch`)
  assert.ok(!blocked.ok || !String(blocked.value).includes("object"), JSON.stringify(blocked))
})

test("layout ops turn intent into updates and find objects by name", async () => {
  const { layoutToOps, sceneOutline } = await import("../src/canvas.js")
  let scene = sceneSchema.parse({ id: "main", objects: [
    { id: "paper", type: "excerpt", x: 40, y: 40, w: 460, h: 300, path: "materials/vit.pdf", citation: "§3.1", text: "Patches", name: "the paper" },
    { id: "explorer", type: "app", x: 600, y: 600, w: 300, h: 200, appId: "attention-explorer", name: "attention map" },
    { id: "video", type: "artifact", x: 0, y: 900, ref: "file:artifacts/video/attention.mp4" },
  ] })
  const { ops, errors } = layoutToOps(scene, [
    { op: "resize", id: "attention map", scale: 1.5 },
    { op: "place", id: "attention map", beside: "the paper", side: "right" },
    { op: "front", id: "explorer" },
  ])
  assert.deepEqual(errors, [])
  scene = applyCanvasOps(scene, ops).scene
  const explorer = scene.objects.find((object) => object.id === "explorer")
  assert.deepEqual([explorer?.x, explorer?.y, explorer?.w, explorer?.h], [540, 40, 450, 300])
  assert.equal(explorer?.layer, 2)
  const row = layoutToOps(scene, [{ op: "arrange", ids: ["paper", "explorer", "video"], as: "row", y: 0 }])
  assert.deepEqual(row.ops.map((op) => op.op === "update" ? op.set : null), [{ x: 40, y: 0 }, { x: 540, y: 0 }, { x: 1030, y: 0 }])
  assert.match(layoutToOps(scene, [{ op: "move", id: "atention map", x: 0, y: 0 }]).errors[0] ?? "", /Did you mean "attention map"/)
  assert.match(sceneOutline(scene), /explorer "attention map" app \(attention-explorer\) at 540,40 size 450x300/)
})
