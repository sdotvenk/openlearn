import { useEffect, useState } from "react"
import { z } from "zod"

export const WIDTHS = ["narrow", "wide", "full"] as const
export const SPACINGS = ["compact", "comfortable", "airy"] as const
const readingSchema = z.object({ size: z.number().min(14).max(28), width: z.enum(WIDTHS), spacing: z.enum(SPACINGS) })
export type Reading = z.infer<typeof readingSchema>
export const DEFAULT_READING: Reading = { size: 19, width: "narrow", spacing: "comfortable" }

const MAX: Record<Reading["width"], string> = { narrow: "42rem", wide: "60rem", full: "none" }
const LINE: Record<Reading["spacing"], number> = { compact: 1.45, comfortable: 1.7, airy: 1.95 }
const GAP: Record<Reading["spacing"], string> = { compact: "0.55em", comfortable: "1em", airy: "1.35em" }

export function readingCss(reading: Reading): string {
  return `body { font-size: ${reading.size}px; line-height: ${LINE[reading.spacing]}; max-width: ${MAX[reading.width]}; ${reading.width === "full" ? "padding-left: 56px; padding-right: 56px;" : ""} }
p, li { margin-block: ${GAP[reading.spacing]}; }`
}

export function useReading(course: string): [Reading, (next: Reading) => void] {
  const key = `openlearn.reading.${course}`
  const [reading, setReading] = useState<Reading>(() => {
    try {
      const parsed = readingSchema.safeParse(JSON.parse(localStorage.getItem(key) ?? "null"))
      return parsed.success ? parsed.data : DEFAULT_READING
    } catch {
      return DEFAULT_READING
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(reading))
    } catch {
      return
    }
  }, [key, JSON.stringify(reading)])
  return [reading, setReading]
}
