import { z } from "zod"
import {
  type TranscriptionResponse,
  TranscriptionResponseSchema,
} from "@/api/transcription"
import { getSpeechLanguages } from "@/lib/dictation/speechLanguages"
import { TranscriptionEmptyError } from "@/lib/dictation/transcriptionErrors"
import { DAILY_LIMIT_CODE } from "@/lib/errors/limitRefusal"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * Client for the backend's dictation sessions (flag `dictation_audio_upload`):
 * audio is uploaded in numbered chunks while the person talks, so the server
 * already holds the recording when they stop and transcription does not depend
 * on one large upload at the end. The server keeps the audio for 24 hours or
 * until DELETE.
 */

const SessionSchema = z.object({
  sessionId: z.string().min(1),
  // A missing or unreadable limit reads as 0, which the safekeeper treats as
  // "cannot take our chunks" and so skips uploads; never as "no limit".
  chunkMaxBytes: z.number().int().positive().catch(0),
})

export type DictationSession = z.infer<typeof SessionSchema>

/** The server is missing chunks; upload the WAV to /transcribe instead. */
export class DictationChunksMissingError extends Error {
  constructor() {
    super("Dictation session is missing audio chunks")
    this.name = "DictationChunksMissingError"
  }
}

function errorCode(text: string): string | undefined {
  try {
    const body: unknown = JSON.parse(text)
    if (typeof body === "object" && body !== null) {
      const code = (body as { code?: unknown }).code
      return typeof code === "string" ? code : undefined
    }
  } catch {
    // not JSON
  }
  return undefined
}

const base = (userID: string, sessionId?: string) =>
  `/api/v4/users/${userID}/dictation/sessions` +
  (sessionId ? `/${encodeURIComponent(sessionId)}` : "")

export async function createDictationSession(
  sampleRate: number,
  signal?: AbortSignal
): Promise<Result<DictationSession>> {
  try {
    const response = await fetchWithDittoHeaders((uid) => base(uid), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sampleRate }),
      signal,
    })
    if (!response.ok) {
      return {
        err: new Error(
          `Dictation upload unavailable (HTTP ${response.status})`
        ),
      }
    }
    const parsed = SessionSchema.safeParse(await response.json())
    if (!parsed.success) {
      return { err: new Error("Invalid dictation session response") }
    }
    return { ok: parsed.data }
  } catch (error) {
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}

export async function uploadDictationChunk(
  sessionId: string,
  seq: number,
  pcm: Int16Array,
  signal?: AbortSignal
): Promise<Result<true>> {
  try {
    // A copy, so the body is exactly this chunk's bytes even when `pcm` is a
    // view into a larger buffer.
    const body = new Blob([pcm.slice().buffer], {
      type: "application/octet-stream",
    })
    const response = await fetchWithDittoHeaders(
      (uid) => `${base(uid, sessionId)}/chunks/${seq}`,
      { method: "PUT", body, signal }
    )
    if (!response.ok) {
      return {
        err: new Error(`Chunk upload failed (HTTP ${response.status})`),
      }
    }
    return { ok: true }
  } catch (error) {
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}

/** Bounds the server-side transcription; on timeout the caller uses the WAV. */
export const SESSION_TRANSCRIBE_TIMEOUT_MS = 90_000

/** AbortSignal.timeout, with a fallback for WebViews that predate it. */
export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms)
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}

export async function transcribeDictationSession(
  sessionId: string,
  chunkCount: number,
  languages: readonly string[] = getSpeechLanguages(),
  signal: AbortSignal = timeoutSignal(SESSION_TRANSCRIBE_TIMEOUT_MS)
): Promise<Result<TranscriptionResponse>> {
  try {
    const response = await fetchWithDittoHeaders(
      (uid) => `${base(uid, sessionId)}/transcribe`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chunkCount, languages: [...languages] }),
        signal,
      }
    )
    if (!response.ok) {
      const text = await response.text()
      const code = errorCode(text)
      if (response.status === 422 && code === "transcription_empty") {
        return { err: new TranscriptionEmptyError() }
      }
      if (response.status === 409 || code === "dictation_chunks_missing") {
        return { err: new DictationChunksMissingError() }
      }
      if (code === DAILY_LIMIT_CODE) {
        return { err: parseDittoErrorResponse(response, text) }
      }
      return {
        err: new Error(`Transcription failed (HTTP ${response.status})`),
      }
    }
    const parsed = TranscriptionResponseSchema.safeParse(await response.json())
    if (!parsed.success) {
      return { err: new Error("Invalid transcription response") }
    }
    if (parsed.data.text.trim() === "") {
      return { err: new TranscriptionEmptyError() }
    }
    return { ok: parsed.data }
  } catch (error) {
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}

/** Best-effort: the server deletes the audio after 24 hours regardless. */
export async function deleteDictationSession(sessionId: string): Promise<void> {
  try {
    await fetchWithDittoHeaders((uid) => base(uid, sessionId), {
      method: "DELETE",
    })
  } catch {
    // ignore
  }
}
