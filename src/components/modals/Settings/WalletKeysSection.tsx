import { Capacitor } from "@capacitor/core"
import { useQueryClient } from "@tanstack/solid-query"
import { Wallet } from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import {
  BittensorIdentitiesSchema,
  type BittensorIdentity,
  unlinkBittensorIdentity,
} from "@/api/bittensorAuth"
import { BittensorWalletFlow } from "@/components/auth/BittensorWalletFlow"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useFeature } from "@/hooks/useFeatures"
import { useInjectedBittensorWallets } from "@/hooks/useBittensorSignIn"
import { msg, T, useT } from "@/i18n"
import {
  BITTENSOR_MOBILE_SIGN_IN_FLAG,
  BITTENSOR_SIGN_IN_FLAG,
} from "@/lib/bittensorSignIn"
import { shortAddress } from "@/lib/bittensorWallet"
import { ConfirmCancelledError, withConfirmation } from "@/lib/confirmIdentity"
import { notifyError } from "@/lib/errors"
import { isDesktopApp } from "@/lib/platform"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { useDittoQuery } from "@/lib/useDittoQuery"

const IDENTITIES_QUERY_KEY = "bittensorIdentities"

/**
 * Settings › Account: the coldkeys on this account (DITTO-2803). Lists them,
 * removes one, and links another by signing with it. Shown on web, PWA and
 * desktop while `sign_in_with_bittensor` is on, and on native iOS/Android
 * (showing existing linked coldkeys only) while both `sign_in_with_bittensor`
 * and `sign_in_with_bittensor_mobile` are on.
 */
export function WalletKeysSection() {
  const native = Capacitor.isNativePlatform()
  const enabled = useFeature(BITTENSOR_SIGN_IN_FLAG)
  const mobileEnabled = useFeature(BITTENSOR_MOBILE_SIGN_IN_FLAG)
  return (
    <Show when={enabled() && (!native || mobileEnabled())}>
      <WalletKeysCard />
    </Show>
  )
}

function WalletKeysCard() {
  const t = useT()
  const native = Capacitor.isNativePlatform()
  const desktop = !native && isDesktopApp()
  const wallets = useInjectedBittensorWallets()
  const client = useQueryClient()
  const identities = useDittoQuery({
    queryKey: IDENTITIES_QUERY_KEY,
    url: "/api/v5/auth/bittensor/identities",
    schema: BittensorIdentitiesSchema,
    staleTime: 30_000,
  })
  const [linking, setLinking] = createSignal(false)
  const [confirming, setConfirming] = createSignal<string | null>(null)
  const [removing, setRemoving] = createSignal<string | null>(null)

  const list = () => queryData(identities)?.identities ?? []
  const visible = () =>
    desktop ||
    wallets().length > 0 ||
    list().length > 0 ||
    identities.isError ||
    linking()
  const refresh = () =>
    client.invalidateQueries({ queryKey: [IDENTITIES_QUERY_KEY] })

  const remove = async (identity: BittensorIdentity) => {
    if (removing()) return
    setRemoving(identity.id)
    try {
      await withConfirmation("account:sign-in-methods", (user, passkeyProof) =>
        unlinkBittensorIdentity(identity.id, user, passkeyProof)
      )
      setConfirming(null)
      toast.success(t(msg("Coldkey removed.")))
    } catch (error) {
      if (error instanceof ConfirmCancelledError) return
      notifyError(error, t, {
        operation: t(msg("Couldn't remove the coldkey")),
        where: "Settings › Account › Bittensor wallet",
      })
    } finally {
      setRemoving(null)
      await refresh()
    }
  }

  const kindLabel = (identity: BittensorIdentity) =>
    identity.kind === "sign-in" ? t(msg("Sign-in")) : t(msg("Payment key"))

  return (
    <Show when={visible()}>
      <Card class="gap-4 rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-0">
          <CardTitle class="flex items-center gap-2 text-base">
            <Wallet class="h-4 w-4 text-muted-foreground" />
            <T>Bittensor wallet</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <p class="text-sm text-muted-foreground">
            <T>
              Coldkeys linked to this account. A sign-in coldkey can sign in to
              Ditto without an email.
            </T>
          </p>

          <Show
            when={list().length > 0}
            fallback={
              <p class="text-sm text-muted-foreground">
                <Show
                  when={identities.isError}
                  fallback={<T>No coldkeys linked yet.</T>}
                >
                  <T>Couldn't load your coldkeys. Try again later.</T>
                </Show>
              </p>
            }
          >
            <ul class="space-y-2" aria-label={t(msg("Linked coldkeys"))}>
              <For each={list()} keyed={(identity) => identity.id}>
                {(identity) => (
                  <li class="rounded-md border p-3">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="min-w-0">
                        <p
                          class="truncate font-mono text-sm"
                          title={identity().address}
                        >
                          {shortAddress(identity().address)}
                        </p>
                        <div class="mt-1 flex items-center gap-2">
                          <Badge variant="outline">
                            {kindLabel(identity())}
                          </Badge>
                        </div>
                      </div>
                      <Show
                        when={confirming() === identity().id}
                        fallback={
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            class="min-h-11"
                            disabled={removing() !== null}
                            aria-label={t(msg("Remove coldkey {{address}}"), {
                              address: shortAddress(identity().address),
                            })}
                            onClick={() => setConfirming(identity().id)}
                          >
                            <T>Remove</T>
                          </Button>
                        }
                      >
                        <div class="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            class="min-h-11"
                            disabled={removing() !== null}
                            onClick={() => void remove(identity())}
                          >
                            <T>Remove</T>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            class="min-h-11"
                            disabled={removing() !== null}
                            onClick={() => setConfirming(null)}
                          >
                            <T>Keep</T>
                          </Button>
                        </div>
                      </Show>
                    </div>
                    <Show when={confirming() === identity().id}>
                      <p class="mt-2 text-xs text-muted-foreground">
                        <T>
                          This coldkey will no longer sign in to this account.
                        </T>
                      </p>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>

          <Show
            when={!native}
            fallback={
              <p class="text-xs text-muted-foreground">
                <T>Link additional coldkeys from Ditto in a browser.</T>
              </p>
            }
          >
            <Show
              when={linking()}
              fallback={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="min-h-11"
                  onClick={() => setLinking(true)}
                >
                  <T>Link a coldkey</T>
                </Button>
              }
            >
              <div class="border-t pt-4">
                <BittensorWalletFlow
                  purpose="link"
                  onCancel={() => setLinking(false)}
                  onLinked={() => {
                    setLinking(false)
                    toast.success(t(msg("Coldkey linked.")))
                    void refresh()
                  }}
                />
              </div>
            </Show>
          </Show>
        </CardContent>
      </Card>
    </Show>
  )
}

export default WalletKeysSection
