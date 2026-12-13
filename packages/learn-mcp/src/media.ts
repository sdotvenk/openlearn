import { z } from "zod"
import { canvasObjectSchema } from "./canvas.js"

export const MEDIA_FRAME = { width: 1600, height: 900 }
export const MAX_MEDIA_SCENES = 60

const objectId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Ids use letters, digits, - and _, up to 64 characters.")

export const mediaLineSchema = z.object({
  speaker: z.enum(["A", "B"]).default("A").describe("Who speaks this line. Explainers and slides use A only; audio overviews alternate A and B."),
  text: z.string().trim().min(1).max(800).describe("What is said, as plain speech: no Markdown or LaTeX, math said in words."),
  show: z.array(objectId).max(20).default([]).describe("Objects that appear as this line starts. Objects never listed in any show are visible from the start of the scene."),
  highlight: z.array(objectId).max(20).default([]).describe("Objects highlighted while this line is spoken."),
})

export const mediaSceneSchema = z.object({
  id: objectId,
  title: z.string().max(160).default(""),
  objects: z.array(canvasObjectSchema).max(80).default([]).describe(`Canvas objects placed on a ${MEDIA_FRAME.width}x${MEDIA_FRAME.height} frame.`),
  lines: z.array(mediaLineSchema).min(1).max(40),
  cite: z.array(z.string().max(300)).max(12).default([]),
})

export const mediaInputSchema = z.object({
  id: objectId.optional().describe("Reuse an id to replace an earlier version."),
  title: z.string().trim().min(1).max(160),
  kind: z.enum(["explainer", "slides", "audio"]).describe("explainer: animated scenes with narration; slides: a deck whose narration is the talk track; audio: a two-voice conversation with a title card per scene."),
  voices: z.object({ A: z.string().max(60).default("Narrator"), B: z.string().max(60).default("Guest") }).default({ A: "Narrator", B: "Guest" }).describe("Names shown in captions for speakers A and B."),
  scenes: z.array(mediaSceneSchema).min(1).max(MAX_MEDIA_SCENES),
})

export const mediaSchema = mediaInputSchema.extend({ id: objectId, version: z.literal(1).default(1), createdAt: z.string(), updatedAt: z.string() })

export type MediaInput = z.input<typeof mediaInputSchema>
export type Media = z.infer<typeof mediaSchema>
export type MediaScene = z.infer<typeof mediaSceneSchema>

export function mediaProblems(media: z.infer<typeof mediaInputSchema>): string[] {
  const problems: string[] = []
  const sceneIds = new Set<string>()
  media.scenes.forEach((scene, index) => {
    const where = `scenes[${index}] (${scene.id})`
    if (sceneIds.has(scene.id)) problems.push(`${where}: the scene id is used twice.`)
    sceneIds.add(scene.id)
    const ids = new Set<string>()
    for (const object of scene.objects) {
      if (ids.has(object.id)) problems.push(`${where}: object id ${object.id} is used twice.`)
      ids.add(object.id)
      const right = object.x + (object.w ?? 0)
      const bottom = object.y + (object.h ?? 0)
      if (object.x < 0 || object.y < 0 || right > MEDIA_FRAME.width || bottom > MEDIA_FRAME.height) problems.push(`${where}: ${object.id} sits outside the ${MEDIA_FRAME.width}x${MEDIA_FRAME.height} frame.`)
    }
    scene.lines.forEach((line, lineIndex) => {
      for (const id of [...line.show, ...line.highlight]) {
        if (!ids.has(id)) problems.push(`${where} line ${lineIndex}: no object ${id}${ids.size ? `; objects are ${[...ids].join(", ")}` : ""}.`)
      }
      if (media.kind !== "audio" && line.speaker === "B") problems.push(`${where} line ${lineIndex}: only audio overviews use speaker B.`)
    })
  })
  return problems
}

export function mediaWords(media: Pick<Media, "scenes">): number {
  return media.scenes.reduce((sum, scene) => sum + scene.lines.reduce((lines, line) => lines + line.text.split(/\s+/).length, 0), 0)
}
