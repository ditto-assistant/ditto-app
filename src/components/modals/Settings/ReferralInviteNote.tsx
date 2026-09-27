import { type Component, For, Show } from "solid-js"
import type { ReferredBy } from "@/api/referrals"
import { UserPlus } from "@/components/v2/V2AppIcons"
import {
  V2SettingsGroup,
  V2SettingsRow,
} from "@/components/v2/V2SettingsPrimitives"
import { useReferrals } from "@/hooks/useReferrals"
import { msg, useT } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"
import { planTierDisplayName } from "@/lib/planTierNames"
import { formatOfferRange } from "@/lib/referralPresentation"

/**
 * Billing-tab note for an account that signed up through someone's referral
 * link and has not subscribed yet: who invited them, and what subscribing
 * gives back in credits on each plan.
 *
 * Not gated on the `referrals` flag. That flag belongs to the inviter; the
 * backend only reports `referredBy` for a code that bound, and only codes of
 * referrers in the programme bind. Renders nothing on any error.
 */
const inviterHandle = (referredBy: ReferredBy): string =>
  referredBy.inviter.trim().replace(/^@/, "")

const ReferralInviteNote: Component = () => {
  const t = useT()
  const { data } = useReferrals()

  const invite = (): ReferredBy | null => {
    const referredBy = data()?.referredBy
    return referredBy?.status === "attributed" ? referredBy : null
  }

  return (
    <Show when={invite()}>
      {(referredBy) => (
        <V2SettingsGroup class="v2-referral-invite-note">
          <V2SettingsRow
            tone="positive"
            role="note"
            icon={<UserPlus aria-hidden="true" />}
            title={
              inviterHandle(referredBy())
                ? t(msg("Invited by @{{inviter}}"), {
                    inviter: inviterHandle(referredBy()),
                  })
                : t(msg("Invited by a friend"))
            }
            description={
              <span class="flex flex-col gap-1">
                <span>
                  {formatOfferRange(referredBy().offer)
                    ? t(msg("Subscribe and get {{amount}} back in credits."), {
                        amount: formatOfferRange(referredBy().offer),
                      })
                    : t(msg("Subscribe and get credits back."))}
                </span>
                <Show when={referredBy().offer.length > 1}>
                  <span class="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                    <For each={referredBy().offer}>
                      {(item) => (
                        <span>
                          {planTierDisplayName(item.planTier, item.planName)}:{" "}
                          {formatDollarBalance(item.refereeTokens)}
                        </span>
                      )}
                    </For>
                  </span>
                </Show>
              </span>
            }
          />
        </V2SettingsGroup>
      )}
    </Show>
  )
}

export default ReferralInviteNote
