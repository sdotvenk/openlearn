import { z } from "zod"
import { runtimeUrl } from "./api.js"

const replySchema = z.object({ id: z.string(), ok: z.boolean(), value: z.unknown().optional(), error: z.string().optional() })
export const pythonResultSchema = z.object({ stdout: z.string(), stderr: z.string(), result: z.string().nullable(), error: z.string().nullable(), images: z.array(z.string()) })
export type PythonResult = z.infer<typeof pythonResultSchema>

export function createPython() {
  let worker: Worker | null = null
  const waiting = new Map<string, { resolve: (value: PythonResult) => void; reject: (error: Error) => void }>()
  const start = (): Worker => {
    if (worker) return worker
    const made = new Worker(runtimeUrl("python-worker.js"))
    made.onmessage = (event: MessageEvent) => {
      const reply = replySchema.safeParse(event.data)
      if (!reply.success) return
      const entry = waiting.get(reply.data.id)
      if (!entry) return
      waiting.delete(reply.data.id)
      const value = pythonResultSchema.safeParse(reply.data.value)
      if (reply.data.ok && value.success) entry.resolve(value.data)
      else entry.reject(new Error(reply.data.error ?? "Python stopped."))
    }
    made.onerror = (event: ErrorEvent) => {
      const error = new Error(event.message || "The Python runtime could not start.")
      waiting.forEach((entry) => entry.reject(error))
      waiting.clear()
      made.terminate()
      worker = null
    }
    worker = made
    return made
  }
  const run = (code: string, timeoutSeconds = 120): Promise<PythonResult> => new Promise((resolve, reject) => {
    const id = Math.random().toString(36).slice(2)
    const timer = window.setTimeout(() => {
      if (!waiting.delete(id)) return
      worker?.terminate()
      worker = null
      waiting.forEach((entry) => entry.reject(new Error("Python was restarted.")))
      waiting.clear()
      reject(new Error(`Stopped after ${timeoutSeconds} seconds.`))
    }, timeoutSeconds * 1000)
    waiting.set(id, { resolve: (value) => { window.clearTimeout(timer); resolve(value) }, reject: (error) => { window.clearTimeout(timer); reject(error) } })
    start().postMessage({ id, code })
  })
  const stop = () => { worker?.terminate(); worker = null; waiting.forEach((entry) => entry.reject(new Error("Python was stopped."))); waiting.clear() }
  return { run, stop }
}
