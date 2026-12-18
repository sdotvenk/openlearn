import { createHeadlessThreadClient, type HeadlessThreadSnapshot } from "@openwork/headless-threads";
import { z } from "zod";
import type { ServerConfig } from "../types.js";
import { KIT_MARKUP, VIEW_MARKUP } from "./block-markup.js";
import { citationsNear, readChapter, repairSpecAttributes, sectionText, stripActiveContent } from "./book.js";
import { readLearnerModel, readMastery } from "./course-state.js";
import { finishedPart, replySoFar } from "./stream.js";

export const transformRequestSchema = z.object({
  file: z.string().min(1).max(130),
  olId: z.string().min(1).max(80),
  selection: z.string().min(1).max(4000),
  action: z.enum(["explain", "graph", "simpler", "example", "quiz", "ask"]),
  question: z.string().max(1000).optional(),
});

export type TransformRequest = z.infer<typeof transformRequestSchema>;

const ELEMENTS = `You may use these ready-made elements, written as markup (attributes and child tags):
${VIEW_MARKUP}
${KIT_MARKUP}
- Math as LaTeX inside \\( … \\) or \\[ … \\].
You can also write any HTML, inline SVG, or a <canvas> with an inline <script>; there is no network.`;

const ACTIONS: Record<TransformRequest["action"], string> = {
  explain: "Explain the selected passage more clearly, in two to four short paragraphs, with one concrete example.",
  graph: "Make a graph that shows the idea in the selected passage, using <ol-graph> (or <ol-slider> controls with an <ol-plot> when a parameter matters), plus one or two sentences on what to notice.",
  simpler: "Rewrite the selected passage more simply for a student who is lost, keeping it correct. Use short sentences and an everyday analogy.",
  example: "Give one fully worked example of the selected idea, using <ol-steps>.",
  quiz: "Write a three-question check on the selected passage using <ol-quiz>, mixing question kinds, each with an explanation.",
  ask: "Answer the student's question about the selected passage.",
};

export function transformPrompt(request: TransformRequest, context: { section: string; citations: string[]; mastery: string; preferences: string[] }): string {
  return [
    "You are writing one small piece of an interactive course textbook. Do not use any tools. Reply with ONLY an HTML fragment (no <html>, <head> or <body>, no Markdown, no code fences).",
    ACTIONS[request.action],
    request.question ? `The student's question: ${request.question}` : "",
    `Selected passage: """${request.selection}"""`,
    `The section it is in: """${context.section}"""`,
    context.citations.length ? `This section cites: ${context.citations.join(", ")}. Keep claims consistent with it and add data-cite="<citation>" on any paragraph that relies on one.` : "",
    context.mastery ? `Where the student stands: ${context.mastery}. Pitch the level to that.` : "",
    context.preferences.length ? `The student asked: ${context.preferences.join("; ")}.` : "",
    ELEMENTS,
    "Keep it under 250 words of prose.",
  ].filter(Boolean).join("\n\n");
}

export function extractFragment(text: string): string {
  const fenced = /```(?:html)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  const inner = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(body);
  return repairSpecAttributes(stripActiveContent((inner?.[1] ?? body).trim()));
}

export async function runTransform(config: ServerConfig, workspace: { id: string; path: string }, request: TransformRequest, signal?: AbortSignal, onHtml?: (html: string) => void): Promise<{ html: string; threadId: string }> {
  const chapter = await readChapter(workspace.path, request.file);
  const [mastery, learner] = await Promise.all([readMastery(workspace.path), readLearnerModel(workspace.path)]);
  const prompt = transformPrompt(request, {
    section: sectionText(chapter, request.olId) || request.selection,
    citations: citationsNear(chapter, request.olId),
    mastery: mastery.map((entry) => `${entry.concept} ${entry.level}/${entry.target}`).join(", "),
    preferences: learner.preferences.map((entry) => entry.statement),
  });
  const threads = createHeadlessThreadClient({ baseUrl: `http://127.0.0.1:${config.port}`, workspaceId: workspace.id, token: config.token });
  const thread = await threads.createThread({ title: `Book: ${request.action} (${request.file})`, prompt, signal });
  const since = { messageCountBefore: 0, messageId: null };
  const waited = await threads.waitForThread(thread.id, { timeoutMs: 120_000, signal, ...(onHtml ? { pollIntervalMs: 250, onSnapshot: (snapshot: HeadlessThreadSnapshot) => onHtml(finishedPart(replySoFar(snapshot, since))) } : {}) });
  if (waited.outcome !== "settled") throw new Error(`The model did not finish (${waited.outcome}).`);
  const transcript = await threads.exportTranscript(thread.id, { signal });
  const html = extractFragment(transcript.finalAssistantText);
  if (!html) throw new Error("The model returned nothing to show.");
  return { html, threadId: thread.id };
}
