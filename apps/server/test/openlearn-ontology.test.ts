import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { saveApp, keepApp } from "../src/openlearn/app-store.js";
import { updateLearnerModel } from "../src/openlearn/course-state.js";
import { saveLearningMap } from "../src/openlearn/learning-map.js";
import { indexMaterials } from "../src/openlearn/materials.js";
import { addRule, listArtifactFiles, listRules, neighbourhood, ontologySummary, readNodes, removeRule, rulesPrompt, syncOntology } from "../src/openlearn/ontology.js";
import { detectToolchain, toolchainPrompt } from "../src/openlearn/toolchain.js";

async function course(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "openlearn-ontology-"));
  await mkdir(join(root, "materials", "readings"), { recursive: true });
  await writeFile(join(root, "materials", "readings", "vit.md"), "# Patches\n\nAn image becomes a sequence of patches.\n\n# Position embeddings\n\nAdded to each patch.\n");
  await indexMaterials(root, "materials");
  await saveLearningMap(root, {
    title: "Vision transformers",
    units: [{ id: "vit", title: "ViT", concepts: [
      { id: "patches", title: "Patches as tokens", cites: ["materials/readings/vit.md#section=1"], status: "done" },
      { id: "position-embeddings", title: "Position embeddings", requires: ["patches"], cites: ["materials/readings/vit.md#section=2"], status: "learning" },
      { id: "attention", title: "Self-attention", requires: ["position-embeddings"] },
    ] }],
  });
  return root;
}

test("the graph grounds concepts only in sources that exist, and links artifacts and signals", async () => {
  const root = await course();
  await saveApp(root, { id: "attention-explorer", title: "Attention explorer", glyph: "A", html: "<p>x</p>", concepts: ["Self-attention"] });
  await keepApp(root, "attention-explorer");
  await updateLearnerModel(root, (model, now) => ({ ...model, mistakes: [{ concept: "attention", text: "Mixes up queries and keys", count: 2, lastSeen: now }] }));
  await mkdir(join(root, "artifacts", "video"), { recursive: true });
  await writeFile(join(root, "artifacts", "video", "attention.mp4"), "fake");

  const counts = await syncOntology(root);
  assert.ok(counts.nodes >= 7);
  const summary = await ontologySummary(root);
  assert.equal(summary.sources, 1);
  assert.equal(summary.concepts, 3);
  assert.equal(summary.grounded, 2);
  assert.deepEqual(summary.ungrounded, ["Self-attention"]);

  const attention = await neighbourhood(root, "attention");
  assert.equal(attention?.node.id, "concept:attention");
  const around = new Set(attention?.neighbours.map((node) => node.id));
  assert.ok(around.has("artifact:app:attention-explorer"));
  assert.ok(around.has("concept:position-embeddings"));
  assert.ok(around.has("signal:mistake:0"));

  const byTitle = await neighbourhood(root, "position emb");
  assert.equal(byTitle?.node.id, "concept:position-embeddings");
  assert.ok(byTitle?.edges.some((edge) => edge.kind === "cites" && edge.to === "source:materials/readings/vit.md"));

  const files = await listArtifactFiles(root);
  assert.deepEqual(files.map((file) => [file.path, file.kind]), [["artifacts/video/attention.mp4", "video"]]);
  assert.ok((await readNodes(root, "artifact")).some((node) => node.id === "artifact:file:artifacts/video/attention.mp4"));
});

test("rules survive a rebuild, refuse duplicates and go into the prompt", async () => {
  const root = await course();
  const first = await addRule(root, "Keep a running textbook as we go");
  const again = await addRule(root, "keep a running textbook as we go");
  assert.equal(again.id, first.id);
  await addRule(root, "Explain like I'm five before the equations");
  await syncOntology(root);
  assert.equal((await listRules(root)).length, 2);
  assert.match(rulesPrompt(await listRules(root)), /- Explain like I'm five/);
  assert.equal(await removeRule(root, first.id), true);
  assert.equal(await removeRule(root, first.id), false);
  assert.equal((await ontologySummary(root)).rules, 1);
  await assert.rejects(addRule(root, "x"));
});

test("the toolchain finds tools on PATH and the prompt names what is missing", async () => {
  const bin = await mkdtemp(join(tmpdir(), "openlearn-bin-"));
  await writeFile(join(bin, "ffmpeg"), "#!/bin/sh\n", { mode: 0o755 });
  await writeFile(join(bin, "manim"), "#!/bin/sh\n", { mode: 0o755 });
  const report = await detectToolchain(bin, 1);
  assert.deepEqual(report.available.map((tool) => tool.id), ["ffmpeg", "manim"]);
  assert.ok(report.missing.includes("Blender"));
  const prompt = toolchainPrompt(report);
  assert.match(prompt, /ffmpeg \(video/);
  assert.match(prompt, /artifacts\//);
  assert.match(prompt, /Not installed: .*Blender/);
});

test("the chat prompt carries rules every turn, the role, the canvas outline and a selected object", async () => {
  const { chatPrompt, chatTurnSchema } = await import("../src/openlearn/chat.js");
  const turn = chatTurnSchema.parse({ text: "Why this cell?", role: "ta", context: { scene: "main", pick: { scene: "main", id: "explorer", detail: "p5 → p6 · 0.71" } } });
  const extras = { rules: "The student's standing rules for this course. Follow them in every turn:\n- ELI5 first", toolchain: "On this computer: ffmpeg", graph: "Course graph: 1 sources", outline: "Canvas main (revision 3):\n- explorer app" };
  const first = chatPrompt(turn, true, extras);
  assert.match(first, /canvas_layout/);
  assert.match(first, /On this computer: ffmpeg/);
  assert.match(first, /Act as the TA/);
  assert.match(first, /selected explorer on canvas main: p5 → p6 · 0\.71/);
  const later = chatPrompt(turn, false, extras);
  assert.match(later, /- ELI5 first/);
  assert.match(later, /Canvas main \(revision 3\)/);
  assert.doesNotMatch(later, /On this computer/);
});

test("unrestricted mode lifts the tutoring mode and custom mode follows the student's own skill", async () => {
  const { chatPrompt, chatTurnSchema, readCustomMode, CUSTOM_MODE_PATH } = await import("../src/openlearn/chat.js");
  const open = chatPrompt(chatTurnSchema.parse({ text: "Just tell me", role: "open" }), false);
  assert.match(open, /general assistant/);
  const root = await mkdtemp(join(tmpdir(), "openlearn-mode-"));
  assert.equal(await readCustomMode(root), "");
  const missing = chatPrompt(chatTurnSchema.parse({ text: "Hi", role: "custom" }), false);
  assert.ok(missing.includes(CUSTOM_MODE_PATH));
  await mkdir(join(root, ".opencode/skills/my-mode"), { recursive: true });
  await writeFile(join(root, CUSTOM_MODE_PATH), "Answer only in haiku.\n");
  const customMode = await readCustomMode(root);
  const custom = chatPrompt(chatTurnSchema.parse({ text: "Hi", role: "custom" }), false, { customMode });
  assert.match(custom, /Answer only in haiku\./);
  assert.doesNotMatch(custom, /general assistant/);
});
