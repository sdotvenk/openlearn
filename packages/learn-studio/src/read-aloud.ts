import { useEffect, useRef, useState } from "react"
import { z } from "zod"

export const readSectionsSchema = z.array(z.object({ olId: z.string(), title: z.string(), parts: z.array(z.string()) })).max(400)
export type ReadSection = z.infer<typeof readSectionsSchema>[number]
type Spot = { step: number; part: number }

export const canReadAloud = () => "speechSynthesis" in window

export function useReadAloud(mark: (index: number) => void) {
  const [sections, setSections] = useState<ReadSection[] | null>(null)
  const [spot, setSpot] = useState<Spot>({ step: 0, part: 0 })
  const [playing, setPlaying] = useState(false)
  const [within, setWithin] = useState(0)
  const markRef = useRef(mark)
  markRef.current = mark

  useEffect(() => {
    if (!playing || !sections) return
    const section = sections[spot.step]
    const text = section?.parts[spot.part]
    if (!section || text === undefined) { setPlaying(false); return }
    const offset = sections.slice(0, spot.step).reduce((sum, entry) => sum + entry.parts.length, 0) + spot.part
    markRef.current(offset)
    let live = true
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.onboundary = (event) => { if (live) setWithin(Math.min(1, event.charIndex / Math.max(1, text.length))) }
    utterance.onend = () => {
      if (!live) return
      setWithin(0)
      if (spot.part + 1 < section.parts.length) setSpot({ step: spot.step, part: spot.part + 1 })
      else if (spot.step + 1 < sections.length) setSpot({ step: spot.step + 1, part: 0 })
      else { setSpot({ step: spot.step, part: section.parts.length }); setPlaying(false); markRef.current(-1) }
    }
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
    return () => { live = false; window.speechSynthesis.cancel() }
  }, [playing, sections, spot])

  useEffect(() => () => { if (canReadAloud()) window.speechSynthesis.cancel() }, [])

  const parts = sections?.[spot.step]?.parts.length ?? 1
  return {
    sections,
    step: spot.step,
    fill: Math.min(1, (spot.part + within) / parts),
    playing,
    load: (next: ReadSection[]) => { setSections(next); setSpot({ step: 0, part: 0 }); setWithin(0); setPlaying(next.length > 0) },
    toggle: () => {
      if (!sections) return
      const done = spot.step >= sections.length - 1 && spot.part >= (sections[spot.step]?.parts.length ?? 0)
      if (done) { setSpot({ step: 0, part: 0 }); setPlaying(true); return }
      setPlaying(!playing)
    },
    seek: (step: number) => { setSpot({ step, part: 0 }); setWithin(0) },
    close: () => { setPlaying(false); setSections(null); markRef.current(-1) },
  }
}
