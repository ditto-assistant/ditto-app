import { z } from "zod"
import { getSpeechLanguages } from "@/lib/dictation/speechLanguages"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { DAILY_LIMIT_CODE } from "@/lib/errors/limitRefusal"
import { getErrorCode } from "@/types/errors"
import { TranscriptionEmptyError } from "@/lib/dictation/transcriptionErrors"
import type { Result } from "@/types/common"

export const TranscriptionResponseSchema = z.object({
  text: z.string(),
  // Set only when the backend's voice_transcription_fallback flag is on.
  // Advisory only; an unknown value must never reject a good transcript.
  provider: z.string().optional().catch(undefined),
  fallbackReason: z.string().optional().catch(undefined),
  // The text looks implausibly short for the recording: keep the audio and
  // let the person decide instead of auto-sending it.
  lowConfidence: z.boolean().optional().catch(undefined),
})

function isTranscriptionEmptyBody(errorText: string): boolean {
  try {
    const body: unknown = JSON.parse(errorText)
    return (
      typeof body === "object" &&
      body !== null &&
      (body as { code?: unknown }).code === "transcription_empty"
    )
  } catch {
    return false
  }
}

export type TranscriptionResponse = z.infer<typeof TranscriptionResponseSchema>

const RealtimeTranscriptionTokenSchema = z.object({
  token: z.string().min(1),
  modelId: z.string().min(1),
  wsUrl: z.string().min(1),
  sampleRate: z.number().int().positive(),
  audioFormat: z.string().min(1),
  commitStrategy: z.enum(["manual", "vad", "turn_prediction"]).default("vad"),
})

export type RealtimeTranscriptionToken = z.infer<
  typeof RealtimeTranscriptionTokenSchema
>

export async function requestRealtimeTranscriptionToken(
  signal?: AbortSignal
): Promise<Result<RealtimeTranscriptionToken>> {
  try {
    const response = await fetchWithDittoHeaders(
      (userID) => `/api/v4/users/${userID}/transcribe/realtime-token`,
      { method: "POST", signal }
    )

    if (!response.ok) {
      return {
        err: new Error(
          `Realtime transcription unavailable (HTTP ${response.status})`
        ),
      }
    }

    const contentType = response.headers.get("content-type") || ""
    if (!contentType.includes("application/json")) {
      return {
        err: new Error("Realtime transcription endpoint not available"),
      }
    }

    const data = await response.json()
    const parsed = RealtimeTranscriptionTokenSchema.safeParse(data)
    if (!parsed.success) {
      return { err: new Error("Invalid realtime transcription token response") }
    }
    return { ok: parsed.data }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { err: error }
    }
    console.error("[requestRealtimeTranscriptionToken] Error:", error)
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}

function getTranscriptionErrorMessage(
  response: Response,
  errorText: string
): string {
  const normalizedText = errorText.trim().toLowerCase()

  if (
    response.status === 400 &&
    (normalizedText.includes("too long") ||
      normalizedText.includes("duration") ||
      normalizedText.includes("60"))
  ) {
    return "Audio is too long to transcribe. You can attach and send it instead."
  }

  return `Transcription failed (HTTP ${response.status})`
}

export async function transcribeAudio(
  audioFile: File,
  languages: readonly string[] = getSpeechLanguages()
): Promise<Result<TranscriptionResponse>> {
  try {
    const formData = new FormData()
    formData.append("audio", audioFile)
    // The user's languages, primary first: the backend re-transcribes in the
    // primary when Whisper detects a language outside this list (FB-106).
    if (languages.length > 0) {
      formData.append("languages", languages.join(","))
    }

    const response = await fetchWithDittoHeaders(
      (userID) => `/api/v4/users/${userID}/transcribe`,
      { method: "POST", body: formData }
    )

    if (!response.ok) {
      const errorText = await response.text()
      if (response.status === 422 && isTranscriptionEmptyBody(errorText)) {
        return { err: new TranscriptionEmptyError() }
      }
      const refused = parseDittoErrorResponse(response, errorText)
      if (getErrorCode(refused) === DAILY_LIMIT_CODE) return { err: refused }
      return {
        err: new Error(getTranscriptionErrorMessage(response, errorText)),
      }
    }

    const contentType = response.headers.get("content-type") || ""
    if (!contentType.includes("application/json")) {
      return { err: new Error("Transcription endpoint not available") }
    }

    const data = await response.json()
    const parsed = TranscriptionResponseSchema.safeParse(data)
    if (!parsed.success) {
      return { err: new Error("Invalid transcription response") }
    }
    // An empty 200 used to insert nothing and close the recorder, dropping
    // the recording without a word. Treat it as a failure that keeps audio.
    if (parsed.data.text.trim() === "") {
      return { err: new TranscriptionEmptyError() }
    }
    return { ok: parsed.data }
  } catch (error) {
    console.error("[transcribeAudio] Error:", error)
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}
