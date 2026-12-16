import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";

/**
 * Free tools on the learner's machine that the agent can drive from code to
 * make media without paid services: video with ffmpeg, Manim or Blender,
 * speech with Piper or eSpeak, documents with Pandoc or Typst.
 */
export type LocalTool = { id: string; label: string; makes: string; commands: string[] };

export const LOCAL_TOOLS: LocalTool[] = [
  { id: "ffmpeg", label: "ffmpeg", makes: "video and audio: cut, join, encode, add narration", commands: ["ffmpeg"] },
  { id: "manim", label: "Manim", makes: "animated math and diagram videos from Python", commands: ["manim", "manimgl"] },
  { id: "blender", label: "Blender", makes: "3D scenes and renders from Python (blender -b -P script.py)", commands: ["blender"] },
  { id: "piper", label: "Piper", makes: "natural offline speech for narration and podcasts", commands: ["piper"] },
  { id: "espeak", label: "eSpeak NG", makes: "basic offline speech", commands: ["espeak-ng", "espeak"] },
  { id: "python", label: "Python", makes: "plots, simulations and scripts for the other tools", commands: ["python3", "python"] },
  { id: "pandoc", label: "Pandoc", makes: "documents, slides and e-books", commands: ["pandoc"] },
  { id: "typst", label: "Typst", makes: "typeset PDFs", commands: ["typst"] },
  { id: "imagemagick", label: "ImageMagick", makes: "images and frame sequences", commands: ["magick", "convert"] },
];

export type ToolchainReport = { available: { id: string; label: string; makes: string; command: string }[]; missing: string[]; checkedAt: string };

const CACHE_MS = 10 * 60_000;
let cached: { at: number; path: string; report: ToolchainReport } | null = null;

async function onPath(command: string, path: string): Promise<boolean> {
  const suffixes = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const folder of path.split(delimiter).filter(Boolean)) {
    for (const suffix of suffixes) {
      try {
        await access(join(folder, `${command}${suffix}`), constants.X_OK);
        return true;
      } catch {
        continue;
      }
    }
  }
  return false;
}

export async function detectToolchain(path = process.env.PATH ?? "", now = Date.now()): Promise<ToolchainReport> {
  if (cached && cached.path === path && now - cached.at < CACHE_MS) return cached.report;
  const available: ToolchainReport["available"] = [];
  const missing: string[] = [];
  for (const tool of LOCAL_TOOLS) {
    let found: string | undefined;
    for (const command of tool.commands) if (!found && (await onPath(command, path))) found = command;
    if (found) available.push({ id: tool.id, label: tool.label, makes: tool.makes, command: found });
    else missing.push(tool.label);
  }
  const report = { available, missing, checkedAt: new Date(now).toISOString() };
  cached = { at: now, path, report };
  return report;
}

export function toolchainPrompt(report: ToolchainReport): string {
  const lines = [
    "Media you make is code you run, never a paid service the student did not set up. Write the script, run it with the tools below, and save the result under artifacts/ (artifacts/video, artifacts/audio, artifacts/images, artifacts/docs). The studio shows everything in artifacts/ as something made for the student.",
    report.available.length ? `On this computer: ${report.available.map((tool) => `${tool.command} (${tool.makes})`).join("; ")}.` : "No media tools were found on this computer; make media in the browser instead (media_save lessons, canvas animations, apps).",
    report.missing.length ? `Not installed: ${report.missing.join(", ")}. Mention a missing tool only when it would clearly help, and ask before installing anything.` : "",
    "Long renders run in the background; tell the student it is rendering and where it will appear.",
  ];
  return lines.filter(Boolean).join("\n");
}
