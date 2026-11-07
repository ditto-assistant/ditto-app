import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { formatCryptoCredit } from "@/api/cryptoPayments"
import {
  createLiveCryptoIntent,
  type CreateLiveCryptoIntent,
  formatRao,
  getLiveCryptoStatus,
  type LiveCryptoIntent,
  type LiveCryptoStatus,
  parseCreditUsdCents,
  recordCryptoTransaction,
} from "@/api/liveCryptoPayments"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import {
  approveWalletPayment,
  connectPaymentWallet,
  type PaymentWalletAccount,
  PaymentWalletError,
} from "@/lib/bittensorPaymentWallet"
import {
  type AlphaHolding,
  discoverAlphaHoldings,
} from "@/lib/bittensorAlphaHoldings"
import { notifyError } from "@/lib/errors"
import { isNativePlatform } from "@/lib/platform"
import { previewServiceURL } from "@/lib/previewEnvironment"

const PRESETS = [25, 50, 100, 250, 500, 1000]
function requestIdentity(key: string): string {
  try {
    const saved = sessionStorage.getItem(key)
    if (saved) return saved
  } catch {
    /* Memory retains the key if storage is disabled. */
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 15) | 64
  bytes[8] = (bytes[8]! & 63) | 128
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  const value = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  try {
    sessionStorage.setItem(key, value)
  } catch {
    /* A retry still reuses the in-memory identity. */
  }
  return value
}
const stateLabel = (intent: LiveCryptoIntent) =>
  ({
    quote_pending: <T>Preparing your quote</T>,
    ready: <T>Ready for your approval</T>,
    payment_finalized: (
      <T>Payment confirmed · credits added · staking pending</T>
    ),
    stake_submitted: <T>Credits added · staking confirmation pending</T>,
    staked: <T>Credits added · DITTO staked to the Ditto validator</T>,
    needs_review: (
      <T>Payment needs review. Check its status before sending again.</T>
    ),
    expired: <T>Quote expired. Request a new quote before paying.</T>,
  })[intent.status]

const WebTaoFundingCard: Component = () => {
  const { user } = useAuth(),
    t = useT(),
    client = useQueryClient(),
    id = createUniqueId()
  const [usd, setUsd] = createSignal("25"),
    [asset, setAsset] = createSignal<"tao" | "alpha">("tao"),
    [holdings, setHoldings] = createSignal<AlphaHolding[]>([]),
    [holdingId, setHoldingId] = createSignal(""),
    [holdingsLoading, setHoldingsLoading] = createSignal(false),
    [holdingsError, setHoldingsError] = createSignal(false),
    [holdingsRefresh, setHoldingsRefresh] = createSignal(0)
  const [method, setMethod] = createSignal<"wallet" | "deposit">("wallet"),
    [accounts, setAccounts] = createSignal<PaymentWalletAccount[]>([]),
    [address, setAddress] = createSignal("")
  const [busy, setBusy] = createSignal(false),
    [failure, setFailure] = createSignal(""),
    [notice, setNotice] = createSignal(""),
    [activeId, setActiveId] = createSignal<string>(),
    [attempt, setAttempt] = createSignal<{
      uid: string
      id: string
      hash: string
    }>(),
    [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))
  const query = useQuery(() => ({
    queryKey: ["liveCrypto", user()?.uid],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getLiveCryptoStatus(user()!, signal),
    enabled: !!user(),
    retry: false,
    staleTime: 2000,
    refetchInterval: 5000,
  }))
  const status = createMemo(() => {
    void query.dataUpdatedAt
    void query.status
    void query.fetchStatus
    return client.getQueryData<LiveCryptoStatus>(["liveCrypto", user()?.uid])
  })
  const selectedAccount = () =>
    accounts().find((account) => account.address === address())
  const selectedHolding = () => holdings().find((h) => h.id === holdingId())
  const intent = () => status()?.intents.find((item) => item.id === activeId())
  const recordedHash = () =>
    intent()?.transactionHash ||
    (attempt()?.uid === user()?.uid && attempt()?.id === activeId()
      ? attempt()?.hash
      : undefined)
  const expired = () =>
    !!intent()?.prepared &&
    Date.parse(intent()!.prepared!.quote.expiresAt) <= now()
  let revision = 0,
    identity = user()?.uid
  const keys = new Map<string, string>()
  let activeStorageKey: string | undefined
  const changed = () => {
    revision++
    setActiveId(undefined)
    setFailure("")
    setNotice("")
  }
  createEffect(
    () => user()?.uid,
    (next) => {
      if (identity === next) return
      identity = next
      revision++
      setActiveId(undefined)
      setAccounts([])
      setAddress("")
      setBusy(false)
      setFailure("")
      setNotice("")
    }
  )
  const allowed = () =>
    !!user() &&
    status()?.enabled === true &&
    status()?.mode === "live" &&
    status()?.methods.includes(method())
  const isWalletPreview =
    previewServiceURL("app", window.location.hostname) ===
    window.location.origin
  const canConnect = () =>
    !!user() && method() === "wallet" && (allowed() || isWalletPreview)
  const canQuote = () =>
    allowed() &&
    !busy() &&
    parseCreditUsdCents(usd()) !== null &&
    (method() === "deposit" ? asset() === "tao" : !!selectedAccount()) &&
    (asset() === "tao" ||
      (!holdingsLoading() && !holdingsError() && !!selectedHolding()))
  const showError = (error: unknown, operation: string) => {
    if (error instanceof PaymentWalletError) {
      const text = {
        unavailable: msg(
          "No compatible wallet is available. Open a Bittensor browser wallet or use a deposit address."
        ),
        changed: msg(
          "Your account or payment changed. Request a new quote before paying."
        ),
        expired: msg("This quote expired. Request a new quote before paying."),
        unsafe: msg(
          "The payment could not be verified. Refresh its status before continuing."
        ),
        fee: msg("The network fee changed. Request a new quote before paying."),
        rejected: msg(
          "The wallet did not approve this payment. You can try again."
        ),
      }[error.kind]
      setFailure(t(text))
      return
    }
    setFailure(
      notifyError(error, t, {
        operation,
        where: "Settings › Plans & usage › TAO payments",
      }).message
    )
  }
  const connect = async () => {
    if (!canConnect() || busy()) return
    const uid = user()?.uid,
      version = revision
    setBusy(true)
    setFailure("")
    try {
      const next = await connectPaymentWallet()
      if (user()?.uid !== uid || revision !== version) return
      setAccounts(next)
      setAddress(next[0]?.address ?? "")
      changed()
    } catch (error) {
      if (user()?.uid === uid && revision === version)
        showError(error, t(msg("Unable to connect your wallet")))
    } finally {
      if (user()?.uid === uid) setBusy(false)
    }
  }
  createEffect(
    () => ({
      payer: address(),
      uid: user()?.uid,
      selectedAsset: asset(),
      refresh: holdingsRefresh(),
    }),
    ({ payer, uid, selectedAsset }) => {
      let current = true
      setHoldings([])
      setHoldingId("")
      setHoldingsError(false)
      setHoldingsLoading(false)
      if (!payer || !uid || selectedAsset !== "alpha") return
      setHoldingsLoading(true)
      void discoverAlphaHoldings(payer)
        .then((next) => {
          if (!current) return
          setHoldings(next)
          setHoldingId("")
        })
        .catch(() => {
          if (current) setHoldingsError(true)
        })
        .finally(() => {
          if (current) setHoldingsLoading(false)
        })
      return () => {
        current = false
      }
    }
  )
  const prepare = async () => {
    if (!canQuote()) return
    const account = user()!,
      version = revision
    const request: Omit<CreateLiveCryptoIntent, "idempotencyKey"> = {
      asset: asset(),
      method: method(),
      usdCents: parseCreditUsdCents(usd())!,
      ...(method() === "wallet" ? { senderAddress: address() } : {}),
      ...(asset() === "alpha"
        ? {
            netuid: selectedHolding()!.netuid,
            sourceHotkey: selectedHolding()!.hotkey,
          }
        : {}),
    }
    const storageKey = `ditto:live-payment:${account.uid}:${JSON.stringify(request)}`
    setBusy(true)
    setFailure("")
    setNotice("")
    try {
      const key = keys.get(storageKey) ?? requestIdentity(storageKey)
      keys.set(storageKey, key)
      const response = await createLiveCryptoIntent(account, {
        ...request,
        idempotencyKey: key,
      })
      if (user()?.uid !== account.uid || version !== revision) return
      activeStorageKey = storageKey
      setActiveId(response.id)
      try {
        const hash = sessionStorage.getItem(
          `ditto:payment-signed:${account.uid}:${response.id}`
        )
        if (hash) setAttempt({ uid: account.uid, id: response.id, hash })
      } catch {
        /* The backend also exposes the recorded transaction identity. */
      }
      await client.invalidateQueries({ queryKey: ["liveCrypto", account.uid] })
    } catch (error) {
      if (user()?.uid === account.uid && version === revision)
        showError(error, t(msg("Unable to prepare your payment")))
    } finally {
      if (user()?.uid === account.uid) setBusy(false)
    }
  }
  const reviewPayment = (payment: LiveCryptoIntent) => {
    if (busy()) return
    changed()
    setMethod(payment.method)
    setAsset(payment.asset)
    setActiveId(payment.id)
    activeStorageKey = undefined
    try {
      const hash = sessionStorage.getItem(
        `ditto:payment-signed:${user()?.uid}:${payment.id}`
      )
      if (hash) setAttempt({ uid: user()!.uid, id: payment.id, hash })
    } catch {
      /* The server's recorded identity remains authoritative. */
    }
  }
  const pay = async () => {
    const payment = intent(),
      wallet = selectedAccount(),
      snapshot = status(),
      account = user(),
      version = revision
    if (
      !allowed() ||
      busy() ||
      recordedHash() ||
      expired() ||
      !payment ||
      payment.status !== "ready" ||
      !wallet ||
      payment.senderAddress !== wallet.address ||
      !snapshot ||
      !account
    )
      return
    setBusy(true)
    setFailure("")
    const isCurrent = () =>
      user()?.uid === account.uid &&
      revision === version &&
      address() === wallet.address
    try {
      await approveWalletPayment(
        payment,
        snapshot,
        wallet,
        isCurrent,
        (hash) => {
          setAttempt({ uid: account.uid, id: payment.id, hash })
          try {
            sessionStorage.setItem(
              `ditto:payment-signed:${account.uid}:${payment.id}`,
              hash
            )
          } catch {
            /* The in-memory attempt still prevents another signature. */
          }
          return recordCryptoTransaction(account, payment.id, hash)
        }
      )
      if (!isCurrent()) return
      setNotice(
        t(msg("Payment submitted. Wait for confirmation before sending again."))
      )
      await client.invalidateQueries({ queryKey: ["liveCrypto", account.uid] })
    } catch (error) {
      if (isCurrent())
        showError(
          error,
          t(
            msg(
              "Unable to complete your wallet payment. Check its status before trying again."
            )
          )
        )
    } finally {
      if (user()?.uid === account.uid) setBusy(false)
    }
  }
  const newQuote = () => {
    if (activeStorageKey) {
      keys.delete(activeStorageKey)
      try {
        sessionStorage.removeItem(activeStorageKey)
      } catch {
        try {
          sessionStorage.setItem(
            activeStorageKey,
            requestIdentity(`${activeStorageKey}:next:${Date.now()}`)
          )
        } catch {
          /* Unavailable storage keeps existing intent safely replayable. */
        }
      }
    }
    changed()
    void prepare()
  }
  return (
    <SettingsGroup
      title={<T>Pay with TAO or alpha</T>}
      description={<T>Add dollar credits to your Ditto balance.</T>}
    >
      <div class="min-w-0 space-y-4 p-4" data-testid="live-tao-funding">
        <p class="break-words text-sm">
          <T>
            Credits go to <Var>{user()?.email ?? user()?.uid}</Var>.
          </T>
        </p>
        <div
          class="flex flex-wrap gap-2"
          role="group"
          aria-label={t(msg("Credit amount presets"))}
        >
          <For each={PRESETS}>
            {(value) => (
              <Button
                type="button"
                variant={usd() === String(value) ? "default" : "outline"}
                class="min-h-11"
                disabled={busy()}
                onClick={() => {
                  setUsd(String(value))
                  changed()
                }}
              >
                {formatCryptoCredit(value * 100)}
              </Button>
            )}
          </For>
        </div>
        <div class="space-y-2">
          <Label for={`${id}-usd`}>
            <T>Credits to add (USD)</T>
          </Label>
          <Input
            id={`${id}-usd`}
            inputmode="decimal"
            value={usd()}
            disabled={busy()}
            aria-invalid={
              parseCreditUsdCents(usd()) === null ? "true" : undefined
            }
            onInput={(event) => {
              setUsd(event.currentTarget.value)
              changed()
            }}
          />
          <p class="text-sm text-muted-foreground">
            <T>
              Choose an amount or enter your own, including amounts above
              $1,000.
            </T>
          </p>
        </div>
        <div
          role="group"
          aria-label={t(msg("Payment asset"))}
          class="flex gap-2"
        >
          <Button
            type="button"
            variant={asset() === "tao" ? "default" : "outline"}
            aria-pressed={asset() === "tao" ? "true" : "false"}
            class="min-h-11 flex-1"
            disabled={busy()}
            onClick={() => {
              setAsset("tao")
              changed()
            }}
          >
            TAO
          </Button>
          <Button
            type="button"
            variant={asset() === "alpha" ? "default" : "outline"}
            aria-pressed={asset() === "alpha" ? "true" : "false"}
            class="min-h-11 flex-1"
            disabled={busy()}
            onClick={() => {
              setAsset("alpha")
              setMethod("wallet")
              changed()
            }}
          >
            <T>Subnet alpha</T>
          </Button>
        </div>
        <div class="space-y-2">
          <Label for={`${id}-method`}>
            <T>Wallet type</T>
          </Label>
          <select
            id={`${id}-method`}
            class="min-h-11 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
            value={method()}
            disabled={busy()}
            onChange={(event) => {
              setMethod(event.currentTarget.value as "wallet" | "deposit")
              changed()
            }}
          >
            <option value="wallet">
              <T>Browser wallet</T>
            </option>
            <option value="deposit" disabled={asset() === "alpha"}>
              <T>Send to a deposit address</T>
            </option>
          </select>
        </div>
        <Show when={query.isPending}>
          <p role="status" class="text-sm">
            <T>Checking payment availability…</T>
          </p>
        </Show>
        <Show when={query.isError || (status() && !allowed())}>
          <p role="status" class="text-sm text-muted-foreground">
            <Show
              when={isWalletPreview && method() === "wallet"}
              fallback={
                <T>
                  TAO and alpha payments are not available for this account yet.
                  No funds will be requested until payments are ready.
                </T>
              }
            >
              <T>
                You can connect a wallet to check your accounts. Payment quotes
                and approvals are unavailable for this selection.
              </T>
            </Show>
          </p>
          <Button
            type="button"
            variant="outline"
            class="min-h-11"
            onClick={() => void query.refetch()}
          >
            <T>Refresh payment status</T>
          </Button>
        </Show>
        <Show when={method() === "wallet"}>
          <Show
            when={accounts().length > 0}
            fallback={
              <Button
                type="button"
                variant="outline"
                class="min-h-11 w-full"
                disabled={!canConnect() || busy()}
                onClick={() => void connect()}
              >
                <T>Connect wallet</T>
              </Button>
            }
          >
            <div class="space-y-2">
              <Label for={`${id}-wallet`}>
                <T>Paying account</T>
              </Label>
              <select
                id={`${id}-wallet`}
                class="min-h-11 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
                value={address()}
                disabled={busy()}
                onChange={(event) => {
                  setAddress(event.currentTarget.value)
                  changed()
                }}
              >
                <For each={accounts()}>
                  {(wallet) => (
                    <option value={wallet.address}>
                      {wallet.name} · {wallet.address.slice(0, 8)}…
                      {wallet.address.slice(-6)}
                    </option>
                  )}
                </For>
              </select>
              <Button
                type="button"
                variant="ghost"
                class="min-h-11"
                disabled={busy()}
                onClick={() => {
                  setAccounts([])
                  setAddress("")
                  changed()
                }}
              >
                <T>Disconnect wallet</T>
              </Button>
            </div>
          </Show>
        </Show>
        <Show when={asset() === "alpha" && method() === "wallet"}>
          <div class="space-y-2">
            <p class="text-sm text-muted-foreground">
              <T>
                Reads the selected account’s public alpha balances from
                Bittensor Finney. Your wallet approves any payment separately.
              </T>
            </p>
            <Show when={address()}>
              <Show when={holdingsLoading()}>
                <p role="status" class="text-sm">
                  <T>Loading your alpha balances…</T>
                </p>
              </Show>
              <Show when={holdingsError()}>
                <p role="alert" class="text-sm">
                  <T>
                    Could not verify your alpha balances. Refresh to try again.
                  </T>
                </p>
              </Show>
              <Show
                when={
                  !holdingsLoading() &&
                  !holdingsError() &&
                  holdings().length === 0
                }
              >
                <p role="status" class="text-sm">
                  <T>This account has no available subnet alpha.</T>
                </p>
              </Show>
              <Show when={holdings().length > 0}>
                <Label for={`${id}-holding`}>
                  <T>Alpha to pay with</T>
                </Label>
                <select
                  id={`${id}-holding`}
                  class="min-h-11 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
                  value={holdingId()}
                  disabled={busy() || holdingsLoading()}
                  onChange={(event) => {
                    setHoldingId(event.currentTarget.value)
                    changed()
                  }}
                >
                  <option value="" disabled>
                    <T>Choose your alpha holding</T>
                  </option>
                  <For each={holdings()}>
                    {(holding) => (
                      <option value={holding.id}>
                        {holding.subnetName} · SN{holding.netuid} · Validator{" "}
                        {holding.hotkey.slice(0, 8)}…{holding.hotkey.slice(-6)}{" "}
                        · {formatRao(holding.availableRao)} alpha
                      </option>
                    )}
                  </For>
                </select>
              </Show>
              <Button
                type="button"
                variant="ghost"
                class="min-h-11"
                disabled={busy() || holdingsLoading()}
                onClick={() => {
                  changed()
                  setHoldingsRefresh((n) => n + 1)
                }}
              >
                <T>Refresh alpha balances</T>
              </Button>
            </Show>
          </div>
        </Show>
        <Show when={!intent()}>
          <Button
            type="button"
            class="min-h-11 w-full"
            disabled={!canQuote()}
            onClick={() => void prepare()}
          >
            <Show when={!busy()} fallback={<T>Preparing payment</T>}>
              <T>Get payment quote</T>
            </Show>
          </Button>
        </Show>
        <Show when={intent()}>
          {(payment) => (
            <div
              class="space-y-3 border-t pt-4"
              data-testid="live-payment-quote"
            >
              <p class="text-sm" role="status">
                {stateLabel(payment())}
              </p>
              <Show when={payment().prepared}>
                {(prepared) => (
                  <>
                    <dl class="space-y-2 text-sm">
                      <div class="flex flex-wrap justify-between gap-2">
                        <dt>
                          <T>Ditto credits</T>
                        </dt>
                        <dd class="tabular-nums">
                          {formatCryptoCredit(prepared().quote.usdCents)}
                        </dd>
                      </div>
                      <div class="flex flex-wrap justify-between gap-2">
                        <dt>
                          <T>Payment amount</T>
                        </dt>
                        <dd class="tabular-nums">
                          {payment().amount}{" "}
                          {payment().asset === "tao"
                            ? "TAO"
                            : `SN${payment().netuid}`}
                        </dd>
                      </div>
                      <div class="flex flex-wrap justify-between gap-2">
                        <dt>
                          <T>Conversion fee reserve (included)</T>
                        </dt>
                        <dd class="tabular-nums">
                          {formatRao(prepared().quote.feeRao)} TAO
                        </dd>
                      </div>
                      <Show
                        when={
                          payment().method === "wallet" &&
                          prepared().quote.payerFeeRao
                        }
                      >
                        <div class="flex flex-wrap justify-between gap-2">
                          <dt>
                            <T>Maximum wallet network fee</T>
                          </dt>
                          <dd class="tabular-nums">
                            {formatRao(prepared().quote.payerFeeRao!)} TAO
                          </dd>
                        </div>
                      </Show>
                      <div class="flex flex-wrap justify-between gap-2">
                        <dt>
                          <T>Minimum DITTO stake</T>
                        </dt>
                        <dd class="tabular-nums">
                          {formatRao(prepared().quote.minDittoRao)}
                        </dd>
                      </div>
                    </dl>
                    <p class="break-all text-sm text-muted-foreground">
                      <T>
                        Ditto treasury: <Var>{prepared().treasuryAddress}</Var>.
                        Stake is delegated to the Ditto validator.
                      </T>
                    </p>
                    <Show when={expired()}>
                      <p role="alert" class="text-sm">
                        <T>
                          This quote expired. Request a new quote before paying.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={
                        payment().method === "deposit" &&
                        payment().depositAddress &&
                        !expired() &&
                        payment().status === "ready"
                      }
                    >
                      <div class="space-y-2">
                        <Label for={`${id}-deposit`}>
                          <T>Your Bittensor deposit address</T>
                        </Label>
                        <Input
                          id={`${id}-deposit`}
                          readonly
                          value={payment().depositAddress!}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          class="min-h-11"
                          onClick={() =>
                            void navigator.clipboard
                              .writeText(payment().depositAddress!)
                              .then(() =>
                                setNotice(t(msg("Deposit address copied")))
                              )
                              .catch((error) =>
                                showError(
                                  error,
                                  t(msg("Unable to copy the deposit address"))
                                )
                              )
                          }
                        >
                          <T>Copy address</T>
                        </Button>
                        <p class="text-sm text-muted-foreground">
                          <T>
                            Send only TAO on Bittensor. Credits appear after
                            final confirmation. Do not send another payment
                            while confirmation is pending.
                          </T>
                        </p>
                      </div>
                    </Show>
                    <Show when={recordedHash()}>
                      <p role="status" class="text-sm">
                        <T>
                          Payment approval recorded. Waiting for chain
                          confirmation; do not send it again.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={
                        payment().method === "wallet" &&
                        payment().status === "ready" &&
                        !recordedHash() &&
                        !notice()
                      }
                    >
                      <Button
                        type="button"
                        class="min-h-11 w-full"
                        disabled={
                          busy() ||
                          expired() ||
                          !allowed() ||
                          payment().senderAddress !== address()
                        }
                        onClick={() => void pay()}
                      >
                        <Show
                          when={!busy()}
                          fallback={<T>Waiting for your wallet</T>}
                        >
                          <T>Approve payment in wallet</T>
                        </Show>
                      </Button>
                    </Show>
                  </>
                )}
              </Show>
              <Show
                when={
                  (!recordedHash() &&
                    (expired() || payment().status === "expired")) ||
                  payment().status === "staked"
                }
              >
                <Button
                  type="button"
                  variant="outline"
                  class="min-h-11"
                  disabled={busy()}
                  onClick={newQuote}
                >
                  <T>Get a new payment quote</T>
                </Button>
              </Show>
            </div>
          )}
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
        <Show when={(status()?.intents.length ?? 0) > 0}>
          <div class="space-y-2">
            <h4 class="text-sm font-semibold">
              <T>Recent TAO and alpha payments</T>
            </h4>
            <ul class="divide-y">
              <For each={status()?.intents}>
                {(item) => (
                  <li class="min-w-0 space-y-1 py-3 text-sm">
                    <p>
                      {item.usdCents !== undefined
                        ? formatCryptoCredit(item.usdCents)
                        : item.amount}{" "}
                      · {item.asset === "tao" ? "TAO" : `SN${item.netuid}`}
                    </p>
                    <p>{stateLabel(item)}</p>
                    <Show
                      when={
                        item.status === "ready" ||
                        item.status === "quote_pending"
                      }
                    >
                      <Button
                        type="button"
                        variant="outline"
                        class="min-h-11"
                        disabled={busy()}
                        onClick={() => reviewPayment(item)}
                      >
                        <T>Review payment</T>
                      </Button>
                    </Show>
                    <p class="break-all text-muted-foreground">
                      <T>
                        Payment reference: <Var>{item.id}</Var>
                      </T>
                    </p>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
      </div>
    </SettingsGroup>
  )
}
const TaoFundingCard: Component = () => (
  <Show when={!isNativePlatform()}>
    <WebTaoFundingCard />
  </Show>
)
export default TaoFundingCard
