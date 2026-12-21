import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";

const MAX_PICTURE_CHARS = 400_000;

export const learnerProfileSchema = z.object({
  name: z.string().trim().min(1).max(80),
  picture: z.string().startsWith("data:image/").max(MAX_PICTURE_CHARS).nullable().optional(),
});

export type LearnerProfile = z.infer<typeof learnerProfileSchema>;

export function openlearnConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.OPENLEARN_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), ".config"), "openlearn");
}

export function learnerProfilePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(openlearnConfigDir(env), "profile.json");
}

export async function readLearnerProfile(path = learnerProfilePath()): Promise<LearnerProfile | null> {
  try {
    const parsed = learnerProfileSchema.safeParse(JSON.parse(await readFile(path, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeLearnerProfile(profile: LearnerProfile, path = learnerProfilePath()): Promise<LearnerProfile> {
  const value = learnerProfileSchema.parse(profile);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
  return value;
}

export function learnerProfileInstructions(profile: LearnerProfile | null): string {
  return profile ? `The learner's name is ${profile.name}. Use it naturally when you address them.` : "";
}
