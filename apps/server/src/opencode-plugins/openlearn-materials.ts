import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { z } from "zod";
import { appendAgentInstructions, createInstructionSection } from "./agent-instruction-compose.js";
import { COURSE_MANIFEST_FILENAME, courseKindSchema, readCourseManifest, setUpCourseWorkspace, type CourseManifest } from "../openlearn/course.js";
import { indexMaterials, loadIndex, readUnit, searchIndex } from "../openlearn/materials.js";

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

export function courseInstructions(manifest: CourseManifest): string {
  const name = [manifest.code, manifest.title].filter(Boolean).join(" ");
  const mode = manifest.learningMode === "tutor"
    ? `Learning mode is "tutor" (the default): for graded work (homework, problem sets, projects, take-home exams) explain concepts, ask guiding questions, give hints and check the student's work, but never write the answers, solutions, code or prose they would submit. Notes, study guides, practice questions and the textbook are always fine. The student can change learningMode to "assistant" in ${COURSE_MANIFEST_FILENAME} if their course allows it.`
    : `Learning mode is "assistant": you may do graded work when asked, but still explain the key idea and cite the course material.`;
  return `## OpenLearn course: ${name}
- This workspace is a course${manifest.instructor ? ` taught by ${manifest.instructor}` : ""}. Course files: materials/ (what the student brings), textbook/ (the living e-textbook), notes/, guides/, slides/, exams/, work/ (the student's own work), and .openlearn/ (the index, the instructor profile and tutor progress).
- Ground course answers in the materials: call materials_search before answering a question about course content, read the best passages with materials_read, and cite every claim taken from them as a Markdown link to the citation, for example [Lecture 7, slide 12](materials/lectures/L07.pptx#slide=12). Say plainly when something is not in the materials.
- After new files appear in materials/, call materials_index before searching.
- ${mode}
- Three roles, as skills: professor (teaches the course material and builds the e-textbook, in the real instructor's style), ta (any course-related work, especially homework and projects, with explanations and hints), tutor (focused, repetition-driven drilling of specific skills, built on socratic-tutor). All three read .openlearn/instructor-profile.md; the instructor-profile skill keeps it current from lectures, homework and exams.`;
}

const setupArgsSchema = z.object({
  title: z.string().optional().describe("Course title, for example Data Structures. Defaults to the folder name."),
  code: z.string().optional().describe("Course code, for example CS 61B."),
  term: z.string().optional().describe("Term, for example Fall 2026."),
  instructor: z.string().optional().describe("The instructor's name, as the student gives it."),
  kind: courseKindSchema.optional().describe("What the course is mostly made of. Defaults to mixed."),
});

const indexArgsSchema = z.object({
  folder: z.string().optional().describe("Workspace-relative folder to index. Defaults to materials."),
});

const searchArgsSchema = z.object({
  query: z.string().min(1).describe("What to look for, in plain words or key terms, for example 'amortized analysis of dynamic arrays'."),
  limit: z.number().int().min(1).max(25).optional().describe("Maximum passages to return, 1-25. Defaults to 8."),
  pathPrefix: z.string().optional().describe("Only search files under this workspace-relative prefix, for example materials/lectures/."),
});

const readArgsSchema = z.object({
  path: z.string().min(1).describe("Workspace-relative path of an indexed material, as returned by materials_search."),
  locator: z.string().optional().describe("One unit to read: page=N for PDFs, slide=N for slides, section=N for documents and Markdown, part=N for text. Omit to read the whole file."),
});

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
            next: "Ask the student to add lecture slides, readings, assignments and exams under materials/, then call materials_index. Skills load on the next message.",
          }, null, 2);
        },
      },
      materials_index: {
        description: "Index the course materials (PDF, PowerPoint .pptx, Word .docx, Markdown and text under materials/) so they can be searched and cited. Only new or changed files are re-read. Call after the student adds or changes materials.",
        args: indexArgsSchema.shape,
        async execute(rawArgs: unknown, context?: unknown) {
          const args = indexArgsSchema.parse(rawArgs);
          const root = await workspaceRoot(factoryContext, context);
          const folder = workspaceRelative(root, args.folder ?? "materials");
          const { summary } = await indexMaterials(root, folder);
          return bounded(JSON.stringify({ ok: summary.failed.length === 0, folder, ...summary }, null, 2));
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
