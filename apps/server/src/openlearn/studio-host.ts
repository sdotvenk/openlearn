import { createHmac, timingSafeEqual } from "node:crypto";
import { learnStudioHtml } from "@openwork/learn-studio/html";
import { join } from "node:path";
import { z } from "zod";
import { ApiError } from "../errors.js";
import { addRoute, type RequestContext, type Route } from "../routes/registry.js";
import type { ServerConfig, WorkspaceInfo } from "../types.js";
import { assertChapterFile, keepInBook, listChapters, readChapter, repairSpecAttributes } from "./book.js";
import { editScene, listScenes, readScene, recordStudentEvent, assertSceneId } from "./canvas-store.js";
import { readPins, writePins } from "./pins.js";
import { readCourseManifest } from "./course.js";
import { recordActivity } from "./preferences.js";
import { PACK_LIMITS, exportCoursePack, importCoursePack } from "./course-pack.js";
import { externalFetch } from "../server-fetch.js";
import { addFolder, pollOneNote, removeFolder, removeOneNote, setCanvas, sourcesStatus, startOneNote, syncSources } from "./sources/index.js";
import { assertMediaId, listMedia, readMedia } from "./media-store.js";
import { assertAppId, deleteApp, ensureStarterApps, kitValuesSchema, resetStarterApp, keepApp, listApps, readApp, readAppKit, readAppState, writeAppKit, writeAppState } from "./app-store.js";
import { chatTurnSchema, runChatTurn } from "./chat.js";
import { courseModels, setCourseModel } from "./course-models.js";
import { codeImage, codeNotebook, codePdf, codePdfPage, listCode, readCode, writeCode } from "./code-store.js";
import { openInEditor, readEditor, writeEditor } from "./code-editor.js";
import { appExec } from "./app-exec.js";
import { PYTHON_WORKER, pyodideFile, pyodideFileType } from "./python-runtime.js";
import { runtimeStorageDir } from "../runtime-db.js";
import { bookOutline, listMaterials, materialFile, materialPage, materialUnit, searchCourse } from "./library.js";
import { addCards, assertDeckId, cardInputSchema, dueCards, gradeSchema, listDecks, readDeck, reviewCard } from "./flashcards.js";
import { conceptStatusSchema, mapView, saveLearningMap, setConceptStatus } from "./learning-map.js";
import { readStudioAsset } from "./assets.js";
import { MAX_UPLOAD_BYTES, addExamScan, examAnswerSchema, examClock, openSession, readExamSessions, regradeExam, saveExamAnswer, startExam, submitExam, activitySummaries, activityStatusSchema, approveCommand, commandFingerprint, disputeAttempt, gradeObjective, isCommandApproved, publicActivity, readActivity, readAttempts, recordAttempt, runTests, saveUpload, setActivityStatus, summarize, type GradeOutcome, type Activity, type ActivityPart } from "./activities.js";
import { gradeWithRubric } from "./activity-grading.js";
import { activityInputSchema, applyLearnerChange, completeHandoff, readCourseState, readLearnerModel, recordDeviceReport, updateLearnerModel } from "./course-state.js";
import { learnMcpToken } from "./learn-mcp-host.js";
import { ndjsonResponse, wantsStream } from "./stream.js";
import { runTransform, transformRequestSchema } from "./transform.js";
import { runVoiceTurn, voiceTurnSchema } from "./voice.js";
import { courseArtifacts, courseHome, readArtifactFile } from "./course-home.js";
import { addRule, listRules, removeRule, ruleTextSchema } from "./ontology.js";
import { detectToolchain } from "./toolchain.js";

export function studioToken(config: ServerConfig, workspaceId: string): string {
  return createHmac("sha256", learnMcpToken(config, workspaceId)).update("studio").digest("base64url");
}

export function studioUrl(config: ServerConfig, workspaceId: string, view: { book?: string; canvas?: string; voice?: boolean; media?: string; sources?: boolean; map?: boolean; practice?: string; app?: string } = {}): string {
  const hash = new URLSearchParams({ t: studioToken(config, workspaceId), ...(view.book ? { book: view.book } : {}), ...(view.canvas ? { canvas: view.canvas } : {}), ...(view.voice ? { voice: "1" } : {}), ...(view.media ? { media: view.media } : {}), ...(view.sources ? { sources: "1" } : {}), ...(view.map ? { map: "1" } : {}), ...(view.practice ? { practice: view.practice } : {}), ...(view.app ? { app: view.app } : {}) });
  return `http://127.0.0.1:${config.port}/openlearn/studio/${encodeURIComponent(workspaceId)}#${hash.toString()}`;
}

const keepSchema = z.object({ afterId: z.string().max(80), html: z.string().min(1).max(200_000), action: z.string().max(40).default("explain"), localHour: z.number().int().min(0).max(23).optional() });
const dismissSchema = z.object({ action: z.string().max(40).default("explain"), localHour: z.number().int().min(0).max(23).optional() });
const reviewSchema = z.object({ cardId: z.string().min(1).max(40), grade: gradeSchema });
const sessionSchema = z.object({
  kind: z.enum(["pomodoro", "flashcards"]),
  minutes: z.number().min(0).max(240),
  task: z.string().max(200).default(""),
  right: z.number().int().min(0).optional(),
  total: z.number().int().min(0).optional(),
  deck: z.string().max(64).optional(),
  localHour: z.number().int().min(0).max(23).optional(),
});
const forgetSchema = z.object({ statement: z.string().min(1).max(300) });
const mapStatusSchema = z.object({ changes: z.array(z.object({ id: z.string().min(1).max(80), status: conceptStatusSchema })).min(1).max(200) });
const submitSchema = z.object({ answer: z.string().max(20_000).optional(), choices: z.array(z.number().int().min(0).max(20)).max(20).optional(), selfScore: z.number().min(0).max(100).optional() });
const runSchema = z.object({ approve: z.boolean().default(false) });
const disputeSchema = z.object({ note: z.string().trim().min(1).max(2_000) });
const activityStatusBodySchema = z.object({ status: activityStatusSchema });
const cardsAddSchema = z.object({ deck: z.string().trim().min(1).max(160), cards: z.array(cardInputSchema).min(1).max(100) });

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export function registerOpenLearnStudioRoutes(routes: Route[], config: ServerConfig): void {
  const course = async (ctx: RequestContext, needsToken = true): Promise<WorkspaceInfo> => {
    const workspace = config.workspaces.find((entry) => entry.id === ctx.params.ws);
    if (needsToken) {
      const header = ctx.request.headers.get("authorization") ?? "";
      const supplied = Buffer.from(header.startsWith("Bearer ") ? header.slice(7) : "");
      const expected = Buffer.from(studioToken(config, ctx.params.ws ?? ""));
      if (!workspace || supplied.byteLength !== expected.byteLength || !timingSafeEqual(supplied, expected)) throw new ApiError(401, "unauthorized", "This studio link has expired. Ask the tutor for a new one.");
    }
    if (!workspace || !(await readCourseManifest(workspace.path).catch(() => null))) throw new ApiError(404, "not_a_course", "This workspace is not an OpenLearn course.");
    return workspace;
  };
  const body = async (ctx: RequestContext): Promise<unknown> => {
    const text = await ctx.request.text();
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw new ApiError(400, "invalid_json", "The request body is not JSON.");
    }
  };
  const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new ApiError(400, "invalid_payload", parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
    return parsed.data;
  };
  const guard = <T>(task: () => Promise<T>): Promise<T> => task().catch((error: unknown) => {
    if (error instanceof ApiError) throw error;
    if (error instanceof z.ZodError) throw new ApiError(400, "invalid_payload", error.issues.map((issue) => issue.message).join(" "));
    throw new ApiError(400, "openlearn_error", error instanceof Error ? error.message : String(error));
  });

  addRoute(routes, "GET", "/openlearn/studio/:ws", "none", async (ctx) => {
    await course(ctx, false);
    return new Response(learnStudioHtml, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src data:; frame-src 'self' blob: data:; child-src blob: data:; worker-src 'self'; connect-src 'self'",
        "referrer-policy": "no-referrer",
      },
    });
  });
  addRoute(routes, "GET", "/openlearn/runtime/python-worker.js", "none", async () => new Response(PYTHON_WORKER, {
    headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'" },
  }));
  addRoute(routes, "GET", "/openlearn/runtime/pyodide/:file", "none", async (ctx) => {
    const name = ctx.params.file ?? "";
    const bytes = await guard(() => pyodideFile(join(runtimeStorageDir(config), "openlearn-runtime"), name, externalFetch));
    return new Response(new Uint8Array(bytes), { headers: { "content-type": pyodideFileType(name), "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/state", "none", async (ctx) => {
    const workspace = await course(ctx);
    await ensureStarterApps(workspace.path).catch(() => []);
    const [state, chapters, scenes, manifest] = await Promise.all([readCourseState(workspace.path), listChapters(workspace.path), listScenes(workspace.path), readCourseManifest(workspace.path)]);
    return json({ course: manifest, state, chapters, scenes });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/home", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => courseHome(workspace.path)));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/rules", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => listRules(workspace.path)));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/rules", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(z.object({ text: ruleTextSchema }), await body(ctx));
    return json(await guard(() => addRule(workspace.path, input.text)), 201);
  });
  addRoute(routes, "DELETE", "/openlearn/studio/:ws/api/rules/:id", "none", async (ctx) => {
    const workspace = await course(ctx);
    if (!(await guard(() => removeRule(workspace.path, ctx.params.id ?? "")))) throw new ApiError(404, "rule_not_found", "That rule does not exist.");
    return json({ ok: true });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/toolchain", "none", async (ctx) => {
    await course(ctx);
    return json(await detectToolchain());
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/artifacts/file", "none", async (ctx) => {
    const workspace = await course(ctx);
    const file = await guard(() => readArtifactFile(workspace.path, new URL(ctx.request.url).searchParams.get("path") ?? ""));
    return new Response(new Uint8Array(file.bytes), { headers: { "content-type": file.type, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/context", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(async () => recordDeviceReport(workspace.path, await body(ctx))));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/book/:file", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json({ file: ctx.params.file, html: repairSpecAttributes(await guard(() => readChapter(workspace.path, assertChapterFile(ctx.params.file ?? "")))) });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/book/:file/keep", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(keepSchema, await body(ctx));
    const kept = await guard(() => keepInBook(workspace.path, ctx.params.file ?? "", input.afterId, input.html, { action: input.action, from: "highlight" }));
    await updateLearnerModel(workspace.path, (model, now) => applyLearnerChange(model, { outcome: "kept" }, now));
    await recordActivity(workspace.path, { surface: "web", kind: "reading", summary: `Kept a ${input.action} in ${ctx.params.file ?? "the book"}`, format: input.action, outcome: { kept: true }, ...(input.localHour === undefined ? {} : { localHour: input.localHour }) });
    return json(kept, 201);
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activity", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await recordActivity(workspace.path, parse(activityInputSchema, await body(ctx))), 201);
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/dismiss", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(dismissSchema, await body(ctx));
    await updateLearnerModel(workspace.path, (model, now) => applyLearnerChange(model, { outcome: "dismissed" }, now));
    await recordActivity(workspace.path, { surface: "web", kind: "reading", summary: `Dismissed a ${input.action}`, format: input.action, outcome: { kept: false }, ...(input.localHour === undefined ? {} : { localHour: input.localHour }) });
    return json(await readLearnerModel(workspace.path));
  });
  const sourceContext = (workspace: WorkspaceInfo) => ({ config, workspace, fetch: externalFetch });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/sources", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await sourcesStatus({ config, workspace }));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/sources/folders", "none", async (ctx) => {
    const workspace = await course(ctx);
    const value = await body(ctx);
    return json(await guard(() => addFolder(sourceContext(workspace), value)), 201);
  });
  addRoute(routes, "DELETE", "/openlearn/studio/:ws/api/sources/folders/:id", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => removeFolder(sourceContext(workspace), ctx.params.id ?? "")));
  });
  addRoute(routes, "PUT", "/openlearn/studio/:ws/api/sources/canvas", "none", async (ctx) => {
    const workspace = await course(ctx);
    const value = await body(ctx);
    return json(await guard(() => setCanvas(sourceContext(workspace), value)));
  });
  addRoute(routes, "DELETE", "/openlearn/studio/:ws/api/sources/canvas", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => setCanvas(sourceContext(workspace), null)));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/sources/onenote", "none", async (ctx) => {
    const workspace = await course(ctx);
    const value = await body(ctx);
    return json(await guard(() => startOneNote(sourceContext(workspace), value)));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/sources/onenote/poll", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => pollOneNote(sourceContext(workspace))));
  });
  addRoute(routes, "DELETE", "/openlearn/studio/:ws/api/sources/onenote", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => removeOneNote(sourceContext(workspace))));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/sources/sync", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => syncSources(sourceContext(workspace))));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/pack", "none", async (ctx) => {
    const workspace = await course(ctx);
    const query = new URL(ctx.request.url).searchParams;
    const pack = await guard(() => exportCoursePack(workspace.path, { materials: query.get("materials") === "1", notes: query.get("notes") === "1" }));
    return new Response(new Uint8Array(pack.bytes), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${pack.fileName}"`, "cache-control": "no-store", "x-openlearn-files": String(pack.files) } });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/pack", "none", async (ctx) => {
    const workspace = await course(ctx);
    const declared = Number(ctx.request.headers.get("content-length") ?? "0");
    if (declared > PACK_LIMITS.maxCompressedBytes) throw new ApiError(413, "pack_too_large", "That course pack is larger than 256 MB.");
    const bytes = new Uint8Array(await ctx.request.arrayBuffer());
    if (bytes.byteLength > PACK_LIMITS.maxCompressedBytes) throw new ApiError(413, "pack_too_large", "That course pack is larger than 256 MB.");
    return json(await guard(() => importCoursePack(workspace.path, bytes)));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/media", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json({ media: await listMedia(workspace.path) });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/media/:id", "none", async (ctx) => {
    const workspace = await course(ctx);
    const media = await guard(() => readMedia(workspace.path, assertMediaId(ctx.params.id ?? "")));
    if (!media) throw new ApiError(404, "no_media", "That lesson does not exist.");
    return json(media);
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/apps", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json({ apps: await listApps(workspace.path) });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/apps/:id", "none", async (ctx) => {
    const workspace = await course(ctx);
    const id = await guard(async () => assertAppId(ctx.params.id ?? ""));
    const app = await guard(() => readApp(workspace.path, id));
    if (!app) throw new ApiError(404, "no_app", "That app does not exist.");
    return json({ app: { ...app, html: repairSpecAttributes(app.html) }, state: await guard(() => readAppState(workspace.path, id)), kit: await guard(() => readAppKit(workspace.path, id)) });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/apps/:id/keep", "none", async (ctx) => {
    const workspace = await course(ctx);
    const app = await guard(() => keepApp(workspace.path, assertAppId(ctx.params.id ?? "")));
    return json({ app: { ...app, html: undefined } });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/apps/:id/reset", "none", async (ctx) => {
    const workspace = await course(ctx);
    const app = await guard(() => resetStarterApp(workspace.path, assertAppId(ctx.params.id ?? "")));
    return json({ app: { ...app, html: undefined } });
  });
  addRoute(routes, "DELETE", "/openlearn/studio/:ws/api/apps/:id", "none", async (ctx) => {
    const workspace = await course(ctx);
    await guard(() => deleteApp(workspace.path, assertAppId(ctx.params.id ?? "")));
    return json({ ok: true });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/models", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await courseModels(config, workspace.id));
  });
  addRoute(routes, "PUT", "/openlearn/studio/:ws/api/models/current", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = await body(ctx);
    return json({ current: await guard(() => setCourseModel(config, workspace.id, input)) });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/chat", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(chatTurnSchema, await body(ctx));
    if (wantsStream(ctx.request)) return ndjsonResponse((emit, step) => runChatTurn(config, workspace, input, ctx.request.signal, emit, step));
    return json(await guard(() => runChatTurn(config, workspace, input, ctx.request.signal)));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/apps/:id/state", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(z.object({ value: z.unknown() }), await body(ctx));
    await guard(() => writeAppState(workspace.path, assertAppId(ctx.params.id ?? ""), input.value));
    return json({ ok: true });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/apps/:id/kit", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(z.object({ values: kitValuesSchema }), await body(ctx));
    await guard(() => writeAppKit(workspace.path, assertAppId(ctx.params.id ?? ""), input.values));
    return json({ ok: true });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/code", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json({ projects: await guard(() => listCode(workspace.path)) });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/code/file", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => readCode(workspace.path, new URL(ctx.request.url).searchParams.get("path") ?? "")));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/code/image", "none", async (ctx) => {
    const workspace = await course(ctx);
    const image = await guard(() => codeImage(workspace.path, new URL(ctx.request.url).searchParams.get("path") ?? ""));
    return new Response(new Uint8Array(image.bytes), { headers: { "content-type": image.type, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" } });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/code/pdf", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => codePdf(workspace.path, new URL(ctx.request.url).searchParams.get("path") ?? "")));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/code/pdf/page", "none", async (ctx) => {
    const workspace = await course(ctx);
    const params = new URL(ctx.request.url).searchParams;
    const page = Number(params.get("page") ?? "1");
    if (!Number.isInteger(page) || page < 1 || page > 5000) throw new ApiError(400, "invalid_page", "Give a page number.");
    const png = await guard(() => codePdfPage(workspace.path, params.get("path") ?? "", page));
    return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/apps/:id/exec", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = await body(ctx);
    const result = await guard(() => appExec(workspace.path, ctx.params.id ?? "", input));
    return json(result, "needsApproval" in result ? 409 : 200);
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/code/notebook", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => codeNotebook(workspace.path, new URL(ctx.request.url).searchParams.get("path") ?? "")));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/code/editor", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => readEditor(workspace.path)));
  });
  addRoute(routes, "PUT", "/openlearn/studio/:ws/api/code/editor", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = await body(ctx);
    return json(await guard(() => writeEditor(workspace.path, input)));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/code/open", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = await body(ctx);
    const result = await guard(() => openInEditor(workspace.path, input));
    return json(result, "needsApproval" in result ? 409 : 200);
  });
  addRoute(routes, "PUT", "/openlearn/studio/:ws/api/code/file", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(z.object({ path: z.string().min(1).max(300), content: z.string() }), await body(ctx));
    return json(await guard(() => writeCode(workspace.path, input.path, input.content)));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/outline", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json({ chapters: await guard(() => bookOutline(workspace.path)) });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/search", "none", async (ctx) => {
    const workspace = await course(ctx);
    const query = (new URL(ctx.request.url).searchParams.get("q") ?? "").slice(0, 200);
    return json(await guard(() => searchCourse(workspace.path, query)));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/materials", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json({ files: await guard(() => listMaterials(workspace.path)) });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/materials/unit", "none", async (ctx) => {
    const workspace = await course(ctx);
    const query = new URL(ctx.request.url).searchParams;
    return json(await guard(() => materialUnit(workspace.path, query.get("path") ?? "", query.get("locator") ?? "")));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/materials/page", "none", async (ctx) => {
    const workspace = await course(ctx);
    const query = new URL(ctx.request.url).searchParams;
    const page = Number(query.get("page") ?? "1");
    if (!Number.isInteger(page) || page < 1 || page > 5000) throw new ApiError(400, "invalid_page", "Give a page number.");
    const png = await guard(() => materialPage(workspace.path, query.get("path") ?? "", page));
    return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/materials/file", "none", async (ctx) => {
    const workspace = await course(ctx);
    const file = await guard(() => materialFile(workspace.path, new URL(ctx.request.url).searchParams.get("path") ?? ""));
    return new Response(new Uint8Array(file.bytes), { headers: { "content-type": file.type, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-disposition": `attachment; filename="${file.name.replace(/[^A-Za-z0-9._ -]/g, "_")}"` } });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/map", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(async () => (await mapView(workspace.path)) ?? { map: null, concepts: [], next: [] }));
  });
  addRoute(routes, "PUT", "/openlearn/studio/:ws/api/map", "none", async (ctx) => {
    const workspace = await course(ctx);
    const value = await body(ctx);
    await guard(() => saveLearningMap(workspace.path, value));
    return json(await mapView(workspace.path));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/map/status", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(mapStatusSchema, await body(ctx));
    await guard(() => setConceptStatus(workspace.path, input.changes));
    return json(await mapView(workspace.path));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/asset", "none", async (ctx) => {
    const workspace = await course(ctx);
    const asset = await guard(() => readStudioAsset(workspace.path, new URL(ctx.request.url).searchParams.get("path") ?? ""));
    return new Response(new Uint8Array(asset.bytes), { headers: { "content-type": asset.type, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/flashcards/add", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(cardsAddSchema, await body(ctx));
    return json(await guard(() => addCards(workspace.path, input.deck, input.cards)), 201);
  });
  const activityPart = async (workspace: WorkspaceInfo, ctx: RequestContext): Promise<{ activity: Activity; part: ActivityPart }> => {
    const activity = await guard(() => readActivity(workspace.path, ctx.params.id ?? ""));
    if (!activity) throw new ApiError(404, "no_activity", "That activity does not exist.");
    const part = activity.parts.find((entry) => entry.id === ctx.params.part);
    if (!part) throw new ApiError(404, "no_part", "That part does not exist.");
    if (activity.status === "archived") throw new ApiError(409, "archived", "This activity is archived. Restore it to practice.");
    if (activity.exam && openSession(await readExamSessions(workspace.path, activity.id))) throw new ApiError(409, "exam_in_progress", "This exam is in progress. Answers are graded when you submit it.");
    return { activity, part };
  };
  const finishExpiredExam = async (workspace: WorkspaceInfo, activity: Activity, signal: AbortSignal) => {
    const open = openSession(await readExamSessions(workspace.path, activity.id));
    if (!open || !activity.exam || Date.now() <= Date.parse(open.deadline) + activity.exam.graceSeconds * 1000) return;
    await submitExam(workspace.path, activity, (part, work) => gradeWithRubric(config, workspace, activity, part, work, signal));
  };
  const activityResponse = async (workspace: WorkspaceInfo, activity: Activity) => {
    const [attempts, sessions] = await Promise.all([readAttempts(workspace.path, activity.id), activity.exam ? readExamSessions(workspace.path, activity.id) : Promise.resolve([])]);
    const exam = sessions.at(-1);
    return { activity: publicActivity(activity), attempts, summary: summarize(activity, attempts), ...(exam ? { exam: { ...exam, clock: examClock(activity, exam) } } : {}) };
  };
  const examActivity = async (workspace: WorkspaceInfo, ctx: RequestContext): Promise<Activity> => {
    const activity = await guard(() => readActivity(workspace.path, ctx.params.id ?? ""));
    if (!activity) throw new ApiError(404, "no_activity", "That activity does not exist.");
    if (!activity.exam) throw new ApiError(400, "not_exam", "This activity is not a timed exam.");
    return activity;
  };
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/activities", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => activitySummaries(workspace.path)));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/activities/:id", "none", async (ctx) => {
    const workspace = await course(ctx);
    const activity = await guard(() => readActivity(workspace.path, ctx.params.id ?? ""));
    if (!activity) throw new ApiError(404, "no_activity", "That activity does not exist.");
    await guard(() => finishExpiredExam(workspace, activity, ctx.request.signal));
    return json(await activityResponse(workspace, activity));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activities/:id/exam/start", "none", async (ctx) => {
    const workspace = await course(ctx);
    const activity = await examActivity(workspace, ctx);
    if (activity.status !== "accepted") throw new ApiError(409, "not_accepted", "Accept this exam before starting it.");
    await guard(() => startExam(workspace.path, activity));
    return json(await activityResponse(workspace, activity), 201);
  });
  addRoute(routes, "PUT", "/openlearn/studio/:ws/api/activities/:id/exam/answers/:part", "none", async (ctx) => {
    const workspace = await course(ctx);
    const activity = await examActivity(workspace, ctx);
    const input = parse(examAnswerSchema.omit({ file: true }), await body(ctx));
    const session = await guard(() => saveExamAnswer(workspace.path, activity, ctx.params.part ?? "", input));
    return json({ savedAt: new Date().toISOString(), clock: examClock(activity, session) });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activities/:id/exam/upload", "none", async (ctx) => {
    const workspace = await course(ctx);
    const activity = await examActivity(workspace, ctx);
    const partId = new URL(ctx.request.url).searchParams.get("part") ?? "";
    const declared = Number(ctx.request.headers.get("content-length") ?? "0");
    if (declared > MAX_UPLOAD_BYTES) throw new ApiError(413, "upload_too_large", "That file is larger than 20 MB.");
    const open = openSession(await readExamSessions(workspace.path, activity.id));
    if (!open) throw new ApiError(409, "not_started", "Start the exam first.");
    const bytes = new Uint8Array(await ctx.request.arrayBuffer());
    const file = await guard(() => saveUpload(workspace.path, activity.id, decodeURIComponent(ctx.request.headers.get("x-file-name") ?? "upload"), bytes));
    await guard(() => (partId ? saveExamAnswer(workspace.path, activity, partId, { file }) : addExamScan(workspace.path, activity, file)));
    return json(await activityResponse(workspace, activity), 201);
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activities/:id/exam/submit", "none", async (ctx) => {
    const workspace = await course(ctx);
    const activity = await examActivity(workspace, ctx);
    await guard(() => submitExam(workspace.path, activity, (part, work) => gradeWithRubric(config, workspace, activity, part, work, ctx.request.signal)));
    return json(await activityResponse(workspace, activity));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activities/:id/exam/regrade", "none", async (ctx) => {
    const workspace = await course(ctx);
    const activity = await examActivity(workspace, ctx);
    await guard(() => regradeExam(workspace.path, activity, (part, work) => gradeWithRubric(config, workspace, activity, part, work, ctx.request.signal)));
    return json(await activityResponse(workspace, activity));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activities/:id/status", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(activityStatusBodySchema, await body(ctx));
    const activity = await guard(() => setActivityStatus(workspace.path, ctx.params.id ?? "", input.status));
    return json(await activityResponse(workspace, activity));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activities/:id/parts/:part/submit", "none", async (ctx) => {
    const workspace = await course(ctx);
    const { activity, part } = await activityPart(workspace, ctx);
    const input = parse(submitSchema, await body(ctx));
    const outcome = await guard(async (): Promise<GradeOutcome> => {
      if (part.check.kind !== "rubric") return gradeObjective(part, input);
      if (!input.answer?.trim()) throw new Error("Write your answer first.");
      return { grade: await gradeWithRubric(config, workspace, activity, part, { answer: input.answer }, ctx.request.signal) };
    });
    if ("needs" in outcome) return json({ needs: outcome.needs, modelAnswer: outcome.modelAnswer, max: outcome.max });
    const finished = outcome.grade;
    const answer = input.answer ?? (input.choices ? input.choices.map((index) => (part.check.kind === "choice" ? part.check.choices[index] ?? String(index) : String(index))).join("; ") : "");
    const attempt = await recordAttempt(workspace.path, activity, part.id, answer, finished);
    return json({ attempt, ...(await activityResponse(workspace, activity)) }, 201);
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activities/:id/parts/:part/run", "none", async (ctx) => {
    const workspace = await course(ctx);
    const { activity, part } = await activityPart(workspace, ctx);
    const check = part.check;
    if (check.kind !== "tests") throw new ApiError(400, "not_tests", "This part has no tests to run.");
    const input = parse(runSchema, await body(ctx));
    const fingerprint = commandFingerprint(activity.id, check);
    if (!(await isCommandApproved(workspace.path, fingerprint))) {
      if (!input.approve) return json({ needsApproval: true, command: check.command, folder: ["work", activity.id, check.cwd].filter(Boolean).join("/") }, 409);
      await approveCommand(workspace.path, fingerprint);
    }
    const result = await guard(() => runTests(workspace.path, activity.id, check));
    const attempt = await recordAttempt(workspace.path, activity, part.id, check.command.join(" "), { score: result.passed ? 1 : 0, max: 1, correct: result.passed, feedback: result.output || (result.passed ? "All tests passed." : "The tests failed."), gradedBy: "tests" });
    return json({ result, attempt, ...(await activityResponse(workspace, activity)) }, 201);
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activities/:id/parts/:part/upload", "none", async (ctx) => {
    const workspace = await course(ctx);
    const { activity, part } = await activityPart(workspace, ctx);
    const check = part.check;
    if (check.kind !== "upload" && check.kind !== "rubric") throw new ApiError(400, "not_upload", "This part does not take an upload.");
    const declared = Number(ctx.request.headers.get("content-length") ?? "0");
    if (declared > MAX_UPLOAD_BYTES) throw new ApiError(413, "upload_too_large", "That file is larger than 20 MB.");
    const bytes = new Uint8Array(await ctx.request.arrayBuffer());
    const file = await guard(() => saveUpload(workspace.path, activity.id, decodeURIComponent(ctx.request.headers.get("x-file-name") ?? "upload"), bytes));
    if (check.kind === "upload" && !check.criteria.length) return json({ needs: "self", file, max: check.max }, 201);
    const grade = await guard(() => gradeWithRubric(config, workspace, activity, part, { file }, ctx.request.signal));
    const attempt = await recordAttempt(workspace.path, activity, part.id, file, grade);
    return json({ file, attempt, ...(await activityResponse(workspace, activity)) }, 201);
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/activities/:id/attempts/:attempt/dispute", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(disputeSchema, await body(ctx));
    const attempt = await guard(() => disputeAttempt(workspace.path, ctx.params.id ?? "", ctx.params.attempt ?? "", input.note));
    await recordActivity(workspace.path, { surface: "web", kind: "other", summary: `Disputed a grade on ${ctx.params.id ?? "an activity"}: ${input.note}`.slice(0, 600) });
    return json(attempt);
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/study", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json({ decks: await listDecks(workspace.path) });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/flashcards/:deck/due", "none", async (ctx) => {
    const workspace = await course(ctx);
    const deck = await guard(() => readDeck(workspace.path, assertDeckId(ctx.params.deck ?? "")));
    if (!deck) throw new ApiError(404, "no_deck", "That deck does not exist.");
    return json({ id: deck.id, title: deck.title, total: deck.cards.length, due: dueCards(deck).slice(0, 200).map(({ id, front, back, cite, concept }) => ({ id, front, back, cite, concept })) });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/flashcards/:deck/review", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(reviewSchema, await body(ctx));
    const card = await guard(() => reviewCard(workspace.path, ctx.params.deck ?? "", input.cardId, input.grade));
    return json({ id: card.id, due: card.schedule.due, intervalDays: card.schedule.intervalDays });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/session", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(sessionSchema, await body(ctx));
    const summary = input.kind === "pomodoro"
      ? `Focus session: ${Math.round(input.minutes)} minutes${input.task ? ` on ${input.task}` : ""}`
      : `Flashcard review${input.deck ? ` (${input.deck})` : ""}: ${input.right ?? 0} of ${input.total ?? 0} remembered`;
    const outcome = { durationMinutes: input.minutes, ...(input.total ? { right: input.right ?? 0, total: input.total } : {}) };
    return json(await recordActivity(workspace.path, { surface: "web", kind: input.kind === "pomodoro" ? "other" : "review", summary, format: input.kind, outcome, ...(input.localHour === undefined ? {} : { localHour: input.localHour }) }), 201);
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/forget", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(forgetSchema, await body(ctx));
    return json(await updateLearnerModel(workspace.path, (model, now) => applyLearnerChange(model, { forget: input.statement }, now)));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/transform", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(transformRequestSchema, await body(ctx));
    if (wantsStream(ctx.request)) return ndjsonResponse((emit) => runTransform(config, workspace, input, ctx.request.signal, emit));
    return json(await guard(() => runTransform(config, workspace, input, ctx.request.signal)));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/voice", "none", async (ctx) => {
    const workspace = await course(ctx);
    const input = parse(voiceTurnSchema, await body(ctx));
    return json(await guard(() => runVoiceTurn(config, workspace, input, ctx.request.signal)));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/canvas/:scene", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json(await guard(() => readScene(workspace.path, assertSceneId(ctx.params.scene ?? ""))));
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/canvas/:scene/events", "none", async (ctx) => {
    const workspace = await course(ctx);
    const value = await body(ctx);
    return json(await guard(() => recordStudentEvent(workspace.path, ctx.params.scene ?? "", value)), 201);
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/canvas/:scene/edit", "none", async (ctx) => {
    const workspace = await course(ctx);
    const value = await body(ctx);
    return json(await guard(() => editScene(workspace.path, ctx.params.scene ?? "", value)));
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/pins", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json({ pins: await readPins(workspace.path) });
  });
  addRoute(routes, "PUT", "/openlearn/studio/:ws/api/pins", "none", async (ctx) => {
    const workspace = await course(ctx);
    const value = await body(ctx);
    return json({ pins: await guard(() => writePins(workspace.path, value)) });
  });
  addRoute(routes, "GET", "/openlearn/studio/:ws/api/artifacts", "none", async (ctx) => {
    const workspace = await course(ctx);
    return json({ artifacts: await guard(() => courseArtifacts(workspace.path)) });
  });
  addRoute(routes, "POST", "/openlearn/studio/:ws/api/handoffs/:id/done", "none", async (ctx) => {
    const workspace = await course(ctx);
    const done = await completeHandoff(workspace.path, ctx.params.id ?? "");
    if (!done) throw new ApiError(404, "handoff_not_found", "That saved item does not exist.");
    return json(done);
  });
}
