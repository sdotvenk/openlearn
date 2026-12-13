import { readFile, realpath, stat } from "node:fs/promises"
import { isAbsolute, join, relative, resolve, sep } from "node:path"

export const TUTOR_PROGRESS_DIR = join(".openlearn", "tutor")
const MAX_PROGRESS_BYTES = 256 * 1024

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel)
}

export async function readTutorProgressFile(courseRoot: string, file: string): Promise<unknown> {
  const tutorDir = resolve(courseRoot, TUTOR_PROGRESS_DIR)
  const target = resolve(courseRoot, file.trim())
  if (!target.endsWith(".json") || !inside(tutorDir, target)) {
    throw new Error(`Only tutor progress files under ${TUTOR_PROGRESS_DIR.split(sep).join("/")}/ can be shown.`)
  }
  const [realDir, realTarget] = await Promise.all([realpath(tutorDir), realpath(target)])
  if (!inside(realDir, realTarget)) throw new Error("That progress file links outside the course.")
  const info = await stat(realTarget)
  if (info.size > MAX_PROGRESS_BYTES) throw new Error("That progress file is too large to show.")
  return JSON.parse(await readFile(realTarget, "utf8"))
}
