import { z } from "zod"

const handoffSchema = z.object({ id: z.string(), title: z.string(), note: z.string(), needs: z.string(), from: z.string(), createdAt: z.string() })

export const learnerSchema = z.object({ preferences: z.array(z.object({ statement: z.string(), source: z.string() })), bestTime: z.string().optional() }).passthrough()

const shapeSchema = z.object({ shape: z.string(), why: z.array(z.string()), primitives: z.object({ show: z.string(), await: z.string(), say: z.string() }), pieces: z.string(), announce: z.string().optional() }).passthrough()

export const contextResultSchema = z.object({ shape: shapeSchema, handoffs: z.array(handoffSchema) }).passthrough()

export type Shape = z.infer<typeof shapeSchema>
export type Handoff = z.infer<typeof handoffSchema>

export const studioStateSchema = z.object({
  course: z.object({ title: z.string(), code: z.string().optional(), origin: z.enum(["class", "self"]).optional() }).passthrough().nullable(),
  state: z.object({ learner: learnerSchema, handoffs: z.array(handoffSchema), upcoming: z.array(z.object({ title: z.string(), date: z.string(), kind: z.string() }).passthrough()) }).passthrough(),
  chapters: z.array(z.object({ file: z.string(), title: z.string() })),
  scenes: z.array(z.object({ id: z.string(), title: z.string(), revision: z.number() }).passthrough()),
})

export type Chapter = { file: string; title: string }
export type SceneSummary = { id: string; title: string; revision: number }

function readHash(): URLSearchParams {
  return new URLSearchParams(window.location.hash.replace(/^#/, ""))
}

export const launch = readHash()
const token = launch.get("t") ?? ""
const base = window.location.pathname.replace(/\/$/, "")

type ApiInit = { method?: string; body?: unknown; signal?: AbortSignal }

export async function api(path: string, init: ApiInit = {}): Promise<unknown> {
  const response = await fetch(`${base}/api${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  })
  const text = await response.text()
  const data: unknown = text ? JSON.parse(text) : null
  if (!response.ok) {
    const message = data && typeof data === "object" && "message" in data && typeof data.message === "string" ? data.message : `Request failed (${response.status})`
    throw new StudioApiError(message, response.status, data)
  }
  return data
}

export class StudioApiError extends Error {
  constructor(message: string, readonly status: number, readonly data: unknown) {
    super(message)
  }
}

export async function apiUploadFile(path: string, file: File): Promise<unknown> {
  const response = await fetch(`${base}/api${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent(file.name) }, body: file })
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new StudioApiError(data && typeof data === "object" && "message" in data && typeof data.message === "string" ? data.message : `Upload failed (${response.status})`, response.status, data)
  return data
}

export type StudioState = z.infer<typeof studioStateSchema>

export async function apiDownload(path: string): Promise<{ blob: Blob; fileName: string }> {
  const response = await fetch(`${base}/api${path}`, { headers: { authorization: `Bearer ${token}` } })
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null)
    throw new Error(data && typeof data === "object" && "message" in data && typeof data.message === "string" ? data.message : `Download failed (${response.status})`)
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "download"
  return { blob: await response.blob(), fileName: name }
}

export async function apiUpload<T>(schema: z.ZodType<T>, path: string, file: Blob): Promise<T> {
  const response = await fetch(`${base}/api${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/zip" }, body: file })
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data && typeof data === "object" && "message" in data && typeof data.message === "string" ? data.message : `Upload failed (${response.status})`)
  return schema.parse(data)
}

export async function apiParsed<T>(schema: z.ZodType<T>, path: string, init: ApiInit = {}): Promise<T> {
  return schema.parse(await api(path, init))
}

export const htmlResultSchema = z.object({ html: z.string() })

export async function apiAssetDataUrl(path: string): Promise<string> {
  const response = await fetch(`${base}/api/asset?${new URLSearchParams({ path }).toString()}`, { headers: { authorization: `Bearer ${token}` } })
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null)
    throw new Error(data && typeof data === "object" && "message" in data && typeof data.message === "string" ? data.message : `Could not load ${path} (${response.status})`)
  }
  const blob = await response.blob()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error(`Could not read ${path}.`)))
    reader.onerror = () => reject(new Error(`Could not read ${path}.`))
    reader.readAsDataURL(blob)
  })
}

export function runtimeUrl(file: string): string {
  return `${base.replace(/\/studio\/[^/]+$/, "")}/runtime/${file}`
}
