export const ELEVENLABS_SCRIBE_V3_LIVE_MODEL_ID = "scribe_v3_live"
export const ELEVENLABS_REALTIME_WS_URL =
  "wss://api.elevenlabs.io/v1/speech-to-text/realtime"

export type RealtimeCommitStrategy = "manual" | "vad" | "turn_prediction"

export interface RealtimeSocketLike {
  readonly readyState: number
  onopen: ((event: unknown) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  onclose: ((event: { code?: number; reason?: string }) => void) | null
  send: (data: string) => void
  close: (code?: number, reason?: string) => void
}

export type RealtimeSocketFactory = (url: string) => RealtimeSocketLike

export interface ElevenLabsRealtimeConfig {
  wsUrl?: string
  token: string
  modelId?: string
  sampleRate?: number
  audioFormat?: string
  commitStrategy?: RealtimeCommitStrategy
  languageCode?: string
  /** Other languages the speaker may use; with languageCode, detection is
   * limited to these (ElevenLabs `secondary_languages`). */
  secondaryLanguages?: readonly string[]
  connectTimeoutMs?: number
  maxBufferedChunks?: number
  createSocket?: RealtimeSocketFactory
}

export interface ElevenLabsRealtimeError {
  code: string
  message: string
}

export interface ElevenLabsRealtimeCallbacks {
  onSessionStarted?: (sessionId: string) => void
  onPartialTranscript?: (text: string) => void
  onCommittedTranscript?: (text: string) => void
  onWarning?: (warning: string) => void
  onError?: (error: ElevenLabsRealtimeError) => void
  onClose?: (event: {
    code?: number
    reason?: string
    expected: boolean
  }) => void
}

interface QueuedAudioChunk {
  audioBase64: string
  commit: boolean
  previousText?: string
}

const WS_OPEN = 1
const DEFAULT_CONNECT_TIMEOUT_MS = 6000
const DEFAULT_MAX_BUFFERED_CHUNKS = 64

const FATAL_SERVER_ERROR_TYPES = new Set([
  "error",
  "auth_error",
  "quota_exceeded",
  "commit_throttled",
  "unaccepted_terms",
  "rate_limited",
  "queue_overflow",
  "resource_exhausted",
  "session_time_limit_exceeded",
  "input_error",
  "invalid_request",
  "chunk_size_exceeded",
  "insufficient_audio_activity",
  "transcriber_error",
])

const NON_FATAL_COMMIT_CLOSE_ERRORS = new Set([
  "insufficient_audio_activity",
  "commit_throttled",
])

export function buildElevenLabsRealtimeUrl(
  config: Pick<
    ElevenLabsRealtimeConfig,
    | "wsUrl"
    | "token"
    | "modelId"
    | "audioFormat"
    | "commitStrategy"
    | "languageCode"
    | "secondaryLanguages"
  >
): string {
  const base = config.wsUrl || ELEVENLABS_REALTIME_WS_URL
  const url = new URL(base)
  if (
    url.protocol !== "wss:" &&
    !(
      url.protocol === "ws:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    )
  ) {
    throw new Error("Realtime speech-to-text requires a secure wss:// endpoint")
  }
  url.searchParams.set(
    "model_id",
    config.modelId || ELEVENLABS_SCRIBE_V3_LIVE_MODEL_ID
  )
  url.searchParams.set("token", config.token)
  url.searchParams.set("audio_format", config.audioFormat || "pcm_16000")
  url.searchParams.set("commit_strategy", config.commitStrategy || "vad")
  if (config.languageCode) {
    url.searchParams.set("language_code", config.languageCode)
    for (const lang of config.secondaryLanguages ?? []) {
      if (lang !== config.languageCode) {
        url.searchParams.append("secondary_languages", lang)
      }
    }
  }
  return url.toString()
}

export class ElevenLabsRealtimeClient {
  private readonly config: ElevenLabsRealtimeConfig
  private readonly callbacks: ElevenLabsRealtimeCallbacks
  private readonly sampleRate: number
  private readonly maxBufferedChunks: number

  private socket: RealtimeSocketLike | null = null
  private sessionStarted = false
  private firstChunkSent = false
  private closingExpected = false
  private committing = false
  private closed = false
  private bufferedChunks: QueuedAudioChunk[] = []
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private commitResolver: ((acknowledged: boolean) => void) | null = null
  private commitTimer: ReturnType<typeof setTimeout> | null = null
  private commitPromise: Promise<boolean> | null = null

  constructor(
    config: ElevenLabsRealtimeConfig,
    callbacks: ElevenLabsRealtimeCallbacks
  ) {
    this.config = config
    this.callbacks = callbacks
    this.sampleRate = config.sampleRate ?? 16000
    this.maxBufferedChunks =
      config.maxBufferedChunks ?? DEFAULT_MAX_BUFFERED_CHUNKS
  }

  get isStreaming(): boolean {
    return (
      !this.closed &&
      this.sessionStarted &&
      this.socket !== null &&
      this.socket.readyState === WS_OPEN
    )
  }

  connect(): void {
    if (this.socket || this.closed) return

    let wsUrl: string
    try {
      wsUrl = buildElevenLabsRealtimeUrl(this.config)
    } catch (err) {
      this.fail(
        "invalid_url",
        err instanceof Error ? err.message : "Invalid realtime URL"
      )
      return
    }

    const createSocket =
      this.config.createSocket ??
      ((url: string) => new WebSocket(url) as unknown as RealtimeSocketLike)

    let socket: RealtimeSocketLike
    try {
      socket = createSocket(wsUrl)
    } catch (err) {
      this.fail(
        "connection_failed",
        err instanceof Error ? err.message : "Could not open realtime socket"
      )
      return
    }

    this.socket = socket
    const timeoutMs = this.config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
    if (timeoutMs > 0) {
      this.connectTimer = setTimeout(() => {
        if (!this.sessionStarted && !this.closed) {
          this.fail(
            "connect_timeout",
            "Realtime dictation connection timed out"
          )
        }
      }, timeoutMs)
    }

    socket.onopen = () => {
      // Wait for server session_started before flushing queued chunks so we
      // never send audio into a rejected handshake.
    }

    socket.onmessage = (event) => {
      if (this.closed) return
      this.handleMessage(event.data)
    }

    socket.onerror = () => {
      if (this.closed || this.closingExpected) return
      this.fail("socket_error", "Realtime dictation connection failed")
    }

    socket.onclose = (event) => {
      this.clearConnectTimer()
      const wasExpected = this.closingExpected
      this.closed = true
      this.sessionStarted = false
      this.bufferedChunks = []
      this.resolveCommitWaiter(false)
      this.socket = null
      this.callbacks.onClose?.({
        code: event?.code,
        reason: event?.reason,
        expected: wasExpected,
      })
    }
  }

  sendAudioChunk(
    audioBase64: string,
    options?: { commit?: boolean; previousText?: string }
  ): void {
    // TLA+ counterexample (elevenLabsRealtimeClient.tla.ts):
    // Init -> connect -> socketOpens -> serverSessionStarted -> commitAndCloseStart -> sendAudioPlain
    if (this.closed || this.committing) return

    const chunk: QueuedAudioChunk = {
      audioBase64,
      commit: options?.commit ?? false,
      previousText: options?.previousText,
    }

    if (
      !this.sessionStarted ||
      !this.socket ||
      this.socket.readyState !== WS_OPEN
    ) {
      if (this.bufferedChunks.length >= this.maxBufferedChunks) {
        this.fail(
          "buffer_overflow",
          "Realtime dictation handshake buffer exceeded"
        )
        return
      }
      this.bufferedChunks.push(chunk)
      return
    }

    this.dispatchChunk(chunk)
  }

  async commitAndClose(timeoutMs = 800): Promise<boolean> {
    // TLA+ counterexample (elevenLabsRealtimeClient.tla.ts):
    // Init -> connect -> socketOpens -> serverSessionStarted -> commitAndCloseStart -> commitAndCloseStart
    if (this.commitPromise) return this.commitPromise
    if (this.closed || !this.socket) {
      this.close()
      return false
    }

    this.committing = true
    const run = (async (): Promise<boolean> => {
      let acknowledged = false

      if (this.sessionStarted && this.socket?.readyState === WS_OPEN) {
        this.dispatchChunk({ audioBase64: "", commit: true })
        if (!this.closed) {
          acknowledged = await new Promise<boolean>((resolve) => {
            this.commitResolver = resolve
            this.commitTimer = setTimeout(() => {
              this.resolveCommitWaiter(false)
            }, timeoutMs)
          })
        }
      }

      this.close()
      return acknowledged
    })()

    this.commitPromise = run
    try {
      return await run
    } finally {
      if (this.commitPromise === run) {
        this.commitPromise = null
      }
    }
  }

  close(): void {
    this.clearConnectTimer()
    this.resolveCommitWaiter(false)
    this.closingExpected = true
    this.closed = true
    this.sessionStarted = false
    this.bufferedChunks = []

    const socket = this.socket
    this.socket = null
    if (socket) {
      socket.onopen = null
      socket.onmessage = null
      socket.onerror = null
      socket.onclose = null
      try {
        socket.close(1000, "client_closed")
      } catch {
        // Ignore close errors on already-closed sockets.
      }
    }
  }

  private dispatchChunk(chunk: QueuedAudioChunk): void {
    if (!this.socket || this.socket.readyState !== WS_OPEN) return

    const payload: Record<string, unknown> = {
      message_type: "input_audio_chunk",
      audio_base_64: chunk.audioBase64,
      commit: chunk.commit,
      sample_rate: this.sampleRate,
    }

    // Per ElevenLabs AsyncAPI spec, previous_text may only accompany the first chunk.
    if (!this.firstChunkSent && chunk.previousText?.trim()) {
      payload.previous_text = chunk.previousText.trim()
    }
    this.firstChunkSent = true

    try {
      this.socket.send(JSON.stringify(payload))
    } catch (err) {
      if (!this.closingExpected) {
        this.fail(
          "send_failed",
          err instanceof Error ? err.message : "Failed to send audio chunk"
        )
      }
    }
  }

  private flushBufferedChunks(): void {
    if (this.bufferedChunks.length === 0) return
    const pending = this.bufferedChunks
    this.bufferedChunks = []
    for (const chunk of pending) {
      if (this.closed) break
      this.dispatchChunk(chunk)
    }
  }

  private handleMessage(rawData: unknown): void {
    if (typeof rawData !== "string") return

    let parsed: Record<string, unknown>
    try {
      const value: unknown = JSON.parse(rawData)
      if (!value || typeof value !== "object") return
      parsed = value as Record<string, unknown>
    } catch {
      return
    }

    const messageType =
      typeof parsed.message_type === "string" ? parsed.message_type : ""
    if (!messageType) return

    if (messageType === "session_started") {
      this.clearConnectTimer()
      this.sessionStarted = true
      const sessionId =
        typeof parsed.session_id === "string" ? parsed.session_id : ""
      // TLA+ counterexample (elevenLabsRealtimeClient.tla.ts):
      // Init -> connect -> socketOpens -> sendAudioWithPrevText -> serverSessionStartedWithReentrantSend
      // Flush pre-session buffered audio before onSessionStarted so reentrant
      // sends preserve strict FIFO order and single-shot previous_text.
      this.flushBufferedChunks()
      if (!this.closed) {
        this.callbacks.onSessionStarted?.(sessionId)
      }
      return
    }

    if (messageType === "partial_transcript") {
      const text = typeof parsed.text === "string" ? parsed.text : ""
      this.callbacks.onPartialTranscript?.(text)
      return
    }

    if (
      messageType === "committed_transcript" ||
      messageType === "committed_transcript_with_timestamps"
    ) {
      const text = typeof parsed.text === "string" ? parsed.text : ""
      // TLA+ counterexample (elevenLabsRealtimeClient.tla.ts):
      // Init -> connect -> socketOpens -> serverSessionStarted -> commitAndCloseStart -> serverCommittedTranscriptReentrantClose
      // Resolve the commit waiter before the callback so a reentrant close()
      // inside onCommittedTranscript cannot overwrite the true acknowledgement.
      if (this.committing) {
        this.resolveCommitWaiter(true)
      }
      this.callbacks.onCommittedTranscript?.(text)
      return
    }

    if (messageType === "warning") {
      const warning = typeof parsed.warning === "string" ? parsed.warning : ""
      if (warning) this.callbacks.onWarning?.(warning)
      return
    }

    if (FATAL_SERVER_ERROR_TYPES.has(messageType)) {
      if (this.committing && NON_FATAL_COMMIT_CLOSE_ERRORS.has(messageType)) {
        this.resolveCommitWaiter(messageType !== "commit_throttled")
        return
      }
      const message =
        typeof parsed.error === "string" && parsed.error.trim()
          ? parsed.error.trim()
          : `Realtime transcription error (${messageType})`
      this.fail(messageType, message)
    }
  }

  private fail(code: string, message: string): void {
    if (this.closed) return
    this.clearConnectTimer()
    this.resolveCommitWaiter(false)
    this.closed = true
    this.sessionStarted = false
    this.bufferedChunks = []

    const socket = this.socket
    this.socket = null
    if (socket) {
      socket.onopen = null
      socket.onmessage = null
      socket.onerror = null
      socket.onclose = null
      try {
        socket.close(1000, code)
      } catch {
        // Ignore teardown errors.
      }
    }

    this.callbacks.onError?.({ code, message })
  }

  private clearConnectTimer(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }
  }

  private resolveCommitWaiter(acknowledged: boolean): void {
    if (this.commitTimer !== null) {
      clearTimeout(this.commitTimer)
      this.commitTimer = null
    }
    const resolver = this.commitResolver
    this.commitResolver = null
    resolver?.(acknowledged)
  }
}
