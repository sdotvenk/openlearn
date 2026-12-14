import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { ExpressionError, expressionsEquivalent } from "@openwork/learn-mcp";
import { z } from "zod";
import { OPENLEARN_DIR } from "./course.js";
import { recordActivity } from "./preferences.js";

export const ACTIVITIES_DIR = "activities";
export const WORK_DIR = "work";
const ATTEMPTS_DIR = join(OPENLEARN_DIR, "attempts");
const APPROVALS_FILE = join(OPENLEARN_DIR, "approved-commands.json");
const ACTIVITY_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MAX_OUTPUT_CHARS = 12_000;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const text = z.string().max(8_000);
const idSchema = z.string().regex(ACTIVITY_ID, "Ids are lowercase letters, digits and dashes, such as week-2-problem-set.");

const rubricCriterionSchema = z.object({
  name: z.string().min(1).max(200),
  levels: z.array(z.object({ points: z.number().int().min(0).max(100), description: z.string().min(1).max(600) })).min(2).max(8),
});

export const checkSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("choice"), choices: z.array(z.string().min(1).max(1_000)).min(2).max(12), answer: z.union([z.number().int().min(0), z.array(z.number().int().min(0)).min(1)]).describe("The right choice's index, or every right index when more than one must be picked.") }),
  z.object({ kind: z.literal("numeric"), answer: z.number(), tolerance: z.number().min(0).default(0).describe("Accepted absolute difference."), unit: z.string().max(40).optional() }),
  z.object({ kind: z.literal("short"), modelAnswer: z.string().min(1).max(4_000), accept: z.array(z.string().min(1).max(400)).max(40).default([]).describe("Answers marked right automatically, compared ignoring case, accents, spacing and final punctuation. Anything else is compared with the model answer by the learner.") }),
  z.object({ kind: z.literal("expression"), answer: z.string().min(1).max(400).describe("A math expression such as 2*x*cos(x^2). Equivalent forms are accepted."), variables: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,15}$/)).max(6).default(["x"]) }),
  z.object({ kind: z.literal("tests"), command: z.array(z.string().min(1).max(400)).min(1).max(30).describe("The program and its arguments, run without a shell, such as [\"python3\", \"-m\", \"pytest\", \"-q\"]. Passing means it exits with 0."), cwd: z.string().max(200).default("").describe("Folder under work/<activity id>/ to run in."), timeoutSeconds: z.number().int().min(1).max(600).default(60) }),
  z.object({ kind: z.literal("rubric"), criteria: z.array(rubricCriterionSchema).min(1).max(12), modelAnswer: z.string().max(8_000).optional() }),
  z.object({ kind: z.literal("self"), max: z.number().int().min(1).max(10).default(4), labels: z.array(z.string().max(60)).max(11).optional().describe("Optional names for each score from 0 to max.") }),
  z.object({ kind: z.literal("upload"), criteria: z.array(rubricCriterionSchema).max(12).default([]).describe("With criteria, the model grades the uploaded work against them; without, the learner grades it."), max: z.number().int().min(1).max(10).default(4) }),
]);

export const partSchema = z.object({
  id: idSchema,
  prompt: text,
  check: checkSchema,
  hint: z.string().max(2_000).optional(),
  explanation: z.string().max(4_000).optional().describe("Shown after an attempt."),
  due: z.string().max(40).optional().describe("A milestone date (YYYY-MM-DD) for long activities."),
});

export const activityStatusSchema = z.enum(["draft", "accepted", "archived"]);

export const activityObjectSchema = z.object({
  version: z.literal(1).default(1),
  id: idSchema,
  title: z.string().trim().min(1).max(200),
  kind: z.string().trim().min(1).max(60).describe("A free label the learner recognizes: quiz, drill, homework, exam, project, essay, lab, recital, anything."),
  concepts: z.array(z.string().min(1).max(120)).max(30).default([]).describe("Learning map concept ids or tutor subskill names this gives evidence for."),
  prompt: z.string().max(8_000).default(""),
  parts: z.array(partSchema).min(1).max(50),
  starter: z.array(z.object({ path: z.string().min(1).max(200), content: z.string().max(200_000) })).max(40).default([]).describe("Files written once into work/<activity id>/ for the learner to start from."),
  schedule: z.object({ type: z.enum(["once", "repeat", "spaced"]), everyDays: z.number().int().min(1).max(365).optional() }).default({ type: "once" }),
  cites: z.array(z.string().max(300)).max(20).default([]),
  exam: z.object({
    timeLimitMinutes: z.number().int().min(1).max(600),
    wholeScan: z.boolean().default(true).describe("Let the learner upload one scan or export of all their written answers instead of, or as well as, per-question files."),
    graceSeconds: z.number().int().min(0).max(600).default(60).describe("Extra time to finish uploading after the clock runs out."),
    instructions: z.string().max(4_000).optional().describe("Rules shown before the clock starts: allowed materials, calculator, formula sheet."),
  }).optional().describe("Makes this a timed exam: answers are saved as the learner goes and graded together on submit or when time runs out."),
  origin: z.enum(["tutor", "learner", "pack"]).default("tutor"),
  status: activityStatusSchema.default("draft"),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export const activitySchema = activityObjectSchema.superRefine((activity, context) => {
  const seen = new Set<string>();
  activity.parts.forEach((part, index) => {
    if (seen.has(part.id)) context.addIssue({ code: "custom", path: ["parts", index, "id"], message: `Part id ${part.id} is used twice.` });
    seen.add(part.id);
    const check = part.check;
    if (check.kind === "choice") {
      const answers = Array.isArray(check.answer) ? check.answer : [check.answer];
      if (answers.some((answer) => answer >= check.choices.length)) context.addIssue({ code: "custom", path: ["parts", index, "check", "answer"], message: "An answer points past the last choice." });
    }
    if (check.kind === "expression") {
      try {
        expressionsEquivalent(check.answer, check.answer, check.variables, 2);
      } catch (error) {
        context.addIssue({ code: "custom", path: ["parts", index, "check", "answer"], message: `The answer is not an expression OpenLearn can check: ${error instanceof Error ? error.message : String(error)}` });
      }
    }
  });
  for (const [index, file] of activity.starter.entries()) {
    if (!safeRelative(file.path)) context.addIssue({ code: "custom", path: ["starter", index, "path"], message: "Starter files need a plain relative path without .. or a leading slash." });
  }
});

export type Activity = z.infer<typeof activitySchema>;
export type ActivityPart = z.infer<typeof partSchema>;
export type Check = z.infer<typeof checkSchema>;

export const attemptSchema = z.object({
  id: z.string(),
  at: z.string(),
  partId: z.string(),
  answer: z.string().max(20_000).default(""),
  score: z.number().min(0),
  max: z.number().min(0),
  correct: z.boolean().optional(),
  feedback: z.string().max(12_000).default(""),
  gradedBy: z.enum(["auto", "self", "model", "tests", "tutor"]),
  details: z.array(z.object({ name: z.string(), points: z.number(), max: z.number(), why: z.string() })).default([]),
  disputed: z.string().max(2_000).optional(),
});

export type Attempt = z.infer<typeof attemptSchema>;
const attemptsFileSchema = z.object({ activityId: z.string(), attempts: z.array(attemptSchema) });

function safeRelative(path: string): boolean {
  if (!path || path.includes("\0") || path.includes("\\") || isAbsolute(path) || /^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((part) => part !== ".." && part !== "");
}

export function assertActivityId(id: string): string {
  if (!ACTIVITY_ID.test(id)) throw new Error("That is not an activity id.");
  return id;
}

async function writeAtomic(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, content, "utf8");
  await rename(temporary, path);
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const code = Object.getOwnPropertyDescriptor(error, "code")?.value;
  return typeof code === "string" ? code : undefined;
}

export async function readActivity(root: string, id: string): Promise<Activity | null> {
  let raw: string;
  try {
    raw = await readFile(join(root, ACTIVITIES_DIR, `${assertActivityId(id)}.json`), "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
  return activitySchema.parse(JSON.parse(raw));
}

export async function listActivities(root: string): Promise<{ activities: Activity[]; invalid: { file: string; error: string }[] }> {
  const names: string[] = await readdir(join(root, ACTIVITIES_DIR)).catch(() => []);
  const activities: Activity[] = [];
  const invalid: { file: string; error: string }[] = [];
  for (const name of names.filter((entry) => entry.endsWith(".json")).sort()) {
    try {
      activities.push(activitySchema.parse(JSON.parse(await readFile(join(root, ACTIVITIES_DIR, name), "utf8"))));
    } catch (error) {
      invalid.push({ file: `${ACTIVITIES_DIR}/${name}`, error: error instanceof z.ZodError ? error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") : error instanceof Error ? error.message : String(error) });
    }
  }
  return { activities, invalid };
}

export async function saveActivity(root: string, input: unknown, now = new Date()): Promise<{ activity: Activity; starterWritten: string[] }> {
  const parsed = activitySchema.parse(input);
  const existing = await readActivity(root, parsed.id).catch(() => null);
  const activity: Activity = { ...parsed, createdAt: existing?.createdAt ?? parsed.createdAt ?? now.toISOString(), updatedAt: now.toISOString() };
  await writeAtomic(join(root, ACTIVITIES_DIR, `${activity.id}.json`), `${JSON.stringify(activity, null, 2)}\n`);
  const starterWritten: string[] = [];
  for (const file of activity.starter) {
    const target = join(root, WORK_DIR, activity.id, ...file.path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    try {
      await writeFile(target, file.content, { encoding: "utf8", flag: "wx" });
      starterWritten.push(`${WORK_DIR}/${activity.id}/${file.path}`);
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
  }
  return { activity, starterWritten };
}

export async function setActivityStatus(root: string, id: string, status: Activity["status"], now = new Date()): Promise<Activity> {
  const activity = await readActivity(root, id);
  if (!activity) throw new Error("That activity does not exist.");
  return (await saveActivity(root, { ...activity, status }, now)).activity;
}

export async function readAttempts(root: string, id: string): Promise<Attempt[]> {
  const raw = await readFile(join(root, ATTEMPTS_DIR, `${assertActivityId(id)}.json`), "utf8").catch(() => null);
  if (raw === null) return [];
  return attemptsFileSchema.parse(JSON.parse(raw)).attempts;
}

async function writeAttempts(root: string, id: string, attempts: Attempt[]): Promise<void> {
  await writeAtomic(join(root, ATTEMPTS_DIR, `${id}.json`), `${JSON.stringify({ activityId: id, attempts }, null, 2)}\n`);
}

export function normalizedAnswer(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!?。！？]+$/u, "").trim();
}

export type Grade = { score: number; max: number; correct?: boolean; feedback: string; gradedBy: Attempt["gradedBy"]; details?: Attempt["details"] };
export type Submission = { answer?: string; choices?: number[]; selfScore?: number };

export type GradeOutcome = { grade: Grade } | { needs: "self"; modelAnswer: string; max: number };

export function gradeObjective(part: ActivityPart, submission: Submission): GradeOutcome {
  const check = part.check;
  const explain = part.explanation ? ` ${part.explanation}` : "";
  switch (check.kind) {
    case "choice": {
      const right = new Set(Array.isArray(check.answer) ? check.answer : [check.answer]);
      const picked = new Set(submission.choices ?? []);
      const correct = picked.size === right.size && [...picked].every((choice) => right.has(choice));
      return { grade: { score: correct ? 1 : 0, max: 1, correct, feedback: `${correct ? "Right." : `Not quite. The answer is ${[...right].map((index) => check.choices[index]).join("; ")}.`}${explain}`, gradedBy: "auto" } };
    }
    case "numeric": {
      const value = Number((submission.answer ?? "").replace(/,/g, "").replace(check.unit ?? "\u0000", "").trim());
      const correct = Number.isFinite(value) && Math.abs(value - check.answer) <= check.tolerance + 1e-12 * Math.max(1, Math.abs(check.answer));
      return { grade: { score: correct ? 1 : 0, max: 1, correct, feedback: `${correct ? "Right." : Number.isFinite(value) ? `Not quite. The answer is ${check.answer}${check.unit ? ` ${check.unit}` : ""}.` : "That is not a number."}${explain}`, gradedBy: "auto" } };
    }
    case "expression": {
      const answer = (submission.answer ?? "").trim();
      if (!answer) return { grade: { score: 0, max: 1, correct: false, feedback: "No answer given.", gradedBy: "auto" } };
      try {
        const correct = expressionsEquivalent(answer, check.answer, check.variables);
        return { grade: { score: correct ? 1 : 0, max: 1, correct, feedback: `${correct ? "Right: equivalent to the expected answer." : `Not equivalent to the expected answer, ${check.answer}.`}${explain}`, gradedBy: "auto" } };
      } catch (error) {
        if (error instanceof ExpressionError) return { grade: { score: 0, max: 1, correct: false, feedback: `That could not be read as an expression: ${error.message}`, gradedBy: "auto" } };
        throw error;
      }
    }
    case "short": {
      const answer = normalizedAnswer(submission.answer ?? "");
      if (answer && [check.modelAnswer, ...check.accept].some((accepted) => normalizedAnswer(accepted) === answer)) {
        return { grade: { score: 1, max: 1, correct: true, feedback: `Right.${explain}`, gradedBy: "auto" } };
      }
      if (submission.selfScore === undefined) return { needs: "self", modelAnswer: check.modelAnswer, max: 1 };
      const score = Math.min(1, Math.max(0, Math.round(submission.selfScore)));
      return { grade: { score, max: 1, correct: score === 1, feedback: `Compared with the model answer: ${check.modelAnswer}${explain}`, gradedBy: "self" } };
    }
    case "self": {
      if (submission.selfScore === undefined) return { needs: "self", modelAnswer: part.explanation ?? "", max: check.max };
      const score = Math.min(check.max, Math.max(0, Math.round(submission.selfScore)));
      return { grade: { score, max: check.max, feedback: part.explanation ?? "", gradedBy: "self" } };
    }
    case "upload": {
      if (check.criteria.length) throw new Error("This part is graded against its rubric after an upload.");
      if (submission.selfScore === undefined) return { needs: "self", modelAnswer: part.explanation ?? "", max: check.max };
      const score = Math.min(check.max, Math.max(0, Math.round(submission.selfScore)));
      return { grade: { score, max: check.max, feedback: part.explanation ?? "", gradedBy: "self" } };
    }
    case "tests":
    case "rubric":
      throw new Error(`A ${check.kind} part is not graded this way.`);
  }
}

export function rubricMax(criteria: z.infer<typeof rubricCriterionSchema>[]): number {
  return criteria.reduce((sum, criterion) => sum + Math.max(...criterion.levels.map((level) => level.points)), 0);
}

const modelGradeSchema = z.object({
  criteria: z.array(z.object({ name: z.string(), points: z.number(), why: z.string().default("") })),
  feedback: z.string().default(""),
});

export function rubricPrompt(activity: Activity, part: ActivityPart, criteria: z.infer<typeof rubricCriterionSchema>[], work: { answer?: string; file?: string; scans?: string[]; modelAnswer?: string }): string {
  const number = activity.parts.findIndex((entry) => entry.id === part.id) + 1;
  return [
    "You are grading one piece of a learner's own practice work against a rubric they agreed to. Be fair, specific and kind. Grade only what is there.",
    `Activity: ${activity.title} (${activity.kind}).`,
    activity.prompt ? `Activity instructions: """${activity.prompt}"""` : "",
    `This part asks: """${part.prompt}"""`,
    `Rubric:\n${criteria.map((criterion) => `- ${criterion.name}: ${criterion.levels.map((level) => `${level.points} = ${level.description}`).join("; ")}`).join("\n")}`,
    work.modelAnswer ? `A model answer, for reference only (other good answers exist): """${work.modelAnswer}"""` : "",
    work.answer ? `The learner's work: """${work.answer}"""` : "",
    work.file ? `The learner's work is the file ${work.file} in this workspace. Open it with the read tool and grade what it shows; if you cannot read it, say so in feedback and give 0 points.` : "",
    work.scans?.length ? `The learner also uploaded ${work.scans.length === 1 ? "a scan of their whole exam" : "scans of their exam"}: ${work.scans.join(", ")}. Open ${work.scans.length === 1 ? "it" : "them"} with the read tool, find the answer to question ${number} (part id ${part.id}), and grade only that answer. If you cannot find it, say so in feedback and give 0 points.` : "",
    "Math in the work may be handwritten or typeset; judge the mathematics, not the handwriting.",
    `Reply with ONLY a JSON object, no code fences: {"criteria":[{"name":"<criterion name>","points":<one of that criterion's level points>,"why":"<one or two sentences quoting or pointing at the work>"}],"feedback":"<two to four sentences: what is strong, and the single most useful next step>"}`,
  ].filter(Boolean).join("\n\n");
}

export function parseModelGrade(textReply: string, criteria: z.infer<typeof rubricCriterionSchema>[]): Grade {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(textReply)?.[1] ?? textReply;
  const start = fenced.indexOf("{");
  const end = fenced.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The grader did not return a grade.");
  const parsed = modelGradeSchema.parse(JSON.parse(fenced.slice(start, end + 1)));
  const details = criteria.map((criterion) => {
    const given = parsed.criteria.find((entry) => normalizedAnswer(entry.name) === normalizedAnswer(criterion.name));
    const levels = criterion.levels.map((level) => level.points);
    const max = Math.max(...levels);
    const points = given ? levels.reduce((best, level) => (Math.abs(level - given.points) < Math.abs(best - given.points) ? level : best), levels[0] ?? 0) : 0;
    return { name: criterion.name, points, max, why: given?.why ?? "The grader did not score this criterion." };
  });
  return { score: details.reduce((sum, entry) => sum + entry.points, 0), max: rubricMax(criteria), feedback: parsed.feedback, gradedBy: "model", details };
}

export async function recordAttempt(root: string, activity: Activity, partId: string, answer: string, grade: Grade, now = new Date()): Promise<Attempt> {
  const attempt = attemptSchema.parse({ id: randomUUID().slice(0, 12), at: now.toISOString(), partId, answer: answer.slice(0, 20_000), score: grade.score, max: grade.max, correct: grade.correct, feedback: grade.feedback.slice(0, 12_000), gradedBy: grade.gradedBy, details: grade.details ?? [] });
  const attempts = await readAttempts(root, activity.id);
  attempts.push(attempt);
  await writeAttempts(root, activity.id, attempts.slice(-500));
  const kind = /exam/i.test(activity.kind) ? "exam" : "quiz";
  await recordActivity(root, {
    surface: "web",
    kind,
    summary: `${activity.title}, ${partId}: ${grade.score} of ${grade.max}${grade.gradedBy === "self" ? " (self-graded)" : ""}`.slice(0, 600),
    concepts: activity.concepts.slice(0, 20),
    outcome: { right: Math.round(grade.score), total: Math.round(grade.max) },
    format: activity.kind.slice(0, 40),
  }, now);
  return attempt;
}

export async function disputeAttempt(root: string, id: string, attemptId: string, note: string): Promise<Attempt> {
  const attempts = await readAttempts(root, id);
  const attempt = attempts.find((entry) => entry.id === attemptId);
  if (!attempt) throw new Error("That attempt does not exist.");
  attempt.disputed = note.slice(0, 2_000);
  await writeAttempts(root, id, attempts);
  return attempt;
}

export type ActivitySummary = {
  id: string;
  title: string;
  kind: string;
  status: Activity["status"];
  origin: Activity["origin"];
  concepts: string[];
  parts: number;
  partsTried: number;
  lastAt?: string;
  lastScore?: number;
  bestScore?: number;
  due: boolean;
  nextDue?: string;
  milestone?: { part: string; due: string };
};

const SPACED_DAYS = [1, 3, 7, 14, 30, 60];
const DAY_MS = 24 * 60 * 60_000;

export function summarize(activity: Activity, attempts: Attempt[], now = new Date()): ActivitySummary {
  const latest = new Map<string, Attempt>();
  for (const attempt of attempts) latest.set(attempt.partId, attempt);
  const tried = activity.parts.filter((part) => latest.has(part.id));
  const fraction = (list: Attempt[]) => {
    const max = list.reduce((sum, entry) => sum + entry.max, 0);
    return max ? list.reduce((sum, entry) => sum + entry.score, 0) / max : 0;
  };
  const lastScore = tried.length ? fraction([...latest.values()]) : undefined;
  const lastAt = attempts.at(-1)?.at;
  let nextDue: string | undefined;
  if (activity.schedule.type === "repeat" && lastAt) nextDue = new Date(Date.parse(lastAt) + (activity.schedule.everyDays ?? 7) * DAY_MS).toISOString();
  if (activity.schedule.type === "spaced" && lastAt) {
    const rounds = new Set(attempts.map((attempt) => attempt.at.slice(0, 10))).size;
    const days = (lastScore ?? 0) >= 0.8 ? SPACED_DAYS[Math.min(rounds - 1, SPACED_DAYS.length - 1)] ?? 1 : 1;
    nextDue = new Date(Date.parse(lastAt) + days * DAY_MS).toISOString();
  }
  const complete = tried.length === activity.parts.length;
  const due = activity.status === "accepted" && (nextDue ? Date.parse(nextDue) <= now.getTime() : !complete);
  const today = now.toISOString().slice(0, 10);
  const milestone = activity.parts.filter((part) => part.due && !latest.has(part.id)).map((part) => ({ part: part.id, due: part.due ?? "" })).sort((a, b) => a.due.localeCompare(b.due))[0];
  return {
    id: activity.id,
    title: activity.title,
    kind: activity.kind,
    status: activity.status,
    origin: activity.origin,
    concepts: activity.concepts,
    parts: activity.parts.length,
    partsTried: tried.length,
    ...(lastAt ? { lastAt } : {}),
    ...(lastScore === undefined ? {} : { lastScore: Math.round(lastScore * 100) / 100 }),
    ...(attempts.length ? { bestScore: Math.round(Math.max(...attempts.map((attempt) => (attempt.max ? attempt.score / attempt.max : 0))) * 100) / 100 } : {}),
    due: due || Boolean(milestone && milestone.due <= today && activity.status === "accepted"),
    ...(nextDue ? { nextDue } : {}),
    ...(milestone ? { milestone } : {}),
  };
}

export async function activitySummaries(root: string, now = new Date()): Promise<{ summaries: ActivitySummary[]; invalid: { file: string; error: string }[] }> {
  const { activities, invalid } = await listActivities(root);
  const summaries = await Promise.all(activities.map(async (activity) => summarize(activity, await readAttempts(root, activity.id).catch(() => []), now)));
  return { summaries, invalid };
}

export function activitiesSummaryText(result: { summaries: ActivitySummary[]; invalid: { file: string }[] }): string {
  const live = result.summaries.filter((summary) => summary.status === "accepted");
  const drafts = result.summaries.filter((summary) => summary.status === "draft");
  if (!live.length && !drafts.length && !result.invalid.length) return "";
  const due = live.filter((summary) => summary.due);
  return [
    "## Activities",
    `${live.length} accepted, ${drafts.length} drafts waiting for the learner.`,
    due.length ? `Due: ${due.map((summary) => `${summary.title}${summary.milestone ? ` (milestone ${summary.milestone.part} ${summary.milestone.due})` : ""}`).join("; ")}.` : "",
    live.filter((summary) => summary.lastScore !== undefined).slice(-5).map((summary) => `- ${summary.title}: last ${Math.round((summary.lastScore ?? 0) * 100)}%`).join("\n"),
    result.invalid.length ? `Invalid activity files: ${result.invalid.map((entry) => entry.file).join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}

export function commandFingerprint(activityId: string, check: { command: string[]; cwd: string }): string {
  return createHash("sha256").update(JSON.stringify([activityId, check.command, check.cwd])).digest("hex");
}

async function readApprovals(root: string): Promise<string[]> {
  const raw = await readFile(join(root, APPROVALS_FILE), "utf8").catch(() => "[]");
  const parsed = z.array(z.string()).safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : [];
}

export async function approveCommand(root: string, fingerprint: string): Promise<void> {
  const approvals = new Set(await readApprovals(root));
  approvals.add(fingerprint);
  await writeAtomic(join(root, APPROVALS_FILE), `${JSON.stringify([...approvals].sort(), null, 2)}\n`);
}

export async function isCommandApproved(root: string, fingerprint: string): Promise<boolean> {
  return (await readApprovals(root)).includes(fingerprint);
}

async function insideWorkspace(root: string, path: string): Promise<string> {
  const realRoot = await realpath(root);
  const real = await realpath(path);
  const inside = relative(realRoot, real);
  if (inside.startsWith("..") || isAbsolute(inside)) throw new Error("That folder is outside the course.");
  return real;
}

export async function workFolder(root: string, activityId: string, cwd = ""): Promise<string> {
  if (cwd && !safeRelative(cwd)) throw new Error("The test folder must be a plain relative path.");
  const folder = resolve(root, WORK_DIR, assertActivityId(activityId), ...cwd.split("/").filter(Boolean));
  await mkdir(folder, { recursive: true });
  return insideWorkspace(root, folder);
}

export async function runTests(root: string, activityId: string, check: Extract<Check, { kind: "tests" }>): Promise<{ passed: boolean; exitCode: number | null; output: string; timedOut: boolean }> {
  const folder = await workFolder(root, activityId, check.cwd);
  const [program, ...args] = check.command;
  if (!program) throw new Error("The test command is empty.");
  return new Promise((resolvePromise) => {
    execFile(program, args, { cwd: folder, timeout: check.timeoutSeconds * 1000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, shell: false }, (error, stdout, stderr) => {
      const output = `${stdout}${stderr ? `\n${stderr}` : ""}`.trim();
      const tail = output.length > MAX_OUTPUT_CHARS ? `…\n${output.slice(-MAX_OUTPUT_CHARS)}` : output;
      const timedOut = Boolean(error && "killed" in error && error.killed);
      const exitCode = error ? (typeof error.code === "number" ? error.code : null) : 0;
      const missing = error && error.code === "ENOENT" ? `${program} is not installed or not on the PATH.` : "";
      resolvePromise({ passed: !error, exitCode, output: [missing, timedOut ? `Stopped after ${check.timeoutSeconds} seconds.` : "", tail].filter(Boolean).join("\n"), timedOut });
    });
  });
}

export async function saveUpload(root: string, activityId: string, fileName: string, bytes: Uint8Array, now = new Date()): Promise<string> {
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error("That file is larger than 20 MB.");
  const clean = fileName.normalize("NFKC").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[.-]+/, "").slice(-80) || "upload";
  const folder = await workFolder(root, activityId, "uploads");
  const name = `${now.toISOString().replace(/[:.]/g, "-")}-${clean}`;
  const target = join(folder, name);
  const existing = await lstat(target).catch(() => null);
  if (existing) throw new Error("An upload with that name already exists.");
  await writeFile(target, bytes);
  return `${WORK_DIR}/${activityId}/uploads/${name}`;
}

export type PublicCheck =
  | { kind: "choice"; choices: string[]; multiple: boolean }
  | { kind: "numeric"; unit?: string }
  | { kind: "short" }
  | { kind: "expression"; variables: string[] }
  | { kind: "tests"; command: string[]; cwd: string; timeoutSeconds: number; folder: string }
  | { kind: "rubric"; criteria: z.infer<typeof rubricCriterionSchema>[] }
  | { kind: "self"; max: number; labels?: string[] }
  | { kind: "upload"; criteria: z.infer<typeof rubricCriterionSchema>[]; max: number };

export function publicCheck(activityId: string, check: Check): PublicCheck {
  switch (check.kind) {
    case "choice": return { kind: "choice", choices: check.choices, multiple: Array.isArray(check.answer) && check.answer.length > 1 };
    case "numeric": return { kind: "numeric", ...(check.unit ? { unit: check.unit } : {}) };
    case "short": return { kind: "short" };
    case "expression": return { kind: "expression", variables: check.variables };
    case "tests": return { kind: "tests", command: check.command, cwd: check.cwd, timeoutSeconds: check.timeoutSeconds, folder: [WORK_DIR, activityId, check.cwd].filter(Boolean).join("/") };
    case "rubric": return { kind: "rubric", criteria: check.criteria };
    case "self": return { kind: "self", max: check.max, ...(check.labels ? { labels: check.labels } : {}) };
    case "upload": return { kind: "upload", criteria: check.criteria, max: check.max };
  }
}

export function publicActivity(activity: Activity) {
  const { parts, starter, ...rest } = activity;
  return { ...rest, starter: starter.map((file) => `${WORK_DIR}/${activity.id}/${file.path}`), parts: parts.map(({ check, ...part }) => ({ ...part, check: publicCheck(activity.id, check) })) };
}

const examAnswerSchema = z.object({
  answer: z.string().max(20_000).optional(),
  choices: z.array(z.number().int().min(0).max(20)).max(20).optional(),
  selfScore: z.number().min(0).max(100).optional(),
  file: z.string().max(400).optional(),
});

export const examSessionSchema = z.object({
  id: z.string(),
  startedAt: z.string(),
  deadline: z.string(),
  submittedAt: z.string().optional(),
  answers: z.record(z.string(), examAnswerSchema).default({}),
  scans: z.array(z.string()).default([]),
  results: z.array(z.object({ partId: z.string(), attemptId: z.string().optional(), pending: z.enum(["self", "error"]).optional(), message: z.string().optional() })).default([]),
});

export type ExamSession = z.infer<typeof examSessionSchema>;
export type ExamAnswer = z.infer<typeof examAnswerSchema>;
export { examAnswerSchema };

const EXAMS_DIR = join(OPENLEARN_DIR, "exams");

export async function readExamSessions(root: string, id: string): Promise<ExamSession[]> {
  const raw = await readFile(join(root, EXAMS_DIR, `${assertActivityId(id)}.json`), "utf8").catch(() => null);
  return raw === null ? [] : z.array(examSessionSchema).parse(JSON.parse(raw));
}

async function writeExamSessions(root: string, id: string, sessions: ExamSession[]): Promise<void> {
  await writeAtomic(join(root, EXAMS_DIR, `${id}.json`), `${JSON.stringify(sessions.slice(-50), null, 2)}\n`);
}

export function openSession(sessions: ExamSession[]): ExamSession | undefined {
  const last = sessions.at(-1);
  return last && !last.submittedAt ? last : undefined;
}

function examOf(activity: Activity): NonNullable<Activity["exam"]> {
  if (!activity.exam) throw new Error("This activity is not a timed exam.");
  return activity.exam;
}

export async function startExam(root: string, activity: Activity, now = new Date()): Promise<ExamSession> {
  const exam = examOf(activity);
  const sessions = await readExamSessions(root, activity.id);
  const open = openSession(sessions);
  if (open) return open;
  const session = examSessionSchema.parse({ id: randomUUID().slice(0, 12), startedAt: now.toISOString(), deadline: new Date(now.getTime() + exam.timeLimitMinutes * 60_000).toISOString() });
  sessions.push(session);
  await writeExamSessions(root, activity.id, sessions);
  return session;
}

function assertWritable(activity: Activity, session: ExamSession, now: Date): void {
  const grace = (activity.exam?.graceSeconds ?? 0) * 1000;
  if (now.getTime() > Date.parse(session.deadline) + grace) throw new Error("Time is up, so answers can no longer change. Submit to grade what was saved.");
}

export async function saveExamAnswer(root: string, activity: Activity, partId: string, answer: ExamAnswer, now = new Date()): Promise<ExamSession> {
  examOf(activity);
  if (!activity.parts.some((part) => part.id === partId)) throw new Error(`This exam has no part ${partId}.`);
  const sessions = await readExamSessions(root, activity.id);
  const session = openSession(sessions);
  if (!session) throw new Error("Start the exam first.");
  assertWritable(activity, session, now);
  session.answers[partId] = { ...session.answers[partId], ...examAnswerSchema.parse(answer) };
  await writeExamSessions(root, activity.id, sessions);
  return session;
}

export async function addExamScan(root: string, activity: Activity, file: string, now = new Date()): Promise<ExamSession> {
  if (!examOf(activity).wholeScan) throw new Error("This exam takes answers per question only.");
  const sessions = await readExamSessions(root, activity.id);
  const session = openSession(sessions);
  if (!session) throw new Error("Start the exam first.");
  assertWritable(activity, session, now);
  session.scans.push(file);
  await writeExamSessions(root, activity.id, sessions);
  return session;
}

export type RubricGrader = (part: ActivityPart, work: { answer?: string; file?: string; scans?: string[] }) => Promise<Grade>;

export function partsNeedingGrader(activity: Activity, session: ExamSession): ActivityPart[] {
  return activity.parts.filter((part) => {
    const answer = session.answers[part.id];
    if (part.check.kind === "rubric") return Boolean(answer?.answer?.trim() || answer?.file || session.scans.length);
    if (part.check.kind === "upload") return part.check.criteria.length > 0 && Boolean(answer?.file || session.scans.length);
    return false;
  });
}

async function gradeExamPart(root: string, activity: Activity, session: ExamSession, part: ActivityPart, gradeRubric: RubricGrader, now: Date): Promise<ExamSession["results"][number]> {
  const answer = session.answers[part.id] ?? {};
  const shown = answer.file ?? answer.answer ?? (answer.choices && part.check.kind === "choice" ? answer.choices.map((index) => (part.check.kind === "choice" ? part.check.choices[index] : undefined) ?? String(index)).join("; ") : "");
  try {
    let grade: Grade;
    const check = part.check;
    if (check.kind === "rubric" || (check.kind === "upload" && check.criteria.length)) {
      if (!answer.answer?.trim() && !answer.file && !session.scans.length) grade = { score: 0, max: rubricMax(check.criteria), feedback: "No answer was given.", gradedBy: "auto" };
      else grade = await gradeRubric(part, { ...(answer.answer?.trim() ? { answer: answer.answer } : {}), ...(answer.file ? { file: answer.file } : {}), ...(session.scans.length ? { scans: session.scans } : {}) });
    } else if (check.kind === "tests") {
      return { partId: part.id, pending: "self", message: "Run the tests from the activity after the exam." };
    } else {
      const outcome = gradeObjective(part, { ...(answer.answer === undefined ? {} : { answer: answer.answer }), ...(answer.choices ? { choices: answer.choices } : {}), ...(answer.selfScore === undefined ? {} : { selfScore: answer.selfScore }) });
      if ("needs" in outcome) return { partId: part.id, pending: "self", message: outcome.modelAnswer ? "Compare with the model answer." : "Grade this yourself." };
      grade = outcome.grade;
    }
    const attempt = await recordAttempt(root, activity, part.id, shown || session.scans.join(", "), grade, now);
    return { partId: part.id, attemptId: attempt.id };
  } catch (error) {
    return { partId: part.id, pending: "error", message: error instanceof Error ? error.message : String(error) };
  }
}

export async function regradeExam(root: string, activity: Activity, gradeRubric: RubricGrader, now = new Date()): Promise<ExamSession> {
  examOf(activity);
  const sessions = await readExamSessions(root, activity.id);
  const session = sessions.at(-1);
  if (!session?.submittedAt) throw new Error("There is no submitted exam to grade again.");
  const results: ExamSession["results"] = [];
  for (const result of session.results) {
    const part = activity.parts.find((entry) => entry.id === result.partId);
    results.push(part && result.pending === "error" ? await gradeExamPart(root, activity, session, part, gradeRubric, now) : result);
  }
  session.results = results;
  await writeExamSessions(root, activity.id, sessions);
  return session;
}

export async function submitExam(root: string, activity: Activity, gradeRubric: RubricGrader, now = new Date()): Promise<ExamSession> {
  examOf(activity);
  const sessions = await readExamSessions(root, activity.id);
  const session = openSession(sessions);
  if (!session) throw new Error("There is no exam in progress.");
  session.submittedAt = now.toISOString();
  await writeExamSessions(root, activity.id, sessions);
  session.results = [];
  for (const part of activity.parts) session.results.push(await gradeExamPart(root, activity, session, part, gradeRubric, now));
  await writeExamSessions(root, activity.id, sessions);
  return session;
}

export function examClock(activity: Activity, session: ExamSession | undefined, now = new Date()): { remainingSeconds: number; expired: boolean } | null {
  if (!activity.exam || !session || session.submittedAt) return null;
  const remaining = Math.ceil((Date.parse(session.deadline) - now.getTime()) / 1000);
  return { remainingSeconds: Math.max(0, remaining), expired: remaining <= 0 };
}
