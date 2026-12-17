import { useEffect, useState, type CSSProperties } from "react"
import { z } from "zod"
import uiUrl from "@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2?url"
import serifUrl from "@fontsource-variable/literata/files/literata-latin-wght-normal.woff2?url"
import serifItalicUrl from "@fontsource-variable/literata/files/literata-latin-wght-italic.woff2?url"
import headUrl from "@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2?url"
import monoUrl from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url"

export type Palette = {
  name: string
  paper: string
  card: string
  ink: string
  muted: string
  line: string
  board: string
  chalk: string
  chalkDim: string
  accent: string
  accentInk: string
  tileA: string
  tileB: string
}

const SLATE: Palette = { name: "Slate and chalk", paper: "#F7F3E8", card: "#FFFFFF", ink: "#1B2320", muted: "#5A645F", line: "#E4DECF", board: "#1F3A35", chalk: "#F5F1E6", chalkDim: "#9DB5AE", accent: "#F0A23A", accentInk: "#1B2320", tileA: "#2F5FD0", tileB: "#E8553B" }

export const PALETTES: Palette[] = [
  SLATE,
  { name: "Locker blue", paper: "#F1F5FB", card: "#FFFFFF", ink: "#14202E", muted: "#536176", line: "#D9E2EE", board: "#1C4596", chalk: "#F2F6FC", chalkDim: "#A3B8DE", accent: "#FFC53D", accentInk: "#14202E", tileA: "#0E8A6A", tileB: "#E8553B" },
  { name: "Library green", paper: "#F5F1E4", card: "#FFFFFF", ink: "#18241C", muted: "#5B665D", line: "#E1DAC7", board: "#1C5238", chalk: "#F3EFE2", chalkDim: "#9EC2AC", accent: "#FFB534", accentInk: "#18241C", tileA: "#2F5FD0", tileB: "#E8553B" },
  { name: "Cranberry hall", paper: "#FAF2EF", card: "#FFFFFF", ink: "#26181B", muted: "#6B585C", line: "#EBDCD6", board: "#7A1F35", chalk: "#FBEFEC", chalkDim: "#D6AAB4", accent: "#FFC53D", accentInk: "#26181B", tileA: "#2F5FD0", tileB: "#0E8A6A" },
  { name: "Blueprint", paper: "#EEF3F8", card: "#FFFFFF", ink: "#0F2236", muted: "#4E6378", line: "#D3DEEA", board: "#0F3D6E", chalk: "#EAF2FB", chalkDim: "#93B3D6", accent: "#FFD23F", accentInk: "#0F2236", tileA: "#0E7C86", tileB: "#E8553B" },
  { name: "Risograph", paper: "#FBF6EE", card: "#FFFFFF", ink: "#221C3A", muted: "#635C7A", line: "#ECE3D3", board: "#3B2F8F", chalk: "#FBF6EE", chalkDim: "#B3A9E6", accent: "#FF5E9C", accentInk: "#1B1B1B", tileA: "#00807F", tileB: "#D9831A" },
  { name: "Varsity", paper: "#F6F4EE", card: "#FFFFFF", ink: "#1A1D33", muted: "#5C5F75", line: "#E2DFD4", board: "#232A5C", chalk: "#F6F4EE", chalkDim: "#A5AAD3", accent: "#F2B705", accentInk: "#1A1D33", tileA: "#2F5FD0", tileB: "#E8553B" },
  { name: "Night lab", paper: "#1A1F24", card: "#20262C", ink: "#ECEEF0", muted: "#9AA4AB", line: "#2F373F", board: "#0C0F12", chalk: "#ECEEF0", chalkDim: "#6F7B84", accent: "#FFC53D", accentInk: "#12161A", tileA: "#5B8CFF", tileB: "#FF6B4A" },
]

/** Unit colors: fixed across palettes so a unit is always recognizable, day or night. */
export const UNIT_COLORS = ["#FFC53D", "#4D8BFF", "#2EBD85", "#FF6B4A", "#A57BFF", "#22C3CF", "#F25CA2", "#FF9F1C"]

export const BOARD_SWATCHES = ["#1F3A35", "#1C4596", "#1C5238", "#7A1F35", "#0F3D6E", "#3B2F8F", "#232A5C", "#2B2B2B"]
export const ACCENT_SWATCHES = ["#F0A23A", "#FFC53D", "#FF5E9C", "#2EBD85", "#22C3CF", "#FF9F1C", "#F2B705"]

const NIGHT_PAGES = {
  warm: { paper: "#1C2126", card: "#232A30", ink: "#E6E9EC", muted: "#9AA3AB", line: "#323B43", chalk: "#E6E9EC", chalkDim: "#78858F", board: "#0E1215" },
  black: { paper: "#0B0C0D", card: "#141618", ink: "#E8E8E8", muted: "#9A9A9A", line: "#26292C", chalk: "#E8E8E8", chalkDim: "#7A7F84", board: "#000000" },
  sepia: { paper: "#2A231B", card: "#322A21", ink: "#EADFCB", muted: "#B3A58C", line: "#45392C", chalk: "#EADFCB", chalkDim: "#9C8E76", board: "#15110C" },
} as const

export type NightPage = keyof typeof NIGHT_PAGES
export type Mode = "light" | "dark" | "auto"
export type Phase = "day" | "dusk" | "night"
export type FontPair = "grotesque-serif" | "sans" | "mono"
export type ThemeChoice = { palette: string; mode: Mode; nightPage: NightPage; fonts: FontPair; board?: string; accent?: string }

export const DEFAULT_CHOICE: ThemeChoice = { palette: "Slate and chalk", mode: "auto", nightPage: "warm", fonts: "grotesque-serif" }

function channels(hex: string): number[] {
  return [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16))
}

export function mix(from: string, to: string, amount: number): string {
  const a = channels(from)
  const b = channels(to)
  return `#${a.map((value, index) => Math.round(value + ((b[index] ?? value) - value) * amount).toString(16).padStart(2, "0")).join("")}`
}

/** Luminance-based pick of a readable ink for a colored background. */
export function inkOn(hex: string): string {
  const [r = 0, g = 0, b = 0] = channels(hex).map((value) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? "#1B1B1B" : "#FFFFFF"
}

export type DaySchedule = { sunset: number; sunrise: number }

/** Rough local sunset and sunrise for today, from the month, for a mid-latitude northern location. Good enough to time a gradual shift. */
export function scheduleFor(date: Date): DaySchedule {
  const day = Math.floor((date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / 86_400_000)
  const swing = Math.cos(((day - 172) / 365) * 2 * Math.PI)
  return { sunset: 18.4 + 1.6 * swing, sunrise: 6.4 - 1.0 * swing }
}

/** 0 is day, 1 is night. Eases over 45 minutes around sunset, and back after sunrise. */
export function nightAmount(date: Date, schedule = scheduleFor(date)): number {
  const hour = date.getHours() + date.getMinutes() / 60
  const span = 0.75
  const ease = (value: number) => Math.min(1, Math.max(0, value))
  if (hour >= schedule.sunset - span / 2) return ease((hour - (schedule.sunset - span / 2)) / span)
  if (hour <= schedule.sunrise + span / 2) return ease(1 - (hour - (schedule.sunrise - span / 2)) / span)
  return 0
}

export function phaseOf(amount: number): Phase {
  return amount <= 0.02 ? "day" : amount >= 0.98 ? "night" : "dusk"
}

export const PHASE_AMOUNT: Record<Phase, number> = { day: 0, dusk: 0.5, night: 1 }

export function formatHour(hour: number): string {
  const whole = Math.floor(hour)
  const minutes = Math.round((hour - whole) * 60)
  const date = new Date(2000, 0, 1, whole, minutes)
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
}

export type Colors = Palette & { units: string[] }

export function resolveColors(choice: ThemeChoice, amount: number): Colors {
  const base = PALETTES.find((entry) => entry.name === choice.palette) ?? SLATE
  const custom: Palette = { ...base, ...(choice.board ? { board: choice.board } : {}), ...(choice.accent ? { accent: choice.accent, accentInk: inkOn(choice.accent) } : {}) }
  const night = NIGHT_PAGES[choice.nightPage]
  const resolved: Palette = { ...custom }
  for (const key of ["paper", "card", "ink", "muted", "line", "chalk", "chalkDim", "board"] as const) {
    resolved[key] = mix(custom[key], night[key], key === "board" ? amount * 0.75 : amount)
  }
  if (amount > 0.6 && base.name !== "Night lab") {
    resolved.tileA = mix(custom.tileA, "#8FB0FF", amount)
    resolved.accentInk = "#14181C"
  }
  return { ...resolved, units: UNIT_COLORS }
}

const UI_STACK = "'Atkinson Hyperlegible Next', system-ui, sans-serif"
const READ_STACK = "'Literata', ui-serif, Georgia, serif"
const HEAD_STACK = "'Fraunces', 'Literata', ui-serif, Georgia, serif"

const FONT_STACKS: Record<FontPair, { ui: string; read: string; head: string }> = {
  "grotesque-serif": { ui: UI_STACK, read: READ_STACK, head: HEAD_STACK },
  sans: { ui: UI_STACK, read: UI_STACK, head: UI_STACK },
  mono: { ui: UI_STACK, read: "'JetBrains Mono', ui-monospace, monospace", head: UI_STACK },
}

export function cssVariables(colors: Colors, amount: number, fonts: FontPair): Record<string, string> {
  const dark = amount > 0.55 || colors.name === "Night lab"
  return {
    "--paper": colors.paper,
    "--card": colors.card,
    "--line": colors.line,
    "--board": colors.board,
    "--chalk": colors.chalk,
    "--chalk-dim": colors.chalkDim,
    "--chalk-rule": `color-mix(in srgb, ${colors.chalk} 16%, transparent)`,
    "--chalk-wash": `color-mix(in srgb, ${colors.chalk} 8%, transparent)`,
    "--hl": colors.accent,
    "--hl-ink": colors.accentInk,
    "--tile-a": colors.tileA,
    "--tile-b": colors.tileB,
    "--dots": mix(colors.board, colors.chalk, 0.16),
    "--shadow": dark ? "0 18px 44px rgba(0,0,0,0.5)" : "0 18px 44px rgba(0,0,0,0.22)",
    "--font-ui": FONT_STACKS[fonts].ui,
    "--font-read": FONT_STACKS[fonts].read,
    "--font-head": FONT_STACKS[fonts].head,
    "--font-mono": "'JetBrains Mono', ui-monospace, monospace",
    "--ink": colors.ink,
    "--muted": colors.muted,
    "--rule": colors.line,
    "--surface": mix(colors.paper, colors.line, 0.5),
    "--grid": `color-mix(in srgb, ${colors.ink} 8%, transparent)`,
    "--accent": colors.tileA,
    "--series-1": colors.units[1] ?? "#4D8BFF",
    "--series-2": colors.units[3] ?? "#FF6B4A",
    "--series-3": dark ? "#2EBD85" : "#1E9E6A",
    "--series-4": colors.units[4] ?? "#A57BFF",
    "--series-5": dark ? "#FFC53D" : "#B8860B",
    "--series-6": colors.units[6] ?? "#F25CA2",
    "--radius": "12px",
    "color-scheme": dark ? "dark" : "light",
    ...Object.fromEntries(colors.units.map((color, index) => [`--unit-${index + 1}`, color])),
  }
}

export const FONT_FACES = `
@font-face { font-family: 'Atkinson Hyperlegible Next'; font-style: normal; font-display: swap; font-weight: 200 800; src: url(${uiUrl}) format('woff2'); }
@font-face { font-family: 'Literata'; font-style: normal; font-display: swap; font-weight: 200 900; src: url(${serifUrl}) format('woff2'); }
@font-face { font-family: 'Literata'; font-style: italic; font-display: swap; font-weight: 200 900; src: url(${serifItalicUrl}) format('woff2'); }
@font-face { font-family: 'Fraunces'; font-style: normal; font-display: swap; font-weight: 100 900; src: url(${headUrl}) format('woff2'); }
@font-face { font-family: 'JetBrains Mono'; font-style: normal; font-display: swap; font-weight: 100 800; src: url(${monoUrl}) format('woff2'); }
`

/** The chapter page lives in a sandboxed frame. This dresses it as the paper page of the current theme. */
export function chapterThemeCss(variables: Record<string, string>): string {
  const declarations = Object.entries(variables).filter(([name]) => name.startsWith("--")).map(([name, value]) => `${name}: ${value};`).join(" ")
  return `${FONT_FACES}
:root { ${declarations} color-scheme: ${variables["color-scheme"] ?? "light"}; }
html { background: var(--paper); }
body { background: var(--paper); color: var(--ink); font-family: var(--font-read); font-size: 19px; line-height: 1.7; max-width: 42rem; padding: 40px 44px 96px; transition: background-color 900ms ease, color 900ms ease; }
h1, h2, h3, h4 { font-family: var(--font-head); font-weight: 600; letter-spacing: -0.01em; line-height: 1.15; }
h1 { font-size: 2.1em; margin: 0.2em 0 0.6em; }
h2 { font-size: 1.45em; }
::selection { background: color-mix(in srgb, var(--hl) 55%, transparent); }
a { color: var(--accent); }
.ol-block, .ol-preview { background: var(--card); border-color: var(--rule); border-radius: 16px; font-family: var(--font-ui); }
.ol-preview { border-left: 4px solid var(--hl); background: color-mix(in srgb, var(--hl) 10%, var(--card)); }
.ol-block button.primary, .ol-preview button.primary { background: var(--board); color: var(--chalk); }
[data-ol-source="kept"] { border-left-color: var(--accent); }
ol-graph, ol-steps, ol-quiz, ol-diagram, ol-progress, ol-table, ol-match, ol-cards, ol-example, ol-figure, ol-code, ol-audio, ol-dialogue { font-family: var(--font-ui); }
`
}

const STORE_ALL = "openlearn.theme.all"
const storedChoiceSchema = z.object({
  palette: z.string(),
  mode: z.enum(["light", "dark", "auto"]),
  nightPage: z.enum(["warm", "black", "sepia"]),
  fonts: z.enum(["grotesque-serif", "sans", "mono"]),
  board: z.string().optional(),
  accent: z.string().optional(),
}).partial()

export type CssVars = CSSProperties & { [name: `--${string}`]: string }

const storeFor = (course: string) => `openlearn.theme.course.${course}`

export type ThemeScope = "course" | "all"

export function loadChoice(course: string): { choice: ThemeChoice; scope: ThemeScope } {
  const read = (key: string): ThemeChoice | null => {
    try {
      const raw = window.localStorage.getItem(key)
      const parsed = raw ? storedChoiceSchema.safeParse(JSON.parse(raw)) : null
      return parsed?.success ? { ...DEFAULT_CHOICE, ...parsed.data } : null
    } catch {
      return null
    }
  }
  const own = read(storeFor(course))
  if (own) return { choice: own, scope: "course" }
  return { choice: read(STORE_ALL) ?? DEFAULT_CHOICE, scope: "all" }
}

export function saveChoice(course: string, choice: ThemeChoice, scope: ThemeScope): void {
  try {
    if (scope === "course") window.localStorage.setItem(storeFor(course), JSON.stringify(choice))
    else {
      window.localStorage.setItem(STORE_ALL, JSON.stringify(choice))
      window.localStorage.removeItem(storeFor(course))
    }
  } catch {
    return
  }
}

/** Live theme for a course: follows the clock in Auto, and can preview a phase without saving. */
export function useTheme(course: string) {
  const initial = loadChoice(course)
  const [choice, setChoice] = useState<ThemeChoice>(initial.choice)
  const [scope, setScope] = useState<ThemeScope>(initial.scope)
  const [now, setNow] = useState(() => new Date())
  const [preview, setPreview] = useState<Phase | null>(null)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    const next = loadChoice(course)
    setChoice(next.choice)
    setScope(next.scope)
  }, [course])

  const schedule = scheduleFor(now)
  const clock = nightAmount(now, schedule)
  const amount = preview ? PHASE_AMOUNT[preview] : choice.mode === "light" ? 0 : choice.mode === "dark" ? 1 : clock
  const colors = resolveColors(choice, amount)
  const variables = cssVariables(colors, amount, choice.fonts)

  useEffect(() => {
    const root = document.documentElement
    for (const [name, value] of Object.entries(variables)) {
      if (name === "color-scheme") root.style.colorScheme = value
      else root.style.setProperty(name, value)
    }
  }, [JSON.stringify(variables)])

  return {
    choice,
    scope,
    colors,
    variables,
    amount,
    phase: phaseOf(amount),
    clockPhase: phaseOf(clock),
    schedule,
    preview,
    setPreview,
    update: (next: Partial<ThemeChoice>, nextScope: ThemeScope = scope) => {
      const merged = { ...choice, ...next }
      setChoice(merged)
      setScope(nextScope)
      saveChoice(course, merged, nextScope)
    },
    reset: () => {
      setChoice(DEFAULT_CHOICE)
      saveChoice(course, DEFAULT_CHOICE, scope)
    },
  }
}

export type Theme = ReturnType<typeof useTheme>

let fontsInstalled = false
export function installFonts(): void {
  if (fontsInstalled) return
  fontsInstalled = true
  const style = document.createElement("style")
  style.textContent = FONT_FACES
  document.head.appendChild(style)
}
