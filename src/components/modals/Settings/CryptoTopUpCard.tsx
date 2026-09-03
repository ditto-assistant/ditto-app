import { useQueryClient } from "@tanstack/solid-query"
import { Check, Copy, Loader2, RefreshCw, Wallet } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import { renderSVG } from "uqr"
import {
  creditsPerUnit,
  CRYPTO_ASSET_LABEL,
  type CryptoAsset,
  type CryptoDeposit,
  formatUsdPrice,
  unitUsdFor,
} from "@/api/cryptoPayments"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { msg, T, useT } from "@/i18n"
import {
  useCreateCryptoDepositAddress,
  useCryptoDeposit,
} from "@/hooks/useCryptoDeposit"
import { USER_QUERY_BASE_KEY } from "@/hooks/useUser"
import { formatDollarBalance, formatTokenBalance } from "@/lib/billingFormat"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import { getErrorMessage } from "@/types/errors"

const ASSETS: CryptoAsset[] = ["tao", "ditto"]

/** `0x1234…abcd` for a 66-char extrinsic hash. */
const shortHash = (hash: string): string =>
  hash.length > 18 ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : hash

/** Credits per USD cent (1B credits = $1), to render cents via formatDollarBalance. */
const CREDITS_PER_CENT = 10_000_000

const CopyButton: Component<{ value: string; label: string }> = (props) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const handleCopy = async () => {
    if (await copyTextToClipboard(props.value)) {
      setCopied(true)
      toast.success(
        t(msg("{{label}} copied to clipboard."), { label: props.label })
      )
      setTimeout(() => setCopied(false), 2000)
    } else {
      toast.error(t(msg("Failed to copy to clipboard")))
    }
  }
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      class="h-8 w-8 shrink-0"
      aria-label={t(msg("Copy {{label}}"), { label: props.label })}
      onClick={handleCopy}
    >
      <Show when={copied()} fallback={<Copy class="h-4 w-4" />}>
        <Check class="h-4 w-4 text-emerald-500" />
      </Show>
    </Button>
  )
}

const DepositRow: Component<{ deposit: CryptoDeposit }> = (props) => {
  const t = useT()
  return (
    <li class="flex items-center justify-between gap-3 rounded-md border bg-background/60 px-3 py-2 text-sm">
      <div class="min-w-0">
        <div class="font-medium">
          {props.deposit.amount} {CRYPTO_ASSET_LABEL[props.deposit.asset]}
        </div>
        <div class="text-xs text-muted-foreground">
          {new Date(props.deposit.createdAt).toLocaleString()} · <T>block</T>{" "}
          {props.deposit.blockNumber}
        </div>
        <Show when={(props.deposit.txHashes?.length ?? 0) > 0}>
          <ul
            class="mt-1 space-y-0.5"
            aria-label={t(msg("Transaction hashes"))}
          >
            <For each={props.deposit.txHashes}>
              {(hash) => (
                <li class="flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                  <span class="truncate" title={hash}>
                    {shortHash(hash)}
                  </span>
                  <CopyButton value={hash} label={t(msg("Transaction hash"))} />
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
      <div class="shrink-0 text-right">
        <Switch
          fallback={
            <div class="text-xs text-muted-foreground">
              <T>Recorded</T>
            </div>
          }
        >
          <Match when={props.deposit.status === "credited"}>
            <div class="font-medium">
              +{formatTokenBalance(props.deposit.credits)}
            </div>
            <div class="text-xs text-muted-foreground">
              {formatDollarBalance(props.deposit.usdCents * CREDITS_PER_CENT)}
            </div>
          </Match>
          <Match when={props.deposit.status === "dust"}>
            <div class="text-xs text-muted-foreground">
              <T>Below one cent, not credited</T>
            </div>
          </Match>
        </Switch>
      </div>
    </li>
  )
}

/**
 * Pay with crypto: a personal deposit address for $TAO / $DITTO. Web only —
 * native builds keep the external-browser billing handoff (see AGENTS.md).
 */
const CryptoTopUpCard: Component = () => {
  const t = useT()
  const queryClient = useQueryClient()
  const statusQuery = useCryptoDeposit()
  const createAddress = useCreateCryptoDepositAddress()
  const [asset, setAsset] = createSignal<CryptoAsset>("tao")

  // Guarded on isPending (not isSuccess) so a failed background poll keeps
  // the last good status on screen instead of blanking the card.
  const status = createMemo(() =>
    statusQuery.isPending ? undefined : statusQuery.data
  )
  const address = createMemo(() => status()?.address ?? "")
  const quote = createMemo(() => status()?.quote ?? null)
  const deposits = createMemo(() => status()?.deposits ?? [])
  const qrSvg = createMemo(() => {
    const value = address()
    if (!value) return ""
    try {
      return renderSVG(value, { border: 1, pixelSize: 4 })
    } catch {
      return ""
    }
  })
  const unitUsd = createMemo(() => {
    const q = quote()
    return q ? unitUsdFor(q, asset()) : 0
  })
  const unitCredits = createMemo(() => {
    const s = status()
    return s ? creditsPerUnit(unitUsd(), s.creditsPerUsd, s.bonusBps) : 0
  })

  // A deposit that lands while the card is open refreshes the balance and
  // tells the user. Tracked by id so a background refetch never re-toasts.
  let seenDepositIDs: Set<number> | null = null
  createEffect(() => {
    const list = deposits()
    if (statusQuery.isPending) {
      // A re-keyed query (sign-out / account switch) starts a fresh baseline.
      seenDepositIDs = null
      return
    }
    if (!statusQuery.isSuccess) return
    if (seenDepositIDs === null) {
      seenDepositIDs = new Set(list.map((d) => d.id))
      return
    }
    const fresh = list.filter((d) => !seenDepositIDs?.has(d.id))
    if (fresh.length === 0) return
    for (const d of fresh) seenDepositIDs.add(d.id)
    void queryClient.invalidateQueries({ queryKey: [USER_QUERY_BASE_KEY] })
    const credited = fresh.filter((d) => d.status === "credited")
    if (credited.length > 0) {
      toast.success(
        t(msg("Deposit received: +{{credits}}"), {
          credits: formatTokenBalance(
            credited.reduce((sum, d) => sum + d.credits, 0)
          ),
        })
      )
    }
  })

  const handleCreate = async () => {
    try {
      await createAddress.mutateAsync()
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  return (
    <Show when={status()?.enabled}>
      <Card class="rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-3">
          <CardTitle class="flex items-center gap-2 text-base">
            <Wallet class="h-4 w-4 text-muted-foreground" />
            <T>Pay with crypto</T>
          </CardTitle>
          <CardDescription>
            <T>
              Send $TAO or $DITTO (Bittensor subnet 118) to your personal
              deposit address. Credits are added at the USD value once the
              deposit finalizes, usually within a minute.
            </T>
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-4">
          <>
            <div
              class="grid grid-cols-2 gap-2"
              role="group"
              aria-label={t(msg("Deposit asset"))}
            >
              <For each={ASSETS}>
                {(candidate) => (
                  <Button
                    type="button"
                    size="sm"
                    aria-pressed={asset() === candidate}
                    variant={asset() === candidate ? "secondary" : "outline"}
                    onClick={() => setAsset(candidate)}
                  >
                    ${CRYPTO_ASSET_LABEL[candidate]}
                  </Button>
                )}
              </For>
            </div>

            <div class="rounded-md border bg-background/60 p-3 text-sm">
              <Show
                when={quote()}
                fallback={
                  <span class="text-muted-foreground">
                    <T>Live price unavailable right now.</T>
                  </span>
                }
              >
                <div class="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    1 {CRYPTO_ASSET_LABEL[asset()]} ≈{" "}
                    <span class="font-medium">{formatUsdPrice(unitUsd())}</span>
                  </span>
                  <span class="text-muted-foreground">
                    ≈ {formatTokenBalance(unitCredits())}
                  </span>
                </div>
                <Show when={(status()?.bonusBps ?? 0) > 0}>
                  <div class="mt-1 text-xs text-emerald-600 dark:text-emerald-400">
                    {t(msg("Includes a {{bonus}}% crypto bonus"), {
                      bonus: (status()?.bonusBps ?? 0) / 100,
                    })}
                  </div>
                </Show>
              </Show>
            </div>

            <Show
              when={address()}
              fallback={
                <Button
                  class="w-full"
                  disabled={createAddress.isPending}
                  onClick={handleCreate}
                >
                  <Show
                    when={createAddress.isPending}
                    fallback={
                      <>
                        <Wallet class="h-4 w-4" />
                        <T>Get my deposit address</T>
                      </>
                    }
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <T>Creating address</T>
                  </Show>
                </Button>
              }
            >
              {(value) => (
                <div class="flex flex-col gap-3 sm:flex-row">
                  <Show when={qrSvg()}>
                    <div
                      class="mx-auto h-36 w-36 shrink-0 rounded-md bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
                      aria-hidden="true"
                      innerHTML={qrSvg()}
                    />
                  </Show>
                  <div class="min-w-0 flex-1 space-y-3">
                    <div>
                      <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        <T>Your deposit address</T>
                      </div>
                      <div class="mt-1 flex items-center gap-1">
                        <code
                          class="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1 text-xs"
                          data-testid="crypto-deposit-address"
                        >
                          {value()}
                        </code>
                        <CopyButton value={value()} label={t(msg("Address"))} />
                      </div>
                    </div>
                    <Show
                      when={asset() === "ditto"}
                      fallback={
                        <p class="text-xs text-muted-foreground">
                          <T>
                            Send TAO from any wallet, e.g. btcli wallet transfer
                            --dest &lt;address&gt;. Only send TAO to this
                            address.
                          </T>
                        </p>
                      }
                    >
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Transfer subnet 118 stake to this coldkey: btcli stake
                          transfer --dest &lt;address&gt; --origin-netuid 118
                          --dest-netuid 118. Any hotkey is accepted.
                        </T>
                      </p>
                      <Show when={status()?.stakeHotkey}>
                        {(hotkey) => (
                          <div>
                            <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                              <T>Suggested hotkey</T>
                            </div>
                            <div class="mt-1 flex items-center gap-1">
                              <code class="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1 text-xs">
                                {hotkey()}
                              </code>
                              <CopyButton
                                value={hotkey()}
                                label={t(msg("Hotkey"))}
                              />
                            </div>
                          </div>
                        )}
                      </Show>
                    </Show>
                  </div>
                </div>
              )}
            </Show>

            <Show when={address()}>
              <div
                class={cn(
                  "flex items-center gap-2 text-xs text-muted-foreground",
                  status()?.syncError && "text-amber-600 dark:text-amber-400"
                )}
              >
                <Show
                  when={statusQuery.isFetching}
                  fallback={<RefreshCw class="h-3 w-3" />}
                >
                  <Loader2 class="h-3 w-3 animate-spin" />
                </Show>
                <Show
                  when={!status()?.syncError}
                  fallback={
                    <span aria-live="polite">
                      <T>Chain check unavailable, retrying.</T>
                    </span>
                  }
                >
                  <T>Watching for deposits</T>
                  <Show when={status()?.lastSyncedBlock}>
                    {(block) => (
                      <span>
                        · <T>block</T> {block()}
                      </span>
                    )}
                  </Show>
                </Show>
              </div>
            </Show>

            <Show when={deposits().length > 0}>
              <div>
                <div class="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <T>Recent deposits</T>
                </div>
                <ul class="space-y-2">
                  <For each={deposits()}>
                    {(deposit) => <DepositRow deposit={deposit} />}
                  </For>
                </ul>
              </div>
            </Show>
          </>
        </CardContent>
      </Card>
    </Show>
  )
}

export default CryptoTopUpCard
