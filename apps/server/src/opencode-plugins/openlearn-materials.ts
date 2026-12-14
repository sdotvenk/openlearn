import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { z } from "zod";
import { appendAgentInstructions, createInstructionSection } from "./agent-instruction-compose.js";
import { COURSE_MANIFEST_FILENAME, INDEXED_FOLDERS, courseKindSchema, courseOriginSchema, readCourseManifest, setUpCourseWorkspace, type CourseManifest } from "../openlearn/course.js";
import { indexMaterials, loadIndex, outlineOf, readUnit, saveTranscript, searchIndex } from "../openlearn/materials.js";
import { conceptStatusSchema, learningMapObjectSchema, mapSummary, mapView, saveLearningMap, setConceptStatus } from "../openlearn/learning-map.js";
import { recordActivity } from "../openlearn/preferences.js";
import { addCards, cardInputSchema, flashcardSummary, listDecks } from "../openlearn/flashcards.js";
import {
  activityInputSchema,
  applyLearnerChange,
  completeHandoff,
  courseStateSummary,
  handoffInputSchema,
  learnerChangeSchema,
  readCourseState,
  saveHandoff,
  updateLearnerModel,
} from "../openlearn/course-state.js";

const MAX_TOOL_TEXT_CHARS = 40_000;

type RuntimeContext = {
  directory?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeOpenCodeContext(value: unknown): RuntimeContext {
  const nested = isRecord(value) && isRecord(value.context) ? value.context : value;
  const directory = isRecord(nested) && typeof nested.directory === "string" && nested.directory.trim() ? nested.directory : undefined;
  return directory ? { directory } : {};
}

async function workspaceRoot(factoryContext: RuntimeContext, toolContext: unknown): Promise<string> {
  const directory = normalizeOpenCodeContext(toolContext).directory ?? factoryContext.directory;
  if (!directory) throw new Error("The workspace directory is unavailable, so course materials cannot be found.");
  return realpath(resolve(directory));
}

function workspaceRelative(root: string, input: string): string {
  const trimmed = input.trim().replace(/^\.\//, "");
  if (!trimmed || trimmed.includes("\0")) throw new Error("A workspace-relative path is required.");
  const absolute = resolve(root, trimmed);
  const rel = relative(root, absolute);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`Path ${JSON.stringify(trimmed)} is outside the course workspace.`);
  return rel.split("\\").join("/");
}

function bounded(text: string): string {
  if (text.length <= MAX_TOOL_TEXT_CHARS) return text;
  return `${text.slice(0, MAX_TOOL_TEXT_CHARS)}\n… output truncated at ${MAX_TOOL_TEXT_CHARS} characters; read one page, slide or section at a time.`;
}

const SELF_STUDY_RULES = `- This is a self-study course: the learner runs it, from a book or other material they brought (usually under materials/books/), toward their own goal and at their own pace. There is no instructor; where the class skills mention the instructor profile, use .openlearn/subject-profile.md and the source's own notation instead.
- The learning map (.openlearn/map.json, read it with map_read) is the course's spine: units and concepts with prerequisites and citations into the source. If there is no map yet, or no subject profile, follow the self-study-setup skill before teaching.
- Never choose a format for the learner because of the subject. How the companion book looks (which book blocks, how much prose, what each chapter contains) is agreed with the learner through the book-design skill and saved in .openlearn/book-design.md; until a design is accepted, ask before writing a chapter. The same goes for activities and assessments: ask what the learner wants to prove and how, then draft, and keep only what they accept.
- Write for the learner's level as recorded in .openlearn/learner.json and the subject profile, and teach a missing prerequisite (a bridge concept on the map) before the concept that needs it.`;

export function courseInstructions(manifest: CourseManifest): string {
  const name = [manifest.code, manifest.title].filter(Boolean).join(" ");
  if (manifest.origin === "self") return `${classInstructions(manifest, name).replace(/^## OpenLearn course: .*$/m, `## OpenLearn self-study course: ${name}${manifest.goal ? `\n- The learner's goal: ${manifest.goal}` : ""}`)}\n${SELF_STUDY_RULES}`;
  return classInstructions(manifest, name);
}

function classInstructions(manifest: CourseManifest, name: string): string {
  const mode = manifest.learningMode === "tutor"
    ? `Learning mode is "tutor" (the default): for graded work (homework, problem sets, projects, take-home exams) explain concepts, ask guiding questions, give hints and check the student's work, but never write the answers, solutions, code or prose they would submit. Notes, study guides, practice questions and the textbook are always fine. The student can change learningMode to "assistant" in ${COURSE_MANIFEST_FILENAME} if their course allows it.`
    : `Learning mode is "assistant": you may do graded work when asked, but still explain the key idea and cite the course material.`;
  return `## OpenLearn course: ${name}
- This workspace is a course${manifest.instructor ? ` taught by ${manifest.instructor}` : ""}. Course files: materials/ (what the student brings), textbook/ (the living e-textbook), notes/, guides/, slides/, exams/, work/ (the student's own work), and .openlearn/ (the index, the instructor profile and tutor progress).
- Ground course answers in the materials: call materials_search before answering a question about course content, read the best passages with materials_read, and cite every claim taken from them as a Markdown link to the citation, for example [Lecture 7, slide 12](materials/lectures/L07.pptx#slide=12). Say plainly when something is not in the materials.
- After new files appear in materials/, or after you write notes or textbook chapters, call materials_index so they become searchable. Search hits say whether they come from course material or the student's study notes; cite course material first.
- Students bring messy inputs: slides, typed notes, photos of handwritten pages or whiteboards, readings. Use the lecture-notes skill to turn everything for a lecture or topic into one coherent set of notes.
- ${mode}
- Show, don't only tell: when a graph, diagram or worked step-through would make an explanation clearer, call the openlearn view tools (show_graph with sliders for parameters, show_diagram, show_steps), and keep the written explanation short beside it. After tutor progress changes, call show_progress with the skill map. For practice and retrieval checks, call show_quiz; when the student sends quiz results, update their tutor progress from them. If those tools are missing, describe the picture in words.
- The studio: the student's living textbook (textbook/*.html, written with the textbook skill) and a shared canvas live in the studio; call open_studio for the link. On the canvas, teach with canvas_run: one short program that places objects, animates them, speaks, waits for the student's answer or ink, checks it, and responds, instead of many separate calls. Read what the student did with canvas_read. When the student pins a passage or selects objects and asks about them, it shows up there as an event; pick it up with canvas_read or a canvas program that awaits a selection.
- One course state, many surfaces: the student may reach this course from the desktop, the web, a phone or by voice. At the start of a session, and before choosing how to teach, call course_state: it gives the current shape (standard, desk, voice, glance, companion or wind-down), deadlines, concepts below target, recurring mistakes, preferences and anything saved for later. Fit the shape: voice means speak and describe pictures, then save them with handoff_save for a screen; glance means one quick question; companion means stay quiet and brief beside a live lecture; wind-down means short pieces, worked examples and a suggestion to stop. Offer saved items when they fit. Change shape only between activities, never mid-thought, and say so in a few words. When the student asks to learn differently ("just talk me through it", "show me instead"), do it now and record it with learner_update. After each lesson, quiz, tutoring run or notes session, call activity_record with what happened and how it went. Some preferences are learned from what the student kept, dismissed and scored, and the state may name their best study time: follow them, suggest that time when planning study before a deadline, and if the student disagrees, drop the preference with learner_update forget.
- Three roles, as skills: professor (teaches the course material and builds the e-textbook, in the real instructor's style), ta (any course-related work, especially homework and projects, with explanations and hints), tutor (focused, repetition-driven drilling of specific skills, built on socratic-tutor). All three read .openlearn/instructor-profile.md; the instructor-profile skill keeps it current from lectures, homework and exams.`;
}

const flashcardsAddSchema = z.object({
  deck: z.string().trim().min(1).max(160).describe("The deck title, such as Lecture 3: Limits."),
  cards: z.array(cardInputSchema).min(1).max(100),
});

const setupArgsSchema = z.object({
  title: z.string().optional().describe("Course title, for example Data Structures. Defaults to the folder name."),
  code: z.string().optional().describe("Course code, for example CS 61B."),
  term: z.string().optional().describe("Term, for example Fall 2026."),
  instructor: z.string().optional().describe("The instructor's name, as the student gives it."),
  kind: courseKindSchema.optional().describe("What the course is mostly made of. Defaults to mixed."),
  origin: courseOriginSchema.optional().describe("class for a course someone else runs (the default); self when the learner is teaching themselves from a book or other material."),
  goal: z.string().max(600).optional().describe("For self-study: what the learner wants to be able to do at the end, in their words."),
});

const outlineArgsSchema = z.object({
  path: z.string().min(1).describe("Workspace-relative path of an indexed material, such as materials/books/intro.epub."),
});

const mapSaveArgsSchema = z.object({
  map: learningMapObjectSchema.describe("The whole learning map. Replaces the current one, so read it first with map_read and keep the learner's edits and statuses."),
});

const mapStatusArgsSchema = z.object({
  changes: z.array(z.object({ id: z.string().min(1), status: conceptStatusSchema })).min(1).max(200),
});

const indexArgsSchema = z.object({
  folder: z.string().optional().describe("One workspace-relative folder to index. Defaults to materials/, notes/ and textbook/."),
});

const searchArgsSchema = z.object({
  query: z.string().min(1).describe("What to look for, in plain words or key terms, for example 'amortized analysis of dynamic arrays'."),
  limit: z.number().int().min(1).max(25).optional().describe("Maximum passages to return, 1-25. Defaults to 8."),
  pathPrefix: z.string().optional().describe("Only search files under this workspace-relative prefix, for example materials/lectures/."),
});

const transcribeArgsSchema = z.object({
  path: z.string().min(1).describe("Workspace-relative path of the photo under materials/, as listed in materials_index's needsTranscription."),
  text: z.string().min(1).describe("Everything in the photo as Markdown: all writing in reading order, equations in LaTeX, tables as Markdown tables, and a short description of each diagram or drawing. Use ## headings for separate parts of the page. Mark words you cannot read as [illegible]."),
});

const PHOTO_STEPS = "For each photo in needsTranscription: open the file named in its open field with the read tool to see it (HEIC photos are converted to a JPEG copy for this), transcribe it faithfully (do not correct or add content), then call materials_transcribe with its path (not the converted copy) and the Markdown, then call materials_index again. If your model cannot see images, tell the student which photos could not be read.";

const readArgsSchema = z.object({
  path: z.string().min(1).describe("Workspace-relative path of an indexed material, as returned by materials_search."),
  locator: z.string().optional().describe("One unit to read: page=N for PDFs, slide=N for slides, section=N for documents, HTML and Markdown, chapter=N (a whole chapter) or chapter=N&section=M for EPUBs, part=N for text. Omit to read the whole file."),
});

const stateArgsSchema = z.object({});
const handoffDoneArgsSchema = z.object({ id: z.string().min(1).describe("The saved item's id from course_state.") });

export const OpenLearnMaterials = async (factoryInput?: unknown) => {
  const factoryContext = normalizeOpenCodeContext(factoryInput);
  return {
    "experimental.chat.system.transform": async (_input: unknown, output: { system: string[] }) => {
      if (!factoryContext.directory) return;
      const manifest = await readCourseManifest(factoryContext.directory).catch(() => null);
      if (manifest) appendAgentInstructions(output.system, createInstructionSection("openlearn-course", courseInstructions(manifest)));
    },
    tool: {
      course_setup: {
        description: "Turn the current workspace into an OpenLearn course: creates the course folders (materials/, textbook/, notes/, guides/, slides/, exams/, work/), a course.json manifest, and the professor, TA, tutor, instructor-profile, lecture-notes and study-guide skills. Never overwrites existing files. Use when the student asks to set up a course or this folder as a class.",
        args: setupArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const args = setupArgsSchema.parse(rawArgs);
          const root = await workspaceRoot(factoryContext, context);
          const { manifest, created } = await setUpCourseWorkspace(root, args);
          return JSON.stringify({
            ok: true,
            course: manifest,
            created,
            next: manifest.origin === "self"
              ? "Ask the learner to put their book or material under materials/books/ (PDF, EPUB, Word, Markdown, HTML or photos), then call materials_index and follow the self-study-setup skill. Skills load on the next message."
              : "Ask the student to add lecture slides, readings, assignments and exams under materials/, then call materials_index. Skills load on the next message.",
          }, null, 2);
        },
      },
      materials_index: {
        description: "Index the course materials (PDF, EPUB, PowerPoint .pptx, Word .docx, HTML, Markdown, text, and photos such as handwritten notes or whiteboards under materials/) so they can be searched and cited. Only new or changed files are re-read. Photos are listed in needsTranscription until you transcribe them with materials_transcribe. Call after the student adds or changes materials.",
        args: indexArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const args = indexArgsSchema.parse(rawArgs);
          const root = await workspaceRoot(factoryContext, context);
          const folders = args.folder ? [workspaceRelative(root, args.folder)] : INDEXED_FOLDERS;
          const results = [];
          for (const folder of folders) {
            const { summary } = await indexMaterials(root, folder);
            results.push({ folder, ...summary });
          }
          const needsTranscription = results.flatMap((result) => result.needsTranscription);
          return bounded(JSON.stringify({
            ok: results.every((result) => result.failed.length === 0),
            folders: results,
            ...(needsTranscription.length ? { needsTranscription, next: PHOTO_STEPS } : {}),
          }, null, 2));
        },
      },
      materials_transcribe: {
        description: "Save your transcription of a photo in the course materials (handwritten notes, a whiteboard, a textbook page) so it becomes searchable and citable. Look at the photo with the read tool first. Saved under .openlearn/transcripts/; the photo itself is never changed.",
        args: transcribeArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const args = transcribeArgsSchema.parse(rawArgs);
          const root = await workspaceRoot(factoryContext, context);
          const saved = await saveTranscript(root, workspaceRelative(root, args.path), args.text);
          return JSON.stringify({ ok: true, ...saved, next: "Call materials_index to add it to the index." }, null, 2);
        },
      },
      materials_search: {
        description: "Search the indexed course materials and return the best passages, each with a citation such as materials/lectures/L07.pdf#page=12 to link in your reply. Use before answering any question about course content.",
        args: searchArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const args = searchArgsSchema.parse(rawArgs);
          const root = await workspaceRoot(factoryContext, context);
          const index = await loadIndex(root);
          if (Object.keys(index.files).length === 0) {
            return JSON.stringify({ ok: false, hits: [], note: "No materials are indexed yet. Call materials_index, or ask the student to add files under materials/." }, null, 2);
          }
          const hits = searchIndex(index, args.query, { limit: args.limit, pathPrefix: args.pathPrefix ? workspaceRelative(root, args.pathPrefix) : undefined });
          return bounded(JSON.stringify({
            ok: true,
            query: args.query,
            hits,
            ...(hits.length === 0 ? { note: "Nothing matched. Try other key terms, or say the topic is not in the course materials." } : {}),
          }, null, 2));
        },
      },
      course_state: {
        description: "Read the shared course state: the shape the interface should take right now (from the student's device and context), deadlines, concepts below target, recurring mistakes, learning preferences, items saved for later, and recent activity across every device.",
        args: stateArgsSchema.shape,
        async execute(_rawArgs: unknown, context?: unknown) {
          const root = await workspaceRoot(factoryContext, context);
          return bounded([courseStateSummary(await readCourseState(root)), mapSummary(await mapView(root).catch(() => null)), flashcardSummary(await listDecks(root))].filter(Boolean).join("\n"));
        },
      },
      flashcards_add: {
        description: "Add spaced-repetition flashcards to a deck in .openlearn/flashcards/ (created if new). Cards with a front already in the deck are skipped. The student reviews them in the studio's Study tab.",
        args: flashcardsAddSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const root = await workspaceRoot(factoryContext, context);
          const input = flashcardsAddSchema.parse(rawArgs);
          return JSON.stringify(await addCards(root, input.deck, input.cards), null, 2);
        },
      },
      activity_record: {
        description: "Record what just happened in this course (a lesson, tutoring run, quiz, exam, reading, board work, notes or review) so every device and later session can pick up from it. Include concepts, files produced and the outcome.",
        args: activityInputSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const root = await workspaceRoot(factoryContext, context);
          const event = await recordActivity(root, activityInputSchema.parse(rawArgs));
          return JSON.stringify({ ok: true, id: event.id, at: event.at }, null, 2);
        },
      },
      learner_update: {
        description: "Update the student's learner model (.openlearn/learner.json, which they can read and correct): a learning preference they asked for, a mistake they made (repeats are counted), a deadline or exam date, their preferred pace, whether they kept or dismissed something you made, or a preference to forget.",
        args: learnerChangeSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const root = await workspaceRoot(factoryContext, context);
          const change = learnerChangeSchema.parse(rawArgs);
          const model = await updateLearnerModel(root, (current, now) => applyLearnerChange(current, change, now));
          return JSON.stringify({ ok: true, learner: model }, null, 2);
        },
      },
      handoff_save: {
        description: "Save something for a better device later, such as a graph you could only describe by voice, or a board problem that needs a pen. It is offered the next time the student is on a device that fits.",
        args: handoffInputSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const root = await workspaceRoot(factoryContext, context);
          const handoff = await saveHandoff(root, handoffInputSchema.parse(rawArgs));
          return JSON.stringify({ ok: true, handoff }, null, 2);
        },
      },
      handoff_done: {
        description: "Mark an item saved for later as done, after showing it to the student.",
        args: handoffDoneArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const root = await workspaceRoot(factoryContext, context);
          const done = await completeHandoff(root, handoffDoneArgsSchema.parse(rawArgs).id);
          return JSON.stringify(done ? { ok: true, handoff: done } : { ok: false, note: "No saved item has that id." }, null, 2);
        },
      },
      materials_outline: {
        description: "List the chapters, sections, pages or slides of one indexed material, in order, with their locators and sizes but without the text: the table of contents to plan a learning map or a reading order from.",
        args: outlineArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const args = outlineArgsSchema.parse(rawArgs);
          const root = await workspaceRoot(factoryContext, context);
          return bounded(JSON.stringify(outlineOf(await loadIndex(root), workspaceRelative(root, args.path)), null, 2));
        },
      },
      map_read: {
        description: "Read the course's learning map (.openlearn/map.json): units, concepts with prerequisites, citations into the source, what mastery means for each, the learner's status, tutor levels where known, and which concepts are ready next.",
        args: stateArgsSchema.shape,
        async execute(_rawArgs: unknown, context?: unknown) {
          const root = await workspaceRoot(factoryContext, context);
          const view = await mapView(root);
          return bounded(view ? JSON.stringify(view, null, 2) : JSON.stringify({ ok: false, note: "No learning map yet. Draft one with the learner (self-study-setup skill) and save it with map_save." }, null, 2));
        },
      },
      map_save: {
        description: "Save the whole learning map after the learner has seen and agreed to it. Checks that ids are unique, that every prerequisite exists and that prerequisites do not loop. The learner can also edit the map in the studio's Map tab.",
        args: mapSaveArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const root = await workspaceRoot(factoryContext, context);
          const map = await saveLearningMap(root, mapSaveArgsSchema.parse(rawArgs).map);
          return JSON.stringify({ ok: true, units: map.units.length, concepts: map.units.reduce((sum, unit) => sum + unit.concepts.length, 0), updatedAt: map.updatedAt }, null, 2);
        },
      },
      map_status: {
        description: "Set concepts on the learning map to todo, learning, done or skip, for example after the learner shows mastery or asks to skip something they know.",
        args: mapStatusArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const root = await workspaceRoot(factoryContext, context);
          const map = await setConceptStatus(root, mapStatusArgsSchema.parse(rawArgs).changes);
          return JSON.stringify({ ok: true, updatedAt: map.updatedAt }, null, 2);
        },
      },
      materials_read: {
        description: "Read an indexed course material in full, or one page, slide or section of it, with the citation for each unit.",
        args: readArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const args = readArgsSchema.parse(rawArgs);
          const root = await workspaceRoot(factoryContext, context);
          const index = await loadIndex(root);
          const { path, units } = readUnit(index, workspaceRelative(root, args.path), args.locator?.trim() || undefined);
          return bounded([`path: ${path}`, ...units.map((unit) => `\n## ${unit.label}\ncitation: ${unit.citation}\n\n${unit.text}`)].join("\n"));
        },
      },
    },
  };
};
