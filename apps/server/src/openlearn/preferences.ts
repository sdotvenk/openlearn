import { appendActivity, readDevices, readRecentActivity, updateLearnerModel, type ActivityEvent, type ActivityInput, type LearnerModel } from "./course-state.js";

const LEARN_FROM_EVENTS = 400;
const MIN_FORMAT_SAMPLES = 3;
const MIN_QUIZZES = 2;
const MIN_QUESTIONS = 6;
const MIN_GAP = 0.15;

const FORMAT_LABELS: Record<string, string> = {
  explain: "explanations",
  graph: "graphs",
  simpler: "simpler rewrites",
  example: "worked examples",
  quiz: "quick quizzes",
  ask: "answers to their questions",
  canvas: "canvas notes",
};

const SURFACE_LABELS: Record<string, string> = { desktop: "at the desk", web: "in the browser", phone: "on the phone", voice: "by voice" };

export type TimeOfDay = NonNullable<LearnerModel["bestTime"]>;

export function timeOfDay(hour: number): TimeOfDay {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}

type Tally = { right: number; total: number; quizzes: number };

function accuracyBy(events: ActivityEvent[], key: (event: ActivityEvent) => string | undefined): Map<string, Tally> {
  const tallies = new Map<string, Tally>();
  for (const event of events) {
    const group = key(event);
    const total = event.outcome?.total ?? 0;
    if (!group || total <= 0) continue;
    const tally = tallies.get(group) ?? { right: 0, total: 0, quizzes: 0 };
    tallies.set(group, { right: tally.right + (event.outcome?.right ?? 0), total: tally.total + total, quizzes: tally.quizzes + 1 });
  }
  return tallies;
}

function spread(tallies: Map<string, Tally>): { best: [string, number, Tally]; worst: [string, number, Tally] } | null {
  const rated = [...tallies].filter(([, tally]) => tally.quizzes >= MIN_QUIZZES && tally.total >= MIN_QUESTIONS).map(([group, tally]): [string, number, Tally] => [group, tally.right / tally.total, tally]);
  if (rated.length < 2) return null;
  rated.sort((left, right) => right[1] - left[1]);
  const best = rated[0];
  const worst = rated[rated.length - 1];
  return best && worst && best[1] - worst[1] >= MIN_GAP ? { best, worst } : null;
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

export type Learned = { statements: string[]; bestTime?: TimeOfDay };

export function learnPreferences(events: ActivityEvent[]): Learned {
  const statements: string[] = [];
  const formats = new Map<string, { kept: number; dismissed: number }>();
  for (const event of events) {
    if (!event.format || event.outcome?.kept === undefined) continue;
    const entry = formats.get(event.format) ?? { kept: 0, dismissed: 0 };
    formats.set(event.format, event.outcome.kept ? { ...entry, kept: entry.kept + 1 } : { ...entry, dismissed: entry.dismissed + 1 });
  }
  for (const [format, { kept, dismissed }] of [...formats].sort(([left], [right]) => left.localeCompare(right))) {
    const seen = kept + dismissed;
    if (seen < MIN_FORMAT_SAMPLES) continue;
    const label = FORMAT_LABELS[format] ?? format;
    if (kept / seen >= 0.7) statements.push(`Usually keeps ${label} (${kept} of ${seen} kept); offer them first.`);
    if (kept / seen <= 0.3) statements.push(`Usually dismisses ${label} (${dismissed} of ${seen}); try another format first.`);
  }
  const times = spread(accuracyBy(events, (event) => (event.localHour === undefined ? undefined : timeOfDay(event.localHour))));
  if (times) statements.push(`Quiz accuracy is best in the ${times.best[0]} (${percent(times.best[1])} over ${times.best[2].quizzes} quizzes) and lowest in the ${times.worst[0]} (${percent(times.worst[1])}).`);
  const surfaces = spread(accuracyBy(events, (event) => event.surface));
  if (surfaces) statements.push(`Does better on quizzes ${SURFACE_LABELS[surfaces.best[0]] ?? surfaces.best[0]} (${percent(surfaces.best[1])}) than ${SURFACE_LABELS[surfaces.worst[0]] ?? surfaces.worst[0]} (${percent(surfaces.worst[1])}).`);
  const bestTime = times?.best[0];
  return { statements, ...(bestTime === "morning" || bestTime === "afternoon" || bestTime === "evening" || bestTime === "night" ? { bestTime } : {}) };
}

export function withLearned(model: LearnerModel, learned: Learned, now: string): LearnerModel {
  const forgotten = new Set(model.forgotten.map((entry) => entry.toLowerCase()));
  const kept = model.preferences.filter((entry) => entry.source === "asked");
  const previous = new Map(model.preferences.filter((entry) => entry.source === "learned").map((entry) => [entry.statement, entry.since]));
  const fresh = learned.statements
    .filter((statement) => !forgotten.has(statement.toLowerCase()))
    .map((statement) => ({ statement, source: "learned" as const, since: previous.get(statement) ?? now }));
  return { ...model, preferences: [...kept, ...fresh], bestTime: learned.bestTime };
}

function hourAt(localTime: string, now: Date): number | undefined {
  const offset = /([+-])(\d{2}):(\d{2})$/.exec(localTime);
  if (!offset) return undefined;
  const minutes = (offset[1] === "-" ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3]));
  return new Date(now.getTime() + minutes * 60_000).getUTCHours();
}

export async function refreshLearnedPreferences(root: string): Promise<LearnerModel> {
  const learned = learnPreferences(await readRecentActivity(root, LEARN_FROM_EVENTS));
  return updateLearnerModel(root, (model, now) => withLearned(model, learned, now));
}

export async function recordActivity(root: string, input: ActivityInput, now = new Date()): Promise<ActivityEvent> {
  let localHour = input.localHour;
  if (localHour === undefined) {
    const devices = Object.values(await readDevices(root)).sort((left, right) => right.receivedAt.localeCompare(left.receivedAt));
    const latest = devices.find((device) => !input.deviceId || device.deviceId === input.deviceId) ?? devices[0];
    localHour = latest ? hourAt(latest.localTime, now) : undefined;
  }
  const event = await appendActivity(root, { ...input, ...(localHour === undefined ? {} : { localHour }) }, now);
  await refreshLearnedPreferences(root);
  return event;
}
