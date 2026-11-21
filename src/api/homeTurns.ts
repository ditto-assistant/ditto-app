import type { User } from "firebase/auth"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import type { HomeTurnRecord } from "@/lib/homeSession"

/** The kind of the card part a Home turn carries in Main's chat. */
export const HOME_PANELS_CARD = "home_panels"
/** Below the browsers' 64 KiB keepalive budget, with room for headers. */
const KEEPALIVE_MAX = 60 * 1024

/**
 * Records one answered Home turn in Main's chat (DITTO-3053), so the Home
 * conversation is Main's conversation rather than a copy kept on one device.
 * Idempotent on `turnId`. Only personal Main for now: a Space answers 409 and
 * its turns stay on this device. Resolves whether the server recorded it (any
 * 2xx, whatever its body); the caller keeps its local copy either way.
 */
export async function recordHomeTurn(input: {
  user: User
  backendURL: string
  turnId: string
  question: string
  answer: string
  record: HomeTurnRecord
  graphId: string
}): Promise<boolean> {
  const body = JSON.stringify({
    turnId: input.turnId,
    question: input.question,
    answer: input.answer,
    card: { kind: HOME_PANELS_CARD, data: input.record },
    graphId: input.graphId,
  })
  const response = await fetchWithDittoHeadersForUser(
    input.user,
    `${input.backendURL}/api/v5/home/turns`,
    {
      method: "POST",
      // A tab closed right after the answer must not cancel its record. The
      // browser refuses a keepalive body over 64 KiB outright, so a larger
      // record is sent as an ordinary request instead.
      keepalive: new TextEncoder().encode(body).byteLength <= KEEPALIVE_MAX,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body,
    }
  )
  // The body is not needed either way: an error's reference is in the
  // Request-Id header and the log, never on screen. A body that already
  // failed must not turn the answer into a rejection.
  await response.body?.cancel().catch(() => {})
  return response.ok
}
