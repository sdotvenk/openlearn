import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { OPENLEARN_DIR } from "./course.js";

export const MAX_PINS = 24;
const pinKey = z.string().regex(/^(section:[a-z]{2,16}|app:[a-z0-9][a-z0-9-]{0,47}|artifact:(media|deck|file|canvas):[^\0]{1,300})$/);
export const pinsSchema = z.object({ pins: z.array(pinKey).max(MAX_PINS) });

const pinsPath = (root: string) => join(root, OPENLEARN_DIR, "pins.json");

export async function readPins(root: string): Promise<string[]> {
  try {
    const parsed = pinsSchema.safeParse(JSON.parse(await readFile(pinsPath(root), "utf8")));
    return parsed.success ? parsed.data.pins : [];
  } catch {
    return [];
  }
}

export async function writePins(root: string, raw: unknown): Promise<string[]> {
  const pins = [...new Set(pinsSchema.parse(raw).pins)];
  const path = pinsPath(root);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}`;
  await writeFile(temporary, `${JSON.stringify({ pins }, null, 2)}\n`);
  await rename(temporary, path);
  return pins;
}
