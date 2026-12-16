import { createHeadlessThreadClient } from "@openwork/headless-threads";
import { z } from "zod";
import type { ServerConfig } from "../types.js";
import { listRules, rulesPrompt } from "./ontology.js";
import { recordActivity } from "./preferences.js";

export const voiceTurnSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  threadId: z.string().min(1).max(120).optional(),
  deviceId: z.string().max(80).optional(),
  moving: z.boolean().default(false),
  localHour: z.number().int().min(0).max(23).optional(),
});

export type VoiceTurn = z.infer<typeof voiceTurnSchema>;

const VOICE_RULES = [
  "This conversation is spoken. The student hears your reply through text-to-speech and answers by talking, probably on a phone and maybe while walking.",
  "Reply in one to three short sentences of plain speech: no Markdown, lists, tables, code, emoji or LaTeX. Say math in words, for example \"x squared minus nine\".",
  "Follow the course's tutoring mode. Ask one question at a time and wait for the answer.",
  "Use the course tools as usual: search the materials before you claim what the course says, and say the source in words, such as \"lecture three, slide twelve\".",
  "When something really needs to be seen, such as a graph, a long derivation or a diagram, describe it in one sentence and save it for later with handoff_save (needs \"screen\" or \"pen\"), then tell the student it is saved.",
  "Good voice recipes: a quick recall drill on recent concepts, \"explain it back to me\", a short spoken problem with small numbers, and a two-minute lecture recap.",
].join("\n");

export function voicePrompt(turn: VoiceTurn, first: boolean, rules = ""): string {
  const heard = `The student said: """${turn.text}"""`;
  if (!first) return [rules, heard].filter(Boolean).join("\n\n");
  return [VOICE_RULES, rules, turn.moving ? "They said they are on the move, so keep it especially short and do not ask them to write anything." : "", heard].filter(Boolean).join("\n\n");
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

export async function runVoiceTurn(config: ServerConfig, workspace: { id: string; path: string }, turn: VoiceTurn, signal?: AbortSignal): Promise<{ reply: string; threadId: string }> {
  const threads = createHeadlessThreadClient({ baseUrl: `http://127.0.0.1:${config.port}`, workspaceId: workspace.id, token: config.token });
  const first = !turn.threadId;
  const rules = await listRules(workspace.path).then(rulesPrompt, () => "");
  const threadId = turn.threadId
    ? (await threads.sendTurn(turn.threadId, { prompt: voicePrompt(turn, false, rules), signal })).threadId
    : (await threads.createThread({ title: `Voice: ${turn.text.slice(0, 60)}`, prompt: voicePrompt(turn, true, rules), signal })).id;
  if (first) {
    await recordActivity(workspace.path, { surface: "voice", deviceId: turn.deviceId, kind: "tutor", summary: `Voice session: ${turn.text.slice(0, 500)}`, shape: "voice", format: "voice", ...(turn.localHour === undefined ? {} : { localHour: turn.localHour }) });
  }
  const waited = await threads.waitForThread(threadId, { timeoutMs: 120_000, signal });
  if (waited.outcome !== "settled") throw new Error(`The tutor did not finish (${waited.outcome}).`);
  const transcript = await threads.exportTranscript(threadId, { signal });
  const reply = spokenText(transcript.finalAssistantText);
  if (!reply) throw new Error("The tutor had nothing to say.");
  return { reply, threadId };
}
