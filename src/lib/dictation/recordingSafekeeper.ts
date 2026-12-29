import {
  createDictationSession,
  deleteDictationSession,
  uploadDictationChunk,
} from "@/api/dictationSessions"
import { DICTATION_SAMPLE_RATE } from "@/lib/dictation/pcmAudio"
import * as localStore from "@/lib/dictation/recordingStore"
import type { Result } from "@/types/common"

/**
 * Keeps dictation audio safe while it is being captured: every
 * SAFEKEEP_CHUNK_SAMPLES of PCM goes to the device's IndexedDB copy and, when
 * the `dictation_audio_upload` flag is on, to a backend dictation session. The
 * in-memory buffer that transcription reads is unchanged; this is the copy
 * that survives a reload, a crash, a dropped live connection or a failed
 * transcription.
 *
 * Nothing here may throw into the audio callback or block stop(): every
 * failure only turns the affected copy off.
 */

/** 3 s at 16 kHz mono: 96,000 bytes per chunk. */
export const SAFEKEEP_CHUNK_SAMPLES = DICTATION_SAMPLE_RATE * 3
/** Matches the backend's 10 minute session limit. */
export const SAFEKEEP_MAX_SAMPLES = DICTATION_SAMPLE_RATE * 600
const CHUNK_BYTES = SAFEKEEP_CHUNK_SAMPLES * 2
const UPLOAD_RETRY_DELAYS_MS = [500, 1500] as const

export interface SafekeeperDeps {
  store: Pick<
    typeof localStore,
    | "createRecording"
    | "appendChunk"
    | "markStopped"
    | "deleteRecording"
    | "markReleased"
  >
  createSession: (
    sampleRate: number
  ) => Promise<Result<{ sessionId: string; chunkMaxBytes?: number }>>
  uploadChunk: (
    sessionId: string,
    seq: number,
    pcm: Int16Array
  ) => Promise<Result<true>>
  deleteSession: (sessionId: string) => Promise<void>
  sleep: (ms: number) => Promise<void>
}

const defaultDeps: SafekeeperDeps = {
  store: localStore,
  createSession: (rate) => createDictationSession(rate),
  uploadChunk: (id, seq, pcm) => uploadDictationChunk(id, seq, pcm),
  deleteSession: deleteDictationSession,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

export interface SafekeeperOptions {
  uid: string
  /** Upload chunks to a backend dictation session as well. */
  upload: boolean
  deps?: Partial<SafekeeperDeps>
}

export interface UploadedSession {
  sessionId: string
  chunkCount: number
}

export class RecordingSafekeeper {
  private readonly deps: SafekeeperDeps
  private pending: Int16Array[] = []
  private pendingSamples = 0
  private totalSamples = 0
  private nextSeq = 0
  private localId: string | null = null
  private localChain: Promise<void>
  private uploadChain: Promise<void>
  private sessionId: string | null = null
  private uploadFailed: boolean
  // A failed device write ends the device copy there, so a recovered
  // recording is always a gap-free prefix rather than audio with holes.
  private localFailed = false
  private serverReleased = false
  // Input arrived after the cap and was dropped.
  private dropped = false
  private finished = false
  private discarded = false

  private constructor(
    options: SafekeeperOptions | null,
    adoptedLocalId: string | null,
    deps: SafekeeperDeps
  ) {
    this.deps = deps
    this.uploadFailed = !options?.upload
    if (options) {
      this.localChain = deps.store
        .createRecording(options.uid, DICTATION_SAMPLE_RATE)
        .then((id) => {
          this.localId = id
          // TLA+ counterexample (recordingSafekeeper.tla.ts):
          // Init -> callDiscard -> stepLocalSuccess
          if (id && this.discarded) {
            deps.store.markReleased(id)
          }
        })
        .catch(() => {})
      this.uploadChain = options.upload
        ? deps
            .createSession(DICTATION_SAMPLE_RATE)
            .then((result) => {
              const max = result.ok?.chunkMaxBytes
              if (!result.ok || (max !== undefined && max < CHUNK_BYTES)) {
                // A server that cannot take our chunk size cannot assemble
                // the recording; the WAV path covers it.
                this.uploadFailed = true
              } else {
                this.sessionId = result.ok.sessionId
              }
            })
            .catch(() => {
              this.uploadFailed = true
            })
        : Promise.resolve()
    } else {
      this.localId = adoptedLocalId
      this.localChain = Promise.resolve()
      this.uploadChain = Promise.resolve()
      this.finished = true
    }
  }

  /** Starts a new copy for a recording that is about to capture audio. */
  static begin(options: SafekeeperOptions): RecordingSafekeeper {
    return new RecordingSafekeeper(options, null, {
      ...defaultDeps,
      ...options.deps,
    })
  }

  /** Takes ownership of a copy left by an earlier recording (recovery). */
  static adopt(
    localId: string,
    deps: Partial<SafekeeperDeps> = {}
  ): RecordingSafekeeper {
    return new RecordingSafekeeper(null, localId, { ...defaultDeps, ...deps })
  }

  /** Called from the audio callback: cheap, never throws. */
  push(pcm: Int16Array): void {
    if (this.finished || pcm.length === 0) return
    const room = SAFEKEEP_MAX_SAMPLES - this.totalSamples
    if (room <= 0) {
      this.dropped = true
      return
    }
    if (pcm.length > room) this.dropped = true
    // A copy: the caller may reuse its buffer before this piece is taken.
    const piece = pcm.slice(0, room)
    this.pending.push(piece)
    this.pendingSamples += piece.length
    this.totalSamples += piece.length
    while (this.pendingSamples >= SAFEKEEP_CHUNK_SAMPLES) {
      this.emit(this.take(SAFEKEEP_CHUNK_SAMPLES))
    }
  }

  private take(samples: number): Int16Array {
    const out = new Int16Array(samples)
    let offset = 0
    while (offset < samples) {
      const head = this.pending[0]
      const need = samples - offset
      if (head.length <= need) {
        out.set(head, offset)
        offset += head.length
        this.pending.shift()
      } else {
        out.set(head.subarray(0, need), offset)
        this.pending[0] = head.subarray(need)
        offset += need
      }
    }
    this.pendingSamples -= samples
    return out
  }

  private emit(chunk: Int16Array): void {
    const seq = this.nextSeq++
    this.localChain = this.localChain.then(async () => {
      if (this.localId && !this.discarded && !this.localFailed) {
        const saved = await this.deps.store
          .appendChunk(this.localId, seq, chunk)
          .catch(() => false)
        if (!saved) this.localFailed = true
      }
    })
    // A throwing upload must not leave the chain rejected: later chunks,
    // uploadedSession() and the cleanup paths all wait on it.
    this.uploadChain = this.uploadChain
      .then(() => this.upload(seq, chunk))
      .catch(() => {
        this.uploadFailed = true
      })
  }

  private async upload(seq: number, chunk: Int16Array): Promise<void> {
    if (
      this.uploadFailed ||
      this.discarded ||
      this.serverReleased ||
      !this.sessionId
    ) {
      // Session creation failed or an earlier chunk was lost: the server copy
      // can no longer be assembled, so stop spending bandwidth on it.
      this.uploadFailed = true
      return
    }
    for (let attempt = 0; ; attempt++) {
      const result = await this.deps
        .uploadChunk(this.sessionId, seq, chunk)
        .catch((err: unknown) => ({ err }))
      if ("ok" in result && result.ok) return
      if (
        attempt >= UPLOAD_RETRY_DELAYS_MS.length ||
        this.discarded ||
        this.serverReleased
      ) {
        this.uploadFailed = true
        return
      }
      await this.deps.sleep(UPLOAD_RETRY_DELAYS_MS[attempt])
      // TLA+ counterexample (recordingSafekeeper.tla.ts):
      // Init -> pushChunk -> stepUploadStart -> stepUploadStart -> stepUploadChunkFail -> callReleaseServerCopy -> stepUploadRetryWake
      if (this.discarded || this.serverReleased || !this.sessionId) {
        this.uploadFailed = true
        return
      }
    }
  }

  /**
   * Writes the tail and marks the local copy stopped. Fast: it waits for the
   * device copy only, never for uploads.
   */
  async finish(): Promise<void> {
    if (this.finished) {
      await this.localChain
      return
    }
    this.finished = true
    if (this.pendingSamples > 0) this.emit(this.take(this.pendingSamples))
    // TLA+ counterexample (recordingSafekeeper.tla.ts):
    // Init -> stepLocalSuccess -> callFinish -> completeFinishLocalWait -> callDiscard -> stepLocalSuccess -> runMarkStopped
    // Chain markStopped onto localChain so discard()'s deleteRecording is serialized after it.
    this.localChain = this.localChain.then(async () => {
      if (this.localId && !this.discarded) {
        await this.deps.store
          .markStopped(this.localId, { truncated: this.dropped })
          .catch(() => {})
      }
    })
    await this.localChain
  }

  /**
   * The backend session holding the whole recording, once every chunk is
   * uploaded. Null when uploads are off, failed, or did not finish within
   * `timeoutMs`; the caller then uploads the WAV as before.
   */
  async uploadedSession(timeoutMs: number): Promise<UploadedSession | null> {
    if (
      this.discarded ||
      this.serverReleased ||
      (this.uploadFailed && !this.sessionId)
    ) {
      return null
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const drained = await Promise.race([
      this.uploadChain.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs)
      }),
    ])
    if (timer !== undefined) clearTimeout(timer)
    // TLA+ counterexample (recordingSafekeeper.tla.ts):
    // Init -> stepUploadStart -> callDiscard -> queryUploadedSession
    if (
      !drained ||
      this.discarded ||
      this.serverReleased ||
      this.uploadFailed ||
      !this.sessionId
    ) {
      return null
    }
    return { sessionId: this.sessionId, chunkCount: this.nextSeq }
  }

  /**
   * Keep the device copy for recovery but delete the server copy: recovery
   * re-sends from the device, so a session nothing can reach again would only
   * sit on the server until its TTL.
   */
  releaseServerCopy(): void {
    if (this.serverReleased) return
    this.serverReleased = true
    this.uploadFailed = true
    const deps = this.deps
    void this.uploadChain.then(() => {
      const id = this.sessionId
      this.sessionId = null
      return id ? deps.deleteSession(id) : undefined
    })
  }

  /** The recording's text reached the composer, or the person threw it away. */
  discard(): void {
    if (this.discarded) return
    this.discarded = true
    this.finished = true
    const deps = this.deps
    if (this.localId) deps.store.markReleased(this.localId)
    void this.localChain.then(() =>
      this.localId ? deps.store.deleteRecording(this.localId) : undefined
    )
    // TLA+ counterexample (recordingSafekeeper.tla.ts):
    // Init -> stepUploadStart -> callDiscard -> callReleaseServerCopy -> stepUploadStart -> stepUploadStart
    // Reuse releaseServerCopy() so server session teardown is single-shot and
    // marks the server copy released for uploadedSession().
    this.releaseServerCopy()
  }

  /** The capture ran past SAFEKEEP_MAX_SAMPLES, so the copies are cut short. */
  get truncated(): boolean {
    return this.dropped
  }

  get recordingId(): string | null {
    return this.localId
  }
}
