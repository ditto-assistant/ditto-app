import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
} from "solid-js"
import {
  type CryptoDepositStatus,
  cryptoNetuid,
  formatCryptoCredit,
  formatCryptoQuote,
  getCryptoDeposit,
  type PreviewCryptoDeposit,
  simulateCryptoDeposit,
  validCryptoAmount,
} from "@/api/cryptoPayments"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { V2SettingsGroup } from "@/components/v2/V2SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { isNativePlatform } from "@/lib/platform"

function retryStorageKey(
  uid: string,
  asset: string,
  netuid: number | undefined,
  amount: string
) {
  return `ditto:crypto-deposit:${uid}:${asset}:${netuid ?? "tao"}:${amount}`
}

/** Preserve the request identity after an uncertain response or a reload. */
function newRequestKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function")
    return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function requestKey(storageKey: string): string {
  try {
    const saved = sessionStorage.getItem(storageKey)
    if (saved) return saved
  } catch {
    // The component also retains the key when browser storage is unavailable.
  }
  const key = newRequestKey()
  try {
    sessionStorage.setItem(storageKey, key)
  } catch {
    // Storage may be disabled in a private browser context.
  }
  return key
}

function completeRequestKey(storageKey: string) {
  try {
    sessionStorage.removeItem(storageKey)
  } catch {
    try {
      // A completed request must not become a new deposit after a reload.
      sessionStorage.setItem(storageKey, newRequestKey())
    } catch {
      console.warn("Unable to rotate the completed crypto deposit request key")
    }
  }
}

const WebCryptoTopUpCard: Component = () => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const id = createUniqueId()
  const [asset, setAsset] = createSignal<"tao" | "alpha">("tao")
  const [netuid, setNetuid] = createSignal("118")
  const [amount, setAmount] = createSignal("0.01")
  const [busy, setBusy] = createSignal(false)
  const [failure, setFailure] = createSignal("")
  const [notice, setNotice] = createSignal("")
  const [previousStatus, setPreviousStatus] = createSignal<{
    uid: string
    data: CryptoDepositStatus
  }>()
  const selectedNetuid = () =>
    asset() === "alpha" ? cryptoNetuid(netuid()) : undefined
  // TAO has no netuid. Invalid alpha is a separate, disabled query identity.
  const selectionKey = () =>
    selectedNetuid() === null ? "invalid-alpha" : selectedNetuid()
  const query = useQuery(() => {
    const account = user()
    const subnet = selectedNetuid()
    return {
      queryKey: ["cryptoDeposit", account?.uid, selectionKey()],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getCryptoDeposit(account!, subnet ?? undefined, signal),
      enabled: !!account && subnet !== null,
      staleTime: 10_000,
      retry: false,
      refetchInterval: (current) =>
        subnet !== null && current.state.data?.enabled ? 15_000 : false,
    }
  })
  const currentStatus = createMemo(() => {
    void query.dataUpdatedAt
    void query.status
    void query.fetchStatus
    const uid = user()?.uid
    const cached = queryClient.getQueryData<CryptoDepositStatus>([
      "cryptoDeposit",
      uid,
      selectionKey(),
    ])
    return cached
  })
  const status = () =>
    // Receipt history and feature availability are account-wide; only quote
    // selection and submission readiness belong to a particular subnet key.
    currentStatus() ??
    (previousStatus()?.uid === user()?.uid ? previousStatus()?.data : undefined)
  createEffect(() => {
    void query.dataUpdatedAt
    void query.status
    void query.fetchStatus
    const uid = user()?.uid
    const data = queryClient.getQueryData<CryptoDepositStatus>([
      "cryptoDeposit",
      uid,
      selectionKey(),
    ])
    if (uid && data) setPreviousStatus({ uid, data })
  })
  const selectedQuote = () =>
    currentStatus()?.quote?.assets.find(
      (quote) =>
        quote.asset === asset() &&
        (asset() === "tao" || quote.netuid === selectedNetuid())
    )
  const isPreview = () => status()?.mode === "preview-fixture"
  const ready = () =>
    !!user() &&
    !busy() &&
    !query.isPending &&
    !query.isError &&
    !!currentStatus()?.enabled &&
    currentStatus()?.mode === "preview-fixture" &&
    selectedNetuid() !== null &&
    !!selectedQuote() &&
    validCryptoAmount(amount())
  const pendingKeys = new Map<string, string>()
  let identity = user()?.uid
  createEffect(() => {
    const nextIdentity = user()?.uid
    if (identity === nextIdentity) return
    identity = nextIdentity
    setBusy(false)
    setFailure("")
    setNotice("")
    setAsset("tao")
    setNetuid("118")
    setAmount("0.01")
  })

  const simulate = async () => {
    if (!ready()) return
    const account = user()!
    const subnet = selectedNetuid() ?? undefined
    const queryKey = ["cryptoDeposit", account.uid, subnet]
    const storageKey = retryStorageKey(account.uid, asset(), subnet, amount())
    setBusy(true)
    setFailure("")
    setNotice("")
    try {
      const idempotencyKey =
        pendingKeys.get(storageKey) ?? requestKey(storageKey)
      pendingKeys.set(storageKey, idempotencyKey)
      const request: PreviewCryptoDeposit = {
        asset: asset(),
        netuid: subnet,
        amount: amount(),
        idempotencyKey,
      }
      const response = await simulateCryptoDeposit(account, request)
      queryClient.setQueryData(queryKey, response)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["user", account.uid] }),
        queryClient.invalidateQueries({
          queryKey: ["billingResources", account.uid],
        }),
        queryClient.invalidateQueries({
          queryKey: ["cryptoDeposit", account.uid],
        }),
      ])
      pendingKeys.delete(storageKey)
      completeRequestKey(storageKey)
      if (user()?.uid !== account.uid) return
      setNotice(
        t(
          msg(
            "Simulated deposit credited. Check the receipt for conversion and staking status."
          )
        )
      )
    } catch (error) {
      if (user()?.uid !== account.uid) return
      const displayed = notifyError(error, t, {
        operation: t(msg("Unable to confirm the simulated deposit")),
        where: "Settings › Usage › Pay with TAO",
      })
      setFailure(displayed.message)
    } finally {
      if (user()?.uid === account.uid) setBusy(false)
    }
  }

  return (
    <Show when={status()?.enabled || query.isError}>
      <V2SettingsGroup
        title={<T>Pay with TAO or subnet alpha</T>}
        description={<T>Add Ditto credits for evaluation inference.</T>}
      >
        <div class="min-w-0 space-y-4 p-4" data-testid="crypto-top-up">
          <p class="break-all text-sm">
            <T>
              Credits go to{" "}
              <Var name="account">{user()?.email ?? user()?.uid}</Var>.
            </T>
          </p>
          <Show when={isPreview()}>
            <p class="text-sm text-muted-foreground" role="note">
              <T>
                Preview only. Prices and deposits are simulated. Do not send
                funds. No tokens are bought or staked in this preview.
              </T>
            </p>
          </Show>
          <Show when={query.isError}>
            <p role="alert" class="text-sm">
              <T>Payment status is unavailable. Refresh before continuing.</T>
            </p>
            <Button
              type="button"
              variant="outline"
              class="min-h-11"
              onClick={() => void query.refetch()}
            >
              <T>Refresh status</T>
            </Button>
          </Show>
          <Show when={status()?.enabled}>
            <div class="space-y-2">
              <Label for={`${id}-asset`}>
                <T>Pay with</T>
              </Label>
              <select
                id={`${id}-asset`}
                class="min-h-11 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
                value={asset()}
                disabled={busy()}
                onChange={(event) =>
                  setAsset(event.currentTarget.value as "tao" | "alpha")
                }
              >
                <option value="tao">TAO</option>
                <option value="alpha">Subnet alpha</option>
              </select>
            </div>
            <Show when={asset() === "alpha"}>
              <div class="space-y-2">
                <Label for={`${id}-netuid`}>
                  <T>Source subnet number</T>
                </Label>
                <Input
                  id={`${id}-netuid`}
                  inputMode="numeric"
                  value={netuid()}
                  disabled={busy()}
                  aria-invalid={selectedNetuid() === null || undefined}
                  aria-describedby={`${id}-netuid-help`}
                  onInput={(event) => setNetuid(event.currentTarget.value)}
                />
                <p
                  id={`${id}-netuid-help`}
                  class="text-sm text-muted-foreground"
                >
                  <T>
                    Enter a subnet from 1 to 65535. Preview quotes do not
                    confirm a subnet exists or has liquidity.
                  </T>
                </p>
              </div>
            </Show>
            <div class="space-y-2">
              <Label for={`${id}-amount`}>
                <T>Token amount</T>
              </Label>
              <Input
                id={`${id}-amount`}
                inputMode="decimal"
                value={amount()}
                disabled={busy()}
                aria-invalid={!validCryptoAmount(amount()) || undefined}
                aria-describedby={`${id}-amount-help`}
                onInput={(event) => setAmount(event.currentTarget.value)}
              />
              <p id={`${id}-amount-help`} class="text-sm text-muted-foreground">
                <T>
                  Use up to 9 decimal places. The server confirms the credit
                  amount.
                </T>
              </p>
            </div>
            <Show when={selectedQuote()}>
              {(quote) => (
                <p class="text-sm" data-testid="crypto-quote">
                  <T>
                    Preview quote: 1 <Var name="symbol">{quote().symbol}</Var> ={" "}
                    <Var name="value">{formatCryptoQuote(quote().unitUsd)}</Var>
                    .
                  </T>
                </p>
              )}
            </Show>
            <Show when={isPreview()}>
              <Button
                type="button"
                class="min-h-11 w-full"
                disabled={!ready()}
                onClick={() => void simulate()}
              >
                <Show
                  when={!busy()}
                  fallback={<T>Confirming simulated deposit</T>}
                >
                  <T>Simulate finalized deposit</T>
                </Show>
              </Button>
            </Show>
            <Show when={failure()}>
              <p role="alert" class="text-sm">
                {failure()}
              </p>
            </Show>
            <Show when={notice()}>
              <p role="status" class="text-sm">
                {notice()}
              </p>
            </Show>
            <Show when={(status()?.deposits.length ?? 0) > 0}>
              <div class="space-y-2" aria-live="polite">
                <h4 class="text-sm font-semibold">
                  <T>Recent deposits</T>
                </h4>
                <ul class="divide-y">
                  <For each={status()?.deposits}>
                    {(deposit) => (
                      <li
                        class="min-w-0 space-y-1 py-3"
                        data-testid="crypto-deposit-receipt"
                      >
                        <p class="text-sm font-medium">
                          {deposit.amount}{" "}
                          {deposit.asset === "tao"
                            ? "TAO"
                            : `SN${deposit.netuid}`}{" "}
                          · {formatCryptoCredit(deposit.usdCents)}
                        </p>
                        <p class="text-sm">
                          <Show
                            when={deposit.status === "credited"}
                            fallback={<T>Credit confirmation pending</T>}
                          >
                            <T>Ditto credits added</T>
                          </Show>
                        </p>
                        <p class="text-sm text-muted-foreground">
                          <Show
                            when={deposit.buy.status === "simulated"}
                            fallback={
                              <Show
                                when={deposit.buy.status === "queued"}
                                fallback={
                                  <T>
                                    DITTO purchase and staking await
                                    confirmation
                                  </T>
                                }
                              >
                                <T>DITTO purchase and staking queued</T>
                              </Show>
                            }
                          >
                            <T>
                              Conversion and staking simulated. No chain
                              transaction.
                            </T>
                          </Show>
                        </p>
                        <p class="break-all text-xs text-muted-foreground">
                          <T>Receipt</T>: {deposit.id}
                        </p>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
          </Show>
        </div>
      </V2SettingsGroup>
    </Show>
  )
}

const CryptoTopUpCard: Component = () => (
  <Show when={!isNativePlatform()}>
    <WebCryptoTopUpCard />
  </Show>
)

export default CryptoTopUpCard
