const SOURCE = "openlearn-book"

export const inApp = () => "openlearn" in window

export function post(message: Record<string, unknown>) {
  if (inApp()) return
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

function send(message: Record<string, unknown>): Promise<unknown> {
  counter += 1
  const requestId = `b${counter}-${Date.now().toString(36)}`
  return new Promise((resolve, reject) => {
    waiting.set(requestId, (reply) => (reply.ok ? resolve(reply.value) : reject(new Error(reply.error ?? "That did not work."))))
    if (inApp()) window.parent.postMessage({ source: "openlearn-app", requestId, ...message }, "*")
    else post({ requestId, ...message })
  })
}

export function request(type: string, payload: Record<string, unknown>): Promise<unknown> {
  if (!inApp()) return send({ type, ...payload })
  if (type === "asset") return send({ type: "course", op: "asset", args: { path: payload.path } })
  if (type === "cards-add") return send({ type: "course", op: "addCards", args: { deck: payload.deck, cards: payload.cards } })
  if (type === "speak") {
    window.parent.postMessage({ source: "openlearn-app", type: "say", text: String(payload.text ?? "").slice(0, 600) }, "*")
    return Promise.resolve(undefined)
  }
  return Promise.reject(new Error("This is not available inside an app."))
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
