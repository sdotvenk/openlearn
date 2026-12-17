import { createHeadlessThreadClient } from "@openwork/headless-threads";
import { voiceActSchema, voiceCommandsSchema, type VoiceAct } from "@openwork/learn-mcp";
import { z } from "zod";
import type { ServerConfig } from "../types.js";
import { changedApps } from "./chat.js";
import { listApps, type CourseAppSummary } from "./app-store.js";
import { listRules, rulesPrompt } from "./ontology.js";
import { recordActivity } from "./preferences.js";

export const voiceTurnSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  threadId: z.string().min(1).max(120).optional(),
  deviceId: z.string().max(80).optional(),
  moving: z.boolean().default(false),
  localHour: z.number().int().min(0).max(23).optional(),
  stage: z.object({
    app: z.string().max(48),
    title: z.string().max(40),
    commands: voiceCommandsSchema.default([]),
    targets: z.array(z.string().max(64)).max(60).default([]),
    screen: z.string().max(2000).optional(),
  }).optional(),
});

export type VoiceTurn = z.infer<typeof voiceTurnSchema>;

const VOICE_RULES = [
  "This conversation is spoken. The student hears your reply through text-to-speech and answers by talking, probably on a phone and maybe while walking.",
  "Reply in one to three short sentences of plain speech: no Markdown, lists, tables, code, emoji or LaTeX. Say math in words, for example \"x squared minus nine\".",
  "Follow the course's tutoring mode. Ask one question at a time and wait for the answer.",
  "Use the course tools as usual: search the materials before you claim what the course says, and say the source in words, such as \"lecture three, slide twelve\".",
  "When something really needs to be seen, such as a graph, a long derivation or a diagram, describe it in one sentence and save it for later with handoff_save (needs \"screen\" or \"pen\"), then tell the student it is saved.",
  "Good voice recipes: a quick recall drill on recent concepts, \"explain it back to me\", a short spoken problem with small numbers, and a two-minute lecture recap.",
  "The student's screen can show an app while you talk. When a question is answered better by something to see, try or play with (a graph, a simulator, a step-through, a drill, a diagram), build it with app_save as status draft, origin canvas, and it opens full screen in front of the student at once. Make it voice-driven: register spoken commands with openlearn.voice.commands, handle them with openlearn.voice.on, report what is showing with openlearn.voice.describe, and mark the parts worth pointing at with data-ol-target. Use large type and few on-screen controls. Then say in one sentence what is on screen and name two or three things they can say to it.",
  "While an app is on screen, its commands run instantly without you. You hear only what it could not handle. Answer about what is showing, and use voice_act to run its commands or point at a target as you explain, rather than telling them where to look. To change the app, save it again with the same id.",
].join("\n");

export function stageNote(stage: VoiceTurn["stage"]): string {
  if (!stage) return "";
  return [
    `On screen: the app "${stage.title}" (id ${stage.app}).`,
    stage.screen ? `It shows: ${stage.screen}` : "",
    stage.commands.length ? `Its spoken commands: ${stage.commands.map((command) => `${command.id} ("${command.phrases.join("\", \"")}")`).join("; ")}.` : "It registered no spoken commands, so add some when you next change it.",
    stage.targets.length ? `Targets you can point at: ${stage.targets.join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}

export function voicePrompt(turn: VoiceTurn, first: boolean, rules = ""): string {
  const heard = `The student said: """${turn.text}"""`;
  const parts = first ? [VOICE_RULES, rules, turn.moving ? "They said they are on the move, so keep it especially short and do not ask them to write anything." : ""] : [rules];
  return [...parts, stageNote(turn.stage), heard].filter(Boolean).join("\n\n");
}

type QueuedAct = { app: string; act: VoiceAct; at: number };
const queuedActs = new Map<string, QueuedAct[]>();

/** Called by the voice_act tool: the studio performs these on the app in view when the spoken reply starts. */
export function queueVoiceActs(root: string, app: string, acts: VoiceAct[]): number {
  const list = (queuedActs.get(root) ?? []).filter((entry) => Date.now() - entry.at < 600_000);
  for (const act of acts) list.push({ app, act: voiceActSchema.parse(act), at: Date.now() });
  queuedActs.set(root, list.slice(-60));
  return acts.length;
}

export function takeVoiceActs(root: string, since: number): { app: string; act: VoiceAct }[] {
  const list = queuedActs.get(root) ?? [];
  queuedActs.set(root, list.filter((entry) => entry.at < since));
  return list.filter((entry) => entry.at >= since).map(({ app, act }) => ({ app, act }));
}

export function spokenText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\\[()[\]]/g, " ")
    .replace(/\$+/g, "")
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~|>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function runVoiceTurn(config: ServerConfig, workspace: { id: string; path: string }, turn: VoiceTurn, signal?: AbortSignal): Promise<{ reply: string; threadId: string; apps: CourseAppSummary[]; acts: { app: string; act: VoiceAct }[] }> {
  const started = Date.now();
  const before = await listApps(workspace.path);
  const threads = createHeadlessThreadClient({ baseUrl: `http://127.0.0.1:${config.port}`, workspaceId: workspace.id, token: config.token });
  const first = !turn.threadId;
  const rules = await listRules(workspace.path).then(rulesPrompt, () => "");
  const threadId = turn.threadId
    ? (await threads.sendTurn(turn.threadId, { prompt: voicePrompt(turn, false, rules), signal })).threadId
    : (await threads.createThread({ title: `Voice: ${turn.text.slice(0, 60)}`, prompt: voicePrompt(turn, true, rules), signal })).id;
  if (first) {
    await recordActivity(workspace.path, { surface: "voice", deviceId: turn.deviceId, kind: "tutor", summary: `Voice session: ${turn.text.slice(0, 500)}`, shape: "voice", format: "voice", ...(turn.localHour === undefined ? {} : { localHour: turn.localHour }) });
  }
  const waited = await threads.waitForThread(threadId, { timeoutMs: 300_000, signal });
  if (waited.outcome !== "settled") throw new Error(`The tutor did not finish (${waited.outcome}).`);
  const transcript = await threads.exportTranscript(threadId, { signal });
  const reply = spokenText(transcript.finalAssistantText);
  const apps = changedApps(before, await listApps(workspace.path));
  const acts = takeVoiceActs(workspace.path, started);
  if (!reply && !apps.length && !acts.length) throw new Error("The tutor had nothing to say.");
  return { reply, threadId, apps, acts };
}
