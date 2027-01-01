import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { Check, Coins, Copy, Loader2 } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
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
import {
  SettingsDisclosure,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { finishPastedSignatureLink } from "@/lib/bittensorSignIn"
import {
  connectWallets as connectBrowserWallets,
  sameWalletKey,
  shortAddress,
  type WalletAccount,
  watchInjectedWallets,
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
  BACKGROUND_CREDIT_POLL_MS,
  clearFinalizedSpend,
  createQuoter,
  defaultPaymentDeps,
  endpointOf,
  evaluateSpendCredit,
  FINALIZED_SPEND_TTL_MS,
  type FinalizedSpend,
  finishPendingDeposit,
  isStaleFinalizedDeposit,
  linkedKeyFor,
  loadFinalizedSpend,
  nextRefreshDelayAfterError,
  paymentBlock,
  type PaymentCallbacks,
  type PaymentDeps,
  paymentKeyHotkeys,
  type PaymentPhase,
  type PaymentResult,
  payWithStake,
  payWithTao,
  pendingDeposit,
  saveFinalizedSpend,
  sleepAbortable,
} from "@/lib/chainGamma/payment"
import {
  formatCoinUnits,
  formatGammaUsd,
  GAMMA_UNITS_PER_CENT,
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
import { getErrorCode, isTerminalPollError } from "@/types/errors"

const CHAIN_GAMMA_STATUS_QUERY_KEY = "chainGammaStatus"

const WHERE = "Settings › Usage › Pay with TAO"
const QUOTE_DELAY_MS = 400

/**
 * Pay with TAO (DITTO-2803): buy usage credit by minting SN118 chain gamma
 * from a Bittensor wallet. Shown only on the web, the PWA and the desktop
 * app (never the native store builds) while `chain_gamma_credits` is on.
 */
function PayWithTaoSection(props: { usd: number | null }) {
  const enabled = useFeature(FLAG_CHAIN_GAMMA_CREDITS)
  return (
    <Show when={isCryptoPurchaseSurface() && enabled()}>
      <PayWithTaoCard collapsible usd={props.usd} />
    </Show>
  )
}

type CardProps = {
  /** Settings owns the USD input. null means invalid. */
  usd?: number | null
  onContinue?: () => void
  onActive?: (active: boolean) => void
  /** Tests inject a fake chain and key store. */
  deps?: PaymentDeps
  connectWallets?: typeof connectBrowserWallets
  /** Defaults to the Electron check; the desktop app has no extension. */
  desktop?: boolean
  /** Render tucked inside a collapsed disclosure inside the unified Credits section. */
  collapsible?: boolean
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
  const adoptStatus = (
    next: ChainGammaStatus | null,
    owner: string | undefined = untrack(uid)
  ) => {
    if (!owner) return
    if (next) client.setQueryData([CHAIN_GAMMA_STATUS_QUERY_KEY, owner], next)
    else
      void client.invalidateQueries({
        queryKey: [CHAIN_GAMMA_STATUS_QUERY_KEY, owner],
      })
    void invalidateBillingQueries(client, owner)
  }

  const [phase, setPhase] = createSignal<PaymentPhase | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [confirming, setConfirming] = createSignal<string | null>(null)
  const [removing, setRemoving] = createSignal<string | null>(null)
  const [lastResult, setLastResult] = createSignal<PaymentResult | null>(null)
  const [finalizedSpend, setFinalizedSpend] =
    createSignal<FinalizedSpend | null>(null)

  const recordFinalizedSpend = (owner: string, next: FinalizedSpend | null) => {
    if (next) saveFinalizedSpend(owner, next)
    else clearFinalizedSpend(owner)
    if (untrack(uid) === owner) setFinalizedSpend(next ? { ...next } : null)
  }

  let disposed = false
  let activeRunController: AbortController | null = null
  onCleanup(() => {
    disposed = true
    activeRunController?.abort()
    activeRunController = null
  })

  // This browser's payment key, read once per account (never created here).
  const [localAddress, setLocalAddress] = createSignal<string | null>(null)
  createEffect(uid, (owner) => {
    activeRunController?.abort()
    activeRunController = null
    setBusy(false)
    setAccounts(null)
    setSelected("")
    setBalances(null)
    setTarget(props.onContinue ? "5" : null)
    setReceipt(null)
    setDeclined(false)
    setChecked(false)
    setUnresolved(false)
    if (owner) {
      try {
        const saved = localStorage.getItem("ditto:tao-pending:" + owner)
        if (saved) {
          setUnresolved(true)
          if (/^0x[a-f0-9]{64}$/i.test(saved)) setReceipt(saved)
        }
      } catch {
        /* Storage unavailable. */
      }
    }
    setAmount("")
    setMode("tao")
    setLocalAddress(null)
    setPhase(null)
    setLastResult(null)
    const currentDeps = untrack(deps)
    const now = currentDeps.now ?? Date.now
    setFinalizedSpend(owner ? loadFinalizedSpend(owner, now()) : null)
    if (!owner) return
    let live = true
    currentDeps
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
  const localRecovery = () => {
    const current = status()
    if (!current) return undefined
    const waiting = pendingDeposit(current, local())
    const now = deps().now ?? Date.now
    return isStaleFinalizedDeposit(waiting, finalizedSpend(), now())
      ? undefined
      : waiting
  }

  // Linked keys holding gamma that this browser cannot sign for (cleared
  // site data, another browser, btcli). The deposit's coldkey can move it.
  const externalRecovery = createMemo(() => {
    const current = status()
    if (!current) return []
    const mine = linkedKeyFor(current, local())?.id
    const spend = finalizedSpend()
    const now = deps().now ?? Date.now
    return current.keys.filter(
      (key) =>
        key.id !== mine &&
        unitsOf(key.deposit?.balanceUnits) > 0n &&
        !isStaleFinalizedDeposit(key, spend, now())
    )
  })

  // Recovery can still empty a sub-cent deposit. Keep its action under the
  // key instead of prompting for a payment that displays as $0.00.
  const pending = () => {
    const key = localRecovery()
    return unitsOf(key?.deposit?.spendableUnits) >= GAMMA_UNITS_PER_CENT
      ? key
      : undefined
  }
  const stranded = () =>
    externalRecovery().filter(
      (key) => unitsOf(key.deposit?.balanceUnits) >= GAMMA_UNITS_PER_CENT
    )
  const smallRecovery = (key: ChainGammaKey) => {
    const local = !block() && localRecovery()?.id === key.id
    const units = unitsOf(
      local ? key.deposit?.spendableUnits : key.deposit?.balanceUnits
    )
    if (units === 0n || units >= GAMMA_UNITS_PER_CENT) return
    if (local || externalRecovery().some((other) => other.id === key.id)) {
      return { local, units }
    }
  }

  // Reconcile a session finalized spend against any status update (such as
  // reopening Settings after the background scan credited it).
  createEffect(
    () => {
      const owner = uid()
      const current = status()
      const spend = finalizedSpend()
      const isBusy = busy()
      const currentDeps = deps()
      if (!owner || !current || !spend || isBusy) return null
      const now = currentDeps.now ?? Date.now
      const evaluation = evaluateSpendCredit(current, spend)
      const stillStale = isStaleFinalizedDeposit(
        linkedKeyFor(current, { address: spend.keyAddress }),
        spend,
        now()
      )
      return {
        owner,
        current,
        spend,
        evaluation,
        stillStale,
        expired: now() - spend.finalizedAt > FINALIZED_SPEND_TTL_MS,
      }
    },
    (reconcile) => {
      if (!reconcile) return
      const { owner, spend, evaluation, stillStale, expired } = reconcile
      const depositCleared =
        spend.depositSeenCleared === true || evaluation.depositCleared
      const credited = spend.credited === true || evaluation.credited
      if (props.onContinue && !spend.credited && evaluation.credited) {
        setPhase("done")
        setLastResult({
          status: reconcile.current,
          spentUnits: spend.spentUnits,
          credited: true,
          creditedUnits: evaluation.creditedUnits,
          paymentKeyAddress: spend.keyAddress,
          finalizedSpend: spend,
        })
      }
      if (credited && (depositCleared || !stillStale)) {
        recordFinalizedSpend(owner, null)
        if (!spend.credited) {
          setLastResult((prev) =>
            prev && !prev.credited
              ? {
                  ...prev,
                  credited: true,
                  creditedUnits: evaluation.creditedUnits,
                }
              : prev
          )
          void invalidateBillingQueries(client, owner)
        }
        return
      }
      if (credited && !spend.credited) {
        recordFinalizedSpend(owner, {
          ...spend,
          credited: true,
          depositSeenCleared: depositCleared,
        })
        setLastResult((prev) =>
          prev && !prev.credited
            ? {
                ...prev,
                credited: true,
                creditedUnits: evaluation.creditedUnits,
              }
            : prev
        )
        void invalidateBillingQueries(client, owner)
        return
      }
      if (depositCleared && !spend.depositSeenCleared) {
        recordFinalizedSpend(owner, { ...spend, depositSeenCleared: true })
        return
      }
      if (expired) {
        recordFinalizedSpend(owner, null)
      }
    }
  )

  // After the active crediting wait expires without credit landing yet, keep
  // refreshing quietly while the card stays open so the balance updates as
  // soon as the backend catches up. Memoized on the spend identity rather than
  // the spend object so metadata updates (such as depositSeenCleared) never
  // tear down an in-flight wait or reset accumulated 429 backoff.
  const backgroundPollKey = createMemo(() => {
    const owner = uid()
    const spend = finalizedSpend()
    const isBusy = busy()
    if (!owner || !spend || spend.credited || isBusy) return null
    return `${owner}:${spend.keyAddress}:${spend.finalizedAt}`
  })
  createEffect(backgroundPollKey, (pollKey) => {
    if (!pollKey) return
    const owner = untrack(uid)
    const initialSpend = untrack(finalizedSpend)
    const currentDeps = untrack(deps)
    if (!owner || !initialSpend || initialSpend.credited) return
    const controller = new AbortController()
    const { signal } = controller
    const now = currentDeps.now ?? Date.now
    const sleep = currentDeps.sleep ?? sleepAbortable
    const pollMs = currentDeps.backgroundPollMs ?? BACKGROUND_CREDIT_POLL_MS
    let rateLimitStreak = 0
    let waitedMs = 0

    const poll = async () => {
      let delayMs = pollMs
      while (!signal.aborted) {
        const activeSpend = untrack(finalizedSpend)
        if (
          !activeSpend ||
          activeSpend.credited ||
          activeSpend.finalizedAt !== initialSpend.finalizedAt ||
          !sameWalletKey(activeSpend.keyAddress, initialSpend.keyAddress)
        ) {
          return
        }
        const elapsed = Math.max(now() - activeSpend.finalizedAt, waitedMs)
        if (elapsed >= FINALIZED_SPEND_TTL_MS) return
        await sleep(delayMs, signal)
        waitedMs += delayMs
        if (signal.aborted) return
        try {
          const next = await currentDeps.refresh()
          rateLimitStreak = 0
          if (signal.aborted) return
          if (next === null) return
          const latestSpend = untrack(finalizedSpend) ?? activeSpend
          const evaluation = evaluateSpendCredit(next, latestSpend)
          if (evaluation.credited) {
            const stillStale = isStaleFinalizedDeposit(
              linkedKeyFor(next, { address: latestSpend.keyAddress }),
              latestSpend,
              now()
            )
            const updated: FinalizedSpend = {
              ...latestSpend,
              credited: true,
              depositSeenCleared:
                latestSpend.depositSeenCleared === true ||
                evaluation.depositCleared,
            }
            recordFinalizedSpend(
              owner,
              updated.depositSeenCleared || !stillStale ? null : updated
            )
            setPhase("done")
            setLastResult((prev) =>
              prev && !prev.credited
                ? {
                    ...prev,
                    status: next,
                    credited: true,
                    creditedUnits: evaluation.creditedUnits,
                    finalizedSpend: updated,
                  }
                : {
                    status: next,
                    spentUnits: latestSpend.spentUnits,
                    credited: true,
                    creditedUnits: evaluation.creditedUnits,
                    paymentKeyAddress: latestSpend.keyAddress,
                    finalizedSpend: updated,
                  }
            )
            adoptStatus(next, owner)
            return
          }
          if (evaluation.depositCleared && !latestSpend.depositSeenCleared) {
            recordFinalizedSpend(owner, {
              ...latestSpend,
              depositSeenCleared: true,
            })
          }
          client.setQueryData([CHAIN_GAMMA_STATUS_QUERY_KEY, owner], next)
          delayMs = pollMs
        } catch (error) {
          if (signal.aborted || isTerminalPollError(error)) return
          const next = nextRefreshDelayAfterError(
            error,
            pollMs,
            rateLimitStreak
          )
          delayMs = next.delayMs
          rateLimitStreak = next.rateLimitStreak
        }
      }
    }
    void poll()
    return () => controller.abort()
  })

  // What the payment uses: TAO, or $DITTO (SN118 alpha) already staked.
  // Both count 1e9 units per coin, so one amount field serves both.
  const [mode, setMode] = createSignal<"tao" | "stake">("tao")
  const [positions, setPositions] = createSignal<StakePosition[]>([])
  const [origin, setOrigin] = createSignal("")
  const position = () =>
    positions().find((candidate) => candidate.hotkey === origin())

  // Amount and its live quote.
  const [amount, setAmount] = createSignal("")
  const [localTarget, setTarget] = createSignal<string | null>(
    props.onContinue ? "5" : null
  )
  const [detected, setDetected] = createSignal(false)
  createEffect(
    () => !desktop && props.usd !== undefined,
    (enabled) => {
      if (enabled)
        return watchInjectedWallets((wallets) =>
          setDetected(wallets.length > 0)
        )
    }
  )
  const [manual, setManual] = createSignal(false)
  const shared = () =>
    props.usd !== undefined && detected() && !manual() && mode() === "tao"
  const target = () => (shared() ? String(props.usd ?? "") : localTarget())
  const [unresolved, setUnresolved] = createSignal(false)
  const [checked, setChecked] = createSignal(false)
  const activePayment = () =>
    busy() ||
    unresolved() ||
    !!pending() ||
    (!!finalizedSpend() && !finalizedSpend()?.credited) ||
    !!lastResult()?.credited
  createEffect(activePayment, (active) => {
    props.onActive?.(active)
  })
  const [declined, setDeclined] = createSignal(false)
  const [receipt, setReceipt] = createSignal<string | null>(null)
  const [refreshPrice, setRefreshPrice] = createSignal(0)
  const [conversionFailed, setConversionFailed] = createSignal(false)
  const dollars = () => mode() === "tao" && target() !== null
  let adjustments = 0
  // The chain prices exact inputs only. Use a small live probe to size the
  // input, then quote that exact amount separately, including price impact.
  createEffect(
    () =>
      [
        target(),
        mode(),
        status(),
        refreshPrice(),
        unresolved() || !!phase() || !!pending(),
      ] as const,
    ([text, kind, current, , hold]) => {
      if (hold || text === null || kind !== "tao") return
      setAmount("")
      setConversionFailed(false)
      adjustments = 0
      const wanted = parseCoinUnits(text)
      if (!current || !wanted || block()) return
      let live = true
      const timer = setTimeout(async () => {
        try {
          const probe = 10_000_000n
          const price = await quoterFor(current).quote({
            kind: "tao",
            amountRao: probe,
          })
          const units =
            (wanted * probe + price.gammaUnits - 1n) / price.gammaUnits
          if (units <= 0n || units > 18446744073709551615n)
            throw new Error("Invalid amount")
          if (live) setAmount(formatCoinUnits(units))
        } catch {
          if (live) setConversionFailed(true)
        }
      }, QUOTE_DELAY_MS)
      return () => {
        live = false
        clearTimeout(timer)
      }
    }
  )
  const amountUnits = createMemo(() => {
    const units = parseCoinUnits(amount())
    return units && units > 0n ? units : null
  })
  /** A stake amount above what the chosen validator holds. */
  const overStake = () => {
    // Loading a wallet’s stake positions must not invalidate a TAO quote.
    if (mode() !== "stake") return false
    const units = amountUnits()
    const held = position()?.alphaUnits
    return units !== null && held !== undefined ? units > held : false
  }
  const [quote, setQuote] = createSignal<
    | { state: "idle" }
    | { state: "loading" }
    | {
        state: "ready"
        rao: bigint
        gamma: bigint
        minimum: bigint
        until: number
      }
    | { state: "expired" }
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
      revision: refreshPrice(),
      rao: amountUnits(),
      kind: mode(),
      open: !block() && !!status() && !overStake() && !unresolved(),
    }),
    ({ rao, kind, open }) => {
      if (!rao || !open) {
        setQuote({ state: "idle" })
        return
      }
      setQuote({ state: "loading" })
      let live = true
      let expiry: ReturnType<typeof setTimeout> | undefined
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
            if (!live) return
            // Adjust for price impact using the exact-input quote. Never
            // enable payment if the credit misses the target or overshoots
            // by a cent. Bound requests even when the market is moving.
            const wanted =
              kind === "tao" ? parseCoinUnits(target() ?? "") : null
            if (
              wanted &&
              (answer.gammaUnits < wanted ||
                answer.gammaUnits - wanted >= 10_000_000n)
            ) {
              const next =
                (rao * wanted + answer.gammaUnits - 1n) / answer.gammaUnits
              if (
                ++adjustments > 3 ||
                next === rao ||
                next > 18446744073709551615n
              ) {
                setConversionFailed(true)
                setQuote({ state: "error" })
              } else setAmount(formatCoinUnits(next))
              return
            }
            setQuote({
              state: "ready",
              rao,
              gamma: answer.gammaUnits,
              minimum: answer.minGammaUnits,
              until: Date.now() + 60000,
            })
            expiry = setTimeout(() => {
              if (live) setQuote({ state: "expired" })
            }, 60000)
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
        clearTimeout(expiry)
      }
    }
  )

  // Wallet accounts.
  const [accounts, setAccounts] = createSignal<WalletAccount[] | null>(null)
  const [selected, setSelected] = createSignal("")
  const [btcliOpen, setBtcliOpen] = createSignal(desktop)
  const account = () =>
    accounts()?.find((candidate) => candidate.address === selected())

  const walletGroup = createUniqueId()
  const [balances, setBalances] = createSignal<Map<string, bigint> | null>(null)
  // Quick pay waits for these same reads. A refresh invalidates the outstanding click.
  let balanceRead: Promise<void> | undefined
  let feeRead: Promise<void> | undefined
  const [revision, refreshBalances] = createSignal(0)
  createEffect(
    () => ({
      list: accounts(),
      current: status(),
      revision: revision(),
      busy: busy(),
    }),
    ({ list, current, busy: pending }) => {
      if (!list || !current || pending) return
      let live = true
      const read = async () => {
        try {
          const result = await quoterFor(current).balances(
            list.map((wallet) => wallet.address)
          )
          if (live) setBalances(result)
        } catch {
          if (live) setBalances(new Map())
        }
      }
      balanceRead = read()
      return () => {
        balanceRead = undefined
        live = false
      }
    }
  )
  const [fee, setFee] = createSignal<bigint | null>(null)
  createEffect(
    () => ({
      coldkey: selected(),
      current: status(),
      funding: mode(),
      revision: revision(),
      pending: busy(),
    }),
    ({ coldkey, current, funding, pending }) => {
      if (pending) return
      setFee(null)
      if (!coldkey || !current) return
      let live = true
      const read = async () => {
        try {
          const estimate = await quoterFor(current).mintFee(coldkey, funding)
          if (live) setFee(estimate)
        } catch {
          // An unavailable estimate is checked again on the real call before signing.
        }
      }
      feeRead = read()
      return () => {
        feeRead = undefined
        live = false
      }
    }
  )
  const insufficient = () => {
    const available = balances()?.get(selected())
    const units = amountUnits()
    return (
      available !== undefined &&
      units !== null &&
      (mode() === "tao" ? units : 0n) + (fee() ?? 1n) > available
    )
  }

  const connect = async () => {
    if (busy()) return
    const owner = uid()
    setBusy(true)
    try {
      const found = await connectWallets()()
      if (disposed || uid() !== owner) return
      setAccounts(found)
      setSelected(found.length === 1 ? found[0].address : "")
      return found.length === 1
    } catch (error) {
      if (getErrorCode(error) === "bittensor_wallet_no_extension") {
        setBtcliOpen(true)
      }
      notifyError(error, t, {
        operation: t(msg("Couldn't connect your wallet")),
        where: WHERE,
      })
    } finally {
      if (uid() === owner) setBusy(false)
    }
  }

  const reviewAgain = () =>
    toast.error(t(msg("Payment details changed. Review them and try again.")))
  const [checking, setChecking] = createSignal(false)
  const quickPay = async () => {
    const owner = uid()
    const reviewed = quote()
    if (!owner || busy() || checking() || reviewed.state !== "ready") return
    setChecking(true)
    try {
      if (!accounts() && !(await connect())) return
      // Commit selection so both account effects start before capturing the reads.
      flush()
      const chosen = account()
      if (!chosen || disposed || uid() !== owner) return
      const funds = balanceRead
      const networkFee = feeRead
      await Promise.all([funds, networkFee])
      flush()
      if (disposed || uid() !== owner || !taoOpen()) return
      if (
        !shared() ||
        quote() !== reviewed ||
        account() !== chosen ||
        balanceRead !== funds ||
        feeRead !== networkFee
      ) {
        reviewAgain()
        return
      }
      if (
        !funds ||
        !networkFee ||
        !balances()?.has(chosen.address) ||
        fee() === null
      ) {
        toast.error(
          t(
            msg(
              "Couldn’t verify the wallet balance and fee. Review your wallet before paying."
            )
          )
        )
        return
      }
      if (!insufficient()) pay()
    } finally {
      if (!disposed) setChecking(false)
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

  const finished = (owner: string, result: PaymentResult) => {
    if (uid() !== owner) return
    const now = deps().now ?? Date.now
    setLastResult(result)
    if (result.credited) {
      const stillStale =
        result.status !== null &&
        isStaleFinalizedDeposit(
          linkedKeyFor(result.status, {
            address: result.finalizedSpend.keyAddress,
          }),
          result.finalizedSpend,
          now()
        )
      recordFinalizedSpend(
        owner,
        result.finalizedSpend.depositSeenCleared || !stillStale
          ? null
          : { ...result.finalizedSpend, credited: true }
      )
    } else {
      recordFinalizedSpend(owner, { ...result.finalizedSpend })
    }
    adoptStatus(result.status, owner)
    if (result.credited && !props.onContinue) {
      toast.success(
        t(msg("Added {{amount}} in credit."), {
          amount: formatGammaUsd(result.creditedUnits),
        })
      )
    }
  }

  const run = async (
    operation: string,
    task: (
      owner: string,
      current: ChainGammaStatus,
      callbacks: PaymentCallbacks
    ) => Promise<PaymentResult>
  ) => {
    const owner = uid()
    const current = status()
    // Never start while a payment key is being unlinked: the refresh that
    // credits the payment could no longer find that key.
    if (busy() || removing() || !owner || !current) return
    activeRunController?.abort()
    const controller = new AbortController()
    activeRunController = controller
    const remember = (value: string | null) => {
      if (uid() === owner) setUnresolved(!!value)
      try {
        if (value) localStorage.setItem("ditto:tao-pending:" + owner, value)
        else localStorage.removeItem("ditto:tao-pending:" + owner)
      } catch {
        /* Keep the in-memory guard when storage is disabled. */
      }
    }
    setDeclined(false)
    setChecked(false)
    const callbacks: PaymentCallbacks = {
      onSigned: () => {
        controller.signal.throwIfAborted()
        remember("signed")
      },
      onSubmitted: (hash) => {
        remember(hash || "submitted")
        if (hash && /^0x[a-f0-9]{64}$/i.test(hash) && uid() === owner)
          setReceipt(hash)
      },
      onPhase: (nextPhase) => {
        if (!controller.signal.aborted && uid() === owner) setPhase(nextPhase)
      },
      onMintFinalized: (keyAddress) => {
        const existing = finalizedSpend()
        if (existing && sameWalletKey(existing.keyAddress, keyAddress)) {
          recordFinalizedSpend(owner, null)
        }
      },
      onSpendFinalized: (spend) => {
        recordFinalizedSpend(owner, spend)
        remember(null)
        if (!controller.signal.aborted && uid() === owner) {
          setLocalAddress(spend.keyAddress)
        }
      },
      signal: controller.signal,
    }
    setBusy(true)
    setLastResult(null)
    try {
      const result = await task(owner, current, callbacks)
      if (controller.signal.aborted) return
      finished(owner, result)
      if (uid() === owner) setAmount("")
    } catch (error) {
      const code = getErrorCode(error)
      if (code === "chain_gamma_tx_pending") remember(receipt() || "submitted")
      if (
        code === "chain_gamma_tx_failed" ||
        code === "chain_gamma_insufficient_balance"
      )
        remember(null)
      if (controller.signal.aborted) return
      if (uid() === owner) {
        setPhase(null)
        setDeclined(code === "bittensor_wallet_rejected")
        if (code === "chain_gamma_quote_failed") setRefreshPrice((n) => n + 1)
      }
      notifyError(error, t, { operation, where: WHERE })
      // A mint may have landed before the failure; show any deposit it left.
      adoptStatus(null, owner)
    } finally {
      if (activeRunController === controller) activeRunController = null
      if (!controller.signal.aborted) {
        setBusy(false)
        const key = await deps()
          .loadKey(owner)
          .catch(() => null)
        if (!controller.signal.aborted && uid() === owner) {
          setLocalAddress(key?.address ?? null)
        }
      }
    }
  }

  const pay = () => {
    const snapshot = quote()
    const chosen = account()
    const submit = () => {
      if (disposed || uid() !== owner || block()) return
      if (account() !== chosen || quote() !== snapshot) {
        reviewAgain()
        return
      }
      return startPayment()
    }
    const owner = uid()
    if (!owner || busy()) return
    if (!navigator.locks) {
      void submit()
      return
    }
    void navigator.locks.request(
      "ditto:tao:" + owner,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) {
          toast.error(
            t(msg("Another payment is in progress. Check your wallet."))
          )
          return
        }
        await submit()
      }
    )
  }
  const startPayment = () => {
    const chosen = account()
    const units = amountUnits()
    if (
      !chosen ||
      !units ||
      insufficient() ||
      unresolved() ||
      pending() ||
      (finalizedSpend() && !finalizedSpend()?.credited)
    )
      return
    try {
      if (localStorage.getItem("ditto:tao-pending:" + uid())) {
        setUnresolved(true)
        return
      }
    } catch {
      /* In-memory checks still apply. */
    }
    const reviewed = quote()
    if (
      (props.onContinue || shared()) &&
      (reviewed.state !== "ready" ||
        reviewed.rao !== units ||
        (shared() &&
          (!props.usd ||
            reviewed.gamma / 10000000n !== BigInt(props.usd) * 100n)) ||
        reviewed.until <= Date.now())
    ) {
      reviewAgain()
      setRefreshPrice((n) => n + 1)
      return
    }
    const reviewedMinimum =
      (props.onContinue || shared()) && reviewed.state === "ready"
        ? reviewed.minimum
        : undefined
    if (mode() === "stake") {
      const from = position()
      if (!from || units > from.alphaUnits) return
      return run(
        t(msg("Couldn't use your $DITTO")),
        (owner, current, callbacks) =>
          payWithStake(
            {
              uid: owner,
              status: current,
              account: chosen,
              originHotkey: from.hotkey,
              amountAlpha: units,
              reviewedMinimum,
            },
            callbacks,
            deps()
          )
      )
    }
    if (shared() && props.usd)
      track("credit_top_up", {
        action: "checkout",
        method: "tao",
        amount_usd: props.usd,
      })
    return run(t(msg("Couldn't pay with TAO")), (owner, current, callbacks) =>
      payWithTao(
        {
          uid: owner,
          status: current,
          account: chosen,
          amountRao: units,
          reviewedMinimum,
        },
        callbacks,
        deps()
      )
    )
  }

  const finish = () =>
    void run(
      t(msg("Couldn't finish your payment")),
      (owner, current, callbacks) =>
        finishPendingDeposit({ uid: owner, status: current }, callbacks, deps())
    )

  // Unlinking a payment key.
  const unlink = async (key: ChainGammaKey) => {
    // An in-flight payment needs its key linked until refresh credits it.
    if (removing() || busy()) return
    const owner = uid()
    setRemoving(key.id)
    try {
      await unlinkChainGammaKey(key.id)
      const existing = finalizedSpend()
      if (
        owner &&
        existing &&
        sameWalletKey(existing.keyAddress, key.address)
      ) {
        recordFinalizedSpend(owner, null)
      }
      setConfirming(null)
      toast.success(t(msg("Payment key removed.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't remove the payment key")),
        where: WHERE,
      })
    } finally {
      setRemoving(null)
      adoptStatus(null, owner)
    }
  }

  const [taoOpen, setTaoOpen] = createSignal(false)
  const needsRecoveryAttention = () =>
    (!block() && !!pending()) || stranded().length > 0
  const cardBody = () => (
    <div
      class={props.onContinue ? "space-y-3" : "space-y-4 px-4 py-3"}
      data-testid="pay-with-tao"
    >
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
            <Show when={declined()}>
              <p role="alert">
                <T>Payment declined. No TAO was sent.</T>
              </p>
            </Show>
            <Show when={unresolved() && !busy() && !pending()}>
              <div role="status" class="space-y-2">
                <p>
                  <T>
                    Payment may still confirm. Check your wallet before paying
                    again.
                  </T>
                </p>
                <Button
                  type="button"
                  disabled={query.isFetching}
                  onClick={async () => {
                    const latest = await query.refetch()
                    if (!latest.isSuccess || !latest.data?.chainAvailable)
                      return
                    const owner = uid()
                    if (!owner) return
                    try {
                      if (!localStorage.getItem("ditto:tao-pending:" + owner)) {
                        setUnresolved(false)
                        return
                      }
                    } catch {
                      /* Ask for manual verification. */
                    }
                    setChecked(true)
                  }}
                >
                  <T>Check status</T>
                </Button>
                <Show when={checked() && !pending()}>
                  <p>
                    <T>
                      If your wallet still shows a pending payment, wait. Only
                      reset after verifying the transaction failed or your
                      credit arrived.
                    </T>
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      try {
                        localStorage.removeItem("ditto:tao-pending:" + uid())
                      } catch {
                        /* In memory only. */
                      }
                      setReceipt(null)
                      setUnresolved(false)
                      setTarget(null)
                      setAmount("")
                    }}
                  >
                    <T>I verified the outcome. Reset form</T>
                  </Button>
                </Show>
              </div>
            </Show>
            <Show when={receipt()}>
              {(hash) => (
                <a
                  class="underline text-sm"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={`https://taostats.io/extrinsic/${hash()}`}
                >
                  <T>View transaction</T> ↗
                </a>
              )}
            </Show>
            <Show when={props.onContinue && lastResult()?.credited}>
              <div role="status" class="space-y-3">
                <p class="text-xl font-semibold">
                  <T>
                    <Var>
                      {formatGammaUsd(lastResult()?.creditedUnits ?? 0n)}
                    </Var>{" "}
                    added
                  </T>
                </p>
                <Button
                  type="button"
                  class="min-h-11 w-full"
                  onClick={() => props.onContinue?.()}
                >
                  <T>Continue chatting</T>
                </Button>
              </div>
            </Show>
            <Show when={!props.onContinue}>
              <p class="text-sm">
                <T>
                  Credit added with TAO so far:{" "}
                  <Var>{formatGammaUsd(unitsOf(current().creditedUnits))}</Var>
                </T>
              </p>
            </Show>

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
                        {formatGammaUsd(unitsOf(key().deposit?.balanceUnits))}
                      </Var>{" "}
                      is waiting on payment key{" "}
                      <Var>{shortAddress(key().address)}</Var>, which this
                      browser can't use.
                    </T>
                  </p>
                  <p class="text-xs text-muted-foreground">
                    <T>
                      This payment key's balance can be moved to a new key with
                      your wallet:
                    </T>
                  </p>
                  <CommandBlock
                    command={btcliMoveCommand(key().address, localAddress())}
                    testId="pay-with-tao-btcli-move"
                  />
                </div>
              )}
            </For>

            <Show
              when={
                !desktop &&
                !(
                  props.onContinue &&
                  (unresolved() ||
                    lastResult()?.credited ||
                    phase() ||
                    pending() ||
                    (finalizedSpend() && !finalizedSpend()?.credited))
                )
              }
            >
              <fieldset
                class="space-y-3"
                disabled={
                  !!block() ||
                  busy() ||
                  unresolved() ||
                  !!pending() ||
                  (!!finalizedSpend() && !finalizedSpend()?.credited)
                }
              >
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
                            onChange={() => {
                              setAmount("")
                              setTarget(null)
                              setMode(option.id)
                            }}
                          />
                          {option.label}
                        </label>
                      )}
                    </For>
                  </fieldset>
                </Show>
                <Show when={mode() === "stake" && positions().length > 0}>
                  <div class="space-y-1">
                    <Label class="mb-2 block" for="pay-with-tao-origin">
                      <T>Staked with</T>
                    </Label>
                    <select
                      id="pay-with-tao-origin"
                      class="border-border h-11 w-full rounded-md border bg-transparent px-3 text-sm"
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
                  <Show when={props.onContinue && mode() === "tao"}>
                    <div class="flex flex-wrap gap-2">
                      <For each={["5", "10", "25"]}>
                        {(value) => (
                          <Button
                            type="button"
                            class="min-h-11"
                            variant={target() === value ? "default" : "outline"}
                            onClick={() => setTarget(value)}
                          >
                            ${value}
                          </Button>
                        )}
                      </For>
                      <Button
                        type="button"
                        variant="outline"
                        class="min-h-11"
                        onClick={() => {
                          setTarget("")
                          document
                            .getElementById("pay-with-tao-amount")
                            ?.focus()
                        }}
                      >
                        <T>Custom</T>
                      </Button>
                    </div>
                    <Button
                      type="button"
                      variant="link"
                      onClick={() => {
                        const reviewed = quote()
                        setTarget(
                          dollars()
                            ? null
                            : reviewed.state === "ready"
                              ? formatCoinUnits(reviewed.gamma)
                              : ""
                        )
                        setRefreshPrice((n) => n + 1)
                      }}
                    >
                      <Show when={dollars()} fallback={<T>Enter USD</T>}>
                        <T>Enter TAO</T>
                      </Show>
                    </Button>
                  </Show>
                  <Show when={detected() && mode() === "tao"}>
                    <Button
                      type="button"
                      variant="link"
                      onClick={() => {
                        setAmount("")
                        setManual(!manual())
                      }}
                    >
                      <Show when={shared()} fallback={<T>Enter USD</T>}>
                        <T>Enter TAO</T>
                      </Show>
                    </Button>
                  </Show>
                  <Show when={!shared()}>
                    <div class="flex items-center justify-between gap-2">
                      <Label for="pay-with-tao-amount">
                        <Show
                          when={!dollars()}
                          fallback={<T>Target credit in USD</T>}
                        >
                          <Show
                            when={mode() === "stake"}
                            fallback={<T>Amount in TAO</T>}
                          >
                            <T>Amount in $DITTO</T>
                          </Show>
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
                      placeholder={dollars() ? "5.00" : "0.1"}
                      value={dollars() ? (target() ?? "") : amount()}
                      aria-invalid={
                        amount().trim() !== "" && !amountUnits()
                          ? "true"
                          : undefined
                      }
                      aria-describedby="pay-with-tao-quote"
                      onInput={(e) =>
                        dollars()
                          ? setTarget(e.currentTarget.value)
                          : setAmount(e.currentTarget.value)
                      }
                    />
                  </Show>
                  <p
                    id="pay-with-tao-quote"
                    class="text-xs text-muted-foreground"
                    aria-live="polite"
                  >
                    <Switch>
                      <Match
                        when={
                          (dollars() && conversionFailed()) ||
                          quote().state === "expired"
                        }
                      >
                        <Button
                          type="button"
                          variant="link"
                          onClick={() => setRefreshPrice((n) => n + 1)}
                        >
                          <T>Refresh quote</T>
                        </Button>
                      </Match>
                      <Match when={dollars() && target() && !amount()}>
                        <Show
                          when={parseCoinUnits(target() ?? "")}
                          fallback={<T>Enter a positive amount.</T>}
                        >
                          <T>Getting a price…</T>
                        </Show>
                      </Match>
                      <Match when={amount().trim() !== "" && !amountUnits()}>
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
                          Paying with TAO isn't available for this amount right
                          now.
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
                              About <Var>{formatGammaUsd(ready().gamma)}</Var>{" "}
                              in credit
                            </T>
                            <Show when={props.onContinue || shared()}>
                              <span class="block">
                                <T>
                                  Minimum{" "}
                                  <Var>{formatGammaUsd(ready().minimum)}</Var> ·
                                  Refresh by{" "}
                                  <Var>
                                    {new Date(
                                      ready().until
                                    ).toLocaleTimeString()}
                                  </Var>
                                </T>
                              </span>
                            </Show>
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
                      <fieldset class="min-w-0 space-y-2">
                        <legend class="w-full text-sm font-medium">
                          <T>Pay from</T>
                        </legend>
                        <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <T>Available TAO before network fees</T>
                          <button
                            type="button"
                            class="min-h-8 underline underline-offset-4 hover:text-foreground"
                            onClick={() => {
                              setBalances(null)
                              refreshBalances((v) => v + 1)
                            }}
                          >
                            <T>Refresh</T>
                          </button>
                        </div>
                        <div class="max-h-64 space-y-2 overflow-y-auto p-1">
                          <For each={list()}>
                            {(wallet) => {
                              const active = () => selected() === wallet.address
                              const available = () =>
                                balances()?.get(wallet.address)
                              return (
                                <label
                                  class={cn(
                                    "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring",
                                    active()
                                      ? "border-foreground bg-muted"
                                      : "border-border hover:bg-muted/50"
                                  )}
                                >
                                  <input
                                    class="sr-only"
                                    type="radio"
                                    name={walletGroup}
                                    value={wallet.address}
                                    checked={active()}
                                    onChange={() => {
                                      setSelected(wallet.address)
                                      setPositions([])
                                      setOrigin("")
                                      if (mode() === "stake") setAmount("")
                                      setMode("tao")
                                    }}
                                  />
                                  <span
                                    aria-hidden="true"
                                    class={cn(
                                      "flex size-5 shrink-0 items-center justify-center rounded-full border",
                                      active()
                                        ? "border-foreground bg-foreground text-background"
                                        : "border-input"
                                    )}
                                  >
                                    <Show when={active()}>
                                      <Check class="size-3.5" />
                                    </Show>
                                  </span>
                                  <span class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                    <span class="min-w-0">
                                      <span class="block truncate font-medium">
                                        {wallet.name || wallet.source}
                                      </span>
                                      <span
                                        class="block font-mono text-xs text-muted-foreground"
                                        title={wallet.address}
                                      >
                                        {shortAddress(wallet.address)}
                                      </span>
                                    </span>
                                    <span class="text-sm font-medium tabular-nums">
                                      <Switch>
                                        <Match when={!balances()}>
                                          <T>Checking…</T>
                                        </Match>
                                        <Match when={available() === undefined}>
                                          <T>Balance unavailable</T>
                                        </Match>
                                        <Match when={available() !== undefined}>
                                          {formatCoinUnits(available() ?? 0n)}{" "}
                                          TAO
                                        </Match>
                                      </Switch>
                                    </span>
                                  </span>
                                </label>
                              )
                            }}
                          </For>
                        </div>
                        <Show when={fee() !== null}>
                          <p class="text-xs text-muted-foreground">
                            <T>
                              Estimated network fee:{" "}
                              <Var>{formatCoinUnits(fee() ?? 0n)}</Var> TAO
                            </T>
                          </p>
                        </Show>
                        <Show when={insufficient()}>
                          <p role="alert" class="text-sm text-destructive">
                            <Show
                              when={mode() === "tao"}
                              fallback={
                                <T>
                                  Insufficient TAO for the network fee. Choose
                                  another wallet.
                                </T>
                              }
                            >
                              <T>
                                Insufficient TAO. Choose another wallet or lower
                                the amount to leave room for the network fee.
                              </T>
                            </Show>
                          </p>
                        </Show>
                      </fieldset>
                      <Button
                        type="button"
                        class="min-h-11 w-full"
                        disabled={
                          checking() ||
                          ((!!props.onContinue || shared()) &&
                            quote().state !== "ready") ||
                          !account() ||
                          insufficient() ||
                          !amountUnits() ||
                          overStake() ||
                          (mode() === "stake" && !position())
                        }
                        onClick={pay}
                      >
                        <Show when={busy()}>
                          <Loader2 class="h-4 w-4 animate-spin" />
                        </Show>
                        <Show
                          when={
                            (props.onContinue || shared()) &&
                            amountUnits() &&
                            mode() === "tao"
                          }
                          fallback={<T>Pay</T>}
                        >
                          <T>
                            Pay <Var>{amount()}</Var> TAO
                          </T>
                        </Show>
                      </Button>
                    </div>
                  )}
                </Show>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Your wallet asks you to approve the payment. Ditto keeps a
                    payment key in this browser to add the credit to your
                    account.
                  </T>
                </p>
              </fieldset>
            </Show>

            <Show
              when={
                props.onContinue &&
                busy() &&
                phase() &&
                amount() &&
                account() &&
                mode() === "tao"
              }
            >
              <p class="break-words text-sm">
                <strong>{amount()} TAO</strong>
                <Show when={fee() !== null}>
                  {" "}
                  <T>
                    + estimated fee <Var>{formatCoinUnits(fee() ?? 0n)}</Var>{" "}
                    TAO
                  </T>
                </Show>
                <span class="block">
                  {account()?.name || account()?.source} ·{" "}
                  {shortAddress(selected())}
                </span>
              </p>
            </Show>
            <Show when={!props.onContinue || !lastResult()?.credited}>
              <PhaseLine
                phase={phase()}
                result={lastResult()}
                awaitingCredit={
                  !!finalizedSpend() && !finalizedSpend()?.credited
                }
              />
            </Show>

            <Show when={!props.onContinue && current().keys.length > 0}>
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
                                {formatGammaUsd(unitsOf(key().creditedUnits))}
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
                      <Show when={smallRecovery(key())}>
                        {(recovery) => (
                          <details class="mt-2 space-y-2 text-xs text-muted-foreground">
                            <summary class="cursor-pointer">
                              <T>Balance under one cent</T>
                            </summary>
                            <p>{formatCoinUnits(recovery().units)} Gamma</p>
                            <Show
                              when={recovery().local}
                              fallback={
                                <CommandBlock
                                  command={btcliMoveCommand(
                                    key().address,
                                    localAddress()
                                  )}
                                  testId="pay-with-tao-small-move"
                                />
                              }
                            >
                              <Button
                                type="button"
                                size="sm"
                                disabled={busy()}
                                onClick={finish}
                              >
                                <T>Finish</T>
                              </Button>
                            </Show>
                          </details>
                        )}
                      </Show>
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

            <Show when={!props.onContinue || !activePayment()}>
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
            </Show>
          </>
        )}
      </Show>
    </div>
  )

  return (
    <Show
      when={uid() && (status() || query.isError)}
      fallback={
        <Show when={props.onContinue}>
          <Show
            when={query.isPending}
            fallback={<T>Pay with TAO is unavailable.</T>}
          >
            <T>Checking payment status…</T>
          </Show>
        </Show>
      }
    >
      <Show
        when={!props.onContinue}
        fallback={<Show when={props.onContinue}>{cardBody()}</Show>}
      >
        <Show
          when={!props.collapsible}
          fallback={
            <div class="space-y-2">
              <Show
                when={
                  shared() &&
                  !taoOpen() &&
                  !block() &&
                  status() &&
                  !needsRecoveryAttention() &&
                  !unresolved() &&
                  !busy() &&
                  (!finalizedSpend() || finalizedSpend()?.credited)
                }
              >
                <Button
                  type="button"
                  class="min-h-11 w-full"
                  variant="outline"
                  disabled={
                    checking() ||
                    !props.usd ||
                    quote().state === "loading" ||
                    quote().state === "idle"
                  }
                  onClick={() => {
                    setTaoOpen(true)
                    if (quote().state !== "ready") {
                      setRefreshPrice((n) => n + 1)
                      return
                    }
                    void quickPay()
                  }}
                >
                  <Coins class="h-4 w-4" />
                  <Show
                    when={quote().state === "ready"}
                    fallback={
                      <Show
                        when={
                          quote().state === "idle" ||
                          quote().state === "loading"
                        }
                        fallback={<T>Refresh TAO quote</T>}
                      >
                        <T>Pay with TAO</T>
                      </Show>
                    }
                  >
                    <T>
                      Pay with TAO · <Var>{amount()}</Var> TAO
                    </T>
                  </Show>
                </Button>
              </Show>
              <SettingsDisclosure
                open={taoOpen()}
                onOpenChange={setTaoOpen}
                tone={needsRecoveryAttention() ? "warning" : "neutral"}
                label={
                  detected()
                    ? t(msg("Wallet & payment details"))
                    : t(msg("Pay with crypto (TAO / $DITTO)"))
                }
                title={
                  <Show
                    when={detected()}
                    fallback={<T>Pay with crypto (TAO / $DITTO)</T>}
                  >
                    <T>Wallet &amp; payment details</T>
                  </Show>
                }
                description={
                  <Show when={!detected()}>
                    <T>Fund your balance from a Bittensor wallet or btcli.</T>
                  </Show>
                }
                action={
                  <Show when={needsRecoveryAttention()}>
                    <span class="text-xs font-medium text-warning">
                      <T>Payment needs attention</T>
                    </span>
                  </Show>
                }
              >
                {cardBody()}
              </SettingsDisclosure>
            </div>
          }
        >
          <SettingsGroup
            title={
              <span class="flex items-center gap-2">
                <Coins class="h-4 w-4 text-muted-foreground" />
                <T>Pay with TAO</T>
              </span>
            }
            description={
              <T>
                Buy credit with TAO from your Bittensor wallet. $1 of TAO adds
                $1 of credit.
              </T>
            }
          >
            {cardBody()}
          </SettingsGroup>
        </Show>
      </Show>
    </Show>
  )
}

const PhaseLine: Component<{
  phase: PaymentPhase | null
  result: PaymentResult | null
  awaitingCredit?: boolean
}> = (props) => (
  <Show when={props.phase || props.awaitingCredit}>
    <p
      role="status"
      class="rounded-lg bg-muted p-4 text-base font-medium"
      data-testid="pay-with-tao-phase"
    >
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
        <Match when={props.phase === "done" && props.result?.credited}>
          <T>Credit added.</T>
        </Match>
        <Match when={props.phase === "done" || props.awaitingCredit}>
          <T>Paid. Your credit will appear shortly.</T>
        </Match>
      </Switch>
    </p>
  </Show>
)

export const CommandBlock: Component<{ command: string; testId?: string }> = (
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
          <Label class="block" for="pay-with-tao-btcli-address">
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
              {/* Said to everyone: whether this key has such an account is
                  only known once it has signed. */}
              <p
                class="text-sm text-muted-foreground"
                data-testid="pay-with-tao-btcli-own-account"
              >
                <T>
                  If this key has used Ditto before, it has an account of its
                  own. Only its balance moves. Its memories and chats stay
                  there, and this key can no longer open them.
                </T>{" "}
                <T>
                  To bring everything along, don't link it here. Run "heyditto
                  claim-link" with this key and open the link it gives you.
                </T>
              </p>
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
