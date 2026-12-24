import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { DittoHTTPError } from "@/types/errors"

/**
 * Ditto speaking first about a setup step the person just took (backend
 * `pkg/services/sysnotify`, DITTO-2784): `POST /api/v5/onboarding/notifications`.
 * The server checks the kind against the account's own recorded steps, so
 * the step must be saved before it is asked for, and delivers it once:
 * asking again for an unchanged state answers with the first delivery.
 *
 * - `onboarding.inbox_declined` (inbox-first setup, DITTO-2777): after a
 *   "No, I'm good" to Gmail/Calendar, a scripted Ditto message with the chat
 *   apps to connect instead (a `messaging_apps` card). Written straight into
 *   Main; no live event announces it, so the caller refetches that chat.
 * - `onboarding.encryption_offer` (DITTO-2779): optional memory encryption
 *   card (`encryption_setup`) written straight into Main after the inbox /
 *   messaging step, with passphrase + recovery kit setup or Skip for now.
 * - `onboarding.agents_suggested` (DITTO-2785): a turn in which Ditto proposes
 *   a team of agents as the roster card.
 */
export const INBOX_DECLINED = "onboarding.inbox_declined"
export const ENCRYPTION_OFFER = "onboarding.encryption_offer"
export const AGENTS_SUGGESTED = "onboarding.agents_suggested"
export type OnboardingNotificationKind =
  | typeof INBOX_DECLINED
  | typeof ENCRYPTION_OFFER
  | typeof AGENTS_SUGGESTED

const DeliverySchema = z.object({
  kind: z.string(),
  messageId: z.string(),
  threadId: z.string().optional(),
  created: z.boolean(),
})
export type OnboardingNotificationDelivery = z.infer<typeof DeliverySchema>

export async function postOnboardingNotification(
  kind: OnboardingNotificationKind
): Promise<OnboardingNotificationDelivery> {
  const delivery = await fetchDittoAPIOrThrow(
    "/api/v5/onboarding/notifications",
    DeliverySchema,
    { method: "POST", body: { kind } }
  )
  // The server returns the first delivery of the same kind for an unchanged
  // state; anything else is not this follow-up, and must not count as it.
  if (delivery.kind !== kind)
    throw new Error(`asked for ${kind}, delivered ${delivery.kind}`)
  return delivery
}

/**
 * The kind is off for this account (its flag, or conversational onboarding
 * itself): a 404. Setup carries on without it; it is not an error to show.
 */
export function notificationUnavailable(error: unknown): boolean {
  return error instanceof DittoHTTPError && error.status === 404
}
