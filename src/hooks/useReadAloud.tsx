import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  createContext,
  useContext,
  ReactNode,
} from "react"
import { requestReadAloud, ReadTarget } from "@/api/readAloud"
import { useAuth } from "@/hooks/useAuth"

export interface UseReadAloud {
  isSupported: boolean
  isLoading: boolean
  isPlaying: boolean
  audioUrl: string | null
  error: string | null
  currentPairId: string | null
  currentTarget: ReadTarget | null
  transcript: string | null
  currentTime: number
  duration: number
  audioRef: React.RefObject<HTMLAudioElement>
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

export function ReadAloudProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [currentPairId, setCurrentPairId] = useState<string | null>(null)
  const [currentTarget, setCurrentTarget] = useState<ReadTarget | null>(null)
  const [transcript, setTranscript] = useState<string | null>(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const abortRef = useRef<AbortController | null>(null)

  const isSupported = useMemo(() => typeof Audio !== "undefined", [])

  useEffect(() => {
    if (!audioRef.current && isSupported) {
      audioRef.current = new Audio()
      audioRef.current.addEventListener("playing", () => setIsPlaying(true))
      audioRef.current.addEventListener("pause", () => setIsPlaying(false))
      audioRef.current.addEventListener("ended", () => {
        setIsPlaying(false)
        setCurrentTime(0)
      })
      audioRef.current.addEventListener("error", () => {
        setError("Audio playback error")
        setIsPlaying(false)
      })
      audioRef.current.addEventListener("loadedmetadata", () => {
        if (audioRef.current) {
          setDuration(audioRef.current.duration)
        }
      })
      audioRef.current.addEventListener("timeupdate", () => {
        if (audioRef.current) {
          setCurrentTime(audioRef.current.currentTime)
        }
      })
    }
    return () => {
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current.src = ""
        audioRef.current.load()
      }
      abortRef.current?.abort()
      setCurrentPairId(null)
      setCurrentTarget(null)
      setTranscript(null)
      setCurrentTime(0)
      setDuration(0)
    }
  }, [isSupported])

  const pause = useCallback(() => {
    audioRef.current?.pause()
  }, [])

  const resume = useCallback(() => {
    if (audioRef.current && audioRef.current.src) {
      void audioRef.current.play()
    }
  }, [])

  const stop = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.currentTime = 0
    }
    setCurrentPairId(null)
    setCurrentTarget(null)
    setAudioUrl(null)
    setTranscript(null)
    setCurrentTime(0)
    setDuration(0)
  }, [])

  const seek = useCallback(
    (time: number) => {
      if (audioRef.current) {
        audioRef.current.currentTime = Math.max(0, Math.min(time, duration))
      }
    },
    [duration]
  )

  const rewind = useCallback((seconds: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = Math.max(
        0,
        audioRef.current.currentTime - seconds
      )
    }
  }, [])

  const forward = useCallback(
    (seconds: number) => {
      if (audioRef.current) {
        audioRef.current.currentTime = Math.min(
          duration,
          audioRef.current.currentTime + seconds
        )
      }
    },
    [duration]
  )

  const isMessagePlaying = useCallback(
    (pairID: string, target: ReadTarget) => {
      return currentPairId === pairID && currentTarget === target
    },
    [currentPairId, currentTarget]
  )

  const play = useCallback(
    async (pairID: string, target: ReadTarget = "response") => {
      if (!user?.uid) {
        setError("Not authenticated")
        return
      }
      setError(null)

      // Check if we're trying to play the same audio that's currently loaded
      const isSameAudio = currentPairId === pairID && currentTarget === target

      if (isSameAudio && audioRef.current && audioRef.current.src) {
        // Same audio, just resume if paused
        try {
          await audioRef.current.play()
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        }
        return
      }

      // Different audio or no audio loaded - stop current audio first
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause()
      }

      // Set current audio info and start loading
      setCurrentPairId(pairID)
      setCurrentTarget(target)
      setIsLoading(true)
      abortRef.current?.abort()
      const abort = new AbortController()
      abortRef.current = abort

      try {
        const res = await requestReadAloud(
          user.uid,
          pairID,
          target,
          abort.signal
        )

        // Backend now always returns JSON with URL and optional transcript
        const data = (await res.json()) as { url?: string; transcript?: string }
        const url = data.url
        if (!url) throw new Error("Invalid response: missing url")

        setAudioUrl(url)
        setTranscript(data.transcript || null)

        if (audioRef.current) {
          audioRef.current.src = url
          await audioRef.current.play()
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        // Clear current audio info on error
        setCurrentPairId(null)
        setCurrentTarget(null)
      } finally {
        setIsLoading(false)
      }
    },
    [user?.uid, currentPairId, currentTarget]
  )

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
      {children}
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
