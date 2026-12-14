import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listZipEntries } from "@openwork/workbook";
import {
  activitySchema,
  addExamScan,
  approveCommand,
  commandFingerprint,
  gradeObjective,
  isCommandApproved,
  parseModelGrade,
  examClock,
  partsNeedingGrader,
  publicActivity,
  readAttempts,
  readExamSessions,
  regradeExam,
  rubricPrompt,
  recordAttempt,
  runTests,
  saveActivity,
  saveExamAnswer,
  saveUpload,
  startExam,
  submitExam,
  summarize,
  type Activity,
} from "../src/openlearn/activities.js";
import { setUpCourseWorkspace } from "../src/openlearn/course.js";
import { exportCoursePack } from "../src/openlearn/course-pack.js";
import { readCourseState } from "../src/openlearn/course-state.js";
import { OpenLearnMaterials } from "../src/opencode-plugins/openlearn-materials.js";

async function course(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "openlearn-activities-"));
  await setUpCourseWorkspace(root, { title: "Anything", origin: "self" });
  return root;
}

const rubric = [{ name: "Thesis", levels: [{ points: 0, description: "missing" }, { points: 2, description: "clear" }, { points: 4, description: "clear and arguable" }] }];

const sample = {
  id: "week-1",
  title: "Week 1 check",
  kind: "homework",
  concepts: ["derivatives"],
  parts: [
    { id: "pick", prompt: "Which is a derivative?", check: { kind: "choice", choices: ["2x", "x^3/3"], answer: 0 } },
    { id: "num", prompt: "f'(2) for f = x^2?", check: { kind: "numeric", answer: 4, tolerance: 0.01 } },
    { id: "expr", prompt: "Differentiate sin(x^2).", check: { kind: "expression", answer: "2*x*cos(x^2)" } },
    { id: "word", prompt: "Say hello in Italian.", check: { kind: "short", modelAnswer: "Ciao", accept: ["Buongiorno"] } },
    { id: "essay", prompt: "Argue for one position.", check: { kind: "rubric", criteria: rubric } },
    { id: "recite", prompt: "Recite the dialogue from memory.", check: { kind: "self", max: 3 } },
    { id: "code", prompt: "Make the test pass.", check: { kind: "tests", command: [process.execPath, "check.mjs"] }, due: "2026-01-10" },
  ],
  starter: [{ path: "check.mjs", content: "process.exit(0)\n" }],
};

test("activities validate their parts and checks", () => {
  assert.equal(activitySchema.parse(sample).status, "draft");
  assert.throws(() => activitySchema.parse({ ...sample, parts: [{ id: "a", prompt: "?", check: { kind: "choice", choices: ["x", "y"], answer: 5 } }] }), /past the last choice/);
  assert.throws(() => activitySchema.parse({ ...sample, parts: [{ id: "a", prompt: "?", check: { kind: "expression", answer: "2*(x" } }] }), /not an expression/);
  assert.throws(() => activitySchema.parse({ ...sample, parts: [sample.parts[0], sample.parts[0]] }), /used twice/);
  assert.throws(() => activitySchema.parse({ ...sample, starter: [{ path: "../escape.sh", content: "" }] }), /plain relative path/);
  assert.throws(() => activitySchema.parse({ ...sample, parts: [{ id: "a", prompt: "?", check: { kind: "telepathy" } }] }));
});

test("objective checks grade choices, numbers, expressions and accepted short answers", () => {
  const activity: Activity = activitySchema.parse(sample);
  const part = (id: string) => activity.parts.find((entry) => entry.id === id)!;
  const grade = (id: string, submission: Parameters<typeof gradeObjective>[1]) => {
    const outcome = gradeObjective(part(id), submission);
    assert.ok("grade" in outcome);
    return outcome.grade;
  };
  assert.equal(grade("pick", { choices: [0] }).correct, true);
  assert.equal(grade("pick", { choices: [1] }).correct, false);
  assert.equal(grade("num", { answer: "4.005" }).correct, true);
  assert.equal(grade("num", { answer: "five" }).feedback, "That is not a number.");
  assert.equal(grade("expr", { answer: "cos(x^2)*x*2" }).correct, true);
  assert.equal(grade("expr", { answer: "cos(x^2)" }).correct, false);
  assert.match(grade("expr", { answer: "2*(" }).feedback, /could not be read/);
  assert.equal(grade("word", { answer: "  buongiorno! " }).correct, true);
  const pending = gradeObjective(part("word"), { answer: "salve" });
  assert.deepEqual(pending, { needs: "self", modelAnswer: "Ciao", max: 1 });
  assert.equal(grade("word", { answer: "salve", selfScore: 1 }).gradedBy, "self");
  assert.equal(grade("recite", { selfScore: 9 }).score, 3);
  assert.throws(() => gradeObjective(part("essay"), { answer: "x" }), /not graded this way/);
});

test("rubric grades from the model are matched to criteria and snapped to real levels", () => {
  const grade = parseModelGrade('Here you go:\n```json\n{"criteria":[{"name":"thesis","points":3,"why":"Clear but not arguable."}],"feedback":"Sharpen the claim."}\n```', rubric);
  assert.equal(grade.score, 2);
  assert.equal(grade.max, 4);
  assert.equal(grade.details?.[0]?.why, "Clear but not arguable.");
  assert.throws(() => parseModelGrade("I think it is fine.", rubric), /did not return a grade/);
});

test("saving writes starter files once, and attempts feed the activity log and schedule", async () => {
  const root = await course();
  try {
    const first = await saveActivity(root, sample);
    assert.deepEqual(first.starterWritten, ["work/week-1/check.mjs"]);
    assert.deepEqual((await saveActivity(root, { ...sample, status: "accepted" })).starterWritten, []);
    const activity = (await saveActivity(root, { ...sample, status: "accepted" })).activity;
    const now = new Date("2026-01-12T10:00:00Z");
    let summary = summarize(activity, [], now);
    assert.equal(summary.due, true);
    assert.deepEqual(summary.milestone, { part: "code", due: "2026-01-10" });

    await recordAttempt(root, activity, "pick", "2x", { score: 1, max: 1, correct: true, feedback: "Right.", gradedBy: "auto" }, now);
    const attempts = await readAttempts(root, "week-1");
    assert.equal(attempts.length, 1);
    const state = await readCourseState(root);
    assert.ok(state.recent.some((event) => event.summary.startsWith("Week 1 check, pick: 1 of 1")));

    const spaced = { ...activity, schedule: { type: "spaced" as const } };
    summary = summarize(spaced, attempts, now);
    assert.equal(summary.nextDue, "2026-01-13T10:00:00.000Z");
    assert.equal(summarize(spaced, attempts, new Date("2026-01-14T00:00:00Z")).due, true);
    assert.equal(publicActivity(activity).parts.some((part) => "answer" in part.check || "modelAnswer" in part.check), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("tests run without a shell inside the activity's work folder, and commands need approval once", async () => {
  const root = await course();
  try {
    const activity = (await saveActivity(root, { ...sample, starter: [{ path: "check.mjs", content: "console.log('ok from ' + process.cwd().split('/').pop()); process.exit(0)\n" }, { path: "fail.mjs", content: "console.error('nope'); process.exit(3)\n" }, { path: "slow.mjs", content: "setTimeout(() => {}, 10000)\n" }] })).activity;
    const passed = await runTests(root, activity.id, { kind: "tests", command: [process.execPath, "check.mjs"], cwd: "", timeoutSeconds: 10 });
    assert.equal(passed.passed, true);
    assert.match(passed.output, /ok from week-1/);
    const failed = await runTests(root, activity.id, { kind: "tests", command: [process.execPath, "fail.mjs"], cwd: "", timeoutSeconds: 10 });
    assert.equal(failed.passed, false);
    assert.equal(failed.exitCode, 3);
    const slow = await runTests(root, activity.id, { kind: "tests", command: [process.execPath, "slow.mjs"], cwd: "", timeoutSeconds: 1 });
    assert.equal(slow.timedOut, true);
    const missing = await runTests(root, activity.id, { kind: "tests", command: ["definitely-not-a-program-xyz"], cwd: "", timeoutSeconds: 5 });
    assert.match(missing.output, /not installed/);
    await assert.rejects(runTests(root, activity.id, { kind: "tests", command: ["ls"], cwd: "../..", timeoutSeconds: 5 }), /plain relative path/);

    const fingerprint = commandFingerprint(activity.id, { command: ["npm", "test"], cwd: "" });
    assert.equal(await isCommandApproved(root, fingerprint), false);
    await approveCommand(root, fingerprint);
    assert.equal(await isCommandApproved(root, fingerprint), true);
    assert.equal(await isCommandApproved(root, commandFingerprint(activity.id, { command: ["npm", "test", "--", "-x"], cwd: "" })), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("uploads land in the activity's work folder with a safe name", async () => {
  const root = await course();
  try {
    const path = await saveUpload(root, "week-1", "../../My Page (1).jpg", new Uint8Array([1, 2, 3]), new Date("2026-01-01T00:00:00Z"));
    assert.equal(path, "work/week-1/uploads/2026-01-01T00-00-00-000Z-My-Page-1-.jpg");
    assert.equal((await stat(join(root, path))).size, 3);
    await assert.rejects(saveUpload(root, "Bad Id", "a.jpg", new Uint8Array(1)), /not an activity id/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the tutor's activity tools save drafts, list them, record results, and packs carry activities without attempts", async () => {
  const root = await course();
  try {
    const plugin = await OpenLearnMaterials({ directory: root });
    const saved = JSON.parse(await plugin.tool.activity_save.execute({ activity: sample }, { directory: root }));
    assert.equal(saved.status, "draft");
    assert.match(saved.next, /Practice tab/);
    assert.match(await plugin.tool.course_state.execute({}, { directory: root }), /0 accepted, 1 drafts waiting/);
    JSON.parse(await plugin.tool.activity_status.execute({ id: "week-1", status: "accepted" }, { directory: root }));
    const graded = JSON.parse(await plugin.tool.activity_grade.execute({ id: "week-1", partId: "recite", score: 2, max: 3, feedback: "Two lines slipped.", answer: "oral" }, { directory: root }));
    assert.equal(graded.attempt.gradedBy, "tutor");
    await assert.rejects(plugin.tool.activity_grade.execute({ id: "week-1", partId: "nope", score: 1, max: 1 }, { directory: root }), /no part nope/);
    const list = JSON.parse(await plugin.tool.activity_list.execute({}, { directory: root }));
    assert.equal(list.summaries[0].partsTried, 1);
    const results = JSON.parse(await plugin.tool.activity_results.execute({ id: "week-1" }, { directory: root }));
    assert.equal(results.activity.parts[0].check.answer, 0);

    const pack = await exportCoursePack(root);
    const names = listZipEntries(pack.bytes).map((entry) => entry.name);
    assert.ok(names.includes("activities/week-1.json"));
    assert.ok(!names.some((name) => name.includes("attempts") || name.includes("approved-commands")));
    assert.match(await readFile(join(root, ".opencode", "skills", "assessment-designer", "SKILL.md"), "utf8"), /name: "assessment-designer"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("timed exams save answers until time is up, then grade mixed parts together", async () => {
  const root = await course();
  try {
    const exam = { ...sample, id: "midterm", title: "Midterm", kind: "exam", status: "accepted", exam: { timeLimitMinutes: 30 } };
    const activity = (await saveActivity(root, exam)).activity;
    assert.deepEqual(activity.exam, { timeLimitMinutes: 30, wholeScan: true, graceSeconds: 60 });
    const start = new Date("2026-03-01T09:00:00Z");
    const session = await startExam(root, activity, start);
    assert.equal(session.deadline, "2026-03-01T09:30:00.000Z");
    assert.equal((await startExam(root, activity, new Date("2026-03-01T09:05:00Z"))).id, session.id);
    assert.deepEqual(examClock(activity, session, new Date("2026-03-01T09:20:00Z")), { remainingSeconds: 600, expired: false });

    const during = new Date("2026-03-01T09:10:00Z");
    await saveExamAnswer(root, activity, "pick", { choices: [0] }, during);
    await saveExamAnswer(root, activity, "num", { answer: "4" }, during);
    await saveExamAnswer(root, activity, "expr", { answer: "2*x*cos(x^2)" }, during);
    await saveExamAnswer(root, activity, "word", { answer: "ciao" }, during);
    await saveExamAnswer(root, activity, "recite", { selfScore: 2 }, during);
    await addExamScan(root, activity, "work/midterm/uploads/scan.pdf", during);
    await assert.rejects(saveExamAnswer(root, activity, "nope", { answer: "x" }, during), /no part nope/);
    await assert.rejects(saveExamAnswer(root, activity, "num", { answer: "5" }, new Date("2026-03-01T09:31:30Z")), /Time is up/);

    const open = (await readExamSessions(root, "midterm")).at(-1);
    assert.ok(open);
    assert.deepEqual(partsNeedingGrader(activity, open).map((part) => part.id), ["essay"]);
    const essay = activity.parts.find((part) => part.id === "essay");
    assert.ok(essay && essay.check.kind === "rubric");
    assert.match(rubricPrompt(activity, essay, essay.check.criteria, { scans: open.scans }), /question 5 \(part id essay\)/);

    const seen: { part: string; scans?: string[] }[] = [];
    let fail = true;
    const grader = async (part: Activity["parts"][number], work: { scans?: string[] }) => {
      seen.push({ part: part.id, ...(work.scans ? { scans: work.scans } : {}) });
      if (fail) throw new Error("No model is set up.");
      return { score: 3, max: 4, feedback: "Clear thesis.", gradedBy: "model" as const, details: [] };
    };
    const submitted = await submitExam(root, activity, grader, new Date("2026-03-01T09:32:00Z"));
    assert.ok(submitted.submittedAt);
    const byPart = new Map(submitted.results.map((result) => [result.partId, result]));
    assert.ok(byPart.get("pick")?.attemptId);
    assert.ok(byPart.get("expr")?.attemptId);
    assert.ok(byPart.get("word")?.attemptId);
    assert.ok(byPart.get("recite")?.attemptId);
    assert.equal(byPart.get("code")?.pending, "self");
    assert.equal(byPart.get("essay")?.pending, "error");
    assert.deepEqual(seen, [{ part: "essay", scans: ["work/midterm/uploads/scan.pdf"] }]);
    const scores = new Map((await readAttempts(root, "midterm")).map((attempt) => [attempt.partId, attempt.score]));
    assert.deepEqual(Object.fromEntries(scores), { pick: 1, num: 1, expr: 1, word: 1, recite: 2 });

    fail = false;
    const regraded = await regradeExam(root, activity, grader);
    assert.ok(regraded.results.find((result) => result.partId === "essay")?.attemptId);
    assert.equal(regraded.results.find((result) => result.partId === "code")?.pending, "self");
    await assert.rejects(submitExam(root, activity, grader), /no exam in progress/);
    assert.equal(examClock(activity, regraded), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
