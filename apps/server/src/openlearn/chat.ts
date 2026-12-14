import { createHeadlessThreadClient } from "@openwork/headless-threads";
import { z } from "zod";
import type { ServerConfig } from "../types.js";
import { listApps, type CourseAppSummary } from "./app-store.js";
import { recordActivity } from "./preferences.js";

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
  }).default({ apps: [] }),
  localHour: z.number().int().min(0).max(23).optional(),
});

export type ChatTurn = z.infer<typeof chatTurnSchema>;

const CHAT_RULES = [
  "This is the chat inside the student's course studio. The studio shows the book, the canvas, practice, flashcards, the plan and course apps, and whatever you make appears there.",
  "The studio is a sandbox: when the student asks for something to see, try or play with, build it as a course app with app_save. It can be anything a single sandboxed page can do: simulators, plots, drills, games, diagrams, notebooks. Save new apps as status draft; the student keeps or dismisses them.",
  "Set each app's origin: kind book with the chapter file and passage id when the student was reading or selected a passage, otherwise kind canvas.",
  "To change an app, save it again with the same id. To combine apps, save one new app with all of their functionality and tell the student which ones it replaces.",
  "Documents, notes, flashcards, practice and lessons go where they belong in the course, using the course tools. Say in one short line what you made and where it is.",
  "When the student shares code from work/, answer about that code. Follow the course's tutoring mode: in tutor mode, guide with questions and hints and never write graded solutions; edit files under work/ only when asked.",
  "Reply briefly in Markdown. Follow the course's tutoring mode.",
].join("\n");

export function chatPrompt(turn: ChatTurn, first: boolean): string {
  const where = [
    turn.context.chapter ? `Reading: textbook/${turn.context.chapter}${turn.context.olId ? ` (passage ${turn.context.olId})` : ""}` : "",
    turn.context.selection ? `Selected: """${turn.context.selection}"""` : "",
    turn.context.apps.length ? `Apps in view: ${turn.context.apps.join(", ")}` : "",
    turn.context.scene ? `Canvas in view: ${turn.context.scene}` : "",
    turn.context.code ? `Code in view: ${turn.context.code.path}, ${turn.context.code.cell === undefined ? `lines ${turn.context.code.from} to ${turn.context.code.to}` : `notebook cell ${turn.context.code.cell}`}:\n\`\`\`\n${turn.context.code.text}\n\`\`\`` : "",
  ].filter(Boolean).join("\n");
  const said = `The student wrote: """${turn.text}"""`;
  return [first ? CHAT_RULES : "", where, said].filter(Boolean).join("\n\n");
}

export function changedApps(before: CourseAppSummary[], after: CourseAppSummary[]): CourseAppSummary[] {
  const seen = new Map(before.map((app) => [app.id, app.updatedAt]));
  return after.filter((app) => seen.get(app.id) !== app.updatedAt);
}

export async function runChatTurn(config: ServerConfig, workspace: { id: string; path: string }, turn: ChatTurn, signal?: AbortSignal): Promise<{ reply: string; threadId: string; apps: CourseAppSummary[] }> {
  const before = await listApps(workspace.path);
  const threads = createHeadlessThreadClient({ baseUrl: `http://127.0.0.1:${config.port}`, workspaceId: workspace.id, token: config.token });
  const first = !turn.threadId;
  const threadId = turn.threadId
    ? (await threads.sendTurn(turn.threadId, { prompt: chatPrompt(turn, false), signal })).threadId
    : (await threads.createThread({ title: `Studio: ${turn.text.slice(0, 60)}`, prompt: chatPrompt(turn, true), signal })).id;
  if (first) {
    await recordActivity(workspace.path, { surface: "web", kind: "tutor", summary: `Studio chat: ${turn.text.slice(0, 500)}`, format: "chat", ...(turn.localHour === undefined ? {} : { localHour: turn.localHour }) });
  }
  const waited = await threads.waitForThread(threadId, { timeoutMs: 300_000, signal });
  if (waited.outcome !== "settled") throw new Error(`The tutor did not finish (${waited.outcome}).`);
  const transcript = await threads.exportTranscript(threadId, { signal });
  return { reply: transcript.finalAssistantText.trim(), threadId, apps: changedApps(before, await listApps(workspace.path)) };
}
