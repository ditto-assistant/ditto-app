import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import type { HomeTurnRecord } from "@/lib/homeSession"

/** The kind of the card part a Home turn carries in Main's chat. */
export const HOME_PANELS_CARD = "home_panels"

const RecordedSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  created: z.boolean(),
})
export type RecordedHomeTurn = z.infer<typeof RecordedSchema>

/**
 * Records one answered Home turn in Main's chat (DITTO-3053), so the Home
 * conversation is Main's conversation rather than a copy kept on one device.
 * Idempotent on `turnId`. Only personal Main for now: a Space answers 409 and
 * its turns stay on this device. Resolves null when nothing was recorded; the
 * caller keeps its local copy either way.
 */
export async function recordHomeTurn(input: {
  user: User
  backendURL: string
  turnId: string
  question: string
  answer: string
  record: HomeTurnRecord
  graphId: string
}): Promise<RecordedHomeTurn | null> {
  const response = await fetchWithDittoHeadersForUser(
    input.user,
    `${input.backendURL}/api/v5/home/turns`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        turnId: input.turnId,
        question: input.question,
        answer: input.answer,
        card: { kind: HOME_PANELS_CARD, data: input.record },
        graphId: input.graphId,
      }),
    }
  )
  if (!response.ok) {
    // The body is the backend's error envelope; the reference is in the
    // Request-Id header and the log, never on screen.
    await response.body?.cancel()
    return null
  }
  const parsed = RecordedSchema.safeParse(await response.json())
  return parsed.success ? parsed.data : null
}
