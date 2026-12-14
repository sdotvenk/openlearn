function readingMs(text: string, rate: number): number {
  return Math.min(12_000, Math.max(1_200, (text.split(/\s+/).length / 2.6) * 1000 / rate))
}

function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames([navigator.language || "en"], { type: "language" }).of(tag) ?? tag
  } catch {
    return tag
  }
}

function voiceFor(lang: string | undefined, index: number): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices()
  if (!lang) return voices.length ? (voices[index % voices.length] ?? null) : null
  const wanted = lang.toLowerCase()
  const exact = voices.filter((voice) => voice.lang.toLowerCase() === wanted)
  const base = wanted.split("-")[0] ?? wanted
  const close = exact.length ? exact : voices.filter((voice) => voice.lang.toLowerCase().split(/[-_]/)[0] === base)
  return close.length ? (close[index % close.length] ?? null) : null
}

export function speakForBook(text: string, options: { lang?: string; rate?: number; voice?: number; sound: boolean }): Promise<{ spoken: boolean; note?: string }> {
  const rate = options.rate ?? 1
  const wait = (note?: string) => new Promise<{ spoken: boolean; note?: string }>((resolve) => window.setTimeout(() => resolve({ spoken: false, note }), readingMs(text, rate)))
  if (!options.sound) return wait("Sound is off.")
  if (!("speechSynthesis" in window)) return wait("This device cannot speak.")
  const voice = voiceFor(options.lang, options.voice ?? 0)
  if (options.lang && !voice) return wait(`This device has no ${languageName(options.lang)} voice yet. You can add one in your system's speech or language settings.`)
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text)
    if (voice) utterance.voice = voice
    if (options.lang) utterance.lang = options.lang
    utterance.rate = rate
    utterance.onend = () => resolve({ spoken: true })
    utterance.onerror = () => resolve({ spoken: false })
    window.speechSynthesis.speak(utterance)
  })
}

export function stopBookSpeech() {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel()
}
