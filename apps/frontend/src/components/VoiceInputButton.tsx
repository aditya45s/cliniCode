import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff } from 'lucide-react'

interface SpeechRecognitionAlternativeLike {
  transcript: string
  confidence: number
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean
  readonly length: number
  readonly [index: number]: SpeechRecognitionAlternativeLike
}

interface SpeechRecognitionResultListLike {
  readonly length: number
  readonly [index: number]: SpeechRecognitionResultLike
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number
  readonly results: SpeechRecognitionResultListLike
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string
  readonly message?: string
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike

function getSpeechRecognition(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor
    webkitSpeechRecognition?: SpeechRecognitionConstructor
  }
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null
}

function joinSpeech(base: string, addition: string): string {
  const trimmedAddition = addition.trim()
  if (!trimmedAddition) return base
  if (!base.trim()) return trimmedAddition
  const separator = /\s$/.test(base) ? '' : ' '
  return `${base}${separator}${trimmedAddition}`
}

function friendlyError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was denied. Please allow microphone permission in your browser settings.'
    case 'no-speech':
      return 'No speech was detected. Try speaking a little closer to your microphone.'
    case 'audio-capture':
      return 'No microphone was found. Please connect a microphone and try again.'
    case 'network':
      return 'Voice recognition needs an internet connection. Please check your network and try again.'
    case 'language-not-supported':
      return 'Selected language is not supported by your browser for voice input.'
    default:
      return 'Voice input could not start. Please try again or type your concern.'
  }
}

const LANGUAGES = [
  { code: 'en-IN', label: 'English (IN)' },
  { code: 'hi-IN', label: 'हिन्दी' },
  { code: 'en-US', label: 'English (US)' },
] as const

export interface VoiceInputButtonProps {
  value: string
  onChange: (next: string) => void
  onListeningChange?: (listening: boolean) => void
  onInterimChange?: (interim: string) => void
  onErrorChange?: (error: string) => void
  disabled?: boolean
}

export function VoiceInputButton({
  value,
  onChange,
  onListeningChange,
  onInterimChange,
  onErrorChange,
  disabled = false,
}: VoiceInputButtonProps) {
  const supported = getSpeechRecognition() !== null
  const [listening, setListening] = useState(false)
  const [lang, setLang] = useState<string>('en-IN')

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const valueRef = useRef(value)
  const onChangeRef = useRef(onChange)
  const onListeningRef = useRef(onListeningChange)
  const onInterimRef = useRef(onInterimChange)
  const onErrorRef = useRef(onErrorChange)
  const lastFinalIndexRef = useRef(-1)

  valueRef.current = value
  onChangeRef.current = onChange
  onListeningRef.current = onListeningChange
  onInterimRef.current = onInterimChange
  onErrorRef.current = onErrorChange

  useEffect(() => {
    return () => {
      const active = recognitionRef.current
      if (active) {
        active.onresult = null
        active.onerror = null
        active.onend = null
        try {
          active.abort()
        } catch {
          // Ignore abort errors on unmount
        }
        recognitionRef.current = null
      }
      onListeningRef.current?.(false)
      onInterimRef.current?.('')
    }
  }, [])

  const stopListening = () => {
    const active = recognitionRef.current
    if (!active) return
    try {
      active.stop()
    } catch {
      // Recognition may already be stopped
    }
  }

  const startListening = () => {
    const Recognition = getSpeechRecognition()
    if (!Recognition) {
      onErrorRef.current?.('Voice input is not supported in this browser. Try Chrome or Edge.')
      return
    }

    onErrorRef.current?.('')
    onInterimRef.current?.('')
    lastFinalIndexRef.current = -1

    const recognition = new Recognition()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = lang

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      const finalizedParts: string[] = []
      const interimParts: string[] = []

      for (let i = Math.max(0, event.resultIndex); i < event.results.length; i += 1) {
        const result = event.results[i]
        const transcript = result[0]?.transcript ?? ''
        if (!transcript) continue
        if (result.isFinal) {
          if (i > lastFinalIndexRef.current) {
            finalizedParts.push(transcript)
            lastFinalIndexRef.current = i
          }
        } else {
          interimParts.push(transcript)
        }
      }

      if (finalizedParts.length > 0) {
        const nextValue = joinSpeech(valueRef.current, finalizedParts.join(' '))
        valueRef.current = nextValue
        onChangeRef.current(nextValue)
      }

      onInterimRef.current?.(interimParts.join(' ').trim())
    }

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (event.error === 'aborted') return
      onErrorRef.current?.(friendlyError(event.error))
    }

    recognition.onend = () => {
      recognitionRef.current = null
      setListening(false)
      onListeningRef.current?.(false)
      onInterimRef.current?.('')
    }

    recognitionRef.current = recognition
    try {
      recognition.start()
      setListening(true)
      onListeningRef.current?.(true)
    } catch {
      recognitionRef.current = null
      setListening(false)
      onListeningRef.current?.(false)
      onErrorRef.current?.('Voice input could not start. Please try again or type your concern.')
    }
  }

  const toggleListening = () => {
    if (disabled) return
    if (listening) {
      stopListening()
    } else {
      startListening()
    }
  }

  if (!supported) {
    return (
      <span className="voice-unsupported" title="Use Chrome, Edge, or Safari to dictate your symptoms">
        <MicOff size={15} /> Voice input not supported in this browser
      </span>
    )
  }

  return (
    <div className="voice-controls">
      <button
        type="button"
        className={`voice-button ${listening ? 'listening' : ''}`}
        onClick={toggleListening}
        disabled={disabled}
        aria-pressed={listening}
        aria-label={listening ? 'Stop voice input' : 'Start voice input'}
      >
        {listening ? (
          <>
            <span className="voice-dot" aria-hidden="true" />
            <MicOff size={15} />
            Stop listening
          </>
        ) : (
          <>
            <Mic size={15} />
            Voice input
          </>
        )}
      </button>
      <select
        className="voice-lang"
        value={lang}
        onChange={event => setLang(event.target.value)}
        disabled={disabled || listening}
        aria-label="Voice input language"
      >
        {LANGUAGES.map(option => (
          <option key={option.code} value={option.code}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}
