import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHeadlessThreadClient, latestStep, type HeadlessThreadModel, type HeadlessThreadSnapshot } from "@openwork/headless-threads";
import { readWorkspaceDefaultModel } from "../workspace-default-model.js";
import { z } from "zod";
import type { ServerConfig } from "../types.js";
import { listApps, type CourseAppSummary } from "./app-store.js";
import { sceneOutline } from "@openwork/learn-mcp";
import { readScene } from "./canvas-store.js";
import { listRules, ontologyPromptSummary, ontologySummary, rulesPrompt, syncOntology } from "./ontology.js";
import { recordActivity } from "./preferences.js";
import { replySoFar } from "./stream.js";
import { detectToolchain, toolchainPrompt } from "./toolchain.js";

export const ROLES = {
  professor: "Teach as the professor: explain the idea with intuition first, then the formal version, citing the sources.",
  ta: "Act as the TA: work through problems with the student step by step and check their work, without handing over graded answers.",
  tutor: "Act as the tutor: ask one question at a time, find what the student is missing, and adapt to how they answer.",
  open: "For this turn, answer as a general assistant: the tutoring mode does not apply, give direct and complete answers, and still say when something is not backed by the course sources.",
  custom: "For this turn, follow the student's own mode below instead of the course's tutoring mode.",
} as const;
export type Role = keyof typeof ROLES;

export const chatTurnSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  threadId: z.string().min(1).max(120).optional(),
  context: z.object({
    chapter: z.string().max(130).optional(),
    olId: z.string().max(120).optional(),
    selection: z.string().max(4000).optional(),
    apps: z.array(z.string().max(48)).max(12).default([]),
    scene: z.string().max(64).optional(),
    code: z.object({ path: z.string().max(300), from: z.number().int().min(1), to: z.number().int().min(1), text: z.string().max(8000), cell: z.number().int().min(1).max(10_000).optional() }).optional(),
    pick: z.object({ scene: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), id: z.string().max(64), detail: z.string().max(2000).optional() }).optional(),
  }).default({ apps: [] }),
  role: z.enum(["professor", "ta", "tutor", "open", "custom"]).optional(),
  effort: z.string().trim().min(1).max(200).optional(),
  localHour: z.number().int().min(0).max(23).optional(),
});

export type ChatTurn = z.infer<typeof chatTurnSchema>;

const CHAT_RULES = [
  "This is the chat inside the student's course studio. The studio shows the book, the canvas, practice, flashcards, the plan and course apps, and whatever you make appears there.",
  "The studio is a sandbox: when the student asks for something to see, try or play with, build it as a course app with app_save. It can be anything a single sandboxed page can do: simulators, plots, drills, games, diagrams, notebooks. Save new apps as status draft; the student keeps or dismisses them.",
  "Start every new app from the closest recipe in .opencode/skills/app-recipes, and keep its bridge calls and style rules. The textbook and flashcards are apps too: change them with app_save under their ids when the student asks.",
  "Set each app's origin: kind book with the chapter file and passage id when the student was reading or selected a passage, otherwise kind canvas.",
  "To change an app, save it again with the same id. To combine apps, save one new app with all of their functionality and tell the student which ones it replaces.",
  "Documents, notes, flashcards, practice and lessons go where they belong in the course, using the course tools. Say in one short line what you made and where it is.",
  "When the student shares code from work/, answer about that code. Follow the course's tutoring mode: in tutor mode, guide with questions and hints and never write graded solutions; edit files under work/ only when asked.",
  "When the student asks to move, resize, line up or bring forward things on the canvas, use canvas_layout with the names they use; never redraw objects to move them.",
  "Sources are the only truth. Before you state what the course says, find it in the materials or with course_graph, and say when something is not backed by a source.",
  "When the student says something should always happen in this course, save it with course_rules.",
  "Reply briefly in Markdown. Follow the course's tutoring mode.",
].join("\n");

export const CUSTOM_MODE_PATH = ".opencode/skills/my-mode/SKILL.md";
const CUSTOM_MISSING = `The student has not written a custom mode yet. When they describe how they want you to behave, write it as a skill to ${CUSTOM_MODE_PATH}.`;

export async function readCustomMode(root: string): Promise<string> {
  const text = await readFile(join(root, CUSTOM_MODE_PATH), "utf8").catch(() => "");
  return text.trim().slice(0, 8000);
}

export type ChatExtras = { rules?: string; toolchain?: string; graph?: string; outline?: string; customMode?: string };

export function chatPrompt(turn: ChatTurn, first: boolean, extras: ChatExtras = {}): string {
  const pick = turn.context.pick;
  const where = [
    turn.context.chapter ? `Reading: textbook/${turn.context.chapter}${turn.context.olId ? ` (passage ${turn.context.olId})` : ""}` : "",
    turn.context.selection ? `Selected: """${turn.context.selection}"""` : "",
    turn.context.apps.length ? `Apps in view: ${turn.context.apps.join(", ")}` : "",
    turn.context.scene ? `Canvas in view: ${turn.context.scene}` : "",
    extras.outline ?? "",
    pick ? `The student selected ${pick.id} on canvas ${pick.scene}${pick.detail ? `: ${pick.detail}` : ""}. The question is about that.` : "",
    turn.context.code ? `Code in view: ${turn.context.code.path}, ${turn.context.code.cell === undefined ? `lines ${turn.context.code.from} to ${turn.context.code.to}` : `notebook cell ${turn.context.code.cell}`}:\n\`\`\`\n${turn.context.code.text}\n\`\`\`` : "",
  ].filter(Boolean).join("\n");
  const said = `The student wrote: """${turn.text}"""`;
  return [
    first ? CHAT_RULES : "",
    first ? extras.toolchain ?? "" : "",
    first ? extras.graph ?? "" : "",
    extras.rules ?? "",
    turn.role === "custom" ? (extras.customMode ? `${ROLES.custom}\n${extras.customMode}` : `${ROLES.open}\n${CUSTOM_MISSING}`) : turn.role ? ROLES[turn.role] : "",
    where,
    said,
  ].filter(Boolean).join("\n\n");
}

async function chatExtras(root: string, turn: ChatTurn, first: boolean): Promise<ChatExtras> {
  const scene = turn.context.pick?.scene ?? turn.context.scene;
  const [rules, toolchain, graph, outline, customMode] = await Promise.all([
    listRules(root).then(rulesPrompt, () => ""),
    first ? detectToolchain().then(toolchainPrompt, () => "") : Promise.resolve(""),
    first ? syncOntology(root).then(() => ontologySummary(root)).then(ontologyPromptSummary, () => "") : Promise.resolve(""),
    scene ? readScene(root, scene).then(sceneOutline, () => "") : Promise.resolve(""),
    turn.role === "custom" ? readCustomMode(root) : Promise.resolve(""),
  ]);
  return { rules, toolchain, graph, outline, customMode };
}

export function changedApps(before: CourseAppSummary[], after: CourseAppSummary[]): CourseAppSummary[] {
  const seen = new Map(before.map((app) => [app.id, app.updatedAt]));
  return after.filter((app) => seen.get(app.id) !== app.updatedAt);
}

const COURSE_STEPS: Record<string, string> = {
  app_save: "Building an app",
  app_state: "Checking an app",
  canvas_layout: "Arranging the canvas",
  canvas_read: "Looking at the canvas",
  canvas_run: "Working on the canvas",
  course_graph: "Checking the course map",
  course_rules: "Checking your study rules",
  media_save: "Making media",
  sources_status: "Checking your sources",
  sources_sync: "Reading your sources",
};
const PRESENT: [RegExp, string][] = [[/^Read /, "Reading "], [/^Wrote /, "Writing "], [/^Edited /, "Editing "], [/^Searched /, "Searching "], [/^Ran /, "Running "], [/^Opened /, "Opening "], [/^Asked a helper/, "Asking a helper"], [/^Updated the plan$/, "Planning"]];

export function tutorStep(sentence: string | null): string {
  if (!sentence) return "";
  const tool = /^Used (?:[a-z0-9-]+_)?([a-z]+_[a-z]+)$/i.exec(sentence)?.[1];
  if (tool) return COURSE_STEPS[tool] ?? "";
  if (/^Used /.test(sentence)) return "";
  const rule = PRESENT.find(([pattern]) => pattern.test(sentence));
  return rule ? sentence.replace(rule[0], rule[1]) : sentence;
}

export async function turnModel(config: ServerConfig, workspaceId: string, effort: string | undefined): Promise<HeadlessThreadModel | null> {
  if (!effort) return null;
  const { model } = await readWorkspaceDefaultModel(config, workspaceId);
  return model ? { providerId: model.providerID, modelId: model.modelID, variant: effort } : null;
}

export async function runChatTurn(config: ServerConfig, workspace: { id: string; path: string }, turn: ChatTurn, signal?: AbortSignal, onReply?: (text: string) => void, onStep?: (text: string) => void): Promise<{ reply: string; threadId: string; apps: CourseAppSummary[] }> {
  const before = await listApps(workspace.path);
  const threads = createHeadlessThreadClient({ baseUrl: `http://127.0.0.1:${config.port}`, workspaceId: workspace.id, token: config.token });
  const first = !turn.threadId;
  const extras = await chatExtras(workspace.path, turn, first);
  const model = await turnModel(config, workspace.id, turn.effort);
  const accepted = turn.threadId ? await threads.sendTurn(turn.threadId, { prompt: chatPrompt(turn, false, extras), signal, ...(model ? { model } : {}) }) : null;
  const threadId = accepted ? accepted.threadId : (await threads.createThread({ title: `Studio: ${turn.text.slice(0, 60)}`, prompt: chatPrompt(turn, true, extras), signal, ...(model ? { model } : {}) })).id;
  if (first) {
    await recordActivity(workspace.path, { surface: "web", kind: "tutor", summary: `Studio chat: ${turn.text.slice(0, 500)}`, format: "chat", ...(turn.localHour === undefined ? {} : { localHour: turn.localHour }) });
  }
  const since = { messageCountBefore: accepted?.messageCountBefore ?? 0, messageId: accepted?.messageId ?? null };
  const waited = await threads.waitForThread(threadId, { timeoutMs: 300_000, signal, since, ...(onReply ? { pollIntervalMs: 250, onSnapshot: (snapshot: HeadlessThreadSnapshot) => { onReply(replySoFar(snapshot, since)); onStep?.(tutorStep(latestStep(snapshot.messages))) } } : {}) });
  if (waited.outcome !== "settled") throw new Error(`The tutor did not finish (${waited.outcome}).`);
  const transcript = await threads.exportTranscript(threadId, { signal });
  return { reply: transcript.finalAssistantText.trim(), threadId, apps: changedApps(before, await listApps(workspace.path)) };
}
