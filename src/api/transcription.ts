import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import type { Result } from "@/types/common"

const TranscriptionResponseSchema = z.object({
  text: z.string(),
})

type TranscriptionResponse = z.infer<typeof TranscriptionResponseSchema>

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

  if (errorText.trim().length === 0) {
    return `Transcription failed (HTTP ${response.status})`
  }

  return `Transcription failed: ${errorText}`
}

export async function transcribeAudio(
  audioFile: File
): Promise<Result<TranscriptionResponse>> {
  try {
    const formData = new FormData()
    formData.append("audio", audioFile)

    const response = await fetchWithDittoHeaders(
      (userID) => `/api/v4/users/${userID}/transcribe`,
      { method: "POST", body: formData }
    )

    if (!response.ok) {
      const errorText = await response.text()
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
    return { ok: parsed.data }
  } catch (error) {
    console.error("[transcribeAudio] Error:", error)
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}
