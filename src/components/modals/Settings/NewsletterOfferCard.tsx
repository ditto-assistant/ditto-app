import { queryData } from "@/lib/queryData"
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { useLocation } from "@solidjs/router"
import { createEffect, createSignal, Show } from "solid-js"
import { claimNewsletterOffer, getNewsletterOffer } from "@/api/newsletterOffer"
import { getResourceSubscription } from "@/api/resourceSubscriptions"
import { useAuth } from "@/hooks/useAuth"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { invalidateBillingQueries } from "@/lib/invalidateBillingQueries"
import {
  canAccessAuthenticatedRoutes,
  requiresEmailVerificationForAccess,
} from "@/lib/authAccess"
import { isNativePlatform } from "@/lib/platform"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"

function WebNewsletterOfferCard() {
  const location = useLocation()
  const { user } = useAuth()
  const t = useT()
  const client = useQueryClient()
  const [applied, setApplied] = createSignal(false)
  createEffect(
    () => user()?.uid,
    () => {
      setApplied(false)
    }
  )
  const requested = () =>
    new URLSearchParams(location.search).get("offer") === "newsletter-20"
  const offer = useQuery(() => ({
    queryKey: ["newsletterOffer", user()?.uid],
    queryFn: getNewsletterOffer,
    enabled: requested() && canAccessAuthenticatedRoutes(user()),
    retry: false,
  }))
  const plan = useQuery(() => ({
    queryKey: ["resourceSubscription", user()?.uid, "personal"],
    queryFn: () => getResourceSubscription(),
    enabled: requested() && canAccessAuthenticatedRoutes(user()),
    retry: false,
    staleTime: 15_000,
  }))
  const subscription = () => {
    if (!plan.isSuccess) return undefined
    return queryData(plan)
  }
  const offerStatus = () => {
    if (!offer.isSuccess) return undefined
    return queryData(offer)
  }
  const active = () =>
    ["active", "trialing"].includes(subscription()?.status ?? "")
  const supported = () =>
    plan.isSuccess &&
    (!subscription() ||
      subscription()?.status === "none" ||
      (active() &&
        !subscription()?.legacy &&
        !subscription()?.pendingChange &&
        subscription()?.price.interval === "month" &&
        ["solo", "pro"].includes(subscription()?.planKey ?? "")))
  const ready = () =>
    canAccessAuthenticatedRoutes(user()) &&
    offer.isSuccess &&
    plan.isSuccess &&
    offerStatus()!.available &&
    offerStatus()!.eligible &&
    !offerStatus()!.claimed &&
    supported() &&
    !mutation.isPending &&
    !applied()
  const mutation = useMutation(() => ({
    mutationFn: ({ plan }: { plan: "solo" | "pro"; uid: string | undefined }) =>
      claimNewsletterOffer(plan),
    onSuccess: async (result, { uid }) => {
      if (uid !== user()?.uid) return
      if (result.url) {
        const redirect = new URL(result.url)
        await client.invalidateQueries({
          queryKey: ["newsletterOffer", uid],
        })
        if (redirect.protocol !== "https:")
          throw new Error("The offer checkout URL is unavailable")
        window.location.assign(redirect.href)
        return
      }
      if (result.applied) {
        setApplied(true)
      } else {
        notifyError(
          new Error(t(msg("Couldn't apply the newsletter offer"))),
          t,
          {
            operation: t(msg("Couldn't apply the newsletter offer")),
            where: "Settings > Billing > Newsletter offer",
          }
        )
      }
      await client.invalidateQueries({
        queryKey: ["newsletterOffer", uid],
      })
      if (result.applied && uid) await invalidateBillingQueries(client, uid)
    },
    onError: (error, { uid }) => {
      if (uid !== user()?.uid) return
      notifyError(error, t, {
        operation: t(msg("Couldn't apply the newsletter offer")),
        where: "Settings > Billing > Newsletter offer",
      })
    },
  }))
  return (
    <Show when={requested()}>
      <SettingsGroup title={<T>Your newsletter offer</T>}>
        <div class="space-y-3 p-4" data-testid="newsletter-offer">
          <p class="text-sm">
            <T>
              Get 20% off one monthly Plus or Pro subscription invoice. Credits,
              add-ons and annual plans are excluded.
            </T>
          </p>
          <Show when={!!user() && requiresEmailVerificationForAccess(user()!)}>
            <p role="alert">
              <T>
                Verify the email address that received this offer to continue.
              </T>
            </p>
          </Show>
          <Show when={offer.isError || plan.isError}>
            <p role="alert">
              <T>The offer could not be checked. Try again later.</T>
            </p>
          </Show>
          <Show
            when={
              offer.isSuccess &&
              (!offerStatus()!.available || !offerStatus()!.eligible)
            }
          >
            <p role="status">
              <Show
                when={Boolean(user()?.email?.trim())}
                fallback={
                  <T>
                    Add an email address in Account settings to check newsletter
                    offer eligibility.
                  </T>
                }
              >
                <T>
                  This offer is unavailable for this account. Check your email
                  preferences.
                </T>
              </Show>
            </p>
          </Show>
          <Show when={offerStatus()?.claimed || applied()}>
            <p role="status">
              <T>Your discount has already been applied.</T>
            </p>
          </Show>
          <Show when={plan.isSuccess && !supported()}>
            <p role="status">
              <T>
                This subscription needs a separate plan review before the offer
                can be applied. Contact support for help.
              </T>
            </p>
          </Show>
          <Show when={supported()}>
            <Show
              when={active()}
              fallback={
                <div class="flex flex-wrap gap-2">
                  <Button
                    disabled={!ready()}
                    onClick={() =>
                      mutation.mutate({ plan: "solo", uid: user()?.uid })
                    }
                  >
                    <T>Continue with monthly Plus</T>
                  </Button>
                  <Button
                    disabled={!ready()}
                    onClick={() =>
                      mutation.mutate({ plan: "pro", uid: user()?.uid })
                    }
                  >
                    <T>Continue with monthly Pro</T>
                  </Button>
                </div>
              }
            >
              <p class="text-sm">
                <T>
                  Apply the discount to the next invoice of your current monthly
                  plan. Your plan and billing date stay the same.
                </T>
              </p>
              <Button
                disabled={!ready()}
                onClick={() =>
                  mutation.mutate({
                    plan: subscription()?.planKey === "pro" ? "pro" : "solo",
                    uid: user()?.uid,
                  })
                }
              >
                <T>Apply my 20% discount</T>
              </Button>
            </Show>
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}
export default function NewsletterOfferCard() {
  const location = useLocation()
  return (
    <Show
      when={
        !isNativePlatform() &&
        new URLSearchParams(location.search).get("offer") === "newsletter-20"
      }
    >
      <WebNewsletterOfferCard />
    </Show>
  )
}
