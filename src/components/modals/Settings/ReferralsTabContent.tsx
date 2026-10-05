import { type Component, For, Match, Show, Switch } from "solid-js"
import { toast } from "sonner-solid"
import { FLAG_REFERRALS } from "@/api/features"
import type { Referral, ReferralReward, ReferralsMe } from "@/api/referrals"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Copy, Share2, UserPlus } from "@/components/v2/V2AppIcons"
import {
  V2SettingsEmpty,
  V2SettingsGroup,
  V2SettingsIntro,
  V2SettingsPage,
  V2SettingsRow,
} from "@/components/v2/V2SettingsPrimitives"
import { useFeature } from "@/hooks/useFeatures"
import { useReferrals } from "@/hooks/useReferrals"
import { msg, T, useT } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"
import { copyTextToClipboard } from "@/lib/clipboard"
import { planTierDisplayName } from "@/lib/planTierNames"
import {
  formatMonthlyPriceCents,
  formatReferralDate,
  nextReferralMilestone,
  referralStatusCopy,
} from "@/lib/referralPresentation"

/**
 * Settings → Referrals: the caller's invite link, what each plan earns, and
 * where each referral stands.
 *
 * Guards itself on the `referrals` flag as well as being hidden from the nav,
 * so a deep link to /settings/referrals cannot reach it with the flag off.
 */
const ReferralsTabContent: Component = () => {
  const t = useT()
  const flagOn = useFeature(FLAG_REFERRALS)
  const { query, data } = useReferrals({ enabled: flagOn })

  return (
    <V2SettingsPage>
      <V2SettingsIntro
        title={t(msg("Referrals"))}
        description={t(
          msg(
            "Invite friends to Ditto. Your invite counts when they actually use it."
          )
        )}
      />
      <Show
        when={flagOn()}
        fallback={
          <V2SettingsEmpty
            title={t(msg("Referrals aren't enabled for your account yet"))}
          />
        }
      >
        <Switch>
          <Match when={query.isError && !data()}>
            <V2SettingsGroup>
              <V2SettingsRow
                tone="warning"
                role="alert"
                title={t(msg("Referrals unavailable"))}
                description={t(
                  msg("Ditto could not load your invite link right now.")
                )}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="min-h-11"
                    onClick={() => void query.refetch()}
                  >
                    {t(msg("Try again"))}
                  </Button>
                }
              />
            </V2SettingsGroup>
          </Match>
          <Match when={!data()}>
            <V2SettingsGroup>
              <V2SettingsRow
                role="status"
                description={t(msg("Loading your referrals…"))}
              />
            </V2SettingsGroup>
          </Match>
          <Match when={data()?.enabled === false}>
            <V2SettingsEmpty
              title={t(msg("Referrals aren't enabled for your account yet"))}
            />
          </Match>
          <Match when={data()}>
            {(me) => <ReferralsProgramme me={me()} />}
          </Match>
        </Switch>
      </Show>
    </V2SettingsPage>
  )
}

const ReferralsProgramme: Component<{ me: ReferralsMe }> = (props) => {
  const t = useT()
  const canShare = (): boolean =>
    typeof navigator !== "undefined" && typeof navigator.share === "function"

  const copyLink = async (): Promise<void> => {
    if (await copyTextToClipboard(props.me.link)) {
      toast.success(t(msg("Invite link copied")))
    } else {
      toast.error(t(msg("Couldn't copy the link. Select it and copy it.")))
    }
  }

  const shareLink = async (): Promise<void> => {
    try {
      await navigator.share({
        title: t(msg("Join me on Ditto")),
        text: t(msg("Join me on Ditto and get credits when you subscribe.")),
        url: props.me.link,
      })
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return
      await copyLink()
    }
  }

  return (
    <>
      <V2SettingsGroup
        title={t(msg("Your invite link"))}
        description={t(
          msg("Anyone who signs up with this link is counted as your invite.")
        )}
      >
        <V2SettingsRow
          icon={<UserPlus aria-hidden="true" />}
          title={
            <span
              class="block break-all font-mono text-sm select-all"
              data-testid="referral-link"
            >
              {props.me.link}
            </span>
          }
          action={
            <span class="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                class="min-h-11"
                onClick={() => void copyLink()}
              >
                <Copy class="h-4 w-4" aria-hidden="true" />
                {t(msg("Copy"))}
              </Button>
              <Show when={canShare()}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="min-h-11"
                  onClick={() => void shareLink()}
                >
                  <Share2 class="h-4 w-4" aria-hidden="true" />
                  {t(msg("Share"))}
                </Button>
              </Show>
            </span>
          }
        />
      </V2SettingsGroup>

      <V2SettingsGroup
        title={t(msg("Rewards"))}
        description={t(msg("Your invite counts when they actually use it."))}
      >
        <Show when={props.me.rewards.length > 0}>
          <RewardTable rewards={props.me.rewards} />
          <p class="px-4 pb-3 text-xs text-muted-foreground">
            <T>
              Rewards are usage credits based on one subscriber's monthly plan
              price. Extra seats do not create extra rewards.
            </T>
          </p>
        </Show>
        <ol class="m-0 list-decimal space-y-2 border-t py-3 pr-4 pl-9 text-sm text-muted-foreground">
          <li>
            {t(
              msg(
                "Your friend subscribes: they get their credits, and you get 40% of your reward right away (sometimes held until day 30)."
              )
            )}
          </li>
          <li>
            {t(
              msg(
                "Day 30: once they've used Ditto on 7 days and connected an app or imported memories, you get the rest."
              )
            )}
          </li>
          <li>
            {t(
              msg(
                "Day 90: if they're still subscribed, you get the Stayed Bonus."
              )
            )}
          </li>
        </ol>
      </V2SettingsGroup>

      <V2SettingsGroup title={t(msg("Your referrals"))}>
        <V2SettingsRow
          title={t(msg("Earned"))}
          action={
            <span class="text-sm font-semibold" data-testid="referrals-earned">
              {formatDollarBalance(props.me.totals.earnedTokens)}
            </span>
          }
        />
        <V2SettingsRow
          title={t(msg("Pending"))}
          description={t(msg("Paid as your invites reach day 30 and day 90."))}
          action={
            <span class="text-sm font-semibold" data-testid="referrals-pending">
              {formatDollarBalance(props.me.totals.pendingTokens)}
            </span>
          }
        />
        <Show
          when={props.me.referrals.length > 0}
          fallback={
            <V2SettingsEmpty
              title={t(msg("No referrals yet"))}
              description={t(
                msg("Share your link. Invites show up here once they sign up.")
              )}
            />
          }
        >
          <ul
            class="m-0 list-none border-t p-0"
            aria-label={t(msg("Referrals"))}
          >
            <For each={props.me.referrals}>
              {(referral) => <ReferralRow referral={referral} />}
            </For>
          </ul>
        </Show>
      </V2SettingsGroup>
    </>
  )
}

const RewardTable: Component<{ rewards: ReferralReward[] }> = (props) => {
  const t = useT()
  return (
    <div class="overflow-x-auto px-4 py-3">
      <table class="w-full text-left text-sm">
        <thead class="text-xs text-muted-foreground">
          <tr>
            <th scope="col" class="py-1 pr-3 font-medium">
              {t(msg("Plan"))}
            </th>
            <th scope="col" class="py-1 pr-3 text-right font-medium">
              {t(msg("Your friend gets"))}
            </th>
            <th scope="col" class="py-1 pr-3 text-right font-medium">
              {t(msg("You get"))}
            </th>
            <th scope="col" class="py-1 text-right font-medium">
              {t(msg("If they stay 90 days"))}
            </th>
          </tr>
        </thead>
        <tbody>
          <For each={props.rewards}>
            {(reward) => (
              <tr class="border-t" data-plan-tier={reward.planTier}>
                <th scope="row" class="py-1.5 pr-3 font-medium">
                  {planTierDisplayName(reward.planTier, reward.planName)}
                  <Show when={!reward.planVersion}>
                    <span class="block text-xs font-normal text-muted-foreground">
                      <T>Legacy or native plan</T>
                    </span>
                  </Show>
                  <Show
                    when={formatMonthlyPriceCents(reward.monthlyPriceCents)}
                  >
                    {(price) => (
                      <span class="block text-xs font-normal text-muted-foreground">
                        {price()}
                      </span>
                    )}
                  </Show>
                </th>
                <td class="py-1.5 pr-3 text-right whitespace-nowrap">
                  {formatDollarBalance(reward.refereeTokens)}
                </td>
                <td class="py-1.5 pr-3 text-right whitespace-nowrap">
                  {formatDollarBalance(reward.referrerTokens)}
                </td>
                <td class="py-1.5 text-right whitespace-nowrap">
                  +{formatDollarBalance(reward.stayedTokens)}
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}

const ReferralRow: Component<{ referral: Referral }> = (props) => {
  const t = useT()
  const copy = () => referralStatusCopy(props.referral.status)
  const milestone = () => nextReferralMilestone(props.referral)
  const plan = () =>
    props.referral.planTier > 0
      ? planTierDisplayName(props.referral.planTier, props.referral.planName)
      : ""

  return (
    <V2SettingsRow
      as="li"
      class="border-t first:border-t-0"
      title={
        <span class="flex flex-wrap items-center gap-2">
          <span>{props.referral.displayName || t(msg("Invited friend"))}</span>
          <Badge
            variant={copy().variant}
            data-referral-status={props.referral.status}
          >
            {t(copy().label)}
          </Badge>
        </span>
      }
      description={
        <span class="flex flex-col gap-0.5">
          <span>
            {[plan(), t(copy().description)].filter(Boolean).join(" · ")}
          </span>
          <Show when={milestone()}>
            {(next) => (
              <span>
                {t(next().label, { date: formatReferralDate(next().at) })}
              </span>
            )}
          </Show>
        </span>
      }
      action={
        <span class="flex flex-col items-end gap-0.5 text-right text-xs">
          <span class="text-sm font-semibold">
            {t(msg("{{amount}} earned"), {
              amount: formatDollarBalance(props.referral.earnedTokens),
            })}
          </span>
          <Show when={props.referral.pendingTokens > 0}>
            <span class="text-muted-foreground">
              {t(msg("{{amount}} pending"), {
                amount: formatDollarBalance(props.referral.pendingTokens),
              })}
            </span>
          </Show>
        </span>
      }
    />
  )
}

export default ReferralsTabContent
