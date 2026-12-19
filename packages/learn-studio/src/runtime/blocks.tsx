import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { z } from "zod"
import { assetUrl, post, request, speak, stopSpeaking } from "./bridge.js"
import { blockSpec } from "./markup.js"
import { renderMath } from "./math.js"
import { StepTrack } from "../rare.js"


const rich = z.string().max(4_000)
const lang = z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "Use a language tag such as fr, es-MX or ja.").optional()

const tableSpec = z.object({
  title: z.string().max(200).optional(),
  caption: z.string().max(600).optional(),
  columns: z.array(rich).min(1).max(12),
  rows: z.array(z.array(rich).max(12)).min(1).max(200),
  rowHeaders: z.boolean().default(false).describe("Treat the first cell of each row as a header that stays visible in recall mode."),
  recall: z.boolean().default(false).describe("Start with the body cells covered so the learner recalls them."),
  speak: z.object({ column: z.number().int().min(0), lang }).optional().describe("Add a play button that speaks this column of each row."),
})

const assetRef = z.string().min(1).refine((value) => value.startsWith("data:") ? value.length <= 4_000_000 : value.length <= 400, "Use a course file path (up to 400 characters) or a data: URL up to about 3 MB.")

const side = z.object({ text: rich.optional(), image: assetRef.optional(), say: z.string().max(400).optional(), lang }).refine((value) => value.text || value.image || value.say, "Each side needs text, an image or something to say.")
const matchSpec = z.object({
  title: z.string().max(200).optional(),
  prompt: z.string().max(600).optional(),
  pairs: z.array(z.object({ left: side, right: side })).min(2).max(24),
})

const cardsSpec = z.object({
  deck: z.string().trim().min(1).max(160).describe("The Study deck these cards join when the learner adds them."),
  cards: z.array(z.object({ front: z.string().min(1).max(1_000), back: z.string().min(1).max(2_000), cite: z.string().max(300).optional(), concept: z.string().max(120).optional() })).min(1).max(60),
})

const exampleSpec = z.object({
  title: z.string().max(200).optional(),
  problem: rich,
  tryFirst: z.boolean().default(true),
  steps: z.array(z.object({ title: z.string().max(200).optional(), body: rich, work: rich.optional() })).min(1).max(30),
  answer: rich.optional(),
})

const figureSpec = z.object({
  src: assetRef.describe("A course file such as materials/books/figures/heart.png, or a data: URL."),
  alt: z.string().min(1).max(400),
  caption: z.string().max(600).optional(),
  regions: z.array(z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), w: z.number().min(0).max(100), h: z.number().min(0).max(100), label: z.string().min(1).max(200) })).max(40).default([]).describe("Labeled areas in percent of the image."),
  quiz: z.boolean().default(false).describe("Hide the labels until the learner taps each area."),
})

const codeSpec = z.object({
  language: z.string().max(40).optional(),
  code: z.string().max(20_000),
  editable: z.boolean().default(false),
  output: z.string().max(20_000).optional().describe("What the code prints, revealed on request."),
  note: rich.optional(),
})

const audioSpec = z.object({
  label: z.string().max(200).optional(),
  text: z.string().max(4_000).optional().describe("What to say with the device's voices; also the transcript."),
  src: assetRef.optional().describe("A sound file in the course instead of a device voice."),
  lang,
  rate: z.number().min(0.5).max(1.5).default(1),
  transcript: z.enum(["show", "hide", "after"]).default("show").describe("after: reveal the words once it has played."),
  repeat: z.boolean().default(false).describe("After playing, prompt the learner to say it aloud."),
}).refine((value) => value.text || value.src, "An audio block needs text or src.")

const dialogueSpec = z.object({
  title: z.string().max(200).optional(),
  lang,
  roles: z.array(z.object({ name: z.string().min(1).max(60), voice: z.number().int().min(0).max(5).optional() })).min(1).max(6),
  lines: z.array(z.object({ role: z.string().min(1).max(60), text: z.string().min(1).max(1_000), translation: z.string().max(1_000).optional() })).min(1).max(80),
  practice: z.boolean().default(true).describe("Let the learner take a role: their lines are hidden and playback waits for them."),
}).superRefine((value, context) => {
  const names = new Set(value.roles.map((role) => role.name))
  value.lines.forEach((line, index) => { if (!names.has(line.role)) context.addIssue({ code: "custom", path: ["lines", index, "role"], message: `${line.role} is not one of the roles.` }) })
})

function Rich(props: { html: string; as?: "span" | "div" | "p"; className?: string }) {
  const node = useRef<HTMLElement | null>(null)
  useEffect(() => { if (node.current) renderMath(node.current) }, [props.html])
  const Tag = props.as ?? "span"
  return <Tag ref={(element: HTMLElement | null) => { node.current = element }} className={props.className} dangerouslySetInnerHTML={{ __html: props.html }} />
}

function Asset(props: { path: string; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { assetUrl(props.path).then(setUrl, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))) }, [props.path])
  if (error) return <span className="ol-missing">{props.alt} ({error})</span>
  if (!url) return <span className="ol-loading" aria-label={props.alt} />
  return <img className={props.className} src={url} alt={props.alt} />
}

function Say(props: { text: string; lang?: string; label?: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <button type="button" className="ol-say" aria-label={props.label ?? `Play: ${props.text}`} disabled={busy} onClick={(event) => {
      event.stopPropagation()
      setBusy(true)
      void speak(props.text, { lang: props.lang }).catch(() => undefined).finally(() => setBusy(false))
    }}>{busy ? "…" : "▶"}</button>
  )
}

function Frame(props: { kind: string; title?: string; children: ReactNode; tools?: ReactNode }) {
  return (
    <div className={`ol-block ol-${props.kind}`}>
      {props.title || props.tools ? <div className="ol-block-head">{props.title ? <strong>{props.title}</strong> : <span />}{props.tools ? <div className="ol-block-tools">{props.tools}</div> : null}</div> : null}
      {props.children}
    </div>
  )
}

function TableBlock({ spec }: { spec: z.infer<typeof tableSpec> }) {
  const [covered, setCovered] = useState(spec.recall)
  const [shown, setShown] = useState(new Set<string>())
  const hideable = (column: number) => covered && !(spec.rowHeaders && column === 0)
  return (
    <Frame kind="table" title={spec.title} tools={<button type="button" onClick={() => { setCovered(!covered); setShown(new Set()) }}>{covered ? "Show all" : "Cover to recall"}</button>}>
      <div className="ol-table-scroll">
        <table>
          <thead><tr>{spec.columns.map((column, index) => <th key={index}><Rich html={column} /></th>)}{spec.speak ? <th aria-label="Listen" /> : null}</tr></thead>
          <tbody>
            {spec.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => {
                  const key = `${r}:${c}`
                  const hidden = hideable(c) && !shown.has(key)
                  const Cell = spec.rowHeaders && c === 0 ? "th" : "td"
                  return (
                    <Cell key={c} className={hidden ? "ol-covered" : undefined} onClick={hidden ? () => setShown(new Set(shown).add(key)) : undefined} tabIndex={hidden ? 0 : undefined} onKeyDown={hidden ? (event) => { if (event.key === "Enter" || event.key === " ") setShown(new Set(shown).add(key)) } : undefined}>
                      {hidden ? <span className="ol-cover">?</span> : <Rich html={cell} />}
                    </Cell>
                  )
                })}
                {spec.speak ? <td><Say text={row[spec.speak.column]?.replace(/<[^>]+>/g, "") ?? ""} lang={spec.speak.lang} /></td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {spec.caption ? <Rich as="p" className="ol-caption" html={spec.caption} /> : null}
    </Frame>
  )
}

function shuffled<T>(items: T[]): T[] {
  return items.map((item) => ({ item, key: Math.random() })).sort((a, b) => a.key - b.key).map((entry) => entry.item)
}

function SideView({ value }: { value: z.infer<typeof side> }) {
  return (
    <span className="ol-side">
      {value.image ? <Asset path={value.image} alt={value.text ?? value.say ?? "picture"} className="ol-side-image" /> : null}
      {value.text ? <Rich html={value.text} /> : null}
      {value.say ? <Say text={value.say} lang={value.lang} /> : null}
    </span>
  )
}

function MatchBlock({ spec }: { spec: z.infer<typeof matchSpec> }) {
  const order = useMemo(() => shuffled(spec.pairs.map((_, index) => index)), [spec])
  const [picked, setPicked] = useState<number | null>(null)
  const [matched, setMatched] = useState(new Set<number>())
  const [missed, setMissed] = useState(new Set<number>())
  const [wrong, setWrong] = useState<number | null>(null)
  const done = matched.size === spec.pairs.length
  const choose = (right: number) => {
    if (picked === null || matched.has(right)) return
    if (picked === right) {
      const next = new Set(matched).add(right)
      setMatched(next)
      setPicked(null)
      if (next.size === spec.pairs.length) {
        const first = spec.pairs.length - missed.size
        post({ type: "quiz-results", text: `Matching${spec.title ? ` "${spec.title}"` : ""}: ${first} of ${spec.pairs.length} right on the first try.${missed.size ? ` Missed at first: ${[...missed].map((index) => spec.pairs[index]?.left.text ?? spec.pairs[index]?.left.say ?? `pair ${index + 1}`).join(", ")}.` : ""}` })
      }
    } else {
      setMissed(new Set(missed).add(picked))
      setWrong(right)
      window.setTimeout(() => setWrong(null), 500)
    }
  }
  return (
    <Frame kind="match" title={spec.title} tools={done ? <button type="button" onClick={() => { setMatched(new Set()); setMissed(new Set()) }}>Again</button> : null}>
      {spec.prompt ? <Rich as="p" html={spec.prompt} /> : null}
      <div className="ol-match-grid">
        <div className="ol-match-col">
          {spec.pairs.map((pair, index) => (
            <button key={index} type="button" className={matched.has(index) ? "matched" : picked === index ? "picked" : ""} disabled={matched.has(index)} onClick={() => setPicked(index)}><SideView value={pair.left} /></button>
          ))}
        </div>
        <div className="ol-match-col">
          {order.map((index) => (
            <button key={index} type="button" className={matched.has(index) ? "matched" : wrong === index ? "wrong" : ""} disabled={matched.has(index) || picked === null} onClick={() => choose(index)}><SideView value={spec.pairs[index]?.right ?? {}} /></button>
          ))}
        </div>
      </div>
      <p className="ol-caption">{done ? `All matched. ${spec.pairs.length - missed.size} of ${spec.pairs.length} on the first try.` : picked === null ? "Pick an item on the left, then its match on the right." : "Now pick its match."}</p>
    </Frame>
  )
}

function CardsBlock({ spec }: { spec: z.infer<typeof cardsSpec> }) {
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const card = spec.cards[index]
  if (!card) return null
  const go = (next: number) => { setIndex((next + spec.cards.length) % spec.cards.length); setFlipped(false) }
  return (
    <Frame kind="cards" title={spec.deck} tools={<button type="button" onClick={() => {
      setStatus("Adding…")
      request("cards-add", { deck: spec.deck, cards: spec.cards }).then((value) => {
        const added = value && typeof value === "object" && "added" in value ? Number(value.added) : 0
        setStatus(added ? `Added ${added} to your reviews in Study.` : "Already in your reviews.")
      }, (cause: unknown) => setStatus(cause instanceof Error ? cause.message : String(cause)))
    }}>Add to my reviews</button>}>
      <button type="button" className={flipped ? "ol-card flipped" : "ol-card"} onClick={() => setFlipped(!flipped)} aria-label={flipped ? "Show the front" : "Show the back"}>
        <Rich as="div" html={flipped ? card.back : card.front} />
      </button>
      <div className="ol-card-nav">
        <button type="button" onClick={() => go(index - 1)} aria-label="Previous card">‹</button>
        <span>{index + 1} / {spec.cards.length}{flipped ? "" : " · tap to flip"}</span>
        <button type="button" onClick={() => go(index + 1)} aria-label="Next card">›</button>
      </div>
      {status ? <p className="ol-caption" role="status">{status}</p> : null}
    </Frame>
  )
}

function ExampleBlock({ spec }: { spec: z.infer<typeof exampleSpec> }) {
  const total = spec.steps.length + (spec.answer ? 1 : 0)
  const [shown, setShown] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [fill, setFill] = useState(0)
  const reveal = (count: number) => { setShown(count); setFill(count >= total ? 1 : 0) }
  useEffect(() => {
    if (!playing) return
    if (shown >= total) { setPlaying(false); setFill(1); return }
    const words = (shown === 0 ? "" : `${spec.steps[shown - 1]?.body ?? ""} ${spec.steps[shown - 1]?.work ?? ""}`).replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length
    const duration = shown === 0 ? 0 : Math.min(12_000, Math.max(3_000, words * 320))
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const done = duration === 0 ? 1 : (now - start) / duration
      if (done >= 1) { reveal(shown + 1); return }
      setFill(done)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, shown])
  const labels = [...spec.steps.map((step, index) => step.title ? step.title.replace(/<[^>]+>/g, "") : `Step ${index + 1}`), ...(spec.answer ? ["Answer"] : [])]
  return (
    <Frame kind="example" title={spec.title ?? "Worked example"}>
      <Rich as="div" className="ol-problem" html={spec.problem} />
      {shown === 0 && spec.tryFirst ? <p className="ol-caption">Try it yourself first, then check one step at a time.</p> : null}
      <ol className="ol-example-steps">
        {spec.steps.slice(0, shown).map((step, index) => (
          <li key={index}>{step.title ? <strong><Rich html={step.title} /></strong> : null}<Rich as="div" html={step.body} />{step.work ? <Rich as="div" className="ol-work" html={step.work} /> : null}</li>
        ))}
      </ol>
      {spec.answer && shown > spec.steps.length ? <Rich as="div" className="ol-answer" html={spec.answer} /> : null}
      <div className="ol-block-tools">
        <StepTrack
          label="Steps"
          count={total}
          value={shown - 1}
          fill={shown >= total ? 1 : fill}
          playing={playing}
          labels={labels}
          onToggle={() => {
            if (shown >= total && !playing) { reveal(0); setPlaying(true); return }
            setPlaying(!playing)
          }}
          onSeek={(index) => { setPlaying(false); reveal(index + 1) }}
        />
      </div>
    </Frame>
  )
}

function FigureBlock({ spec }: { spec: z.infer<typeof figureSpec> }) {
  const [revealed, setRevealed] = useState(new Set<number>())
  const hidden = (index: number) => spec.quiz && !revealed.has(index)
  return (
    <Frame kind="figure" tools={spec.quiz && spec.regions.length ? <button type="button" onClick={() => setRevealed(revealed.size === spec.regions.length ? new Set() : new Set(spec.regions.map((_, index) => index)))}>{revealed.size === spec.regions.length ? "Hide labels" : "Show labels"}</button> : null}>
      <div className="ol-figure-box">
        <Asset path={spec.src} alt={spec.alt} />
        {spec.regions.map((region, index) => (
          <button key={index} type="button" className={hidden(index) ? "ol-region quiz" : "ol-region"} style={{ left: `${region.x}%`, top: `${region.y}%`, width: `${region.w}%`, height: `${region.h}%` }} onClick={() => setRevealed(new Set(revealed).add(index))} aria-label={hidden(index) ? `Area ${index + 1}: tap to reveal` : region.label}>
            <span>{hidden(index) ? index + 1 : region.label}</span>
          </button>
        ))}
      </div>
      {spec.caption ? <Rich as="p" className="ol-caption" html={spec.caption} /> : null}
    </Frame>
  )
}

function CodeBlock({ spec }: { spec: z.infer<typeof codeSpec> }) {
  const [code, setCode] = useState(spec.code)
  const [showOutput, setShowOutput] = useState(false)
  const [copied, setCopied] = useState(false)
  return (
    <Frame kind="code" title={spec.language} tools={<>
      <button type="button" onClick={() => { void navigator.clipboard?.writeText(code).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500) }, () => undefined) }}>{copied ? "Copied" : "Copy"}</button>
      {spec.editable && code !== spec.code ? <button type="button" onClick={() => setCode(spec.code)}>Reset</button> : null}
      {spec.output !== undefined ? <button type="button" onClick={() => setShowOutput(!showOutput)}>{showOutput ? "Hide output" : "Expected output"}</button> : null}
    </>}>
      {spec.editable ? <textarea className="ol-code-edit" spellCheck={false} value={code} onChange={(event) => setCode(event.target.value)} rows={Math.min(30, code.split("\n").length + 1)} aria-label="Code" /> : <pre><code>{code}</code></pre>}
      {showOutput && spec.output !== undefined ? <pre className="ol-output"><code>{spec.output}</code></pre> : null}
      {spec.note ? <Rich as="p" className="ol-caption" html={spec.note} /> : null}
    </Frame>
  )
}

function AudioBlock({ spec }: { spec: z.infer<typeof audioSpec> }) {
  const [played, setPlayed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (spec.src) assetUrl(spec.src).then(setSrc, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))) }, [spec.src])
  const play = () => {
    if (!spec.text) return
    setBusy(true)
    void speak(spec.text, { lang: spec.lang, rate: spec.rate }).then((note) => setError(note ?? null), (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => { setBusy(false); setPlayed(true) })
  }
  const showWords = spec.text && (spec.transcript === "show" || (spec.transcript === "after" && played))
  return (
    <Frame kind="audio" title={spec.label}>
      <div className="ol-audio-row">
        {spec.src ? (src ? <audio controls src={src} onEnded={() => setPlayed(true)} /> : <span className="ol-loading" />) : <button type="button" className="ol-play" disabled={busy} onClick={play}>{busy ? "Playing…" : played ? "Play again" : "Play"}</button>}
        {busy ? <button type="button" onClick={stopSpeaking}>Stop</button> : null}
        {showWords ? <Rich as="p" className="ol-transcript" html={spec.text ?? ""} /> : spec.text && spec.transcript !== "show" ? <span className="ol-caption">Words appear after you listen.</span> : null}
      </div>
      {spec.repeat && played ? <p className="ol-your-turn">Your turn: say it out loud, then play it again to compare.</p> : null}
      {error ? <p className="ol-missing">{error}</p> : null}
    </Frame>
  )
}

function DialogueBlock({ spec }: { spec: z.infer<typeof dialogueSpec> }) {
  const [role, setRole] = useState<string | null>(null)
  const [translations, setTranslations] = useState(false)
  const [position, setPosition] = useState<number | null>(null)
  const [waiting, setWaiting] = useState(false)
  const [revealed, setRevealed] = useState(new Set<number>())
  const running = useRef(false)
  const voiceOf = (name: string) => spec.roles.find((entry) => entry.name === name)?.voice ?? spec.roles.findIndex((entry) => entry.name === name)

  const playFrom = async (start: number) => {
    running.current = true
    for (let index = start; index < spec.lines.length && running.current; index++) {
      const line = spec.lines[index]
      if (!line) break
      setPosition(index)
      if (line.role === role) {
        setWaiting(true)
        return
      }
      await speak(line.text, { lang: spec.lang, voice: voiceOf(line.role) }).catch(() => undefined)
    }
    running.current = false
    setPosition(null)
  }
  const continueAfterMine = () => {
    if (position === null) return
    setRevealed(new Set(revealed).add(position))
    setWaiting(false)
    void playFrom(position + 1)
  }
  const stop = () => { running.current = false; stopSpeaking(); setPosition(null); setWaiting(false) }

  return (
    <Frame kind="dialogue" title={spec.title} tools={<>
      {spec.practice ? (
        <select aria-label="Your role" value={role ?? ""} onChange={(event) => { stop(); setRevealed(new Set()); setRole(event.target.value || null) }}>
          <option value="">Just listen</option>
          {spec.roles.map((entry) => <option key={entry.name} value={entry.name}>I'm {entry.name}</option>)}
        </select>
      ) : null}
      {spec.lines.some((line) => line.translation) ? <button type="button" onClick={() => setTranslations(!translations)}>{translations ? "Hide translation" : "Translation"}</button> : null}
      {position === null ? <button type="button" className="primary" onClick={() => { setRevealed(new Set()); void playFrom(0) }}>Play</button> : <button type="button" onClick={stop}>Stop</button>}
    </>}>
      <ol className="ol-lines">
        {spec.lines.map((line, index) => {
          const mine = line.role === role
          const hide = mine && !revealed.has(index)
          return (
            <li key={index} className={[position === index ? "current" : "", mine ? "mine" : ""].join(" ").trim() || undefined}>
              <span className="ol-speaker">{line.role}</span>
              <span className="ol-line-text">
                {hide ? <span className="ol-cover">{position === index ? "Your line: say it now" : "Your line"}</span> : <Rich html={line.text} />}
                {translations && line.translation && !hide ? <span className="ol-translation">{line.translation}</span> : null}
              </span>
              {!hide ? <Say text={line.text} lang={spec.lang} /> : null}
            </li>
          )
        })}
      </ol>
      {waiting ? <div className="ol-block-tools"><button type="button" className="primary" onClick={continueAfterMine}>I said it: show it and go on</button></div> : null}
    </Frame>
  )
}

function decorateCallout(element: HTMLElement) {
  const kind = (element.dataset.kind ?? "note").toLowerCase().replace(/[^a-z-]/g, "") || "note"
  element.classList.add("ol-callout", `ol-callout-${kind}`)
  const title = element.dataset.title ?? kind.replace(/-/g, " ")
  const head = document.createElement("div")
  head.className = "ol-callout-head"
  head.textContent = title
  element.prepend(head)
}

type Drawn = { ok: true; node: ReactNode } | { ok: false; error: string }

function block<T>(schema: z.ZodType<T>, render: (spec: T) => ReactNode): (raw: unknown) => Drawn {
  return (raw) => {
    const parsed = schema.safeParse(raw)
    return parsed.success ? { ok: true, node: render(parsed.data) } : { ok: false, error: parsed.error.issues.map((issue) => `${issue.path.join(".") || "spec"}: ${issue.message}`).join("; ") }
  }
}

const BLOCKS: Record<string, (raw: unknown) => Drawn> = {
  "ol-table": block(tableSpec, (spec) => <TableBlock spec={spec} />),
  "ol-match": block(matchSpec, (spec) => <MatchBlock spec={spec} />),
  "ol-cards": block(cardsSpec, (spec) => <CardsBlock spec={spec} />),
  "ol-example": block(exampleSpec, (spec) => <ExampleBlock spec={spec} />),
  "ol-figure": block(figureSpec, (spec) => <FigureBlock spec={spec} />),
  "ol-code": block(codeSpec, (spec) => <CodeBlock spec={spec} />),
  "ol-audio": block(audioSpec, (spec) => <AudioBlock spec={spec} />),
  "ol-dialogue": block(dialogueSpec, (spec) => <DialogueBlock spec={spec} />),
}

export const BLOCK_TAGS = [...Object.keys(BLOCKS), "ol-callout"]

export function mountBlocks(root: ParentNode) {
  for (const element of root.querySelectorAll<HTMLElement>("ol-callout:not([data-ol-mounted])")) {
    element.dataset.olMounted = "true"
    decorateCallout(element)
  }
  for (const [tag, draw] of Object.entries(BLOCKS)) {
    for (const element of root.querySelectorAll<HTMLElement>(`${tag}:not([data-ol-mounted])`)) {
      element.dataset.olMounted = "true"
      const raw = blockSpec(element)
      if (!raw.ok) {
        element.textContent = raw.error
        continue
      }
      const drawn = draw(raw.value)
      if (drawn.ok) createRoot(element).render(drawn.node)
      else element.textContent = `This ${tag.slice(3)} block could not be drawn: ${drawn.error}`
    }
  }
}
