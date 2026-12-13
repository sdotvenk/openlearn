import { useEffect, useMemo, useRef, useState } from "react"
import { z } from "zod"
import { MEDIA_FRAME, mediaSchema, type Media, type MediaScene } from "@openwork/learn-mcp/media"
import { api, apiParsed } from "./api.js"
import { DEFAULT_SIZE, ObjectBody } from "./canvas.js"
import { deviceId } from "./context.js"

const mediaListSchema = z.object({ media: z.array(z.object({ id: z.string(), title: z.string(), kind: z.string(), scenes: z.number(), minutes: z.number() })) })
const answerSchema = z.object({ reply: z.string(), threadId: z.string() })
const KIND_LABELS: Record<string, string> = { explainer: "Explainer", slides: "Slides", audio: "Audio overview" }

function visibleAt(scene: MediaScene, lineIndex: number): Set<string> {
  const later = new Set(scene.lines.flatMap((line) => line.show))
  const shown = new Set(scene.objects.filter((object) => !later.has(object.id)).map((object) => object.id))
  scene.lines.slice(0, lineIndex + 1).forEach((line) => line.show.forEach((id) => shown.add(id)))
  return shown
}

function pickVoices(): { A: SpeechSynthesisVoice | null; B: SpeechSynthesisVoice | null } {
  if (!("speechSynthesis" in window)) return { A: null, B: null }
  const language = (navigator.language || "en").slice(0, 2)
  const voices = window.speechSynthesis.getVoices().filter((voice) => voice.lang.startsWith(language))
  return { A: voices[0] ?? null, B: voices.find((voice) => voice !== voices[0]) ?? null }
}

function readingMs(text: string): number {
  return Math.max(1500, (text.split(/\s+/).length / 2.7) * 1000)
}

function say(text: string, speaker: "A" | "B", sound: boolean, onDone: () => void): () => void {
  const estimate = readingMs(text)
  let timer = 0
  let stopped = false
  const finishAfter = (ms: number) => {
    timer = window.setTimeout(() => { if (!stopped) onDone() }, ms)
  }
  const voices = pickVoices()
  if (!sound || !("speechSynthesis" in window) || !voices.A) {
    finishAfter(estimate)
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }
  const utterance = new SpeechSynthesisUtterance(text)
  const voice = voices[speaker]
  if (voice) utterance.voice = voice
  if (speaker === "B" && !voices.B) utterance.pitch = 1.3
  const startedAt = Date.now()
  let ended = false
  const finish = () => {
    if (ended || stopped) return
    ended = true
    const elapsed = Date.now() - startedAt
    finishAfter(elapsed < estimate * 0.3 ? estimate - elapsed : 250)
  }
  utterance.onend = finish
  utterance.onerror = finish
  window.speechSynthesis.speak(utterance)
  return () => {
    stopped = true
    window.clearTimeout(timer)
    window.speechSynthesis.cancel()
  }
}

export function Frame({ scene, shown, highlighted, title }: { scene: MediaScene; shown: Set<string>; highlighted: Set<string>; title: string }) {
  const holder = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)
  useEffect(() => {
    const element = holder.current
    if (!element) return
    const observer = new ResizeObserver(() => setScale(element.clientWidth / MEDIA_FRAME.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const ink = scene.objects.filter((object) => object.type === "ink" || object.type === "arrow")
  return (
    <div ref={holder} className="frame-holder" style={{ height: MEDIA_FRAME.height * scale }}>
      <div className="frame" style={{ width: MEDIA_FRAME.width, height: MEDIA_FRAME.height, transform: `scale(${scale})` }}>
        {scene.objects.length === 0 ? (
          <div className="title-card"><p className="hint">{title}</p><h2>{scene.title || title}</h2></div>
        ) : null}
        <svg className="ink-layer" width={MEDIA_FRAME.width} height={MEDIA_FRAME.height} aria-hidden="true">
          <defs><marker id="media-arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" /></marker></defs>
          {ink.map((object) => {
            const style = { opacity: shown.has(object.id) ? 1 : 0, transition: "opacity 0.4s" }
            if (object.type === "ink") return <polyline key={object.id} className="ink" style={style} points={object.points.map(([x, y]) => `${x + object.x},${y + object.y}`).join(" ")} />
            if (object.type === "arrow") return <g key={object.id} style={style}><line className="arrow" x1={object.x} y1={object.y} x2={object.x2} y2={object.y2} markerEnd="url(#media-arrowhead)" />{object.label ? <text x={(object.x + object.x2) / 2 + 6} y={(object.y + object.y2) / 2 - 6}>{object.label}</text> : null}</g>
            return null
          })}
        </svg>
        {scene.objects.filter((object) => object.type !== "ink" && object.type !== "arrow").sort((left, right) => left.layer - right.layer).map((object) => {
          const size = DEFAULT_SIZE[object.type]
          const classes = ["object", `object-${object.type}`, shown.has(object.id) ? "" : "hidden", highlighted.has(object.id) ? "highlight" : ""].filter(Boolean).join(" ")
          return <div key={object.id} className={classes} style={{ left: object.x, top: object.y, width: object.w ?? size?.w, height: object.h ?? size?.h }}><ObjectBody object={object} scene={scene.id} /></div>
        })}
      </div>
    </div>
  )
}

function Player({ id, sound, onBack }: { id: string; sound: boolean; onBack: () => void }) {
  const [media, setMedia] = useState<Media | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState({ scene: 0, line: -1 })
  const [playing, setPlaying] = useState(false)
  const [question, setQuestion] = useState("")
  const [answer, setAnswer] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [printing, setPrinting] = useState(false)
  const thread = useRef<string | null>(null)
  const startedAt = useRef(0)

  useEffect(() => {
    apiParsed(mediaSchema, `/media/${id}`).then(setMedia, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [id])

  const scene = media?.scenes[position.scene]
  const line = scene && position.line >= 0 ? scene.lines[position.line] : undefined

  useEffect(() => {
    if (!playing || !media || !scene) return
    const nextLine = position.line + 1
    const advance = () => {
      if (nextLine < scene.lines.length) setPosition({ scene: position.scene, line: nextLine })
      else if (position.scene + 1 < media.scenes.length) setPosition({ scene: position.scene + 1, line: -1 })
      else {
        setPlaying(false)
        void api("/activity", { body: { surface: "web", kind: "lesson", summary: `Watched "${media.title}"`, format: media.kind, outcome: { durationMinutes: Math.round((Date.now() - startedAt.current) / 6000) / 10 }, localHour: new Date().getHours() } }).catch(() => undefined)
      }
    }
    if (position.line < 0) {
      const timer = window.setTimeout(() => setPosition({ scene: position.scene, line: 0 }), 500)
      return () => window.clearTimeout(timer)
    }
    const current = scene.lines[position.line]
    if (!current) return
    return say(current.text, current.speaker, sound, advance)
  }, [playing, position.scene, position.line, media])

  useEffect(() => {
    if (!printing) return
    const timer = window.setTimeout(() => {
      window.print()
      setPrinting(false)
    }, 600)
    return () => window.clearTimeout(timer)
  }, [printing])

  const shown = useMemo(() => (scene ? visibleAt(scene, position.line) : new Set<string>()), [scene, position.line])
  const highlighted = useMemo(() => new Set(line?.highlight ?? []), [line])

  const play = () => {
    if (!startedAt.current) startedAt.current = Date.now()
    setAnswer(null)
    setPlaying(true)
  }
  const pause = () => setPlaying(false)
  const jump = (sceneIndex: number) => {
    setPlaying(false)
    setPosition({ scene: sceneIndex, line: -1 })
  }
  const ask = () => {
    if (!media || !scene || !question.trim()) return
    pause()
    setAsking(true)
    const said = scene.lines.slice(0, Math.max(1, position.line + 1)).map((entry) => entry.text).join(" ")
    const text = `I'm watching "${media.title}", at the part "${scene.title}" that says: "${said.slice(0, 900)}". ${question.trim()}`
    apiParsed(answerSchema, "/voice", { body: { text, deviceId: deviceId(), moving: false, localHour: new Date().getHours(), ...(thread.current ? { threadId: thread.current } : {}) } }).then((result) => {
      thread.current = result.threadId
      setAnswer(result.reply)
      setQuestion("")
      say(result.reply, "A", sound, () => undefined)
    }, (cause: unknown) => setAnswer(`Couldn't answer: ${cause instanceof Error ? cause.message : String(cause)}`)).finally(() => setAsking(false))
  }

  if (error) return <p className="voice-error" role="alert">{error}</p>
  if (!media || !scene) return <p className="status">Loading the lesson…</p>
  const speakerName = line ? media.voices[line.speaker] : ""
  return (
    <div className="player">
      <div className="player-head">
        <button type="button" onClick={() => { pause(); onBack() }}>All lessons</button>
        <strong>{media.title}</strong>
        <span className="hint">{KIND_LABELS[media.kind]} · scene {position.scene + 1} of {media.scenes.length}{scene.title ? ` · ${scene.title}` : ""}</span>
        <button type="button" className="push" onClick={() => { pause(); setPrinting(true) }}>Print or save as PDF</button>
      </div>
      <Frame scene={scene} shown={shown} highlighted={highlighted} title={media.title} />
      <div className="caption-bar" role="status" aria-live="polite">
        {answer ? <span><strong>Answer: </strong>{answer}</span> : line ? <span>{media.kind === "audio" ? <strong>{speakerName}: </strong> : null}{line.text}</span> : <span className="hint">{position.scene === 0 && position.line < 0 && !playing ? "Press play to start." : ""}</span>}
      </div>
      <div className="player-controls">
        <button type="button" disabled={position.scene === 0} onClick={() => jump(position.scene - 1)}>Previous</button>
        {playing ? <button type="button" onClick={pause}>Pause</button> : <button type="button" className="primary" onClick={play}>{answer ? "Resume" : "Play"}</button>}
        <button type="button" disabled={position.scene + 1 >= media.scenes.length} onClick={() => jump(position.scene + 1)}>Next</button>
        <form onSubmit={(event) => { event.preventDefault(); ask() }}>
          <input aria-label="Ask about this part" placeholder={asking ? "Thinking…" : "Pause and ask about this part"} value={question} disabled={asking} onChange={(event) => setQuestion(event.target.value)} />
        </form>
      </div>
      {scene.cite.length ? <p className="hint cites">Sources: {scene.cite.join(", ")}</p> : null}
      {printing ? (
        <div className="print-deck">
          {media.scenes.map((entry) => (
            <section key={entry.id} className="print-page">
              <Frame scene={entry} shown={new Set(entry.objects.map((object) => object.id))} highlighted={new Set()} title={media.title} />
              <div className="notes">{entry.lines.map((item, index) => <p key={index}>{media.kind === "audio" ? <strong>{media.voices[item.speaker]}: </strong> : null}{item.text}</p>)}</div>
              {entry.cite.length ? <p className="hint">Sources: {entry.cite.join(", ")}</p> : null}
            </section>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function MediaView({ initial, sound }: { initial?: string; sound: boolean }) {
  const [list, setList] = useState<z.infer<typeof mediaListSchema>["media"] | null>(null)
  const [open, setOpen] = useState<string | null>(initial ?? null)
  useEffect(() => {
    apiParsed(mediaListSchema, "/media").then((result) => setList(result.media), () => setList([]))
  }, [open])

  if (open) return <section className="media"><Player id={open} sound={sound} onBack={() => setOpen(null)} /></section>
  return (
    <section className="media">
      <h2>Lessons</h2>
      {list === null ? <p className="status">Loading…</p> : list.length === 0 ? (
        <p className="hint">No lessons yet. Ask the tutor for "a five-minute explainer on limits", "an audio overview of this week" or "slides for my presentation".</p>
      ) : (
        <ul className="decks">
          {list.map((entry) => (
            <li key={entry.id}>
              <span><strong>{entry.title}</strong> <span className="hint">{KIND_LABELS[entry.kind] ?? entry.kind} · {entry.scenes} scenes · about {entry.minutes} min</span></span>
              <button type="button" onClick={() => setOpen(entry.id)}>Play</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
