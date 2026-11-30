import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { Check, Coins, Copy, Loader2 } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { createBittensorChallenge } from "@/api/bittensorAuth"
import {
  type ChainGammaKey,
  type ChainGammaQuote,
  type ChainGammaStatus,
  fetchChainGammaStatus,
  unlinkChainGammaKey,
} from "@/api/chainGamma"
import { FLAG_CHAIN_GAMMA_CREDITS } from "@/api/features"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT, Var } from "@/i18n"
import { finishPastedSignatureLink } from "@/lib/bittensorSignIn"
import {
  connectWallets as connectBrowserWallets,
  sameWalletKey,
  shortAddress,
  type WalletAccount,
} from "@/lib/bittensorWallet"
import {
  BTCLI_PAYMENT_KEY_TYPE,
  btcliMintCommand,
  btcliMintWithStakeCommand,
  btcliMoveCommand,
  btcliNewHotkeyCommand,
  btcliShowCommand,
  btcliSignHotkeyCommand,
  btcliSpendCommand,
} from "@/lib/chainGamma/btcli"
import {
  createQuoter,
  defaultPaymentDeps,
  endpointOf,
  finishPendingDeposit,
  linkedKeyFor,
  paymentBlock,
  type PaymentDeps,
  paymentKeyHotkeys,
  type PaymentPhase,
  type PaymentResult,
  payWithStake,
  payWithTao,
  pendingDeposit,
} from "@/lib/chainGamma/payment"
import {
  formatCoinUnits,
  formatGammaUsd,
  parseCoinUnits,
  parseUnitsString,
} from "@/lib/chainGamma/units"
import type { StakePosition } from "@/lib/chainGamma/chainCodec"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import { notifyError } from "@/lib/errors"
import { invalidateBillingQueries } from "@/lib/invalidateBillingQueries"
import { isCryptoPurchaseSurface, isDesktopApp } from "@/lib/platform"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { getErrorCode } from "@/types/errors"

const CHAIN_GAMMA_STATUS_QUERY_KEY = "chainGammaStatus"

const WHERE = "Settings › Usage › Pay with TAO"
const QUOTE_DELAY_MS = 400

/**
 * Pay with TAO (DITTO-2803): buy usage credit by minting SN118 chain gamma
 * from a Bittensor wallet. Shown only on the web, the PWA and the desktop
 * app (never the native store builds) while `chain_gamma_credits` is on.
 */
function PayWithTaoSection() {
  const enabled = useFeature(FLAG_CHAIN_GAMMA_CREDITS)
  return (
    <Show when={isCryptoPurchaseSurface() && enabled()}>
      <PayWithTaoCard />
    </Show>
  )
}

type CardProps = {
  /** Tests inject a fake chain and key store. */
  deps?: PaymentDeps
  connectWallets?: typeof connectBrowserWallets
  /** Defaults to the Electron check; the desktop app has no extension. */
  desktop?: boolean
}

const unitsOf = (text: string | undefined) => parseUnitsString(text) ?? 0n

export const PayWithTaoCard: Component<CardProps> = (props) => {
  const t = useT()
  const client = useQueryClient()
  const { user } = useAuth()
  const deps = () => props.deps ?? defaultPaymentDeps
  const connectWallets = () => props.connectWallets ?? connectBrowserWallets
  const desktop = props.desktop ?? isDesktopApp()
  const uid = () => user()?.uid

  const query = useQuery(() => ({
    queryKey: [CHAIN_GAMMA_STATUS_QUERY_KEY, uid()],
    queryFn: fetchChainGammaStatus,
    enabled: !!uid(),
    staleTime: 30_000,
    retry: false,
  }))
  const status = (): ChainGammaStatus | null | undefined => queryData(query)
  const adoptStatus = (next: ChainGammaStatus | null) => {
    const owner = uid()
    if (!owner) return
    if (next) client.setQueryData([CHAIN_GAMMA_STATUS_QUERY_KEY, owner], next)
    else
      void client.invalidateQueries({
        queryKey: [CHAIN_GAMMA_STATUS_QUERY_KEY, owner],
      })
    void invalidateBillingQueries(client, owner)
  }

  // This browser's payment key, read once per account (never created here).
  const [localAddress, setLocalAddress] = createSignal<string | null>(null)
  createEffect(uid, (owner) => {
    setLocalAddress(null)
    if (!owner) return
    let live = true
    deps()
      .loadKey(owner)
      .then((key) => {
        if (live) setLocalAddress(key?.address ?? null)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  })

  const block = () => {
    const current = status()
    return current ? paymentBlock(current) : null
  }
  const local = () => {
    const address = localAddress()
    return address ? { address } : null
  }
  const pending = () => {
    const current = status()
    return current ? pendingDeposit(current, local()) : undefined
  }

  // Linked keys holding gamma that this browser cannot sign for (cleared
  // site data, another browser, btcli). The deposit's coldkey can move it.
  const stranded = () => {
    const current = status()
    if (!current) return []
    const mine = linkedKeyFor(current, local())?.id
    return current.keys.filter(
      (key) => key.id !== mine && unitsOf(key.deposit?.balanceUnits) > 0n
    )
  }

  const [phase, setPhase] = createSignal<PaymentPhase | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [confirming, setConfirming] = createSignal<string | null>(null)
  const [removing, setRemoving] = createSignal<string | null>(null)
  const [lastResult, setLastResult] = createSignal<PaymentResult | null>(null)

  // What the payment uses: TAO, or $DITTO (SN118 alpha) already staked.
  // Both count 1e9 units per coin, so one amount field serves both.
  const [mode, setMode] = createSignal<"tao" | "stake">("tao")
  const [positions, setPositions] = createSignal<StakePosition[]>([])
  const [origin, setOrigin] = createSignal("")
  const position = () =>
    positions().find((candidate) => candidate.hotkey === origin())

  // Amount and its live quote.
  const [amount, setAmount] = createSignal("")
  const amountUnits = createMemo(() => {
    const units = parseCoinUnits(amount())
    return units && units > 0n ? units : null
  })
  /** A stake amount above what the chosen validator holds. */
  const overStake = () => {
    const units = amountUnits()
    const held = position()?.alphaUnits
    return mode() === "stake" && units !== null && held !== undefined
      ? units > held
      : false
  }
  const [quote, setQuote] = createSignal<
    | { state: "idle" }
    | { state: "loading" }
    | { state: "ready"; rao: bigint; gamma: bigint }
    | { state: "error" }
    /** The chain refuses a mint of this amount now (409). */
    | { state: "refused" }
  >({ state: "idle" })
  let quoter: ReturnType<typeof createQuoter> | null = null
  let quoterEndpoint = ""
  const quoterFor = (current: ChainGammaStatus) => {
    const endpoint = endpointOf(current)
    const key = `${endpoint.rpcUrl}|${endpoint.genesisHash}|${endpoint.netuid}`
    if (!quoter || quoterEndpoint !== key) {
      void quoter?.close()
      quoter = createQuoter(endpoint, {
        connect: (e) => deps().connect(e),
        backendQuote: (rao) => deps().backendQuote(rao),
        backendStakeQuote: (alpha) => deps().backendStakeQuote(alpha),
      })
      quoterEndpoint = key
    }
    return quoter
  }
  onCleanup(() => void quoter?.close())
  createEffect(
    () => ({
      rao: amountUnits(),
      kind: mode(),
      open: !block() && !!status() && !overStake(),
    }),
    ({ rao, kind, open }) => {
      if (!rao || !open) {
        setQuote({ state: "idle" })
        return
      }
      setQuote({ state: "loading" })
      let live = true
      const timer = setTimeout(() => {
        const current = status()
        if (!current) return
        let pendingQuote: Promise<ChainGammaQuote>
        try {
          pendingQuote = quoterFor(current).quote(
            kind === "tao"
              ? { kind: "tao", amountRao: rao }
              : { kind: "stake", amountAlpha: rao }
          )
        } catch {
          setQuote({ state: "error" })
          return
        }
        pendingQuote.then(
          (answer) => {
            if (live)
              setQuote({ state: "ready", rao, gamma: answer.gammaUnits })
          },
          (error: unknown) => {
            if (!live) return
            setQuote({
              state:
                getErrorCode(error) === "chain_gamma_mint_unavailable"
                  ? "refused"
                  : "error",
            })
          }
        )
      }, QUOTE_DELAY_MS)
      return () => {
        live = false
        clearTimeout(timer)
      }
    }
  )

  // Wallet accounts.
  const [accounts, setAccounts] = createSignal<WalletAccount[] | null>(null)
  const [selected, setSelected] = createSignal("")
  const [btcliOpen, setBtcliOpen] = createSignal(desktop)
  const account = () =>
    accounts()?.find((candidate) => candidate.address === selected())

  const connect = async () => {
    if (busy()) return
    setBusy(true)
    try {
      const found = await connectWallets()()
      setAccounts(found)
      setSelected(found[0]?.address ?? "")
    } catch (error) {
      if (getErrorCode(error) === "bittensor_wallet_no_extension") {
        setBtcliOpen(true)
      }
      notifyError(error, t, {
        operation: t(msg("Couldn't connect your wallet")),
        where: WHERE,
      })
    } finally {
      setBusy(false)
    }
  }

  // The chosen coldkey's SN118 stake, read once per account and status
  // endpoint. "Use my $DITTO" appears only when there is some. Payment keys
  // are left out: a deposit hotkey is never a stake origin.
  createEffect(
    () => ({
      coldkey: account()?.address ?? "",
      current: status(),
      exclude: local()?.address ?? "",
    }),
    ({ coldkey, current, exclude }) => {
      if (!coldkey || !current || block()) {
        setPositions([])
        return
      }
      let live = true
      let reading: Promise<StakePosition[]>
      try {
        reading = quoterFor(current).stakePositions(
          coldkey,
          paymentKeyHotkeys(current, exclude ? { address: exclude } : null)
        )
      } catch {
        setPositions([])
        return
      }
      reading.then(
        (found) => {
          if (!live) return
          setPositions(found)
          if (!found.some((candidate) => candidate.hotkey === origin())) {
            setOrigin(found[0]?.hotkey ?? "")
          }
          if (found.length === 0) setMode("tao")
        },
        () => {
          if (live) setPositions([])
        }
      )
      return () => {
        live = false
      }
    }
  )

  const finished = (result: PaymentResult) => {
    setLastResult(result)
    adoptStatus(result.status)
    if (result.status) {
      toast.success(
        t(msg("Added {{amount}} in credit."), {
          amount: formatGammaUsd(result.spentUnits),
        })
      )
    }
  }

  const run = async (
    operation: string,
    task: (owner: string, current: ChainGammaStatus) => Promise<PaymentResult>
  ) => {
    const owner = uid()
    const current = status()
    // Never start while a payment key is being unlinked: the refresh that
    // credits the payment could no longer find that key.
    if (busy() || removing() || !owner || !current) return
    setBusy(true)
    setLastResult(null)
    try {
      finished(await task(owner, current))
      setAmount("")
    } catch (error) {
      setPhase(null)
      notifyError(error, t, { operation, where: WHERE })
      // A mint may have landed before the failure; show any deposit it left.
      adoptStatus(null)
    } finally {
      setBusy(false)
      const key = await deps()
        .loadKey(owner)
        .catch(() => null)
      if (uid() === owner) setLocalAddress(key?.address ?? null)
    }
  }

  const pay = () => {
    const chosen = account()
    const units = amountUnits()
    if (!chosen || !units) return
    if (mode() === "stake") {
      const from = position()
      if (!from || units > from.alphaUnits) return
      void run(t(msg("Couldn't use your $DITTO")), (owner, current) =>
        payWithStake(
          {
            uid: owner,
            status: current,
            account: chosen,
            originHotkey: from.hotkey,
            amountAlpha: units,
          },
          setPhase,
          deps()
        )
      )
      return
    }
    void run(t(msg("Couldn't pay with TAO")), (owner, current) =>
      payWithTao(
        { uid: owner, status: current, account: chosen, amountRao: units },
        setPhase,
        deps()
      )
    )
  }

  const finish = () =>
    void run(t(msg("Couldn't finish your payment")), (owner, current) =>
      finishPendingDeposit({ uid: owner, status: current }, setPhase, deps())
    )

  // Unlinking a payment key.
  const unlink = async (key: ChainGammaKey) => {
    // An in-flight payment needs its key linked until refresh credits it.
    if (removing() || busy()) return
    setRemoving(key.id)
    try {
      await unlinkChainGammaKey(key.id)
      setConfirming(null)
      toast.success(t(msg("Payment key removed.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't remove the payment key")),
        where: WHERE,
      })
    } finally {
      setRemoving(null)
      adoptStatus(null)
    }
  }

  return (
    <Show when={uid() && (status() || query.isError)}>
      <SettingsGroup
        title={
          <span class="flex items-center gap-2">
            <Coins class="h-4 w-4 text-muted-foreground" />
            <T>Pay with TAO</T>
          </span>
        }
        description={
          <T>
            Buy credit with TAO from your Bittensor wallet. $1 of TAO adds $1 of
            credit.
          </T>
        }
      >
        <div class="space-y-4 px-4 py-3" data-testid="pay-with-tao">
          <Show
            when={status()}
            fallback={
              <p class="text-sm text-muted-foreground">
                <Show
                  when={query.isError}
                  fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                >
                  <T>Couldn't load Pay with TAO. Try again later.</T>
                </Show>
              </p>
            }
          >
            {(current) => (
              <>
                <p class="text-sm">
                  <T>
                    Credit added with TAO so far:{" "}
                    <Var>
                      {formatGammaUsd(unitsOf(current().creditedUnits))}
                    </Var>
                  </T>
                </p>

                <Switch>
                  <Match when={block() === "unavailable"}>
                    <p role="status" class="text-sm text-muted-foreground">
                      <T>Paying with TAO is unavailable right now.</T>
                    </p>
                  </Match>
                  <Match when={block() === "opening_soon"}>
                    <p role="status" class="text-sm text-muted-foreground">
                      <T>Payments with TAO open soon.</T>
                    </p>
                  </Match>
                </Switch>

                <Show when={!block() && pending()}>
                  {(waiting) => (
                    <div
                      class="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                      data-testid="pay-with-tao-pending"
                    >
                      <p class="text-sm">
                        <T>
                          <Var>
                            {formatGammaUsd(
                              unitsOf(waiting().deposit?.spendableUnits)
                            )}
                          </Var>{" "}
                          from an earlier payment is waiting to be added.
                        </T>
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        class="min-h-11"
                        disabled={busy()}
                        onClick={finish}
                      >
                        <T>Finish</T>
                      </Button>
                    </div>
                  )}
                </Show>

                <For each={stranded()} keyed={(key) => key.id}>
                  {(key) => (
                    <div
                      class="space-y-2 rounded-md border p-3"
                      data-testid="pay-with-tao-stranded"
                    >
                      <p class="text-sm">
                        <T>
                          <Var>
                            {formatGammaUsd(
                              unitsOf(key().deposit?.balanceUnits)
                            )}
                          </Var>{" "}
                          is waiting on payment key{" "}
                          <Var>{shortAddress(key().address)}</Var>, which this
                          browser can't use.
                        </T>
                      </p>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          This payment key's balance can be moved to a new key
                          with your wallet:
                        </T>
                      </p>
                      <CommandBlock
                        command={btcliMoveCommand(
                          key().address,
                          localAddress()
                        )}
                        testId="pay-with-tao-btcli-move"
                      />
                    </div>
                  )}
                </For>

                <Show when={!desktop}>
                  <fieldset class="space-y-3" disabled={!!block() || busy()}>
                    <Show when={positions().length > 0}>
                      {/* Native radios: the browser gives the group one tab
                          stop and arrow-key selection (WAI-ARIA radio group),
                          styled like the Settings segmented choices. */}
                      <fieldset class="flex flex-wrap gap-2">
                        <legend class="sr-only">
                          <T>Pay with</T>
                        </legend>
                        <For
                          each={[
                            {
                              id: "tao" as const,
                              label: t(msg("Buy with TAO")),
                            },
                            {
                              id: "stake" as const,
                              label: t(msg("Use my $DITTO")),
                            },
                          ]}
                        >
                          {(option) => (
                            <label
                              class={cn(
                                "flex min-h-11 cursor-pointer items-center justify-center rounded-md border px-3 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring",
                                mode() === option.id
                                  ? "border-foreground bg-foreground text-background"
                                  : "border-border bg-background text-foreground hover:bg-muted"
                              )}
                            >
                              <input
                                type="radio"
                                name="pay-with-tao-source"
                                value={option.id}
                                class="sr-only"
                                checked={mode() === option.id}
                                onChange={() => setMode(option.id)}
                              />
                              {option.label}
                            </label>
                          )}
                        </For>
                      </fieldset>
                    </Show>
                    <Show when={mode() === "stake" && positions().length > 0}>
                      <div class="space-y-1">
                        <Label for="pay-with-tao-origin">
                          <T>Staked with</T>
                        </Label>
                        <select
                          id="pay-with-tao-origin"
                          class="border-input h-11 w-full rounded-md border bg-transparent px-3 text-sm"
                          value={origin()}
                          onChange={(e) => setOrigin(e.currentTarget.value)}
                        >
                          <For each={positions()}>
                            {(option) => (
                              <option value={option.hotkey}>
                                {shortAddress(option.hotkey)} ·{" "}
                                {formatCoinUnits(option.alphaUnits)} $DITTO
                              </option>
                            )}
                          </For>
                        </select>
                      </div>
                    </Show>
                    <div class="space-y-1">
                      <div class="flex items-center justify-between gap-2">
                        <Label for="pay-with-tao-amount">
                          <Show
                            when={mode() === "stake"}
                            fallback={<T>Amount in TAO</T>}
                          >
                            <T>Amount in $DITTO</T>
                          </Show>
                        </Label>
                        <Show when={mode() === "stake" && position()}>
                          {(from) => (
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              class="h-auto min-h-11 p-0"
                              onClick={() =>
                                setAmount(formatCoinUnits(from().alphaUnits))
                              }
                            >
                              <T>Max</T>
                            </Button>
                          )}
                        </Show>
                      </div>
                      <Input
                        id="pay-with-tao-amount"
                        inputmode="decimal"
                        autocomplete="off"
                        placeholder="0.1"
                        value={amount()}
                        aria-invalid={
                          amount().trim() !== "" && !amountUnits()
                            ? "true"
                            : undefined
                        }
                        aria-describedby="pay-with-tao-quote"
                        onInput={(e) => setAmount(e.currentTarget.value)}
                      />
                      <p
                        id="pay-with-tao-quote"
                        class="text-xs text-muted-foreground"
                        aria-live="polite"
                      >
                        <Switch>
                          <Match
                            when={amount().trim() !== "" && !amountUnits()}
                          >
                            <T>Enter an amount like 0.5.</T>
                          </Match>
                          <Match when={overStake()}>
                            <T>That's more than you have staked there.</T>
                          </Match>
                          <Match when={quote().state === "loading"}>
                            <T>Getting a price…</T>
                          </Match>
                          <Match when={quote().state === "refused"}>
                            <T>
                              Paying with TAO isn't available for this amount
                              right now.
                            </T>
                          </Match>
                          <Match when={quote().state === "error"}>
                            <T>Couldn't get a price right now.</T>
                          </Match>
                          <Match
                            when={(() => {
                              const q = quote()
                              return q.state === "ready" ? q : undefined
                            })()}
                          >
                            {(ready) => (
                              <span data-testid="pay-with-tao-quote">
                                <T>
                                  About{" "}
                                  <Var>{formatGammaUsd(ready().gamma)}</Var> in
                                  credit
                                </T>
                              </span>
                            )}
                          </Match>
                        </Switch>
                      </p>
                    </div>

                    <Show
                      when={accounts()}
                      fallback={
                        <Button
                          type="button"
                          variant="outline"
                          class="min-h-11"
                          onClick={() => void connect()}
                        >
                          <T>Connect wallet</T>
                        </Button>
                      }
                    >
                      {(list) => (
                        <div class="space-y-3">
                          <div class="space-y-1">
                            <Label for="pay-with-tao-account">
                              <T>Pay from</T>
                            </Label>
                            <select
                              id="pay-with-tao-account"
                              class="border-input h-11 w-full rounded-md border bg-transparent px-3 text-sm"
                              value={selected()}
                              onChange={(e) =>
                                setSelected(e.currentTarget.value)
                              }
                            >
                              <For each={list()}>
                                {(option) => (
                                  <option value={option.address}>
                                    {option.name} (
                                    {shortAddress(option.address)})
                                  </option>
                                )}
                              </For>
                            </select>
                          </div>
                          <Button
                            type="button"
                            class="min-h-11"
                            disabled={
                              !account() ||
                              !amountUnits() ||
                              overStake() ||
                              (mode() === "stake" && !position())
                            }
                            onClick={pay}
                          >
                            <Show when={busy()}>
                              <Loader2 class="h-4 w-4 animate-spin" />
                            </Show>
                            <T>Pay</T>
                          </Button>
                        </div>
                      )}
                    </Show>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Your wallet asks you to approve the payment. Ditto keeps
                        a payment key in this browser to add the credit to your
                        account.
                      </T>
                    </p>
                  </fieldset>
                </Show>

                <PhaseLine phase={phase()} result={lastResult()} />

                <Show when={current().keys.length > 0}>
                  <ul class="space-y-2" aria-label={t(msg("Payment keys"))}>
                    <For each={current().keys} keyed={(key) => key.id}>
                      {(key) => (
                        <li class="rounded-md border p-3">
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <div class="min-w-0">
                              <p
                                class="truncate font-mono text-sm"
                                title={key().address}
                              >
                                {shortAddress(key().address)}
                              </p>
                              <p class="text-xs text-muted-foreground">
                                <Show
                                  when={
                                    linkedKeyFor(current(), local())?.id ===
                                    key().id
                                  }
                                  fallback={<T>Payment key</T>}
                                >
                                  <T>Payment key in this browser</T>
                                </Show>
                                {" · "}
                                <T>
                                  Credit added:{" "}
                                  <Var>
                                    {formatGammaUsd(
                                      unitsOf(key().creditedUnits)
                                    )}
                                  </Var>
                                </T>
                              </p>
                            </div>
                            <Show
                              when={confirming() === key().id}
                              fallback={
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  class="min-h-11"
                                  disabled={removing() !== null || busy()}
                                  aria-label={t(
                                    msg("Remove payment key {{address}}"),
                                    { address: shortAddress(key().address) }
                                  )}
                                  onClick={() => setConfirming(key().id)}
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
                                  disabled={removing() !== null || busy()}
                                  onClick={() => void unlink(key())}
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
                          <Show when={confirming() === key().id}>
                            <p class="mt-2 text-xs text-muted-foreground">
                              <T>
                                Credit it already added stays on your account.
                                Payments from it after this aren't added.
                              </T>
                            </p>
                          </Show>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>

                <BtcliSection
                  status={current()}
                  open={btcliOpen()}
                  onToggle={setBtcliOpen}
                  amount={mode() === "tao" ? amountUnits() : null}
                  stake={
                    mode() === "stake"
                      ? { origin: origin() || null, amount: amountUnits() }
                      : null
                  }
                  desktop={desktop}
                  onLinked={() => adoptStatus(null)}
                />
              </>
            )}
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}

const PhaseLine: Component<{
  phase: PaymentPhase | null
  result: PaymentResult | null
}> = (props) => (
  <Show when={props.phase}>
    <p role="status" class="text-sm" data-testid="pay-with-tao-phase">
      <Switch>
        <Match when={props.phase === "linking"}>
          <T>Linking your payment key…</T>
        </Match>
        <Match when={props.phase === "wallet"}>
          <T>Approve the payment in your wallet…</T>
        </Match>
        <Match when={props.phase === "minting"}>
          <T>Payment sent. Waiting for the network to confirm it…</T>
        </Match>
        <Match when={props.phase === "minted" || props.phase === "spending"}>
          <T>Payment confirmed. Adding your credit…</T>
        </Match>
        <Match when={props.phase === "crediting"}>
          <T>Almost done…</T>
        </Match>
        <Match when={props.phase === "done" && props.result?.status}>
          <T>Credit added.</T>
        </Match>
        <Match when={props.phase === "done"}>
          <T>Paid. Your credit will appear shortly.</T>
        </Match>
      </Switch>
    </p>
  </Show>
)

const CommandBlock: Component<{ command: string; testId?: string }> = (
  props
) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const copy = async () => {
    if (await copyTextToClipboard(props.command)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }
  }
  return (
    <div class="relative rounded-md bg-muted/60 p-3 pr-12">
      <code
        class="block font-mono text-xs leading-5 break-all"
        data-testid={props.testId}
      >
        {props.command}
      </code>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        class="absolute top-1 right-1 min-h-11 min-w-11"
        aria-label={t(msg("Copy command"))}
        onClick={() => void copy()}
      >
        <Show when={copied()} fallback={<Copy class="h-4 w-4" />}>
          <Check class="h-4 w-4" />
        </Show>
      </Button>
    </div>
  )
}

const BtcliSection: Component<{
  status: ChainGammaStatus
  open: boolean
  onToggle: (open: boolean) => void
  amount: bigint | null
  /** The stake source and alpha amount chosen above, in stake mode. */
  stake: { origin: string | null; amount: bigint | null } | null
  desktop: boolean
  onLinked: () => void
}> = (props) => {
  const t = useT()
  const [address, setAddress] = createSignal("")
  const [challenge, setChallenge] = createSignal<{
    challengeId: string
    message: string
    address: string
  } | null>(null)
  const [pasted, setPasted] = createSignal("")
  const [busy, setBusy] = createSignal(false)

  // The spendable figure of a deposit on a linked key, for the spend line.
  // The btcli key linked here, so the spend line shows ITS spendable
  // amount. Another linked key's deposit would be the wrong figure for a
  // command signed with `-H ditto_pay`; without a match it stays a
  // placeholder the person fills in from `btcli gamma show`.
  const [btcliAddress, setBtcliAddress] = createSignal<string | null>(null)
  const spendable = () => {
    const linkedAddress = btcliAddress()
    if (!linkedAddress) return null
    const key = props.status.keys.find((candidate) =>
      sameWalletKey(candidate.address, linkedAddress)
    )
    const units = unitsOf(key?.deposit?.spendableUnits)
    return units > 0n ? formatCoinUnits(units) : null
  }

  const start = async (event: SubmitEvent) => {
    event.preventDefault()
    if (busy() || !address().trim()) return
    setBusy(true)
    try {
      const created = await createBittensorChallenge({
        address: address().trim(),
        cryptoType: BTCLI_PAYMENT_KEY_TYPE,
        purpose: "link-deposit-key",
      })
      setChallenge({
        challengeId: created.challengeId,
        message: created.message,
        address: address().trim(),
      })
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't start linking the payment key")),
        where: WHERE,
      })
    } finally {
      setBusy(false)
    }
  }

  const verify = async (event: SubmitEvent) => {
    event.preventDefault()
    const current = challenge()
    if (busy() || !current) return
    setBusy(true)
    try {
      await finishPastedSignatureLink(
        current.challengeId,
        pasted(),
        "link-deposit-key"
      )
      setBtcliAddress(current.address)
      setChallenge(null)
      setPasted("")
      setAddress("")
      toast.success(t(msg("Payment key linked.")))
      props.onLinked()
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't link the payment key")),
        where: WHERE,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <details
      class="rounded-md border"
      open={props.open}
      onToggle={(e) => props.onToggle(e.currentTarget.open)}
    >
      <summary class="cursor-pointer px-3 py-2 text-sm font-medium">
        <T>Use btcli instead</T>
      </summary>
      <div class="space-y-3 px-3 pb-3" data-testid="pay-with-tao-btcli">
        <Show when={props.desktop}>
          <p class="text-sm text-muted-foreground">
            <T>
              The desktop app pays with btcli. You can also pay from a browser
              with a Bittensor wallet.
            </T>
          </p>
        </Show>
        <p class="text-sm">
          <T>1. Make a payment key in your btcli wallet:</T>
        </p>
        <CommandBlock command={btcliNewHotkeyCommand()} />
        <form class="space-y-2" onSubmit={(e) => void start(e)}>
          <Label for="pay-with-tao-btcli-address">
            <T>2. Paste the payment key's address to link it:</T>
          </Label>
          <div class="flex gap-2">
            <Input
              id="pay-with-tao-btcli-address"
              class="font-mono text-xs"
              autocomplete="off"
              spellcheck={false}
              placeholder="5…"
              value={address()}
              disabled={busy() || !!challenge()}
              onInput={(e) => setAddress(e.currentTarget.value)}
            />
            <Button
              type="submit"
              variant="outline"
              class="min-h-11"
              disabled={busy() || !!challenge() || !address().trim()}
            >
              <T>Link</T>
            </Button>
          </div>
        </form>
        <Show when={challenge()}>
          {(current) => (
            <form class="space-y-2" onSubmit={(e) => void verify(e)}>
              <p class="text-sm">
                <T>Sign this with the payment key, then paste the signature:</T>
              </p>
              <CommandBlock
                command={btcliSignHotkeyCommand(current().message)}
                testId="pay-with-tao-btcli-sign"
              />
              <Textarea
                aria-label={t(msg("Signature"))}
                value={pasted()}
                onInput={(e) => setPasted(e.currentTarget.value)}
                placeholder="0x…"
                spellcheck={false}
                disabled={busy()}
                class="font-mono text-xs"
              />
              <div class="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  class="min-h-11"
                  disabled={busy()}
                  onClick={() => {
                    setChallenge(null)
                    setPasted("")
                  }}
                >
                  <T>Back</T>
                </Button>
                <Button
                  type="submit"
                  class="min-h-11"
                  disabled={busy() || !pasted().trim()}
                >
                  <T>Link payment key</T>
                </Button>
              </div>
            </form>
          )}
        </Show>
        <p class="text-sm">
          <T>3. Pay with TAO from your coldkey:</T>
        </p>
        <CommandBlock
          command={btcliMintCommand(
            props.amount ? formatCoinUnits(props.amount) : null
          )}
          testId="pay-with-tao-btcli-mint"
        />
        <p class="text-sm">
          <T>Or use $DITTO you have staked, from your coldkey:</T>
        </p>
        <CommandBlock
          command={btcliMintWithStakeCommand(
            props.stake?.origin ?? null,
            props.stake?.amount ? formatCoinUnits(props.stake.amount) : null
          )}
          testId="pay-with-tao-btcli-mint-stake"
        />
        <Show
          when={props.status.serviceHotkey}
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>Payments with TAO open soon.</T>
            </p>
          }
        >
          {(service) => (
            <>
              <p class="text-sm">
                <T>
                  4. Add it to Ditto. Check what you can add with the first
                  command, then run the second:
                </T>
              </p>
              <CommandBlock command={btcliShowCommand()} />
              <CommandBlock
                command={btcliSpendCommand(service(), spendable())}
                testId="pay-with-tao-btcli-spend"
              />
            </>
          )}
        </Show>
      </div>
    </details>
  )
}

export default PayWithTaoSection
