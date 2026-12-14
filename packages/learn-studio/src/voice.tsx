import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import { apiParsed } from "./api.js"
import { ModelChip } from "./models.js"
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

  const label = { idle: "Tap to talk", listening: "Listening", thinking: "Thinking", speaking: "Speaking" }[status]
  const empty = turns.length === 0 && !interim
  const mic = (
    <button
      type="button"
      className={`mic ${status}`}
      aria-label={status === "listening" || status === "speaking" ? "Stop" : "Talk"}
      disabled={status === "thinking" || !canListen.current}
      onClick={() => (status === "listening" || status === "speaking" ? stop() : listen())}
    >
      {status === "listening" || status === "speaking"
        ? <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>
        : <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></svg>}
    </button>
  )
  const stopIcon = <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>
  const micIcon = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></svg>
  const sendIcon = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
  const active = status === "listening" || status === "speaking"
  return (
    <section className={empty ? "voice chat mode-full is-empty" : "voice chat mode-full"} aria-label="Voice tutor">
      <div className="chat-head">
        <div className="chat-title">
          <h2>Voice</h2>
          <ModelChip />
        </div>
        <span className="push" />
        <label className={handsFree ? "pill-toggle on" : "pill-toggle"}><input type="checkbox" checked={handsFree} onChange={(event) => setHandsFree(event.target.checked)} />Hands-free</label>
        {turns.length ? <button type="button" className="ghost" onClick={restart}>New conversation</button> : null}
      </div>
      {empty ? null : (
        <div className="chat-log" aria-live="polite">
          <div className="chat-column">
            {turns.map((turn, index) => <div key={index} className={`chat-turn ${turn.who}`}><p>{turn.text}</p></div>)}
            {interim ? <div className="chat-turn student interim"><p>{interim}</p></div> : null}
            {status === "thinking" ? <div className="chat-turn tutor"><span className="typing" aria-label="Working"><span /><span /><span /></span></div> : null}
          </div>
        </div>
      )}
      <div className="chat-foot">
        <div className="chat-column">
          {empty ? (
            <div className="voice-hero">
              {mic}
              <p className="voice-status">{label}</p>
            </div>
          ) : null}
          {error ? <p className="voice-error" role="alert">{error}</p> : null}
          <form className="chat-input" onSubmit={(event) => { event.preventDefault(); if (typed.trim()) { send(typed); setTyped("") } }}>
            <div className="chat-input-row">
              <input className="voice-type" aria-label="Type instead" placeholder={canListen.current ? "Talk, or type here" : "Type your question"} value={typed} onChange={(event) => setTyped(event.target.value)} disabled={status === "thinking"} />
              {typed.trim() || empty || !canListen.current
                ? <button type="submit" className="send" aria-label="Send" disabled={!typed.trim() || status === "thinking"}>{sendIcon}</button>
                : <button type="button" className={`send voice-mic ${status}`} aria-label={active ? "Stop" : "Talk"} disabled={status === "thinking"} onClick={() => (active ? stop() : listen())}>{active ? stopIcon : micIcon}</button>}
            </div>
          </form>
          {empty ? (
            <div className="chat-suggest">
              {["Quiz me on this week", "Give me a two-minute recap", "What should I study next?"].map((entry) => <button key={entry} type="button" disabled={status === "thinking"} onClick={() => send(entry)}>{entry}</button>)}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
