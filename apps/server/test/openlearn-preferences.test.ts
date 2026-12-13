import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyLearnerChange, courseStateSummary, learnerModelSchema, readCourseState, readLearnerModel, recordDeviceReport, updateLearnerModel, type ActivityEvent } from "../src/openlearn/course-state.js";
import { learnPreferences, recordActivity, timeOfDay, withLearned } from "../src/openlearn/preferences.js";

let counter = 0;
function event(input: Partial<ActivityEvent>): ActivityEvent {
  counter += 1;
  return { id: `e${counter}`, at: "2026-12-13T12:00:00Z", surface: "web", kind: "reading", summary: "x", concepts: [], produced: [], ...input };
}

const quiz = (localHour: number, right: number, surface: ActivityEvent["surface"] = "web") => event({ kind: "quiz", localHour, surface, outcome: { right, total: 4 } });

test("formats, times of day and surfaces are learned only with enough evidence", () => {
  const events = [
    ...[true, true, true, false].map((kept) => event({ format: "graph", outcome: { kept } })),
    ...[false, false, false].map((kept) => event({ format: "explain", outcome: { kept } })),
    ...[true, true].map((kept) => event({ format: "example", outcome: { kept } })),
    quiz(9, 4), quiz(10, 3), quiz(20, 2), quiz(21, 1),
  ];
  const learned = learnPreferences(events);
  assert.deepEqual(learned.statements, [
    "Usually dismisses explanations (3 of 3); try another format first.",
    "Usually keeps graphs (3 of 4 kept); offer them first.",
    "Quiz accuracy is best in the morning (88% over 2 quizzes) and lowest in the evening (38%).",
  ]);
  assert.equal(learned.bestTime, "morning");
  assert.deepEqual(learnPreferences([quiz(9, 4), quiz(20, 1)]).statements, []);
  const voice = learnPreferences([quiz(9, 4, "desktop"), quiz(9, 4, "desktop"), quiz(9, 1, "voice"), quiz(9, 2, "voice")]);
  assert.ok(voice.statements.includes("Does better on quizzes at the desk (100%) than by voice (38%)."));
  assert.equal(timeOfDay(23), "night");
  assert.equal(timeOfDay(4), "night");
});

test("learned preferences replace older learned ones, keep asked ones and stay forgotten", () => {
  const now = "2026-12-13T12:00:00Z";
  const base = learnerModelSchema.parse({ preferences: [{ statement: "Talk me through proofs", source: "asked", since: now }, { statement: "Old learned", source: "learned", since: now }] });
  const learned = withLearned(base, { statements: ["Usually keeps graphs (3 of 3 kept); offer them first."], bestTime: "evening" }, now);
  assert.deepEqual(learned.preferences.map((entry) => entry.statement), ["Talk me through proofs", "Usually keeps graphs (3 of 3 kept); offer them first."]);
  const forgot = applyLearnerChange(learned, { forget: "usually keeps graphs (3 of 3 kept); offer them first." }, now);
  assert.equal(forgot.preferences.length, 1);
  assert.deepEqual(forgot.forgotten, ["Usually keeps graphs (3 of 3 kept); offer them first."]);
  assert.equal(withLearned(forgot, { statements: ["Usually keeps graphs (3 of 3 kept); offer them first."] }, now).preferences.length, 1);
  assert.equal(applyLearnerChange(learned, { forget: "Talk me through proofs" }, now).forgotten.length, 0);
});

test("recorded activity takes the student's local hour from their device and refreshes the learner model", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-prefs-"));
  try {
    await recordDeviceReport(root, { deviceId: "d1", surface: "web", localTime: "2026-12-13T08:00:00-05:00", screen: { width: 1440, height: 900 } }, new Date("2026-12-13T13:00:00Z"));
    const recorded = await recordActivity(root, { surface: "web", deviceId: "d1", kind: "quiz", summary: "q", outcome: { right: 4, total: 4 } }, new Date("2026-12-13T14:30:00Z"));
    assert.equal(recorded.localHour, 9);
    await recordActivity(root, { kind: "quiz", summary: "q", localHour: 10, outcome: { right: 4, total: 4 } });
    for (const hour of [20, 21]) await recordActivity(root, { kind: "quiz", summary: "q", localHour: hour, outcome: { right: 1, total: 4 } });
    const learner = await readLearnerModel(root);
    assert.equal(learner.bestTime, "morning");
    assert.ok(learner.preferences.some((entry) => entry.source === "learned" && entry.statement.startsWith("Quiz accuracy is best in the morning")));
    await updateLearnerModel(root, (model, now) => applyLearnerChange(model, { deadline: { title: "Midterm", date: "2099-01-10", kind: "exam" } }, now));
    assert.ok(courseStateSummary(await readCourseState(root)).includes("when planning study for Midterm, suggest the morning"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
