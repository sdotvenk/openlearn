import { z } from "zod"

/**
 * Spoken commands that a course app registers with openlearn.voice.commands.
 * A phrase is plain words with optional {slot} placeholders, for example
 * "set the frequency to {value}". Matching runs in the studio as soon as a
 * phrase is heard, so a command reaches the app without a tutor round trip.
 */
export const voiceCommandSchema = z.object({
  id: z.string().trim().min(1).max(48),
  phrases: z.array(z.string().trim().min(1).max(80)).min(1).max(12),
})

export const voiceCommandsSchema = z.array(voiceCommandSchema).max(40)

export type VoiceCommand = z.infer<typeof voiceCommandSchema>
export type VoiceArgs = Record<string, string | number>
export type VoiceMatch = { command: string; args: VoiceArgs; phrase: string }

/** Acts the tutor asks the studio to perform on the app in view while it speaks. */
export const voiceActSchema = z.union([
  z.object({ command: z.string().min(1).max(48), args: z.record(z.string(), z.union([z.string().max(200), z.number()])).optional() }),
  z.object({ point: z.string().min(1).max(64), label: z.string().max(80).optional() }),
])

export type VoiceAct = z.infer<typeof voiceActSchema>

const ONES: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 }
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
const FRACTIONS: Record<string, number> = { half: 0.5, quarter: 0.25 }

/** Lowercases, drops punctuation and turns spoken numbers ("twenty five", "two point five", "minus three") into digits. */
export function normalizeSpeech(text: string): string {
  const words = text.toLowerCase().replace(/[’']/g, "").replace(/(\d),(\d)/g, "$1$2").replace(/[^a-z0-9.\-\s]/g, " ").replace(/(?<!\d)\.|\.(?!\d)/g, " ").replace(/(?<=[a-z0-9])-|-(?!\d)/g, " ").split(/\s+/).filter(Boolean)
  const out: string[] = []
  let index = 0
  const isNumberWord = (word: string | undefined) => word !== undefined && (word in ONES || word in TENS || word === "hundred" || /^-?\d+(\.\d+)?$/.test(word))
  while (index < words.length) {
    const word = words[index] ?? ""
    const negative = (word === "minus" || word === "negative") && isNumberWord(words[index + 1])
    let at = negative ? index + 1 : index
    let value: number | null = null
    let total = 0
    let current = 0
    let any = false
    while (at < words.length) {
      const next = words[at] ?? ""
      if (/^-?\d+(\.\d+)?$/.test(next) && !any) { current = Number(next); any = true; at += 1; break }
      if (next in ONES) { current += ONES[next] ?? 0; any = true; at += 1; continue }
      if (next in TENS) { current += TENS[next] ?? 0; any = true; at += 1; continue }
      if (next === "hundred" && any) { current *= 100; at += 1; continue }
      if (next === "thousand" && any) { total += current * 1000; current = 0; at += 1; continue }
      if (next === "and" && any && ((words[at + 1] ?? "") in ONES || (words[at + 1] ?? "") in TENS)) { at += 1; continue }
      break
    }
    if (any) {
      value = total + current
      if ((words[at] === "point" || words[at] === "dot") && isNumberWord(words[at + 1])) {
        at += 1
        let digits = ""
        while (at < words.length) {
          const next = words[at] ?? ""
          if (next in ONES && (ONES[next] ?? 10) < 10) { digits += String(ONES[next]); at += 1 } else if (/^\d+$/.test(next)) { digits += next; at += 1 } else break
        }
        if (digits) value = Number(`${value}.${digits}`)
      } else if (words[at] === "and" && words[at + 1] === "a" && (words[at + 2] ?? "") in FRACTIONS) {
        value += FRACTIONS[words[at + 2] ?? ""] ?? 0
        at += 3
      }
      out.push(String(negative ? -value : value))
      index = at
      continue
    }
    out.push(word)
    index += 1
  }
  return out.join(" ")
}

const FILLER = "(?:(?:ok|okay|now|so|and|then|please|can you|could you|lets|let us|go ahead and|i want to|i want you to|try|hey)\\s+)*"
const TRAILING = "(?:\\s+(?:please|now|again|for me|thanks|thank you))*"

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function phrasePattern(phrase: string): { pattern: RegExp; slots: string[] } {
  const slots: string[] = []
  const tokens = phrase.replace(/(\{[a-zA-Z_][a-zA-Z0-9_]*\})/g, " $1 ").split(/\s+/).filter(Boolean).flatMap((piece) => {
    const slot = /^\{([a-zA-Z_][a-zA-Z0-9_]*)\}$/.exec(piece)
    if (slot?.[1]) { slots.push(slot[1]); return ["(.+?)"] }
    return normalizeSpeech(piece).split(" ").filter(Boolean).map(escape)
  })
  const body = tokens.join("\\s+")
  return { pattern: new RegExp(`^${FILLER}(?:the\\s+)?${body}${TRAILING}$`), slots }
}

function slotValue(raw: string): string | number {
  const value = raw.trim().replace(/^(?:to|at|is|equals|the)\s+/, "")
  return /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value
}

/** Finds the command a heard utterance names, or null so the utterance goes to the tutor. */
export function matchVoiceCommand(heard: string, commands: readonly VoiceCommand[]): VoiceMatch | null {
  const said = normalizeSpeech(heard)
  if (!said) return null
  let best: (VoiceMatch & { score: number }) | null = null
  for (const command of commands) {
    for (const phrase of command.phrases) {
      const { pattern, slots } = phrasePattern(phrase)
      const found = pattern.exec(said)
      if (!found) continue
      const args: VoiceArgs = {}
      slots.forEach((slot, at) => { args[slot] = slotValue(found[at + 1] ?? "") })
      const score = phrase.replace(/\{[^}]+\}/g, "").length
      if (!best || score > best.score) best = { command: command.id, args, phrase, score }
    }
  }
  if (!best) return null
  return { command: best.command, args: best.args, phrase: best.phrase }
}
