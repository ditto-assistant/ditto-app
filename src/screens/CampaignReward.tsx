import { useLocation, useNavigate } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import {
  createEffect,
  createMemo,
  createSignal,
  isPending,
  Loading,
  Match,
  refresh as refreshMemo,
  Show,
  Switch,
} from "solid-js"
import { Gift } from "lucide-solid"
import {
  previewCampaignReward,
  redeemCampaignReward,
  type CampaignReward as Reward,
} from "@/api/campaignRewards"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { T, Var } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"
import { readCampaignRewardToken } from "@/lib/campaignRewardToken"
import { invalidateBillingQueries } from "@/lib/invalidateBillingQueries"
import { getErrorMessage } from "@/types/errors"

export default function CampaignReward() {
  const { user, isLoading } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const location = useLocation()
  const token = createMemo(() => {
    // Router hash changes re-read the tab's token; the helper also preserves it
    // after scrubbing the fragment or returning from authentication.
    void location.hash
    return readCampaignRewardToken()
  })
  const [pending, setPending] = createSignal(false)
  const [switching, setSwitching] = createSignal(false)
  const [error, setError] = createSignal("")
  const [claimed, setClaimed] = createSignal<{
    uid: string
    token: string
    reward: Reward
  } | null>(null)
  let claimGeneration = 0
  createEffect(
    () => [user()?.uid, token()] as const,
    (_, previous) => {
      if (!previous) return
      claimGeneration++
      setPending(false)
      setError("")
      setClaimed(null)
    }
  )
  const preview = createMemo(async () => {
    const account = user()
    const rewardToken = token()
    if (!account || !rewardToken) return undefined
    try {
      return await previewCampaignReward(rewardToken, account)
    } catch (cause) {
      return { err: cause, ok: undefined }
    }
  })
  const [refreshingPreview, setRefreshingPreview] = createSignal("")
  const previewKey = () => `${user()?.uid ?? ""}|${token()}`
  const previewLoading = () =>
    refreshingPreview() === previewKey() || isPending(preview)
  const refetch = async () => {
    const key = previewKey()
    setRefreshingPreview(key)
    try {
      return await refreshMemo(preview)
    } finally {
      if (refreshingPreview() === key) setRefreshingPreview("")
    }
  }
  const offer = () => {
    const done = claimed()
    if (done && done.uid === user()?.uid && done.token === token())
      return done.reward
    return previewLoading() ? undefined : preview()?.ok?.reward
  }
  const failure = () =>
    error() ||
    (!previewLoading() && preview()?.err ? getErrorMessage(preview()?.err) : "")
  async function refreshRejectedClaim(
    accountUID: string,
    claimToken: string,
    generation: number,
    cause: unknown
  ) {
    if (
      user()?.uid !== accountUID ||
      token() !== claimToken ||
      generation !== claimGeneration
    )
      return
    setError(getErrorMessage(cause))
    // A failed claim invalidates its pending offer. Resource loading/error gates
    // redemption, and Solid discards this refresh if its account/token changes.
    try {
      const refreshed = await refetch()
      if (
        refreshed?.ok &&
        (refreshed.ok.reward.status === "pending" ||
          refreshed.ok.reward.status === "redeemed") &&
        user()?.uid === accountUID &&
        token() === claimToken &&
        generation === claimGeneration
      )
        setError("")
    } catch {
      // The resource exposes its failed preview through the explicit retry UI.
    }
  }
  async function claim() {
    const account = user()
    if (!account || offer()?.status !== "pending" || pending() || switching())
      return
    const claimToken = token()
    const generation = ++claimGeneration
    setPending(true)
    setError("")
    try {
      const result = await redeemCampaignReward(claimToken, account)
      if (
        user()?.uid !== account.uid ||
        token() !== claimToken ||
        generation !== claimGeneration
      )
        return
      if (result.err) {
        await refreshRejectedClaim(
          account.uid,
          claimToken,
          generation,
          result.err
        )
        return
      }
      setClaimed({
        uid: account.uid,
        token: claimToken,
        reward: result.ok.reward,
      })
      // Keep the link in this tab so returning can fetch the server's redeemed
      // receipt. It grants nothing automatically and stays bound to its recipient.
      void invalidateBillingQueries(queryClient, account.uid)
    } catch (cause) {
      await refreshRejectedClaim(account.uid, claimToken, generation, cause)
    } finally {
      if (generation === claimGeneration) setPending(false)
    }
  }
  async function refresh() {
    const account = user()
    if (!account || pending() || switching()) return
    const refreshToken = token()
    setError("")
    try {
      await account.reload()
      await account.getIdToken(true)
      if (
        user()?.uid !== account.uid ||
        token() !== refreshToken ||
        switching()
      )
        return
      await refetch()
    } catch (cause) {
      if (
        user()?.uid === account.uid &&
        token() === refreshToken &&
        !switching()
      )
        setError(getErrorMessage(cause))
    }
  }
  return (
    <main class="flex min-h-screen items-center justify-center bg-background p-4">
      <Card class="w-full max-w-lg">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <Gift class="h-5 w-5" />
            <T>Your Ditto reward</T>
          </CardTitle>
        </CardHeader>
        <Loading
          fallback={
            <p class="p-6">
              <T>Checking your reward…</T>
            </p>
          }
        >
          <CardContent class="space-y-5">
            <Show
              when={!isLoading()}
              fallback={
                <p>
                  <T>Loading your account…</T>
                </p>
              }
            >
              <Show
                when={token()}
                fallback={
                  <p role="alert">
                    <T>Open the reward link you received to continue.</T>
                  </p>
                }
              >
                <Show
                  when={user()}
                  fallback={
                    <div class="space-y-4">
                      <p class="text-sm text-muted-foreground">
                        <T>
                          Sign in with the approved email to review your reward.
                          No card is required.
                        </T>
                      </p>
                      <div class="flex gap-3">
                        <Button
                          onClick={() => navigate("/login?redirect=%2Frewards")}
                        >
                          <T>Sign in</T>
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() =>
                            navigate("/signup?redirect=%2Frewards")
                          }
                        >
                          <T>Create an account</T>
                        </Button>
                      </div>
                    </div>
                  }
                >
                  <ActingAccountChooser
                    id="campaign-reward"
                    heading={<T>Claiming as</T>}
                    disabled={pending()}
                    onBeforeSwitch={() => {
                      setError("")
                      setClaimed(null)
                    }}
                    onPendingChange={setSwitching}
                  />
                  <Show when={failure()}>
                    <p role="alert" class="text-sm text-destructive">
                      {failure()}
                    </p>
                    <Show
                      when={!previewLoading() && (error() || preview()?.err)}
                    >
                      <Button
                        variant="outline"
                        disabled={pending() || switching()}
                        onClick={() => void refresh()}
                      >
                        <T>Retry preview</T>
                      </Button>
                    </Show>
                  </Show>
                  <Show when={previewLoading()}>
                    <p>
                      <T>Checking your reward…</T>
                    </p>
                  </Show>
                  <Show when={offer()}>
                    {(reward) => (
                      <div class="space-y-4">
                        {/* The benefit is whatever the server's benefitKind says:
                          a plan grant for Free/Flex payers, credit for paid
                          ones. An unknown kind makes no plan or subscription
                          claim (DITTO-823 F1). */}
                        <Switch
                          fallback={
                            <p class="text-lg font-semibold">
                              <T>
                                <Var>
                                  {formatDollarBalance(reward().creditUnits)}
                                </Var>{" "}
                                Ditto reward
                              </T>
                            </p>
                          }
                        >
                          <Match when={reward().benefitKind === "plus_month"}>
                            <div>
                              <p class="text-lg font-semibold">
                                <T>One month of Plus, free</T>
                              </p>
                              <p class="mt-2 text-sm text-muted-foreground">
                                <T>
                                  Includes{" "}
                                  <Var>
                                    {formatDollarBalance(reward().creditUnits)}
                                  </Var>{" "}
                                  of usage credits. The month starts when you
                                  claim it.
                                </T>
                              </p>
                              <p class="mt-2 text-sm text-muted-foreground">
                                <T>
                                  No card, automatic renewal or charge.
                                  Purchased credits remain after the reward
                                  ends.
                                </T>
                              </p>
                            </div>
                          </Match>
                          <Match when={reward().benefitKind === "pro_3_months"}>
                            <div>
                              <p class="text-lg font-semibold">
                                <T>Three months of Pro, free</T>
                              </p>
                              <p class="mt-2 text-sm text-muted-foreground">
                                <T>
                                  Includes{" "}
                                  <Var>
                                    {formatDollarBalance(
                                      reward().creditUnits / 3
                                    )}
                                  </Var>{" "}
                                  of usage credits each month. The three months
                                  start when you claim them.
                                </T>
                              </p>
                              <p class="mt-2 text-sm text-muted-foreground">
                                <T>
                                  No card, automatic renewal or charge.
                                  Purchased credits remain after the reward
                                  ends.
                                </T>
                              </p>
                            </div>
                          </Match>
                          <Match when={reward().benefitKind === "usage_credit"}>
                            <div>
                              <p class="text-lg font-semibold">
                                <T>
                                  <Var>
                                    {formatDollarBalance(reward().creditUnits)}
                                  </Var>{" "}
                                  in usage credits
                                </T>
                              </p>
                              <p class="mt-2 text-sm text-muted-foreground">
                                <T>
                                  Your paid subscription and included monthly
                                  allowance stay unchanged.
                                </T>
                              </p>
                            </div>
                          </Match>
                        </Switch>
                        <p class="text-sm text-muted-foreground">
                          <T>
                            Usage is prepaid. Extra usage requires available
                            credits. Auto-top-up remains a separate opt-in.
                          </T>
                        </p>
                        <Show
                          when={reward().status === "redeemed"}
                          fallback={
                            <Show
                              when={reward().status === "pending"}
                              fallback={
                                <p
                                  role="alert"
                                  class="text-sm text-destructive"
                                >
                                  <T>This reward is no longer available.</T>
                                </p>
                              }
                            >
                              <Button
                                class="w-full"
                                disabled={pending() || switching()}
                                onClick={() => void claim()}
                              >
                                <T>Claim reward</T>
                              </Button>
                            </Show>
                          }
                        >
                          <p role="status" class="font-medium">
                            <T>Reward claimed</T>
                          </p>
                          <Show
                            when={
                              reward().benefitUntil &&
                              reward().benefitKind === "plus_month"
                            }
                          >
                            <p class="text-sm">
                              <T>
                                Plus ends{" "}
                                <Var>
                                  {new Date(
                                    reward().benefitUntil!
                                  ).toLocaleString()}
                                </Var>{" "}
                                without charging. Any paid upgrade stays in
                                place.
                              </T>
                            </p>
                          </Show>
                          <Show
                            when={
                              reward().benefitUntil &&
                              reward().benefitKind === "pro_3_months"
                            }
                          >
                            <p class="text-sm">
                              <T>
                                Pro ends{" "}
                                <Var>
                                  {new Date(
                                    reward().benefitUntil!
                                  ).toLocaleString()}
                                </Var>{" "}
                                without charging. Any paid upgrade stays in
                                place.
                              </T>
                            </p>
                          </Show>
                          <Button
                            class="w-full"
                            onClick={() => navigate("/settings/usage")}
                          >
                            <T>View plans and usage</T>
                          </Button>
                        </Show>
                      </div>
                    )}
                  </Show>
                </Show>
              </Show>
            </Show>
          </CardContent>
        </Loading>
      </Card>
    </main>
  )
}
