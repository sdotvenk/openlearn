import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MEDIA_FRAME, applyCanvasOps, createLearnMcpServer, describeScene, layoutToOps, sceneOutline, mediaInputSchema, readTutorProgressFile, voiceActSchema } from "@openwork/learn-mcp";
import { runCanvasProgram } from "@openwork/learn-mcp/canvas-runner";
import { z } from "zod";
import { learnViewHtml } from "@openwork/learn-mcp/view-html";
import { readRuntimeOpencodeConfig, runtimeMcpMap, writeRuntimeOpencodeConfig } from "../runtime-opencode-config-store.js";
import type { ServerConfig, WorkspaceInfo } from "../types.js";
import { installCourseSkills, readCourseManifest } from "./course.js";
import { assertSceneId, readScene, waitForStudentEvent, writeScene } from "./canvas-store.js";
import { studioUrl } from "./studio-host.js";
import { saveMedia } from "./media-store.js";
import { appInputSchema, readApp, readAppState, saveApp } from "./app-store.js";
import { queueVoiceActs } from "./voice.js";
import { exportCoursePack, importCoursePack } from "./course-pack.js";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import { externalFetch } from "../server-fetch.js";
import { addRule, listRules, neighbourhood, ontologySummary, removeRule, syncOntology } from "./ontology.js";
import { readSources, sourcesPath, sourcesSummary, syncSources } from "./sources/index.js";

export const OPENLEARN_MCP_NAME = "openlearn";

const secrets = new WeakMap<ServerConfig, Buffer>();

function secret(config: ServerConfig): Buffer {
  const existing = secrets.get(config);
  if (existing) return existing;
  const created = randomBytes(32);
  secrets.set(config, created);
  return created;
}

export function learnMcpPath(workspaceId: string): string {
  return `/openlearn/mcp/${encodeURIComponent(workspaceId)}`;
}

export function learnMcpToken(config: ServerConfig, workspaceId: string): string {
  return createHmac("sha256", secret(config)).update(`openlearn\0${workspaceId}`).digest("base64url");
}

export function learnMcpRuntimeEntry(config: ServerConfig, workspaceId: string): Record<string, unknown> {
  return {
    type: "remote",
    url: `http://127.0.0.1:${config.port}${learnMcpPath(workspaceId)}`,
    enabled: true,
    headers: { Authorization: `Bearer ${learnMcpToken(config, workspaceId)}` },
    oauth: false,
  };
}

function sameEntry(left: Record<string, unknown> | undefined, right: Record<string, unknown>): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function ensureLearnMcpRuntimeEntry(config: ServerConfig, workspace: Pick<WorkspaceInfo, "id" | "path">): Promise<boolean> {
  const isCourse = await readCourseManifest(workspace.path).then((manifest) => manifest !== null, () => false);
  if (isCourse) await installCourseSkills(workspace.path).catch(() => []);
  const current = runtimeMcpMap(await readRuntimeOpencodeConfig(config, workspace.id))[OPENLEARN_MCP_NAME];
  const wanted = learnMcpRuntimeEntry(config, workspace.id);
  if (isCourse ? sameEntry(current, wanted) : current === undefined) return false;
  await writeRuntimeOpencodeConfig(config, workspace.id, (runtime) => {
    const others = Object.fromEntries(Object.entries(runtimeMcpMap(runtime)).filter(([name]) => name !== OPENLEARN_MCP_NAME));
    return { ...runtime, mcp: isCourse ? { ...others, [OPENLEARN_MCP_NAME]: wanted } : others };
  });
  return true;
}

function authorized(config: ServerConfig, request: Request, workspaceId: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const supplied = Buffer.from(header.startsWith("Bearer ") ? header.slice(7) : "");
  const expected = Buffer.from(learnMcpToken(config, workspaceId));
  return supplied.byteLength === expected.byteLength && timingSafeEqual(supplied, expected);
}

export async function handleLearnMcpRequest(config: ServerConfig, request: Request, workspaceId: string): Promise<Response> {
  const workspace = config.workspaces.find((entry) => entry.id === workspaceId);
  if (!workspace || !authorized(config, request, workspaceId)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
  }
  const server = createLearnMcpServer({
    viewHtml: learnViewHtml,
    readProgressFile: (file) => readTutorProgressFile(workspace.path, file),
    register: (mcp) => registerCourseTools(mcp, config, workspace),
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    enableDnsRebindingProtection: true,
    allowedHosts: [`127.0.0.1:${config.port}`, `localhost:${config.port}`],
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}

const CANVAS_PROGRAM_GUIDE = `Write a short JavaScript program (top-level await allowed, return a value) that drives the canvas through these tools only:
- await tools.canvas.read({ region? }) -> { title, revision, objects }
- await tools.canvas.apply({ ops }) with ops [{ op: "add", object }, { op: "update", id, set }, { op: "remove", id }, { op: "clear" }]
- await tools.canvas.animate({ steps: [{ at, target, effect: "appear" | "highlight" | "move" | "fade", to?, duration?, cue? }] })
- await tools.canvas.await({ kind: "answer" | "strokes" | "selection" | "any", target?, prompt?, timeoutSeconds? }) -> the student's event or null
- await tools.canvas.say({ text, speak? })
- await tools.check.numeric({ answer, expected, tolerance? }) and tools.check.equivalent({ answer, expected, variables? }) -> { right }
Objects all have id, x, y (and optional w, h, group, layer) plus by type: text {text, size?, emphasis?}; math {latex}; shape {shape: "rect"|"ellipse", label?, tone?}; arrow {x2, y2, label?}; ink {points}; view {spec: a show_graph/show_diagram/show_steps/show_quiz/show_progress spec with its kind}; web {html: a sandboxed page with no network}; input {prompt, answer: "text"|"number"|"choice"|"ink", choices?}; excerpt {path, citation, text}; app {appId: a course app from app_save, running live}.
The program has no files, network or processes. Pose a problem, await the student, check, respond and loop in one program instead of many calls. Never give away graded answers in tutor mode.`;

function registerCourseTools(mcp: McpServer, config: ServerConfig, workspace: WorkspaceInfo): void {
  const sceneArg = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).default("main").describe("Canvas id; each topic or session can have its own. Defaults to main.");
  mcp.registerTool("open_studio", {
    title: "Open the course studio",
    description: "Get the link to the student's studio for this course: the living textbook (with highlight-to-explain), the learning map, practice activities, the shared canvas and the voice tutor. Give the link to the student when they want to read the book, work on the canvas or talk through the course hands-free.",
    inputSchema: { book: z.string().max(130).optional().describe("A chapter file under textbook/ to open, such as 03-limits.html."), canvas: z.string().max(64).optional().describe("A canvas id to open."), voice: z.boolean().optional().describe("Open the voice tutor, for a phone or when the student is on the move."), media: z.string().max(64).optional().describe("A saved lesson id to open in the Media tab."), map: z.boolean().optional().describe("Open the learning map."), practice: z.string().max(80).optional().describe("An activity id to open in the Practice tab, or \"all\" for the list."), app: z.string().max(48).optional().describe("A course app id to open.") },
    annotations: { readOnlyHint: true },
  }, async (args) => ({ content: [{ type: "text", text: studioUrl(config, workspace.id, args) }] }));

  mcp.registerTool("canvas_read", {
    title: "Read the canvas",
    description: "Read a canvas as structured objects with coordinates, including the student's ink, answers and selections.",
    inputSchema: { scene: sceneArg },
    annotations: { readOnlyHint: true },
  }, async (args) => ({ content: [{ type: "text", text: JSON.stringify(describeScene(await readScene(workspace.path, assertSceneId(args.scene)))) }] }));

  mcp.registerTool("canvas_layout", {
    title: "Lay out the canvas",
    description: "Move, resize and arrange what is on a canvas by intent, without working out coordinates. Refer to objects by id or by name. Use it when the student says things like 'put the attention map next to the paper and make it bigger' or 'line these up'. Ops: {op:'place', id, beside, side: right|left|below|above, align?: start|center}; {op:'resize', id, scale? | w?, h?}; {op:'move', id, x, y}; {op:'arrange', ids, as: row|column|grid, x?, y?, columns?}; {op:'front', id}; {op:'rename', id, name}. Applies as one undo step and returns the new outline.",
    inputSchema: { scene: sceneArg, ops: z.array(z.record(z.string(), z.unknown())).min(1).max(60), say: z.string().max(200).optional().describe("A short note the studio shows, such as 'Moved the attention map beside §3.1'.") },
  }, async (args) => {
    const scene = await readScene(workspace.path, assertSceneId(args.scene));
    const layout = layoutToOps(scene, args.ops);
    if (layout.errors.length) return { isError: true, content: [{ type: "text", text: layout.errors.join("\n") }] };
    const applied = applyCanvasOps(scene, layout.ops);
    if (applied.errors.length) return { isError: true, content: [{ type: "text", text: applied.errors.join("\n") }] };
    const next = args.say ? { ...applied.scene, caption: { id: `layout-${applied.scene.revision}`, text: args.say, speak: false } } : applied.scene;
    await writeScene(workspace.path, next);
    return { content: [{ type: "text", text: sceneOutline(next) }] };
  });

  mcp.registerTool("course_graph", {
    title: "Read the course graph",
    description: "The course as one graph: sources (the only truth), concepts that cite them, artifacts made from them (chapters, apps, media, decks, canvases, rendered files) and the student's signals (mistakes, preferences). With no query, returns counts and which concepts are not yet grounded in a source. With a query (a concept id, a node id or words from a title), returns that node and everything one step away. Read small parts as you need them instead of loading the whole course.",
    inputSchema: { query: z.string().trim().max(200).optional() },
    annotations: { readOnlyHint: true },
  }, async (args) => {
    await syncOntology(workspace.path);
    if (!args.query) return { content: [{ type: "text", text: JSON.stringify(await ontologySummary(workspace.path)) }] };
    const found = await neighbourhood(workspace.path, args.query);
    return { content: [{ type: "text", text: found ? JSON.stringify(found) : `Nothing in the course graph matches ${JSON.stringify(args.query)}.` }] };
  });

  mcp.registerTool("course_rules", {
    title: "The student's rules",
    description: "Standing instructions the student set for this course, such as 'keep a running textbook as we go' or 'ELI5 before equations'. List them, add one when the student asks for something to always happen, or remove one they no longer want. Follow every rule in every turn.",
    inputSchema: { add: z.string().trim().min(3).max(400).optional(), remove: z.string().max(40).optional().describe("A rule id from the list.") },
  }, async (args) => {
    if (args.add) await addRule(workspace.path, args.add);
    if (args.remove) await removeRule(workspace.path, args.remove);
    return { content: [{ type: "text", text: JSON.stringify(await listRules(workspace.path)) }] };
  });

  mcp.registerTool("course_pack_export", {
    title: "Export a course pack",
    description: "Package this course's textbook, guides, skills, instructor profile, flashcard decks (with fresh schedules) and media lessons into exports/<course>.openlearn.zip, to share with a classmate or move to another computer. Personal progress, activity and tokens are never included. Include materials or notes only when the student asks and has the right to share them.",
    inputSchema: { materials: z.boolean().default(false), notes: z.boolean().default(false) },
  }, async (args) => {
    const pack = await exportCoursePack(workspace.path, args);
    await mkdir(join(workspace.path, "exports"), { recursive: true });
    await writeFile(join(workspace.path, "exports", pack.fileName), pack.bytes);
    return { content: [{ type: "text", text: JSON.stringify({ path: `exports/${pack.fileName}`, files: pack.files, bytes: pack.bytes.byteLength }, null, 2) }] };
  });

  mcp.registerTool("course_pack_import", {
    title: "Import a course pack",
    description: "Add a course pack (.openlearn.zip) from inside this course folder: new files are added, identical ones skipped, the student's own skills and instructor profile are kept, other clashes are saved side by side as .imported copies, and flashcards merge into decks without duplicates.",
    inputSchema: { path: z.string().min(1).max(500).describe("The pack's path inside the course, such as exports/cs-61b.openlearn.zip.") },
  }, async (args) => {
    const course = await realpath(workspace.path);
    const file = await realpath(join(course, args.path)).catch(() => null);
    const inside = file ? relative(course, file) : "..";
    if (!file || inside.startsWith("..") || isAbsolute(inside)) return { isError: true, content: [{ type: "text", text: "The pack must be a file inside this course folder." }] };
    return { content: [{ type: "text", text: JSON.stringify(await importCoursePack(course, new Uint8Array(await readFile(file))), null, 2) }] };
  });

  mcp.registerTool("sources_status", {
    title: "Course sources",
    description: "List the sources linked to this course (synced Drive, OneDrive or iCloud folders, a Canvas course, OneNote) and when each last synced. Linking is done by the student in the studio's Sources tab.",
    annotations: { readOnlyHint: true },
  }, async () => ({ content: [{ type: "text", text: `${sourcesSummary(await readSources(sourcesPath(config, workspace.id)))}\nSources tab: ${studioUrl(config, workspace.id, { sources: true })}` }] }));

  mcp.registerTool("sources_sync", {
    title: "Sync course sources",
    description: "Pull new and changed files from every linked source into materials/ (linked folders into materials/linked/<label>/, Canvas into materials/canvas/ with assignment due dates added as deadlines, OneNote pages into materials/onenote/) and re-index the materials. Call it at the start of a study session or when the student says something new was posted.",
  }, async () => {
    const synced = await syncSources({ config, workspace, fetch: externalFetch });
    return { content: [{ type: "text", text: JSON.stringify(synced, null, 2) }] };
  });

  mcp.registerTool("media_save", {
    title: "Save a narrated lesson",
    description: `Save an explainer, a slide deck with a talk track, or a two-voice audio overview, which the student plays in the studio's Media tab with spoken narration and captions, and can pause to ask questions. Each scene places canvas objects (text, math, shape, arrow, view with a graph, diagram or steps spec, excerpt) on a ${MEDIA_FRAME.width}x${MEDIA_FRAME.height} frame, and its lines are spoken in order; a line's show list makes objects appear as it starts and its highlight list points at them. Keep one idea per scene and lines short, say math in words in the narration, and cite the materials each scene draws on. Returns the studio link.`,
    inputSchema: { media: mediaInputSchema },
  }, async (args) => {
    const result = await saveMedia(workspace.path, args.media);
    if (!result.ok) return { isError: true, content: [{ type: "text", text: `Fix these and save again:\n${result.problems.join("\n")}` }] };
    return { content: [{ type: "text", text: JSON.stringify({ id: result.media.id, scenes: result.media.scenes.length, studio: studioUrl(config, workspace.id, { media: result.media.id }) }, null, 2) }] };
  });

  mcp.registerTool("app_save", {
    title: "Save a course app",
    description: `Build an interactive app from this course's material: a simulator, a drill, a sorter, an explorable diagram, a lab notebook. It appears as an icon in the studio's switcher and can open beside the book page. Write one self-contained HTML page with inline scripts and styles and no network. Use the studio's theme variables (--paper, --card, --ink, --muted, --rule, --board, --chalk, --hl, --tile-a, --tile-b, --font-ui, --font-read) so it matches the room. The page talks to the studio only through window.openlearn:
- openlearn.context -> { chapter, selection, concept } and openlearn.onContext(fn) when the student reads or selects something else
- await openlearn.load() -> the value this app saved last time, or null; await openlearn.save(value) keeps a JSON value (results, answers, progress) that you can read back with app_state
- openlearn.openChapter(file) opens a chapter in the book
- await openlearn.runPython(code) runs Python in the browser (Pyodide; numpy, pandas, matplotlib and other pure-Python or Pyodide packages load from their imports) and returns { stdout, stderr, result, error, images }, where images are base64 PNGs of any matplotlib figures. Use it for notebook-style cells and exercises; it needs no permission. Each app has its own interpreter, and variables persist between calls.
- await openlearn.exec(command, { stdin, timeoutSeconds }) runs a program on the student's computer, such as ["python3", "train.py"] or ["g++", "main.cpp"], in work/<app id>/, and returns { exitCode, stdout, stderr, timedOut }. The student approves each distinct command once, so prefer runPython and use exec only for what needs their own toolchain, kernel, GPU or files.
- openlearn.voice.commands([{ id, phrases }]) declares what the student can say to drive the app, such as { id: "next", phrases: ["next", "next step"] } or { id: "freq", phrases: ["set the frequency to {value}", "frequency {value}"] }; slots arrive in args, with spoken numbers as numbers. openlearn.voice.on(({ command, args, heard }) => ...) receives each matched command at once, with no tutor round trip; anything else the student says goes to the tutor. Give every visible control a command, and phrase them the way a person would say them.
- openlearn.voice.describe(text) tells the tutor in a sentence what the app shows now (the step, the values, the result); call it whenever that changes.
- Mark elements the tutor may point at with data-ol-target="name"; openlearn.point(name, label) rings one with a label, for example to show where a result appeared.
- openlearn.say(text) speaks a short line aloud, for drills and feedback.
Saving with an existing id replaces that app. Cite the materials it draws on inside the page.`,
    inputSchema: { app: appInputSchema },
  }, async (args) => {
    const app = await saveApp(workspace.path, args.app);
    return { content: [{ type: "text", text: JSON.stringify({ id: app.id, studio: studioUrl(config, workspace.id, { app: app.id }) }, null, 2) }] };
  });

  mcp.registerTool("voice_act", {
    title: "Act on the app in view",
    description: "While the student talks to you with an app on screen, run its spoken commands or point at its data-ol-target elements as you speak, for example [{ command: \"freq\", args: { value: 5 } }, { point: \"peak\", label: \"resonance\" }]. The acts run in order when your spoken reply starts.",
    inputSchema: { app: z.string().max(48), acts: z.array(voiceActSchema).min(1).max(12) },
  }, async (args) => {
    if (!(await readApp(workspace.path, args.app))) return { isError: true, content: [{ type: "text", text: "That app does not exist." }] };
    return { content: [{ type: "text", text: `Queued ${queueVoiceActs(workspace.path, args.app, args.acts)} acts.` }] };
  });

  mcp.registerTool("app_state", {
    title: "Read a course app's saved state",
    description: "Read what a course app saved through openlearn.save: the student's answers, results or progress, so the next turn can build on them instead of asking again.",
    inputSchema: { id: z.string().max(48) },
    annotations: { readOnlyHint: true },
  }, async (args) => ({ content: [{ type: "text", text: JSON.stringify(await readAppState(workspace.path, args.id)) }] }));

  mcp.registerTool("canvas_run", {
    title: "Run a canvas program",
    description: `Teach on the shared canvas the student sees in the studio. ${CANVAS_PROGRAM_GUIDE}`,
    inputSchema: { scene: sceneArg, title: z.string().max(160).optional().describe("Title for a new canvas."), code: z.string().min(1).max(60_000) },
  }, async (args, extra) => {
    const sceneId = assertSceneId(args.scene);
    if (args.title) await writeScene(workspace.path, { ...(await readScene(workspace.path, sceneId)), title: args.title });
    const result = await runCanvasProgram({
      readScene: () => readScene(workspace.path, sceneId),
      writeScene: (scene) => writeScene(workspace.path, scene),
      waitForEvent: (filter) => waitForStudentEvent(workspace.path, sceneId, filter, extra.signal),
    }, args.code);
    return {
      isError: !result.ok,
      content: [{ type: "text", text: JSON.stringify({ ...result, studio: studioUrl(config, workspace.id, { canvas: sceneId }) }, null, 2) }],
    };
  });
}
