import {
  Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  JSX,
  onCleanup,
  untrack,
  useContext,
} from "solid-js"
import {
  ReadTarget,
  requestReadAloud,
  requestReadAloudStreaming,
  supportsStreamingAudio,
} from "@/api/readAloud"
import { useAuth } from "@/hooks/useAuth"
import { useVoicePreference } from "@/hooks/useVoicePreference"

export interface UseReadAloud {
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

export function ReadAloudProvider(props: ReadAloudProviderProps) {
  const { user } = useAuth()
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

  const isSupported = createMemo(() => typeof Audio !== "undefined")

  createEffect(() => {
    // Use untrack to prevent this effect from re-running when audioRef changes.
    // Without untrack, setAudioRef(newAudio) triggers a re-run, and onCleanup
    // removes all event listeners before the second run completes.
    const audio = untrack(() => audioRef())
    if (!audio && isSupported()) {
      const newAudio = new Audio()

      const onPlaying = () => {
        setIsPlaying(true)
        setIsLoading(false)
      }
      const onPause = () => setIsPlaying(false)
      const onEnded = () => {
        setIsPlaying(false)
        setCurrentTime(0)
      }
      const onError = () => {
        setError("Audio playback error")
        setIsPlaying(false)
      }
      const onLoadedMetadata = () => {
        setDuration(newAudio.duration)
      }
      const onTimeUpdate = () => {
        setCurrentTime(newAudio.currentTime)
      }

      newAudio.addEventListener("playing", onPlaying)
      newAudio.addEventListener("pause", onPause)
      newAudio.addEventListener("ended", onEnded)
      newAudio.addEventListener("error", onError)
      newAudio.addEventListener("loadedmetadata", onLoadedMetadata)
      newAudio.addEventListener("timeupdate", onTimeUpdate)

      setAudioRef(newAudio)

      onCleanup(() => {
        newAudio.removeEventListener("playing", onPlaying)
        newAudio.removeEventListener("pause", onPause)
        newAudio.removeEventListener("ended", onEnded)
        newAudio.removeEventListener("error", onError)
        newAudio.removeEventListener("loadedmetadata", onLoadedMetadata)
        newAudio.removeEventListener("timeupdate", onTimeUpdate)
      })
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
      setError("Not authenticated")
      return
    }
    setError(null)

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
          abort.signal,
          voice()
        )
        cleanupRef = cleanup
        setAudioUrl(currentAudio.src)
        setTranscript(transcript)
      } else {
        // Fallback: wait for full audio then play
        const { audioUrl, transcript } = await requestReadAloud(
          pairID,
          target,
          abort.signal,
          voice()
        )
        // Track blob URLs for cleanup to prevent memory leaks
        if (audioUrl.startsWith("blob:")) {
          cleanupRef = () => URL.revokeObjectURL(audioUrl)
        }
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

  return (
    <ReadAloudContext.Provider value={value}>
      {props.children}
    </ReadAloudContext.Provider>
  )
}

export function useReadAloud(): UseReadAloud {
  const context = useContext(ReadAloudContext)
  if (!context) {
    throw new Error("useReadAloud must be used within a ReadAloudProvider")
  }
  return context
}
