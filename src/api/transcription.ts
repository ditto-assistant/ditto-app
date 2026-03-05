import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import type { Result } from "@/types/common"

export const TranscriptionResponseSchema = z.object({
  text: z.string(),
})

export type TranscriptionResponse = z.infer<typeof TranscriptionResponseSchema>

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
      const errorText = (await response.text()).trim()

      if (
        response.status === 400 &&
        /too long|more than 60s|60s|60 seconds/i.test(errorText)
      ) {
        return {
          err: "Audio is too long to transcribe. You can still attach and send the recording.",
        }
      }

      return {
        err: "Transcription failed. You can still attach and send the recording.",
      }
    }

    const contentType = response.headers.get("content-type") || ""
    if (!contentType.includes("application/json")) {
      return { err: "Transcription endpoint not available" }
    }

    const data = await response.json()
    const parsed = TranscriptionResponseSchema.safeParse(data)
    if (!parsed.success) {
      return { err: "Invalid transcription response" }
    }
    return { ok: parsed.data }
  } catch (error) {
    console.error("[transcribeAudio] Error:", error)
    return {
      err: error instanceof Error ? error.message : "Unknown error occurred",
    }
  }
}
