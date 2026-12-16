import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { COURSE_SKILLS } from "./course-skills.js";

export const COURSE_PRESET = "course";
export const COURSE_MANIFEST_FILENAME = "course.json";
export const MATERIALS_DIR = "materials";
export const OPENLEARN_DIR = ".openlearn";
export const INDEXED_FOLDERS = ["materials", "notes", "textbook"];

export const COURSE_FOLDERS = [
  "materials/lectures",
  "materials/readings",
  "materials/textbook",
  "materials/books",
  "materials/assignments",
  "materials/my-notes",
  "materials/exams",
  "materials/gradescope",
  "textbook",
  "notes",
  "guides",
  "slides",
  "exams",
  "work",
  "activities",
  ".openlearn/tutor",
];

export const courseKindSchema = z.enum(["textbook-and-problem-sets", "coding", "writing", "lecture-and-exams", "mixed"]);
export const learningModeSchema = z.enum(["tutor", "assistant"]);
export const courseOriginSchema = z.enum(["class", "self"]).describe("class: someone else runs it (syllabus, instructor, deadlines). self: the learner runs it from a book or other material, with their own goal and pace.");

export const courseManifestSchema = z.object({
  version: z.literal(1),
  title: z.string().min(1),
  code: z.string().optional(),
  term: z.string().optional(),
  instructor: z.string().optional(),
  kind: courseKindSchema.default("mixed"),
  origin: courseOriginSchema.default("class"),
  goal: z.string().max(600).optional(),
  learningMode: learningModeSchema.default("tutor"),
  components: z.array(z.string()).default([]),
});

export const tutorProgressSchema = z.object({
  topic: z.string().min(1),
  target: z.number().int().min(1).max(5).default(4),
  subskills: z.array(z.object({
    name: z.string().min(1),
    level: z.number().int().min(0).max(5),
    checks: z.number().int().min(0).default(0),
    lastReviewed: z.string().optional(),
    notes: z.string().optional(),
  })),
  misconceptions: z.array(z.string()).default([]),
  covered: z.array(z.string()).default([]),
  citations: z.array(z.string()).default([]),
  updatedAt: z.string(),
});

export type TutorProgress = z.infer<typeof tutorProgressSchema>;

export type CourseManifest = z.infer<typeof courseManifestSchema>;
export type CourseKind = z.infer<typeof courseKindSchema>;
export type LearningMode = z.infer<typeof learningModeSchema>;
export type CourseOrigin = z.infer<typeof courseOriginSchema>;

export type CourseSetupOptions = {
  title?: string;
  code?: string;
  term?: string;
  instructor?: string;
  kind?: CourseKind;
  origin?: CourseOrigin;
  goal?: string;
};

export type CourseSetupResult = {
  manifest: CourseManifest;
  created: string[];
};

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const code = Object.getOwnPropertyDescriptor(error, "code")?.value;
  return typeof code === "string" ? code : undefined;
}

async function writeIfAbsent(path: string, content: string): Promise<boolean> {
  try {
    await writeFile(path, content, { encoding: "utf8", flag: "wx" });
    return true;
  } catch (error) {
    if (errorCode(error) === "EEXIST") return false;
    throw error;
  }
}

export function starterCourseManifest(workspaceRoot: string, options: CourseSetupOptions = {}): CourseManifest {
  return courseManifestSchema.parse({
    version: 1,
    title: options.title?.trim() || basename(workspaceRoot) || "Course",
    ...(options.code ? { code: options.code } : {}),
    ...(options.term ? { term: options.term } : {}),
    ...(options.instructor ? { instructor: options.instructor } : {}),
    kind: options.kind ?? "mixed",
    origin: options.origin ?? "class",
    ...(options.goal?.trim() ? { goal: options.goal.trim() } : {}),
    learningMode: "tutor",
    components: [],
  });
}

export function isCourseWorkspace(workspaceRoot: string): boolean {
  return workspaceRoot.trim() !== "" && existsSync(join(workspaceRoot, COURSE_MANIFEST_FILENAME));
}

export async function readCourseManifest(workspaceRoot: string): Promise<CourseManifest | null> {
  let text: string;
  try {
    text = await readFile(join(workspaceRoot, COURSE_MANIFEST_FILENAME), "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return null;
    throw error;
  }
  const parsed = courseManifestSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new Error(`${COURSE_MANIFEST_FILENAME} is not a valid course manifest: ${parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"} ${issue.message}`).join("; ")}`);
  }
  return parsed.data;
}

export async function setUpCourseWorkspace(workspaceRoot: string, options: CourseSetupOptions = {}): Promise<CourseSetupResult> {
  const created: string[] = [];
  for (const folder of COURSE_FOLDERS) {
    const made = await mkdir(join(workspaceRoot, folder), { recursive: true });
    if (made) created.push(`${folder}/`);
  }
  const existing = await readCourseManifest(workspaceRoot);
  const manifest = existing ?? starterCourseManifest(workspaceRoot, options);
  if (!existing && await writeIfAbsent(join(workspaceRoot, COURSE_MANIFEST_FILENAME), `${JSON.stringify(manifest, null, 2)}\n`)) {
    created.push(COURSE_MANIFEST_FILENAME);
  }
  created.push(...await installCourseSkills(workspaceRoot));
  return { manifest, created };
}

const INSTALLED_SKILLS_FILE = join(OPENLEARN_DIR, "skills-installed.json");

export async function installCourseSkills(workspaceRoot: string): Promise<string[]> {
  const record = join(workspaceRoot, INSTALLED_SKILLS_FILE);
  const text = await readFile(record, "utf8").catch(() => "[]");
  let raw: unknown = [];
  try {
    raw = JSON.parse(text);
  } catch {
    raw = [];
  }
  const parsed = z.array(z.string()).safeParse(raw);
  const before = parsed.success ? parsed.data : [];
  const installed = new Set(before);
  const created: string[] = [];
  for (const skill of COURSE_SKILLS) {
    if (installed.has(skill.name)) continue;
    const folder = join(".opencode", "skills", skill.name);
    await mkdir(join(workspaceRoot, folder), { recursive: true });
    for (const [name, content] of Object.entries(skill.files)) {
      await mkdir(dirname(join(workspaceRoot, folder, name)), { recursive: true });
      if (await writeIfAbsent(join(workspaceRoot, folder, name), content)) created.push(`${folder}/${name}`);
    }
    installed.add(skill.name);
  }
  if (created.length || installed.size !== before.length) {
    await mkdir(join(workspaceRoot, OPENLEARN_DIR), { recursive: true });
    await writeFile(record, `${JSON.stringify([...installed].sort(), null, 2)}\n`);
  }
  return created;
}
