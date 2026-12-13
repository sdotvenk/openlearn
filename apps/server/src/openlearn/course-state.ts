import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { OPENLEARN_DIR, tutorProgressSchema } from "./course.js";

export const LEARNER_FILE = join(OPENLEARN_DIR, "learner.json");
export const ACTIVITY_FILE = join(OPENLEARN_DIR, "activity.jsonl");
export const HANDOFFS_FILE = join(OPENLEARN_DIR, "handoffs.json");
export const DEVICES_FILE = join(OPENLEARN_DIR, "devices.json");
const TUTOR_DIR = join(OPENLEARN_DIR, "tutor");

const MAX_ACTIVITY_READ_BYTES = 2 * 1024 * 1024;
const MAX_LIST = 200;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const timestamp = z.string().datetime({ offset: true });

export const surfaceSchema = z.enum(["desktop", "web", "phone", "voice", "claude", "chatgpt", "other"]);

export const learnerModelSchema = z.object({
  version: z.literal(1).default(1),
  updatedAt: z.string().optional(),
  preferences: z.array(z.object({
    statement: z.string().min(1).max(300),
    source: z.enum(["asked", "learned"]).default("asked"),
    since: z.string(),
  })).max(MAX_LIST).default([]),
  mistakes: z.array(z.object({
    concept: z.string().max(120).optional(),
    text: z.string().min(1).max(300),
    count: z.number().int().min(1).default(1),
    lastSeen: z.string(),
  })).max(MAX_LIST).default([]),
  deadlines: z.array(z.object({
    title: z.string().min(1).max(160),
    date: isoDate,
    kind: z.enum(["exam", "assignment", "project", "quiz", "other"]).default("other"),
  })).max(MAX_LIST).default([]),
  pace: z.enum(["slower", "normal", "faster"]).default("normal"),
  outcomes: z.object({
    kept: z.number().int().min(0).default(0),
    dismissed: z.number().int().min(0).default(0),
  }).default({ kept: 0, dismissed: 0 }),
  bestTime: z.enum(["morning", "afternoon", "evening", "night"]).optional(),
  forgotten: z.array(z.string().max(300)).max(MAX_LIST).default([]),
});

export type LearnerModel = z.infer<typeof learnerModelSchema>;

export const activityInputSchema = z.object({
  surface: surfaceSchema.default("desktop"),
  deviceId: z.string().max(80).optional(),
  kind: z.enum(["lesson", "tutor", "quiz", "exam", "reading", "board", "notes", "review", "other"]),
  summary: z.string().min(1).max(600),
  concepts: z.array(z.string().min(1).max(120)).max(20).default([]),
  produced: z.array(z.string().min(1).max(300)).max(20).default([]),
  outcome: z.object({
    right: z.number().int().min(0).optional(),
    total: z.number().int().min(0).optional(),
    durationMinutes: z.number().min(0).max(24 * 60).optional(),
    kept: z.boolean().optional(),
  }).optional(),
  shape: z.string().max(40).optional(),
  format: z.string().max(40).optional(),
  localHour: z.number().int().min(0).max(23).optional(),
});

export const activityEventSchema = activityInputSchema.extend({ id: z.string(), at: z.string() });
export type ActivityInput = z.input<typeof activityInputSchema>;
export type ActivityEvent = z.infer<typeof activityEventSchema>;

export const deviceReportSchema = z.object({
  deviceId: z.string().min(1).max(80),
  surface: surfaceSchema,
  localTime: timestamp.describe("The device's local time with its UTC offset."),
  screen: z.object({ width: z.number().int().min(0), height: z.number().int().min(0) }).nullable().default(null),
  inputs: z.object({
    pen: z.boolean().default(false),
    touch: z.boolean().default(false),
    keyboard: z.boolean().default(false),
    microphone: z.boolean().default(false),
  }).default({ pen: false, touch: false, keyboard: false, microphone: false }),
  headphones: z.boolean().optional(),
  motion: z.enum(["still", "moving"]).optional(),
  freeMinutes: z.number().min(0).max(24 * 60).optional(),
  alongside: z.enum(["lecture", "video", "other-app"]).optional(),
});

export type DeviceReport = z.infer<typeof deviceReportSchema>;
export const shapeNameSchema = z.enum(["standard", "desk", "voice", "glance", "companion", "wind-down"]);
export type ShapeName = z.infer<typeof shapeNameSchema>;
const deviceRecordSchema = deviceReportSchema.extend({ receivedAt: z.string(), shape: shapeNameSchema });
export type DeviceRecord = z.infer<typeof deviceRecordSchema>;

export const handoffInputSchema = z.object({
  title: z.string().min(1).max(160),
  note: z.string().max(600).default(""),
  needs: z.enum(["screen", "pen", "any"]).default("screen"),
  from: surfaceSchema.default("voice"),
  concept: z.string().max(120).optional(),
  ref: z.string().max(300).optional(),
});

export const handoffSchema = handoffInputSchema.extend({ id: z.string(), createdAt: z.string(), doneAt: z.string().optional() });
export type HandoffInput = z.input<typeof handoffInputSchema>;
export type Handoff = z.infer<typeof handoffSchema>;

export type Shape = {
  shape: ShapeName;
  why: string[];
  primitives: {
    show: "draw" | "describe-and-save";
    await: "full" | "one-tap" | "spoken";
    say: "speak" | "caption" | "off";
  };
  pieces: "short" | "normal";
  announce?: string;
};

const writeQueues = new Map<string, Promise<unknown>>();

export function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = writeQueues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  writeQueues.set(key, next);
  return next.finally(() => {
    if (writeQueues.get(key) === next) writeQueues.delete(key);
  });
}

export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}-${randomUUID()}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, path);
}

export async function readLearnerModel(root: string): Promise<LearnerModel> {
  const raw = await readJson(join(root, LEARNER_FILE));
  return learnerModelSchema.parse(raw ?? {});
}

export function updateLearnerModel(root: string, change: (model: LearnerModel, now: string) => LearnerModel): Promise<LearnerModel> {
  const path = join(root, LEARNER_FILE);
  return serialized(path, async () => {
    const now = new Date().toISOString();
    const next = learnerModelSchema.parse({ ...change(await readLearnerModel(root), now), updatedAt: now });
    await writeJson(path, next);
    return next;
  });
}

export const learnerChangeSchema = z.object({
  preference: z.string().min(1).max(300).optional().describe("Something the student asked for about how they like to learn, for example 'talk me through proofs before showing them'."),
  mistake: z.object({ text: z.string().min(1).max(300), concept: z.string().max(120).optional() }).optional().describe("A mistake the student made; repeats are counted."),
  deadline: z.object({ title: z.string().min(1).max(160), date: isoDate, kind: z.enum(["exam", "assignment", "project", "quiz", "other"]).default("other") }).optional(),
  pace: z.enum(["slower", "normal", "faster"]).optional(),
  outcome: z.enum(["kept", "dismissed"]).optional().describe("The student kept or dismissed something you made."),
  forget: z.string().min(1).max(300).optional().describe("A preference to drop. A learned one is not learned again."),
});

export type LearnerChange = z.input<typeof learnerChangeSchema>;

export function applyLearnerChange(model: LearnerModel, rawChange: LearnerChange, now: string): LearnerModel {
  const change = learnerChangeSchema.parse(rawChange);
  const next: LearnerModel = { ...model, preferences: [...model.preferences], mistakes: [...model.mistakes], deadlines: [...model.deadlines], outcomes: { ...model.outcomes } };
  if (change.preference && !next.preferences.some((entry) => entry.statement.toLowerCase() === change.preference?.toLowerCase())) {
    const added: LearnerModel["preferences"][number] = { statement: change.preference, source: "asked", since: now };
    next.preferences = [...next.preferences, added].slice(-MAX_LIST);
  }
  if (change.mistake) {
    const key = change.mistake.text.toLowerCase();
    const existing = next.mistakes.findIndex((entry) => entry.text.toLowerCase() === key && entry.concept === change.mistake?.concept);
    if (existing >= 0) {
      const entry = next.mistakes[existing];
      if (entry) next.mistakes[existing] = { ...entry, count: entry.count + 1, lastSeen: now };
    } else {
      next.mistakes = [...next.mistakes, { ...change.mistake, count: 1, lastSeen: now }].slice(-MAX_LIST);
    }
  }
  if (change.deadline) {
    next.deadlines = [...next.deadlines.filter((entry) => entry.title !== change.deadline?.title), change.deadline]
      .sort((left, right) => left.date.localeCompare(right.date))
      .slice(-MAX_LIST);
  }
  if (change.pace) next.pace = change.pace;
  if (change.outcome) next.outcomes[change.outcome] += 1;
  if (change.forget) {
    const key = change.forget.toLowerCase();
    const dropped = next.preferences.find((entry) => entry.statement.toLowerCase() === key);
    next.preferences = next.preferences.filter((entry) => entry !== dropped);
    if (dropped?.source === "learned") next.forgotten = [...next.forgotten.filter((entry) => entry !== dropped.statement), dropped.statement].slice(-MAX_LIST);
  }
  return next;
}

export async function appendActivity(root: string, input: ActivityInput, now = new Date()): Promise<ActivityEvent> {
  const event = activityEventSchema.parse({ ...activityInputSchema.parse(input), id: randomUUID(), at: now.toISOString() });
  const path = join(root, ACTIVITY_FILE);
  await mkdir(dirname(path), { recursive: true });
  await serialized(path, () => appendFile(path, `${JSON.stringify(event)}\n`));
  return event;
}

export async function readRecentActivity(root: string, limit = 50): Promise<ActivityEvent[]> {
  let text: string;
  try {
    text = await readFile(join(root, ACTIVITY_FILE), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
  const tail = text.length > MAX_ACTIVITY_READ_BYTES ? text.slice(text.length - MAX_ACTIVITY_READ_BYTES) : text;
  return tail.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const parsed = activityEventSchema.safeParse(JSON.parse(line));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  }).slice(-limit);
}

async function readHandoffs(root: string): Promise<Handoff[]> {
  const raw = await readJson(join(root, HANDOFFS_FILE));
  const parsed = z.array(handoffSchema).safeParse(raw ?? []);
  return parsed.success ? parsed.data : [];
}

export function saveHandoff(root: string, input: HandoffInput): Promise<Handoff> {
  const path = join(root, HANDOFFS_FILE);
  return serialized(path, async () => {
    const handoff = handoffSchema.parse({ ...handoffInputSchema.parse(input), id: randomUUID(), createdAt: new Date().toISOString() });
    const kept = (await readHandoffs(root)).filter((entry) => !entry.doneAt).slice(-(MAX_LIST - 1));
    await writeJson(path, [...kept, handoff]);
    return handoff;
  });
}

export function completeHandoff(root: string, id: string): Promise<Handoff | null> {
  const path = join(root, HANDOFFS_FILE);
  return serialized(path, async () => {
    const all = await readHandoffs(root);
    const match = all.find((entry) => entry.id === id);
    if (!match) return null;
    const done = { ...match, doneAt: new Date().toISOString() };
    await writeJson(path, all.map((entry) => (entry.id === id ? done : entry)));
    return done;
  });
}

export function handoffFits(handoff: Handoff, report: DeviceReport): boolean {
  if (handoff.needs === "any") return true;
  const hasScreen = report.screen !== null && report.screen.width >= 320 && report.motion !== "moving";
  if (handoff.needs === "pen") return hasScreen && report.inputs.pen;
  return hasScreen;
}

export async function pendingHandoffs(root: string, report?: DeviceReport): Promise<Handoff[]> {
  const open = (await readHandoffs(root)).filter((entry) => !entry.doneAt);
  return report ? open.filter((entry) => handoffFits(entry, report)) : open;
}

export async function readDevices(root: string): Promise<Record<string, DeviceRecord>> {
  const raw = await readJson(join(root, DEVICES_FILE));
  const parsed = z.record(z.string(), deviceRecordSchema).safeParse(raw ?? {});
  return parsed.success ? parsed.data : {};
}

export type ConceptMastery = { concept: string; topic: string; level: number; target: number };

export async function readMastery(root: string): Promise<ConceptMastery[]> {
  let names: string[];
  try {
    names = (await readdir(join(root, TUTOR_DIR))).filter((name) => name.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const all: ConceptMastery[] = [];
  for (const name of names.slice(0, MAX_LIST)) {
    const parsed = tutorProgressSchema.safeParse(await readJson(join(root, TUTOR_DIR, name)).catch(() => undefined));
    if (!parsed.success) continue;
    for (const skill of parsed.data.subskills) all.push({ concept: skill.name, topic: parsed.data.topic, level: skill.level, target: parsed.data.target });
  }
  return all;
}

function localHour(localTime: string): number {
  const match = /T(\d{2}):/.exec(localTime);
  return match ? Number(match[1]) : 12;
}

export function fatigueSignals(recent: ActivityEvent[], now: Date): string[] {
  const windowStart = now.getTime() - 90 * 60_000;
  const window = recent.filter((event) => Date.parse(event.at) >= windowStart);
  const minutes = window.reduce((sum, event) => sum + (event.outcome?.durationMinutes ?? 0), 0);
  const right = window.reduce((sum, event) => sum + (event.outcome?.right ?? 0), 0);
  const total = window.reduce((sum, event) => sum + (event.outcome?.total ?? 0), 0);
  const signals: string[] = [];
  if (minutes >= 75) signals.push(`${Math.round(minutes)} minutes of study in the last 90`);
  if (total >= 6 && right / total < 0.5) signals.push(`${right} of ${total} right recently`);
  return signals;
}

const SHAPES: Record<ShapeName, Omit<Shape, "shape" | "why" | "announce">> = {
  standard: { primitives: { show: "draw", await: "full", say: "caption" }, pieces: "normal" },
  desk: { primitives: { show: "draw", await: "full", say: "caption" }, pieces: "normal" },
  voice: { primitives: { show: "describe-and-save", await: "spoken", say: "speak" }, pieces: "short" },
  glance: { primitives: { show: "draw", await: "one-tap", say: "off" }, pieces: "short" },
  companion: { primitives: { show: "draw", await: "one-tap", say: "off" }, pieces: "short" },
  "wind-down": { primitives: { show: "draw", await: "full", say: "caption" }, pieces: "short" },
};

const ANNOUNCE: Record<ShapeName, string> = {
  standard: "Back to the usual view.",
  desk: "Setting up for a longer session at your desk.",
  voice: "Switching to voice: you seem to be on the move.",
  glance: "Keeping it to one quick question.",
  companion: "Staying quiet while the lecture runs.",
  "wind-down": "Keeping things short: it looks like a long day.",
};

export function decideShape(report: DeviceReport, recent: ActivityEvent[], now: Date, previous?: ShapeName): Shape {
  const hour = localHour(report.localTime);
  const fatigue = fatigueSignals(recent, now);
  const smallScreen = report.screen === null || report.screen.width < 600;
  const pick = (shape: ShapeName, why: string[]): Shape => ({
    shape,
    why,
    ...SHAPES[shape],
    ...(previous && previous !== shape ? { announce: ANNOUNCE[shape] } : {}),
  });
  if (report.alongside === "lecture") return pick("companion", ["open beside a live lecture"]);
  if (report.motion === "moving" || report.screen === null || (smallScreen && report.headphones === true && !report.inputs.keyboard)) {
    return pick("voice", [report.motion === "moving" ? "on the move" : report.screen === null ? "no screen" : "phone with headphones in"]);
  }
  if (report.freeMinutes !== undefined && report.freeMinutes <= 5) return pick("glance", [`${report.freeMinutes} free minutes`]);
  if (fatigue.length || hour >= 23 || hour < 5) return pick("wind-down", fatigue.length ? fatigue : ["late at night"]);
  if (!smallScreen && (report.inputs.pen || (report.inputs.keyboard && (report.freeMinutes ?? 0) >= 30))) {
    return pick("desk", [report.inputs.pen ? "pen available" : "keyboard and time to work"]);
  }
  return pick("standard", ["no strong signal"]);
}

export async function recordDeviceReport(root: string, rawReport: unknown, now = new Date()): Promise<{ shape: Shape; handoffs: Handoff[] }> {
  const report = deviceReportSchema.parse(rawReport);
  const path = join(root, DEVICES_FILE);
  return serialized(path, async () => {
    const devices = await readDevices(root);
    const shape = decideShape(report, await readRecentActivity(root, 200), now, devices[report.deviceId]?.shape);
    const entries = Object.entries({ ...devices, [report.deviceId]: { ...report, receivedAt: now.toISOString(), shape: shape.shape } })
      .sort(([, left], [, right]) => right.receivedAt.localeCompare(left.receivedAt))
      .slice(0, 20);
    await writeJson(path, Object.fromEntries(entries));
    return { shape, handoffs: await pendingHandoffs(root, report) };
  });
}

export type CourseState = {
  learner: LearnerModel;
  mastery: ConceptMastery[];
  recent: ActivityEvent[];
  handoffs: Handoff[];
  devices: DeviceRecord[];
  upcoming: LearnerModel["deadlines"];
};

export async function readCourseState(root: string, now = new Date()): Promise<CourseState> {
  const [learner, mastery, recent, handoffs, devices] = await Promise.all([
    readLearnerModel(root),
    readMastery(root),
    readRecentActivity(root, 20),
    pendingHandoffs(root),
    readDevices(root),
  ]);
  const today = now.toISOString().slice(0, 10);
  return {
    learner,
    mastery,
    recent,
    handoffs,
    devices: Object.values(devices).sort((left, right) => right.receivedAt.localeCompare(left.receivedAt)),
    upcoming: learner.deadlines.filter((deadline) => deadline.date >= today).slice(0, 5),
  };
}

export function courseStateSummary(state: CourseState): string {
  const device = state.devices[0];
  const shaky = state.mastery.filter((entry) => entry.level < entry.target).sort((left, right) => left.level - right.level).slice(0, 8);
  const mistakes = [...state.learner.mistakes].sort((left, right) => right.count - left.count).slice(0, 5);
  const lines = [
    device ? `Current shape: ${device.shape} on ${device.surface} (reported ${device.receivedAt}).` : "No device has reported context yet; use the standard shape.",
    state.upcoming.length ? `Coming up: ${state.upcoming.map((deadline) => `${deadline.title} (${deadline.kind}, ${deadline.date})`).join("; ")}.` : "No deadlines recorded.",
    shaky.length ? `Below target: ${shaky.map((entry) => `${entry.concept} ${entry.level}/${entry.target}`).join(", ")}.` : "No concepts below target in tutor progress.",
    mistakes.length ? `Recurring mistakes: ${mistakes.map((entry) => `${entry.text}${entry.concept ? ` [${entry.concept}]` : ""} x${entry.count}`).join("; ")}.` : "",
    state.learner.preferences.length ? `Preferences: ${state.learner.preferences.map((entry) => entry.statement).join("; ")}.` : "",
    state.learner.pace !== "normal" ? `Pace: ${state.learner.pace}.` : "",
    state.learner.bestTime ? `Quizzes have gone best in the ${state.learner.bestTime}${state.upcoming[0] ? `; when planning study for ${state.upcoming[0].title}, suggest the ${state.learner.bestTime}` : ""}.` : "",
    state.handoffs.length ? `Saved for later: ${state.handoffs.map((entry) => `${entry.title} (needs ${entry.needs}, id ${entry.id})`).join("; ")}.` : "",
    state.recent.length ? `Recent activity:\n${state.recent.slice(-8).map((event) => `- ${event.at} ${event.surface} ${event.kind}: ${event.summary}${event.outcome?.total ? ` (${event.outcome.right ?? 0}/${event.outcome.total})` : ""}`).join("\n")}` : "No activity recorded yet.",
  ];
  return lines.filter(Boolean).join("\n");
}
