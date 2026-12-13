import { apiParsed, contextResultSchema, type Handoff, type Shape } from "./api.js"

export type ContextChoices = { freeMinutes?: number; lecture: boolean; moving: boolean }

let penSeen = false
window.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "pen") penSeen = true
}, { capture: true, passive: true })

export function deviceId(): string {
  const key = "openlearn.deviceId"
  const existing = window.localStorage.getItem(key)
  if (existing) return existing
  const created = `dev-${Math.random().toString(36).slice(2, 10)}`
  window.localStorage.setItem(key, created)
  return created
}

function localTime(now = new Date()): string {
  const offset = -now.getTimezoneOffset()
  const sign = offset >= 0 ? "+" : "-"
  const pad = (value: number) => String(Math.floor(Math.abs(value))).padStart(2, "0")
  const local = new Date(now.getTime() + offset * 60_000).toISOString().slice(0, 19)
  return `${local}${sign}${pad(offset / 60)}:${pad(offset % 60)}`
}

export function senseDevice(choices: ContextChoices) {
  const touch = navigator.maxTouchPoints > 0
  const narrow = window.innerWidth < 700
  return {
    deviceId: deviceId(),
    surface: touch && narrow ? "phone" : "web",
    localTime: localTime(),
    screen: { width: window.innerWidth, height: window.innerHeight },
    inputs: {
      pen: penSeen,
      touch,
      keyboard: window.matchMedia("(pointer: fine)").matches,
      microphone: Boolean(navigator.mediaDevices),
    },
    ...(choices.freeMinutes !== undefined ? { freeMinutes: choices.freeMinutes } : {}),
    ...(choices.lecture ? { alongside: "lecture" } : {}),
    ...(choices.moving ? { motion: "moving" } : {}),
  }
}

export function reportContext(choices: ContextChoices): Promise<{ shape: Shape; handoffs: Handoff[] }> {
  return apiParsed(contextResultSchema, "/context", { body: senseDevice(choices) })
}
