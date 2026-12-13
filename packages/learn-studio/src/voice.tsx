import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import { apiParsed } from "./api.js"
import { deviceId } from "./context.js"

const voiceReplySchema = z.object({ reply: z.string(), threadId: z.string() })
const THREAD_KEY = "openlearn.voiceThread"

type Turn = { who: "student" | "tutor"; text: string }
type Status = "idle" | "listening" | "thinking" | "speaking"

function recognizer(): StudioSpeechRecognition | null {
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition
  return Recognition ? new Recognition() : null
}

function speak(text: string, onDone: () => void): boolean {
  if (!("speechSynthesis" in window)) return false
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.onend = onDone
  utterance.onerror = onDone
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(utterance)
  return true
}

export function VoiceView(props: { sound: boolean; moving: boolean; onSaved: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [status, setStatus] = useState<Status>("idle")
  const [interim, setInterim] = useState("")
  const [typed, setTyped] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [handsFree, setHandsFree] = useState(props.moving)
  const threadId = useRef<string | null>(window.sessionStorage.getItem(THREAD_KEY))
  const listening = useRef<StudioSpeechRecognition | null>(null)
  const canListen = useRef(Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition))
  const handsFreeRef = useRef(handsFree)
  handsFreeRef.current = handsFree

  useEffect(() => () => {
    listening.current?.abort()
    if ("speechSynthesis" in window) window.speechSynthesis.cancel()
  }, [])

  const send = (text: string) => {
    const words = text.trim()
    if (!words) return
    setTurns((current) => [...current, { who: "student", text: words }])
    setStatus("thinking")
    setError(null)
    apiParsed(voiceReplySchema, "/voice", { body: { text: words, deviceId: deviceId(), moving: props.moving, localHour: new Date().getHours(), ...(threadId.current ? { threadId: threadId.current } : {}) } }).then((result) => {
      threadId.current = result.threadId
      window.sessionStorage.setItem(THREAD_KEY, result.threadId)
      setTurns((current) => [...current, { who: "tutor", text: result.reply }])
      props.onSaved()
      const after = () => {
        setStatus("idle")
        if (handsFreeRef.current) listen()
      }
      if (props.sound && speak(result.reply, after)) setStatus("speaking")
      else after()
    }, (cause: unknown) => {
      setStatus("idle")
      setError(cause instanceof Error ? cause.message : String(cause))
    })
  }

  const listen = () => {
    const recognition = recognizer()
    if (!recognition) {
      setError("This browser can't hear you. Type instead, or open the studio in Chrome, Edge or Safari.")
      return
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel()
    recognition.lang = navigator.language || "en-US"
    recognition.interimResults = true
    recognition.continuous = false
    let finalText = ""
    recognition.onresult = (event) => {
      let partial = ""
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        const words = result?.[0]?.transcript ?? ""
        if (result?.isFinal) finalText += words
        else partial += words
      }
      setInterim(finalText + partial)
    }
    recognition.onerror = (event) => {
      if (event.error !== "no-speech" && event.error !== "aborted") setError(`Microphone: ${event.error}`)
    }
    recognition.onend = () => {
      listening.current = null
      setInterim("")
      if (finalText.trim()) send(finalText)
      else setStatus("idle")
    }
    listening.current = recognition
    setStatus("listening")
    recognition.start()
  }

  const stop = () => {
    listening.current?.stop()
    if ("speechSynthesis" in window) window.speechSynthesis.cancel()
    if (status === "speaking") setStatus("idle")
  }

  const restart = () => {
    stop()
    threadId.current = null
    window.sessionStorage.removeItem(THREAD_KEY)
    setTurns([])
  }

  const label = { idle: "Tap to talk", listening: "Listening… tap to stop", thinking: "Thinking…", speaking: "Speaking… tap to stop" }[status]
  return (
    <section className="voice" aria-label="Voice tutor">
      <div className="voice-log" aria-live="polite">
        {turns.length === 0 ? <p className="hint">Ask about the course, or say "quiz me on this week" or "give me a two-minute recap".</p> : null}
        {turns.map((turn, index) => <p key={index} className={`turn ${turn.who}`}>{turn.text}</p>)}
        {interim ? <p className="turn student interim">{interim}</p> : null}
      </div>
      {error ? <p className="voice-error" role="alert">{error}</p> : null}
      <div className="voice-controls">
        <button
          type="button"
          className={`mic ${status}`}
          disabled={status === "thinking" || !canListen.current}
          onClick={() => (status === "listening" || status === "speaking" ? stop() : listen())}
        >
          {label}
        </button>
        <form onSubmit={(event) => { event.preventDefault(); send(typed); setTyped("") }}>
          <input aria-label="Type instead" placeholder={canListen.current ? "Or type here" : "Type your question"} value={typed} onChange={(event) => setTyped(event.target.value)} disabled={status === "thinking"} />
        </form>
        <div className="voice-options">
          <label><input type="checkbox" checked={handsFree} onChange={(event) => setHandsFree(event.target.checked)} /> Hands-free</label>
          {turns.length ? <button type="button" onClick={restart}>New conversation</button> : null}
        </div>
      </div>
    </section>
  )
}
