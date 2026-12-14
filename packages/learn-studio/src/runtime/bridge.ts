const SOURCE = "openlearn-book"

export function post(message: Record<string, unknown>) {
  window.parent.postMessage({ source: SOURCE, ...message }, "*")
}

type Reply = { ok: boolean; value?: unknown; error?: string }
const waiting = new Map<string, (reply: Reply) => void>()
let counter = 0

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return
  const data: unknown = event.data
  if (!data || typeof data !== "object" || !("type" in data) || data.type !== "reply" || !("requestId" in data)) return
  const resolve = waiting.get(String(data.requestId))
  if (!resolve) return
  waiting.delete(String(data.requestId))
  resolve({ ok: "ok" in data && data.ok === true, value: "value" in data ? data.value : undefined, error: "error" in data && typeof data.error === "string" ? data.error : undefined })
})

export function request(type: string, payload: Record<string, unknown>): Promise<unknown> {
  counter += 1
  const requestId = `b${counter}-${Date.now().toString(36)}`
  return new Promise((resolve, reject) => {
    waiting.set(requestId, (reply) => (reply.ok ? resolve(reply.value) : reject(new Error(reply.error ?? "That did not work."))))
    post({ type, requestId, ...payload })
  })
}

const assets = new Map<string, Promise<string>>()

export function assetUrl(path: string): Promise<string> {
  if (path.startsWith("data:")) return Promise.resolve(path)
  let pending = assets.get(path)
  if (!pending) {
    pending = request("asset", { path }).then((value) => {
      if (typeof value !== "string") throw new Error("The studio sent no file.")
      return value
    })
    pending.catch(() => assets.delete(path))
    assets.set(path, pending)
  }
  return pending
}

export function speak(text: string, options: { lang?: string; rate?: number; voice?: number } = {}): Promise<string | undefined> {
  return request("speak", { text, ...options }).then((value) => (value && typeof value === "object" && "note" in value && typeof value.note === "string" ? value.note : undefined))
}

export function stopSpeaking() {
  post({ type: "speak-stop" })
}
