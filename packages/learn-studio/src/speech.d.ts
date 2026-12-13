interface StudioSpeechAlternative {
  readonly transcript: string
}

interface StudioSpeechResult {
  readonly isFinal: boolean
  readonly length: number
  readonly [index: number]: StudioSpeechAlternative
}

interface StudioSpeechResultEvent extends Event {
  readonly resultIndex: number
  readonly results: { readonly length: number; readonly [index: number]: StudioSpeechResult }
}

interface StudioSpeechErrorEvent extends Event {
  readonly error: string
}

interface StudioSpeechRecognition extends EventTarget {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: StudioSpeechResultEvent) => void) | null
  onerror: ((event: StudioSpeechErrorEvent) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

interface Window {
  SpeechRecognition?: new () => StudioSpeechRecognition
  webkitSpeechRecognition?: new () => StudioSpeechRecognition
}
