import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  appendActivity,
  applyLearnerChange,
  completeHandoff,
  courseStateSummary,
  decideShape,
  deviceReportSchema,
  learnerModelSchema,
  pendingHandoffs,
  readCourseState,
  readRecentActivity,
  recordDeviceReport,
  saveHandoff,
  updateLearnerModel,
  type ActivityEvent,
} from "../src/openlearn/course-state.js";
import { OpenLearnMaterials } from "../src/opencode-plugins/openlearn-materials.js";

const NOW = new Date("2026-12-13T21:00:00Z");

function report(input: Record<string, unknown>) {
  return deviceReportSchema.parse({ deviceId: "d1", surface: "desktop", localTime: "2026-12-13T16:00:00-05:00", screen: { width: 1440, height: 900 }, ...input });
}

function quizEvent(minutesAgo: number, right: number, total: number, durationMinutes = 10): ActivityEvent {
  return { id: `e${minutesAgo}`, at: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(), surface: "desktop", kind: "quiz", summary: "quiz", concepts: [], produced: [], outcome: { right, total, durationMinutes } };
}

test("the shape follows the student's context, as in the design's day without a switcher", () => {
  const bus = decideShape(report({ surface: "phone", screen: { width: 390, height: 844 }, inputs: { touch: true, microphone: true }, headphones: true, motion: "moving", freeMinutes: 20 }), [], NOW);
  assert.equal(bus.shape, "voice");
  assert.equal(bus.primitives.show, "describe-and-save");
  assert.equal(bus.primitives.say, "speak");
  assert.equal(decideShape(report({ alongside: "lecture", inputs: { keyboard: true } }), [], NOW).shape, "companion");
  const desk = decideShape(report({ inputs: { pen: true, keyboard: true }, freeMinutes: 60 }), [], NOW);
  assert.equal(desk.shape, "desk");
  const tired = decideShape(report({ inputs: { keyboard: true }, freeMinutes: 60 }), [quizEvent(30, 2, 5, 40), quizEvent(10, 1, 4, 40)], NOW);
  assert.equal(tired.shape, "wind-down");
  assert.match(tired.why.join(" "), /3 of 9 right|80 minutes/);
  assert.equal(decideShape(report({ localTime: "2026-12-13T23:40:00-05:00", inputs: { keyboard: true } }), [], NOW).shape, "wind-down");
  const breakfast = decideShape(report({ surface: "phone", screen: { width: 390, height: 844 }, inputs: { touch: true }, freeMinutes: 2 }), [], NOW);
  assert.equal(breakfast.shape, "glance");
  assert.equal(breakfast.primitives.await, "one-tap");
  assert.equal(decideShape(report({ inputs: { keyboard: true } }), [], NOW, "voice").announce, "Back to the usual view.");
  assert.equal(decideShape(report({ inputs: { keyboard: true } }), [], NOW, "standard").announce, undefined);
});

test("learner changes add preferences once, count repeat mistakes and keep deadlines in order", () => {
  let model = learnerModelSchema.parse({});
  model = applyLearnerChange(model, { preference: "Talk me through proofs first" }, "t1");
  model = applyLearnerChange(model, { preference: "talk me through proofs first" }, "t2");
  model = applyLearnerChange(model, { mistake: { text: "drops the chain rule", concept: "Derivatives" } }, "t3");
  model = applyLearnerChange(model, { mistake: { text: "Drops the chain rule", concept: "Derivatives" } }, "t4");
  model = applyLearnerChange(model, { deadline: { title: "Final", date: "2026-12-18", kind: "exam" } }, "t5");
  model = applyLearnerChange(model, { deadline: { title: "PS 9", date: "2026-12-15", kind: "assignment" } }, "t6");
  model = applyLearnerChange(model, { outcome: "kept" }, "t7");
  assert.equal(model.preferences.length, 1);
  assert.equal(model.mistakes.length, 1);
  assert.equal(model.mistakes[0]?.count, 2);
  assert.deepEqual(model.deadlines.map((entry) => entry.title), ["PS 9", "Final"]);
  assert.equal(model.outcomes.kept, 1);
});

test("course state lives in readable files and carries work across devices", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-state-"));
  try {
    await mkdir(join(root, ".openlearn", "tutor"), { recursive: true });
    await writeFile(join(root, ".openlearn", "tutor", "limits.json"), JSON.stringify({ topic: "Limits", target: 4, subskills: [{ name: "Factoring", level: 2 }, { name: "Substitution", level: 5 }], updatedAt: "2026-12-12" }));
    await updateLearnerModel(root, (model, now) => applyLearnerChange(model, { deadline: { title: "Midterm 2", date: "2099-01-10", kind: "exam" } }, now));
    await Promise.all([1, 2, 3].map((n) => appendActivity(root, { surface: "voice", kind: "tutor", summary: `voice session ${n}`, concepts: ["Factoring"], outcome: { right: n, total: 3 } })));
    assert.equal((await readRecentActivity(root)).length, 3);
    await writeFile(join(root, ".openlearn", "activity.jsonl"), "not json\n", { flag: "a" });
    assert.equal((await readRecentActivity(root)).length, 3);

    const saved = await saveHandoff(root, { title: "Graph of (x^2-4)/(x-2) with the hole at x=2", needs: "screen", from: "voice", concept: "Factoring" });
    const phone = await recordDeviceReport(root, { deviceId: "phone", surface: "phone", localTime: "2026-12-13T08:00:00-05:00", screen: { width: 390, height: 844 }, inputs: { touch: true, microphone: true }, headphones: true, motion: "moving" }, NOW);
    assert.equal(phone.shape.shape, "voice");
    assert.equal(phone.handoffs.length, 0);
    const laptop = await recordDeviceReport(root, { deviceId: "laptop", surface: "desktop", localTime: "2026-12-13T19:00:00-05:00", screen: { width: 1440, height: 900 }, inputs: { keyboard: true, pen: true }, freeMinutes: 60 }, new Date(NOW.getTime() + 60_000));
    assert.equal(laptop.shape.shape, "desk");
    assert.deepEqual(laptop.handoffs.map((entry) => entry.id), [saved.id]);

    const state = await readCourseState(root, NOW);
    const summary = courseStateSummary(state);
    assert.match(summary, /Current shape: desk on desktop/);
    assert.match(summary, /Midterm 2 \(exam, 2099-01-10\)/);
    assert.match(summary, /Factoring 2\/4/);
    assert.doesNotMatch(summary, /Substitution/);
    assert.match(summary, /Saved for later: Graph of/);
    assert.match(summary, /voice tutor: voice session/);

    await completeHandoff(root, saved.id);
    assert.equal((await pendingHandoffs(root)).length, 0);
    assert.match(await readFile(join(root, ".openlearn", "learner.json"), "utf8"), /"Midterm 2"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the plugin exposes the course state tools and tells the tutor to fit the shape", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-state-plugin-"));
  try {
    await writeFile(join(root, "course.json"), JSON.stringify({ version: 1, title: "Calculus" }));
    const plugin = await OpenLearnMaterials({ directory: root });
    const output = { system: [] as string[] };
    await plugin["experimental.chat.system.transform"]({}, output);
    assert.match(output.system.join("\n"), /call course_state/);
    await plugin.tool.activity_record.execute({ kind: "quiz", summary: "Limits check", outcome: { right: 2, total: 3 } }, { directory: root });
    await plugin.tool.learner_update.execute({ preference: "Show me instead" }, { directory: root });
    await plugin.tool.handoff_save.execute({ title: "Board problem on factoring", needs: "pen" }, { directory: root });
    const summary = await plugin.tool.course_state.execute({}, { directory: root });
    assert.match(summary, /No device has reported context yet/);
    assert.match(summary, /Preferences: Show me instead/);
    assert.match(summary, /desktop quiz: Limits check \(2\/3\)/);
    assert.match(summary, /Board problem on factoring \(needs pen/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
