import katex from "katex"
import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import { z } from "zod"
import { api, apiParsed } from "./api.js"

const deckListSchema = z.object({ decks: z.array(z.object({ id: z.string(), title: z.string(), cards: z.number(), due: z.number() })) })
const dueSchema = z.object({
  id: z.string(),
  title: z.string(),
  total: z.number(),
  due: z.array(z.object({ id: z.string(), front: z.string(), back: z.string(), cite: z.string().optional(), concept: z.string().optional() })),
})
type DueDeck = z.infer<typeof dueSchema>
type Grade = "again" | "hard" | "good" | "easy"

const GRADES: { grade: Grade; label: string; key: string }[] = [
  { grade: "again", label: "Again", key: "1" },
  { grade: "hard", label: "Hard", key: "2" },
  { grade: "good", label: "Good", key: "3" },
  { grade: "easy", label: "Easy", key: "4" },
]

export function MathText({ text }: { text: string }) {
  const parts = useMemo(() => text.split(/(\\\(.*?\\\)|\\\[[\s\S]*?\\\])/g), [text])
  return (
    <>
      {parts.map((part, index) => {
        const inline = /^\\\((.*)\\\)$/s.exec(part)
        const display = /^\\\[([\s\S]*)\\\]$/.exec(part)
        const latex = inline?.[1] ?? display?.[1]
        if (latex === undefined) return <Fragment key={index}>{part}</Fragment>
        return <span key={index} dangerouslySetInnerHTML={{ __html: katex.renderToString(latex, { throwOnError: false, displayMode: Boolean(display) }) }} />
      })}
    </>
  )
}

export type Pomodoro = {
  phase: "idle" | "focus" | "break"
  running: boolean
  remaining: number
  focusMinutes: number
  task: string
  completed: number
  setTask: (task: string) => void
  setFocusMinutes: (minutes: number) => void
  start: () => void
  pause: () => void
  reset: () => void
}

const BREAK_MINUTES = 5

function announce(text: string, sound: boolean) {
  if (!sound || !("speechSynthesis" in window)) return
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(text))
}

export function usePomodoro(sound: boolean): Pomodoro {
  const [phase, setPhase] = useState<Pomodoro["phase"]>("idle")
  const [running, setRunning] = useState(false)
  const [focusMinutes, setFocusMinutes] = useState(25)
  const [remaining, setRemaining] = useState(25 * 60)
  const [task, setTask] = useState("")
  const [completed, setCompleted] = useState(0)
  const endsAt = useRef(0)

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.round((endsAt.current - Date.now()) / 1000))
      setRemaining(left)
      if (left > 0) return
      if (phase === "focus") {
        setCompleted((count) => count + 1)
        void api("/session", { body: { kind: "pomodoro", minutes: focusMinutes, task, localHour: new Date().getHours() } }).catch(() => undefined)
        announce("Focus session done. Take a five minute break.", sound)
        setPhase("break")
        endsAt.current = Date.now() + BREAK_MINUTES * 60_000
        setRemaining(BREAK_MINUTES * 60)
      } else {
        announce("Break over. Ready for the next one?", sound)
        setPhase("idle")
        setRunning(false)
        setRemaining(focusMinutes * 60)
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [running, phase, focusMinutes, task, sound])

  return {
    phase,
    running,
    remaining,
    focusMinutes,
    task,
    completed,
    setTask,
    setFocusMinutes: (minutes) => {
      setFocusMinutes(minutes)
      if (phase === "idle") setRemaining(minutes * 60)
    },
    start: () => {
      const nextPhase = phase === "idle" ? "focus" : phase
      endsAt.current = Date.now() + (phase === "idle" ? focusMinutes * 60 : remaining) * 1000
      setPhase(nextPhase)
      setRunning(true)
    },
    pause: () => setRunning(false),
    reset: () => {
      setRunning(false)
      setPhase("idle")
      setRemaining(focusMinutes * 60)
    },
  }
}

export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

export function TimerControls({ pomodoro, compact }: { pomodoro: Pomodoro; compact?: boolean }) {
  const label = pomodoro.phase === "break" ? "Break" : pomodoro.phase === "focus" ? "Focus" : "Ready"
  return (
    <div className={compact ? "timer compact" : "timer"} role="timer" aria-label={`${label} ${clock(pomodoro.remaining)}`}>
      <span className={`timer-phase ${pomodoro.phase}`}>{label}</span>
      <span className="timer-clock">{clock(pomodoro.remaining)}</span>
      {pomodoro.running
        ? <button type="button" onClick={pomodoro.pause}>Pause</button>
        : <button type="button" onClick={pomodoro.start}>{pomodoro.phase === "idle" ? "Start" : "Resume"}</button>}
      {pomodoro.phase !== "idle" ? <button type="button" onClick={pomodoro.reset}>Reset</button> : null}
    </div>
  )
}

function Review({ deckId, onDone }: { deckId: string; onDone: () => void }) {
  const [deck, setDeck] = useState<DueDeck | null>(null)
  const [index, setIndex] = useState(0)
  const [shown, setShown] = useState(false)
  const [tally, setTally] = useState({ right: 0, total: 0 })
  const [error, setError] = useState<string | null>(null)
  const startedAt = useRef(Date.now())
  const logged = useRef(false)

  useEffect(() => {
    apiParsed(dueSchema, `/flashcards/${deckId}/due`).then(setDeck, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [deckId])

  const card = deck?.due[index]
  const finished = deck !== null && !card

  useEffect(() => {
    if (!finished || logged.current || tally.total === 0) return
    logged.current = true
    void api("/session", { body: { kind: "flashcards", deck: deck.title, minutes: Math.round((Date.now() - startedAt.current) / 6000) / 10, right: tally.right, total: tally.total, localHour: new Date().getHours() } }).catch(() => undefined)
  }, [finished, tally, deck])

  const grade = (value: Grade) => {
    if (!card) return
    void api(`/flashcards/${deckId}/review`, { body: { cardId: card.id, grade: value } }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
    setTally((current) => ({ right: current.right + (value === "again" ? 0 : 1), total: current.total + 1 }))
    setShown(false)
    setIndex((current) => current + 1)
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return
      if (event.key === " " && !shown) {
        event.preventDefault()
        setShown(true)
      }
      const match = GRADES.find((entry) => entry.key === event.key)
      if (shown && match) grade(match.grade)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  if (error) return <p className="voice-error" role="alert">{error}</p>
  if (!deck) return <p className="status">Loading cards…</p>
  return (
    <div className="review">
      <div className="review-head">
        <button type="button" className="ghost" onClick={onDone}>‹ Decks</button>
        <strong>{deck.title}</strong>
        <span className="push" />
        <span className="hint">{finished ? "Done" : `${index + 1} of ${deck.due.length}`}</span>
      </div>
      <div className="review-progress" aria-hidden="true"><span style={{ width: `${deck.due.length ? Math.round(((finished ? deck.due.length : index) / deck.due.length) * 100) : 100}%` }} /></div>
      {finished ? (
        <div className="card-face">
          <p>{tally.total ? `You remembered ${tally.right} of ${tally.total}.` : "Nothing is due in this deck right now."}</p>
          <p className="hint">Cards you found hard come back sooner.</p>
        </div>
      ) : card ? (
        <>
          <div className={shown ? "card-face shown" : "card-face"} aria-live="polite" onClick={() => setShown(true)}>
            <p className="front"><MathText text={card.front} /></p>
            {shown ? (
              <>
                <hr />
                <p className="back"><MathText text={card.back} /></p>
                {card.cite ? <cite>{card.cite}</cite> : null}
              </>
            ) : null}
          </div>
          <div className="grades">
            {shown
              ? GRADES.map((entry) => <button key={entry.grade} type="button" className={`grade ${entry.grade}`} onClick={() => grade(entry.grade)}>{entry.label} <kbd>{entry.key}</kbd></button>)
              : <button type="button" className="reveal" onClick={() => setShown(true)}>Show answer <kbd>Space</kbd></button>}
          </div>
        </>
      ) : null}
    </div>
  )
}

export function StudyView({ pomodoro, onFocus }: { pomodoro: Pomodoro; onFocus: () => void }) {
  const [decks, setDecks] = useState<z.infer<typeof deckListSchema>["decks"] | null>(null)
  const [reviewing, setReviewing] = useState<string | null>(null)
  const load = () => apiParsed(deckListSchema, "/study").then((result) => setDecks(result.decks), () => setDecks([]))
  useEffect(() => { void load() }, [])

  return (
    <section className="study">
      <div className="study-main">
        {reviewing ? <Review deckId={reviewing} onDone={() => { setReviewing(null); void load() }} /> : (
          <>
            <h2>Flashcards</h2>
            {decks === null ? <p className="status">Loading…</p> : decks.length === 0 ? (
              <p className="hint">No decks yet. Ask the tutor to "make flashcards for lecture 3" and they appear here.</p>
            ) : (
              <ul className="decks">
                {decks.map((deck) => (
                  <li key={deck.id}>
                    <button type="button" className="deck" disabled={deck.due === 0} onClick={() => setReviewing(deck.id)}>
                      <span className="deck-stack" aria-hidden="true"><span /><span /><span /></span>
                      <strong>{deck.title}</strong>
                      <span className="deck-due"><b>{deck.due}</b> due</span>
                      <span className="hint">{deck.cards} cards</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      <aside className="study-side">
        <h2>Focus timer</h2>
        <TimerControls pomodoro={pomodoro} />
        <label className="stack">What are you working on?
          <input value={pomodoro.task} onChange={(event) => pomodoro.setTask(event.target.value)} placeholder="Problem set 4" />
        </label>
        <label className="stack">Length
          <select value={pomodoro.focusMinutes} disabled={pomodoro.phase !== "idle"} onChange={(event) => pomodoro.setFocusMinutes(Number(event.target.value))}>
            <option value={15}>15 minutes</option>
            <option value={25}>25 minutes</option>
            <option value={50}>50 minutes</option>
          </select>
        </label>
        <p className="hint">{pomodoro.completed ? `${pomodoro.completed} done this sitting.` : "Breaks are five minutes."}</p>
        <button type="button" onClick={onFocus}>Focus mode</button>
      </aside>
    </section>
  )
}

export function DeckCard({ deckId }: { deckId: string }) {
  const [deck, setDeck] = useState<DueDeck | null>(null)
  const [index, setIndex] = useState(0)
  const [shown, setShown] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    apiParsed(dueSchema, `/flashcards/${deckId}/due`).then(setDeck, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [deckId])
  const card = deck?.due[index]
  const grade = (value: Grade) => {
    if (!card) return
    void api(`/flashcards/${deckId}/review`, { body: { cardId: card.id, grade: value } }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
    setShown(false)
    setIndex((current) => current + 1)
  }
  if (error) return <div className="deck-card"><p className="status">{error}</p></div>
  if (!deck) return <div className="deck-card"><p className="status">Loading…</p></div>
  return (
    <div className="deck-card" onClick={(event) => event.stopPropagation()}>
      <div className="deck-card-head"><strong>{deck.title}</strong><span>{card ? `${index + 1} of ${deck.due.length}` : "Done"}</span></div>
      <button type="button" className={shown ? "deck-card-face shown" : "deck-card-face"} disabled={!card} onClick={() => setShown(!shown)}>
        {card ? (shown ? <span className="back"><MathText text={card.back} /></span> : <span className="front"><MathText text={card.front} /></span>) : <span className="front">Nothing else is due.</span>}
      </button>
      {card ? (
        <div className="deck-card-grades">
          {shown ? GRADES.map((entry) => <button key={entry.grade} type="button" className={`grade ${entry.grade}`} onClick={() => grade(entry.grade)}>{entry.label}</button>) : <button type="button" className="reveal" onClick={() => setShown(true)}>Show answer</button>}
        </div>
      ) : null}
    </div>
  )
}
