import {
  Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
  useContext,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  ReadTarget,
  requestReadAloud,
  requestReadAloudStreaming,
  supportsStreamingAudio,
} from "@/api/readAloud"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useVoicePreference } from "@/hooks/useVoicePreference"
import { msg, useT } from "@/i18n"
import type { JSX } from "@solidjs/web"

interface UseReadAloud {
  isSupported: Accessor<boolean>
  isLoading: Accessor<boolean>
  isPlaying: Accessor<boolean>
  audioUrl: Accessor<string | null>
  error: Accessor<string | null>
  currentPairId: Accessor<string | null>
  currentTarget: Accessor<ReadTarget | null>
  transcript: Accessor<string | null>
  currentTime: Accessor<number>
  duration: Accessor<number>
  audioRef: Accessor<HTMLAudioElement | null>
  play: (pairID: string, target?: ReadTarget) => Promise<void>
  pause: () => void
  resume: () => void
  stop: () => void
  seek: (time: number) => void
  rewind: (seconds: number) => void
  forward: (seconds: number) => void
  isMessagePlaying: (pairID: string, target: ReadTarget) => boolean
}

const ReadAloudContext = createContext<UseReadAloud | null>(null)

interface ReadAloudProviderProps {
  children: JSX.Element
}

const audioTimingEvents = [
  "loadedmetadata",
  "durationchange",
  "progress",
  "loadeddata",
  "canplay",
  "timeupdate",
  "seeking",
  "seeked",
] as const

function getBufferedEnd(audio: HTMLAudioElement): number | null {
  try {
    const { buffered } = audio
    for (let i = buffered.length - 1; i >= 0; i--) {
      const end = buffered.end(i)
      if (Number.isFinite(end) && end > 0) return end
    }
  } catch {
    // Buffered ranges can be transiently unavailable while media is loading.
  }

  return null
}

function getDisplayDuration(audio: HTMLAudioElement): number {
  const duration =
    Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
  const bufferedEnd = getBufferedEnd(audio) ?? 0

  return Math.max(duration, bufferedEnd)
}

export function ReadAloudProvider(props: ReadAloudProviderProps) {
  const t = useT()
  const { user } = useAuth()
  const aiDataConsent = useAIDataConsent()
  const { voice } = useVoicePreference()
  const [audioRef, setAudioRef] = createSignal<HTMLAudioElement | null>(null)
  const [isLoading, setIsLoading] = createSignal(false)
  const [isPlaying, setIsPlaying] = createSignal(false)
  const [audioUrl, setAudioUrl] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [currentPairId, setCurrentPairId] = createSignal<string | null>(null)
  const [currentTarget, setCurrentTarget] = createSignal<ReadTarget | null>(
    null
  )
  const [transcript, setTranscript] = createSignal<string | null>(null)
  const [currentTime, setCurrentTime] = createSignal(0)
  const [duration, setDuration] = createSignal(0)
  let abortRef: AbortController | null = null
  let cleanupRef: (() => void) | null = null
  let timingInterval: ReturnType<typeof setInterval> | null = null

  const isSupported = createMemo(() => typeof Audio !== "undefined")

  createEffect(isSupported, (supported) => {
    // Use untrack to prevent this effect from re-running when audioRef changes.
    // Without untrack, setAudioRef(newAudio) triggers a re-run, and onCleanup
    // removes all event listeners before the second run completes.
    const audio = untrack(() => audioRef())
    if (!audio && supported) {
      const newAudio = new Audio()
      const syncAudioTiming = () => {
        const time = newAudio.currentTime
        setCurrentTime(Number.isFinite(time) && time > 0 ? time : 0)
        setDuration(getDisplayDuration(newAudio))
      }
      const startTimingSampler = () => {
        if (timingInterval !== null) return
        timingInterval = setInterval(syncAudioTiming, 250)
      }
      const stopTimingSampler = () => {
        if (timingInterval === null) return
        clearInterval(timingInterval)
        timingInterval = null
      }

      const onPlaying = () => {
        syncAudioTiming()
        startTimingSampler()
        setIsPlaying(true)
        setIsLoading(false)
      }
      const onPause = () => {
        syncAudioTiming()
        stopTimingSampler()
        setIsPlaying(false)
      }
      const onEnded = () => {
        stopTimingSampler()
        setIsPlaying(false)
        setCurrentTime(0)
        setDuration(getDisplayDuration(newAudio))
      }
      const onError = () => {
        stopTimingSampler()
        setError(t(msg("Audio playback error")))
        setIsPlaying(false)
      }

      newAudio.addEventListener("playing", onPlaying)
      newAudio.addEventListener("pause", onPause)
      newAudio.addEventListener("ended", onEnded)
      newAudio.addEventListener("error", onError)
      for (const event of audioTimingEvents) {
        newAudio.addEventListener(event, syncAudioTiming)
      }

      setAudioRef(newAudio)

      return () => {
        newAudio.removeEventListener("playing", onPlaying)
        newAudio.removeEventListener("pause", onPause)
        newAudio.removeEventListener("ended", onEnded)
        newAudio.removeEventListener("error", onError)
        for (const event of audioTimingEvents) {
          newAudio.removeEventListener(event, syncAudioTiming)
        }
        stopTimingSampler()
      }
    }
  })

  onCleanup(() => {
    const audio = audioRef()
    if (audio) {
      audio.pause()
      audio.src = ""
      audio.load()
    }
    cleanupRef?.()
    cleanupRef = null
    abortRef?.abort()
    if (timingInterval !== null) {
      clearInterval(timingInterval)
      timingInterval = null
    }
    setCurrentPairId(null)
    setCurrentTarget(null)
    setTranscript(null)
    setCurrentTime(0)
    setDuration(0)
  })

  const pause = () => {
    audioRef()?.pause()
  }

  const resume = () => {
    const audio = audioRef()
    if (audio && audio.src) {
      void audio.play()
    }
  }

  const stop = () => {
    abortRef?.abort()
    abortRef = null
    const audio = audioRef()
    if (audio) {
      audio.pause()
      audio.currentTime = 0
      audio.src = ""
      audio.load()
    }
    if (timingInterval !== null) {
      clearInterval(timingInterval)
      timingInterval = null
    }
    cleanupRef?.()
    cleanupRef = null
    setCurrentPairId(null)
    setCurrentTarget(null)
    setAudioUrl(null)
    setTranscript(null)
    setCurrentTime(0)
    setDuration(0)
  }

  const seek = (time: number) => {
    const audio = audioRef()
    if (audio) {
      audio.currentTime = Math.max(0, Math.min(time, duration()))
    }
  }

  const rewind = (seconds: number) => {
    const audio = audioRef()
    if (audio) {
      audio.currentTime = Math.max(0, audio.currentTime - seconds)
    }
  }

  const forward = (seconds: number) => {
    const audio = audioRef()
    if (audio) {
      audio.currentTime = Math.min(duration(), audio.currentTime + seconds)
    }
  }

  const isMessagePlaying = (pairID: string, target: ReadTarget) => {
    return currentPairId() === pairID && currentTarget() === target
  }

  const play = async (pairID: string, target: ReadTarget = "response") => {
    const currentUser = user()
    if (!currentUser?.uid) {
      setError(t(msg("Not authenticated")))
      return
    }
    setError(null)

    const consentGranted = await aiDataConsent.ensureAIDataConsent("read_aloud")
    if (!consentGranted) {
      setError(
        t(msg("AI processing permission is required before read aloud."))
      )
      toast.info(
        t(msg("AI processing permission is required before read aloud."))
      )
      return
    }

    // Check if we're trying to play the same audio that's currently loaded
    const isSameAudio = currentPairId() === pairID && currentTarget() === target

    const audio = audioRef()
    if (isSameAudio && audio && audio.src) {
      // Same audio, just resume if paused
      try {
        await audio.play()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
      return
    }

    // Different audio or no audio loaded - stop current and clean up first
    if (audio && !audio.paused) {
      audio.pause()
    }
    cleanupRef?.()
    cleanupRef = null

    // Clear transcript before setting new audio to avoid stale data during render
    setTranscript(null)
    setCurrentTime(0)
    setDuration(0)

    // Set current audio info and start loading
    setCurrentPairId(pairID)
    setCurrentTarget(target)
    setIsLoading(true)
    abortRef?.abort()
    const abort = new AbortController()
    abortRef = abort

    try {
      const currentAudio = audioRef()
      if (!currentAudio) return

      if (supportsStreamingAudio()) {
        // Streaming: audio starts playing after first chunk (~0.5s)
        const { transcript, cleanup } = await requestReadAloudStreaming(
          pairID,
          target,
          currentAudio,
          {
            signal: abort.signal,
            voice: voice(),
            onDurationChange: setDuration,
          }
        )
        cleanupRef = cleanup
        setAudioUrl(currentAudio.src)
        setTranscript(transcript)
      } else {
        // Non-streaming: sends stream=false so backend generates TTS,
        // uploads to storage, and returns a presigned URL as JSON.
        const { audioUrl, transcript } = await requestReadAloud(
          pairID,
          target,
          abort.signal,
          voice()
        )
        setAudioUrl(audioUrl)
        setTranscript(transcript)
        currentAudio.src = audioUrl
        await currentAudio.play()
      }
    } catch (e) {
      if (abort.signal.aborted) return
      setError(e instanceof Error ? e.message : String(e))
      // Clear current audio info on error
      setCurrentPairId(null)
      setCurrentTarget(null)
      setTranscript(null)
    } finally {
      setIsLoading(false)
    }
  }

  const value: UseReadAloud = {
    isSupported,
    isLoading,
    isPlaying,
    audioUrl,
    error,
    currentPairId,
    currentTarget,
    transcript,
    currentTime,
    duration,
    audioRef,
    play,
    pause,
    resume,
    stop,
    seek,
    rewind,
    forward,
    isMessagePlaying,
  }

  return <ReadAloudContext value={value}>{props.children}</ReadAloudContext>
}

export function useReadAloud(): UseReadAloud {
  const context = useContext(ReadAloudContext)
  if (!context) {
    throw new Error("useReadAloud must be used within a ReadAloudProvider")
  }
  return context
}
