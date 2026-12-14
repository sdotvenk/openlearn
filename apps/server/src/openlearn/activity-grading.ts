import { createHeadlessThreadClient } from "@openwork/headless-threads";
import type { ServerConfig } from "../types.js";
import { parseModelGrade, rubricPrompt, type Activity, type ActivityPart, type Grade } from "./activities.js";

export async function gradeWithRubric(config: ServerConfig, workspace: { id: string; path: string }, activity: Activity, part: ActivityPart, work: { answer?: string; file?: string; scans?: string[] }, signal?: AbortSignal): Promise<Grade> {
  const check = part.check;
  if (check.kind !== "rubric" && check.kind !== "upload") throw new Error("This part has no rubric.");
  const modelAnswer = check.kind === "rubric" ? check.modelAnswer : undefined;
  const prompt = rubricPrompt(activity, part, check.criteria, { ...work, ...(modelAnswer ? { modelAnswer } : {}) });
  const threads = createHeadlessThreadClient({ baseUrl: `http://127.0.0.1:${config.port}`, workspaceId: workspace.id, token: config.token });
  const thread = await threads.createThread({ title: `Grade: ${activity.title} (${part.id})`, prompt, signal });
  const waited = await threads.waitForThread(thread.id, { timeoutMs: 180_000, signal });
  if (waited.outcome !== "settled") throw new Error(`The grader did not finish (${waited.outcome}).`);
  const transcript = await threads.exportTranscript(thread.id, { signal });
  return parseModelGrade(transcript.finalAssistantText, check.criteria);
}
