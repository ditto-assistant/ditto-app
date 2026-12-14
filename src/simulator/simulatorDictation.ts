/**
 * Simulated voice capture: the composer's real dictation path (mic button,
 * waveform, live transcript, "Send dictated message") run against a scripted
 * speaker instead of a microphone and ElevenLabs.
 *
 * Nothing changes until a script is set, with
 * `__dittoSimulator.setDictationScript({...})` or by a scenario (see
 * scenarios/oaxacaTrip.ts). Then:
 *
 * - `POST /transcribe/realtime-token` returns a token whose `wsUrl` points at
 *   {@link SIM_DICTATION_HOST}, and `window.WebSocket` hands that one URL a
 *   {@link ScriptedDictationSocket}. It speaks the ElevenLabs realtime
 *   protocol (`session_started`, `partial_transcript`,
 *   `committed_transcript`; see src/lib/dictation/elevenLabsRealtimeClient.ts)
 *   and reveals the words at their scripted times, so the live transcript
 *   grows the way it does for a real speaker.
 * - The batch fallback (`POST /transcribe`) returns the script's text.
 * - With `audioURL`, `getUserMedia({audio})` returns a stream that plays that
 *   recording, so the waveform moves with the actual voice. Nothing is played
 *   through the speakers. Without it, the browser's own microphone (or a
 *   `--use-fake-device-for-media-stream` device) is used.
 *
 * Word times are milliseconds from the moment the microphone opens, which is
 * also when `audioURL` starts. A recorder that voiced the line with
 * ElevenLabs can pass its character alignment through
 * {@link dictationWordsFromAlignment}.
 */

export const SIM_DICTATION_HOST = "dictation.simulator.invalid"
export const SIM_DICTATION_WS_URL = `wss://${SIM_DICTATION_HOST}/v1/speech-to-text/realtime`

export interface DictationWord {
  text: string
  /** Milliseconds after the microphone opens. */
  atMs: number
}

export interface DictationScript {
  text: string
  /** Defaults to an even, conversational pace (see {@link pacedWords}). */
  words?: DictationWord[]
  /** A recording to feed the microphone (same-origin, data: or blob: URL). */
  audioURL?: string
  /** Delay before the first word when `words` is omitted. */
  leadInMs?: number
}

let script: DictationScript | null = null
/** When the microphone last opened (performance.now()). */
let micOpenedAt: number | null = null

export function setSimulatorDictationScript(next: DictationScript | null) {
  script = next ? { ...next, words: next.words ?? pacedWords(next) } : null
}

export const simulatorDictationScript = (): DictationScript | null => script

/** Test-only: forget the script and the microphone clock. */
export function resetSimulatorDictation() {
  script = null
  micOpenedAt = null
}

/** About 2.6 words a second, a relaxed speaking pace. */
export function pacedWords(s: Pick<DictationScript, "text" | "leadInMs">) {
  const lead = s.leadInMs ?? 450
  return s.text
    .split(/\s+/)
    .filter(Boolean)
    .map((text, i) => ({ text, atMs: lead + i * 380 }))
}

/**
 * Word start times from an ElevenLabs `with-timestamps` alignment
 * (`{text, start}` with one start in seconds per character).
 */
export function dictationWordsFromAlignment(
  alignment: { text: string; start: number[] },
  offsetMs = 0
): DictationWord[] {
  const words: DictationWord[] = []
  const re = /\S+/g
  for (let m = re.exec(alignment.text); m; m = re.exec(alignment.text)) {
    const start = alignment.start[m.index]
    if (typeof start !== "number") continue
    words.push({ text: m[0], atMs: Math.round(start * 1000) + offsetMs })
  }
  return words
}

/** The words heard by `elapsedMs` after the mic opened. */
export function heardText(s: DictationScript, elapsedMs: number): string {
  return (s.words ?? pacedWords(s))
    .filter((w) => w.atMs <= elapsedMs)
    .map((w) => w.text)
    .join(" ")
}

const lastWordAt = (s: DictationScript) =>
  Math.max(0, ...(s.words ?? pacedWords(s)).map((w) => w.atMs))

/** `POST /transcribe/realtime-token` while a script is set. */
export function simulatorRealtimeToken() {
  if (!script) return null
  return {
    // Not a credential: the scripted socket ignores it.
    token: ["sim", "dictation"].join("-"),
    modelId: "scribe_v3_live",
    wsUrl: SIM_DICTATION_WS_URL,
    sampleRate: 16000,
    audioFormat: "pcm_16000",
    commitStrategy: "vad" as const,
  }
}

/** `POST /transcribe` (batch fallback) while a script is set. */
export const simulatorBatchTranscript = (): string | null =>
  script ? script.text : null

const OPEN = 1
const CLOSED = 3

/**
 * The ElevenLabs realtime socket, played from the script. Partials follow the
 * words as they are spoken; the full line commits once the speaker pauses
 * (as VAD does) or when the client commits on stop.
 */
export class ScriptedDictationSocket extends EventTarget {
  readyState = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null
  private timers: ReturnType<typeof setTimeout>[] = []
  private committed = ""
  private lastPartial = ""
  private readonly t0: number

  constructor(
    readonly url: string,
    private readonly s: DictationScript,
    private readonly now: () => number = () => performance.now(),
    openedAt: number | null = micOpenedAt
  ) {
    super()
    const t0 = openedAt ?? this.now()
    this.t0 = t0
    this.later(20, () => {
      this.readyState = OPEN
      this.onopen?.({})
      this.dispatchEvent(new Event("open"))
      this.emit({
        message_type: "session_started",
        session_id: "sim-dictation",
      })
      for (const word of s.words ?? pacedWords(s)) {
        this.later(t0 + word.atMs - this.now(), () => this.partial())
      }
      this.later(t0 + lastWordAt(s) + 700 - this.now(), () => this.commit())
    })
  }

  private elapsed() {
    return this.now() - this.t0
  }

  private later(ms: number, fn: () => void) {
    this.timers.push(setTimeout(fn, Math.max(0, ms)))
  }

  private emit(message: Record<string, unknown>) {
    if (this.readyState !== OPEN) return
    const data = JSON.stringify(message)
    this.onmessage?.({ data })
    this.dispatchEvent(new MessageEvent("message", { data }))
  }

  private pending() {
    const heard = heardText(this.s, this.elapsed())
    return heard.slice(this.committed.length).trim()
  }

  private partial() {
    const text = this.pending()
    if (!text || text === this.lastPartial) return
    this.lastPartial = text
    this.emit({ message_type: "partial_transcript", text })
  }

  private commit() {
    const text = this.pending()
    this.emit({ message_type: "committed_transcript", text })
    if (text)
      this.committed = `${this.committed}${this.committed ? " " : ""}${text}`
    this.lastPartial = ""
  }

  send(data: string) {
    if (this.readyState !== OPEN) return
    try {
      const message = JSON.parse(data) as { commit?: boolean }
      // Answered on a later tick, as the network does: the client starts
      // waiting for the acknowledgement only after it sends the commit.
      if (message.commit) this.later(60, () => this.commit())
    } catch {
      // Audio chunks only; nothing to answer.
    }
  }

  close(code = 1000, reason = "") {
    if (this.readyState === CLOSED) return
    for (const timer of this.timers) clearTimeout(timer)
    this.timers = []
    this.readyState = CLOSED
    this.onclose?.({ code, reason })
    this.dispatchEvent(new CloseEvent("close", { code, reason }))
  }
}

/** A microphone stream that plays `audioURL` (silently) into the app. */
async function scriptedMicrophone(audioURL: string): Promise<MediaStream> {
  const context = new AudioContext()
  if (context.state === "suspended") await context.resume().catch(() => {})
  const response = await fetch(audioURL)
  const buffer = await context.decodeAudioData(await response.arrayBuffer())
  const source = context.createBufferSource()
  source.buffer = buffer
  const destination = context.createMediaStreamDestination()
  source.connect(destination)
  source.start()
  const [track] = destination.stream.getAudioTracks()
  // Stopping the track (the recorder does on stop) ends the playback.
  const stop = track?.stop.bind(track)
  if (track && stop)
    track.stop = () => {
      stop()
      try {
        source.stop()
      } catch {
        // already ended
      }
      void context.close().catch(() => {})
    }
  return destination.stream
}

/** The device the scripted speaker appears as. */
export const SIMULATED_MICROPHONE = {
  deviceId: "sim-dictation",
  groupId: "sim-dictation",
  kind: "audioinput",
  label: "Simulated microphone",
  toJSON() {
    return this
  },
} as MediaDeviceInfo

let installed = false

/** Routes the scripted socket URL and, with `audioURL`, the microphone. */
export function installSimulatorDictation() {
  if (installed || typeof window === "undefined") return
  installed = true
  const NativeWebSocket = window.WebSocket
  const Patched = function (
    this: unknown,
    url: string | URL,
    protocols?: string | string[]
  ) {
    const href = String(url)
    if (script && new URL(href).host === SIM_DICTATION_HOST)
      return new ScriptedDictationSocket(href, script)
    return new NativeWebSocket(url, protocols)
  } as unknown as typeof WebSocket
  Object.assign(Patched, {
    CONNECTING: 0,
    OPEN: 1,
    CLOSING: 2,
    CLOSED: 3,
  })
  Patched.prototype = NativeWebSocket.prototype
  window.WebSocket = Patched

  const media = navigator.mediaDevices
  if (!media?.getUserMedia) return
  // A scripted speaker is a microphone, even on a machine without one (or
  // one the browser may not list), so the composer offers dictation.
  if (media.enumerateDevices) {
    const nativeEnumerate = media.enumerateDevices.bind(media)
    media.enumerateDevices = async () => {
      const devices = await nativeEnumerate().catch(() => [])
      if (!script || devices.some((d) => d.kind === "audioinput"))
        return devices
      return [...devices, SIMULATED_MICROPHONE]
    }
  }
  const nativeGetUserMedia = media.getUserMedia.bind(media)
  media.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    if (script && constraints?.audio && !constraints.video) {
      if (script.audioURL) {
        // Word timings are relative to playback, which starts only after
        // the recording has been fetched and decoded.
        const stream = await scriptedMicrophone(script.audioURL)
        micOpenedAt = performance.now()
        return stream
      }
      micOpenedAt = performance.now()
      const stream = await nativeGetUserMedia(constraints)
      micOpenedAt = performance.now()
      return stream
    }
    return nativeGetUserMedia(constraints)
  }
}

if (import.meta.env.VITE_SIMULATOR && typeof window !== "undefined")
  installSimulatorDictation()
