import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { Loader2, LockKeyhole } from "lucide-solid"
import {
  type Component,
  createEffect,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js"
import {
  type AlphaLockStatus,
  fetchAlphaLockStatus,
  refreshAlphaLock,
} from "@/api/alphaLock"
import { FLAG_ALPHA_LOCK_SUBSCRIPTIONS } from "@/api/features"
import { BittensorWalletFlow } from "@/components/auth/BittensorWalletFlow"
import {
  SettingsDisclosure,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT, Var } from "@/i18n"
import {
  AlphaLockError,
  defaultLockDeps,
  formatAlpha,
  formatUsage,
  lockAlpha,
  type LockDeps,
  lockOffer,
  maxLockUnits,
} from "@/lib/alphaLock"
import {
  connectWallets as connectBrowserWallets,
  sameWalletKey,
  shortAddress,
  walletTransactionSigner,
} from "@/lib/bittensorWallet"
import {
  btcliLockCommand,
  btcliPerpetualLockCommand,
} from "@/lib/chainGamma/btcli"
import { formatCoinUnits, parseCoinUnits } from "@/lib/chainGamma/units"
import { notifyError } from "@/lib/errors"
import { invalidateBillingQueries } from "@/lib/invalidateBillingQueries"
import { isCryptoPurchaseSurface, isDesktopApp } from "@/lib/platform"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { CommandBlock } from "./PayWithTaoCard"

const QUERY_KEY = "alphaLockStatus"
const WHERE = "Settings › Usage › Lock alpha to subscribe"
/** The backend can finalize a few blocks after this browser's node does. */
const CHECK_ATTEMPTS = 5
const CHECK_DELAY_MS = 6_000
/** A wallet transaction that has not landed by now has expired. */
const UNCONFIRMED_MS = 10 * 60_000

/**
 * Lock to subscribe (DITTO-5006): Plus or Pro for someone who locks SN118
 * alpha instead of paying. Shown on the web, the PWA and the desktop app
 * (never the native store builds) while `alpha_lock_subscriptions` is on.
 */
export default function LockToSubscribeSection() {
  const enabled = useFeature(FLAG_ALPHA_LOCK_SUBSCRIPTIONS)
  return (
    <Show when={isCryptoPurchaseSurface() && enabled()}>
      <LockToSubscribeCard />
    </Show>
  )
}

type CardProps = {
  /** Tests inject a fake chain and wallets. */
  deps?: LockDeps
  connectWallets?: typeof connectBrowserWallets
  signerFor?: typeof walletTransactionSigner
  checkDelayMs?: number
  /** Defaults to the Electron check; the desktop app has no extension. */
  desktop?: boolean
}

type Choice = "solo" | "pro" | "custom"

/** A lock that was sent and that the backend has not reported yet. */
type PendingLock = {
  address: string
  units: bigint
  /** Set when the network never confirmed it, so it may not have landed. */
  unconfirmedSince?: number
}

export const LockToSubscribeCard: Component<CardProps> = (props) => {
  const t = useT()
  const client = useQueryClient()
  const { user } = useAuth()
  const uid = () => user()?.uid
  const desktop = props.desktop ?? isDesktopApp()

  const query = useQuery(() => ({
    queryKey: [QUERY_KEY, uid()],
    queryFn: fetchAlphaLockStatus,
    enabled: !!uid(),
    staleTime: 30_000,
    retry: false,
  }))
  const status = () => queryData(query)

  const group = createUniqueId()
  const customId = createUniqueId()
  const [choice, setChoice] = createSignal<Choice>("solo")
  const [custom, setCustom] = createSignal("")
  const [wallet, setWallet] = createSignal("")
  const [step, setStep] = createSignal<"signing" | "confirming" | "checking">()
  // Another lock waits until the backend has seen this one.
  const [pending, setPending] = createSignal<PendingLock>()
  const [linking, setLinking] = createSignal(false)
  const [btcliOpen, setBtcliOpen] = createSignal(desktop)

  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  createEffect(uid, () => {
    setChoice("solo")
    setCustom("")
    setWallet("")
    setLinking(false)
    setStep(undefined)
    setPending(undefined)
  })

  // The wallet that pays for the plan now is the only one that can change it.
  const source = (current: AlphaLockStatus) => {
    const paying = current.active?.address
    return (
      current.wallets.find((w) => paying && sameWalletKey(w.address, paying)) ??
      current.wallets.find((w) => w.address === wallet()) ??
      current.wallets[0]
    )
  }
  const locked = (current: AlphaLockStatus) =>
    BigInt(source(current)?.lockedRao ?? "0")
  const target = (current: AlphaLockStatus): bigint | null => {
    if (choice() === "custom")
      return parseCoinUnits(custom().replaceAll(",", ""))
    const tier = current.tiers.find((item) => item.planKey === choice())
    return tier ? BigInt(tier.lockRao) : null
  }
  const smallest = (current: AlphaLockStatus) =>
    BigInt(current.tiers[0]?.lockRao ?? "0")
  const problem = (current: AlphaLockStatus): string | null => {
    const units = target(current)
    if (choice() === "custom" && !custom().trim()) return null
    const max = maxLockUnits(current)
    if (units === null) return t(msg("Enter an amount of alpha."))
    if (max < smallest(current))
      return t(msg("Every place is taken right now. Check back later."))
    if (units < smallest(current))
      return t(msg("The smallest lock is {{amount}} alpha."), {
        amount: formatAlpha(smallest(current)),
      })
    if (units > max)
      return t(msg("The most you can lock for a plan is {{amount}} alpha."), {
        amount: formatAlpha(max),
      })
    return null
  }
  const offer = (current: AlphaLockStatus) => {
    const units = target(current)
    return units === null || problem(current) ? null : lockOffer(current, units)
  }
  const usd = (current: AlphaLockStatus, units: bigint) =>
    current.alphaPriceUsd === null
      ? null
      : `≈ $${Math.round(
          (Number(units) / 1e9) * current.alphaPriceUsd
        ).toLocaleString("en-US")}`

  const adopt = (next: AlphaLockStatus | null, owner: string) => {
    client.setQueryData([QUERY_KEY, owner], next)
    void invalidateBillingQueries(client, owner)
  }

  const explain = (result: string | undefined) => {
    switch (result) {
      case "no_wallet":
        return t(msg("Link the coldkey that holds the lock first."))
      case "not_locked":
        return t(msg("No lock with Ditto found on your linked wallets yet."))
      case "below_minimum":
        return t(msg("That lock is smaller than the smallest plan needs."))
      case "not_perpetual":
        return t(
          msg(
            "That lock unlocks over time. Make it permanent, then check again."
          )
        )
      case "program_full":
        return t(msg("Every place is taken right now. Check back later."))
      case "coldkey_in_use":
        return t(
          msg(
            "That wallet pays for another account, or did in the last month. Use a different wallet."
          )
        )
      case "needs_pro":
        return t(
          msg(
            "You pay for an organization, which needs Pro. Lock enough for Pro, then check again."
          )
        )
      case "has_plan":
      case "other_wallet":
        return t(msg("You already have a plan, so your lock didn't start one."))
      // A newer backend may answer something this version doesn't know.
      default:
        return t(
          msg(
            "Your lock didn't start a plan. Wait a moment, then check your lock again."
          )
        )
    }
  }

  const seen = (lock: PendingLock, next: AlphaLockStatus | null) =>
    !!next?.wallets.some(
      (item) =>
        sameWalletKey(item.address, lock.address) &&
        item.perpetual &&
        BigInt(item.lockedRao) >= lock.units
    )
  const waitingText = (lock: PendingLock) =>
    lock.unconfirmedSince
      ? t(
          msg(
            "It was sent but isn't confirmed yet. Don't lock again: wait a few minutes, then use Check my lock."
          )
        )
      : t(
          msg(
            "Your lock went through, but Ditto doesn't see it yet. Don't lock again: wait a few minutes, then use Check my lock."
          )
        )

  // Asks the backend to read the lock. After a transaction it asks a few
  // times, because its node can be a few blocks behind.
  const check = async (attempts: number, sent = pending()) => {
    const owner = uid()
    if (!owner) return
    setStep("checking")
    try {
      for (let left = attempts; ; left--) {
        const next = await refreshAlphaLock()
        if (disposed || uid() !== owner) return
        const settled = !sent || seen(sent, next)
        if (!settled && left > 1) {
          await new Promise((done) =>
            setTimeout(done, props.checkDelayMs ?? CHECK_DELAY_MS)
          )
          if (disposed || uid() !== owner) return
          continue
        }
        adopt(next, owner)
        if (sent && !settled) {
          if (
            sent.unconfirmedSince &&
            Date.now() - sent.unconfirmedSince > UNCONFIRMED_MS
          )
            setPending(undefined)
          else {
            toast.info(waitingText(sent))
            return
          }
        } else setPending(undefined)
        if (next?.result === "active" && next.active) {
          const active = next.active
          const plan = next.tiers.find((x) => x.planKey === active.planKey)
          toast.success(
            t(msg("{{plan}} is on."), { plan: plan?.name ?? active.planKey })
          )
        } else if (next) toast.info(explain(next.result))
        return
      }
    } catch (error) {
      if (disposed || uid() !== owner) return
      notifyError(error, t, {
        operation: t(msg("Couldn't check your lock")),
        where: WHERE,
      })
    } finally {
      if (!disposed && uid() === owner) setStep(undefined)
    }
  }

  const lock = async (current: AlphaLockStatus) => {
    const from = source(current)
    const units = target(current)
    if (step() || pending() || !from || units === null || !offer(current))
      return
    const owner = uid()
    const sent: PendingLock = { address: from.address, units }
    setStep("signing")
    try {
      const accounts = await (props.connectWallets ?? connectBrowserWallets)()
      const account = accounts.find((a) =>
        sameWalletKey(a.address, from.address)
      )
      if (!account) throw new AlphaLockError("alpha_lock_wallet_not_here")
      const signer = await (props.signerFor ?? walletTransactionSigner)(account)
      await lockAlpha(
        current,
        {
          coldkey: account.address,
          signer,
          targetUnits: units,
        },
        props.deps ?? defaultLockDeps,
        () => {
          if (!disposed && uid() === owner) setStep("confirming")
        }
      )
    } catch (error) {
      if (disposed || uid() !== owner) return
      setStep(undefined)
      if (
        error instanceof AlphaLockError &&
        error.code === "alpha_lock_tx_pending"
      )
        setPending({ ...sent, unconfirmedSince: Date.now() })
      notifyError(error, t, {
        operation: t(msg("Couldn't lock your alpha")),
        where: WHERE,
      })
      return
    }
    if (disposed || uid() !== owner) return
    setPending(sent)
    await check(CHECK_ATTEMPTS, sent)
  }

  return (
    <Show when={status()}>
      {(current) => (
        <SettingsGroup
          title={<T>Lock alpha to subscribe</T>}
          description={
            <T>
              Lock SN118 alpha with Ditto and get a plan with no monthly charge.
              The alpha stays in your wallet and keeps earning.
            </T>
          }
        >
          <div class="space-y-4 p-4">
            <Show when={current().active}>
              {(active) => (
                <div
                  class="space-y-1 rounded-xl border bg-muted/50 p-3 text-sm"
                  data-testid="alpha-lock-active"
                >
                  <p class="flex items-center gap-2 font-medium">
                    <LockKeyhole class="size-4 shrink-0" aria-hidden="true" />
                    <T>
                      Your lock pays for{" "}
                      <Var>
                        {current().tiers.find(
                          (tier) => tier.planKey === active().planKey
                        )?.name ?? active().planKey}
                      </Var>
                    </T>
                  </p>
                  <p class="text-muted-foreground">
                    <T>
                      <Var>{formatAlpha(BigInt(active().lockedRao))}</Var> alpha
                      locked from <Var>{shortAddress(active().address)}</Var>,
                      for{" "}
                      <Var>
                        {formatUsage(BigInt(active().monthlyUsageUnits))}
                      </Var>{" "}
                      of usage a month. Keep at least{" "}
                      <Var>{formatAlpha(BigInt(active().minimumRao))}</Var>{" "}
                      locked to keep this plan.
                    </T>
                  </p>
                  <Show when={!active().perpetual}>
                    <p role="status">
                      <T>
                        This lock is unlocking over time. The plan ends when it
                        falls below that amount.
                      </T>
                    </p>
                  </Show>
                </div>
              )}
            </Show>

            <Show
              when={!current().hasOtherPlan}
              fallback={
                <p class="text-sm text-muted-foreground">
                  <T>
                    You already have a plan. To switch, cancel it, then lock
                    alpha once it has ended.
                  </T>
                </p>
              }
            >
              <fieldset class="min-w-0 space-y-2" disabled={!!step()}>
                <legend class="mb-2 text-sm font-medium">
                  <Show when={current().active} fallback={<T>Choose a lock</T>}>
                    <T>Change your lock</T>
                  </Show>
                </legend>
                <div class="grid gap-2 sm:grid-cols-3">
                  <For each={[...current().tiers]}>
                    {(tier) => (
                      <ChoiceCard
                        group={group}
                        value={tier.planKey}
                        active={choice() === tier.planKey}
                        onChoose={() => setChoice(tier.planKey)}
                        title={tier.name}
                        amount={
                          <T>
                            <Var>{formatAlpha(BigInt(tier.lockRao))}</Var> alpha
                          </T>
                        }
                        price={usd(current(), BigInt(tier.lockRao))}
                        detail={
                          <T>
                            <Var>
                              {formatUsage(BigInt(tier.monthlyUsageUnits))}
                            </Var>{" "}
                            of usage a month
                          </T>
                        }
                      />
                    )}
                  </For>
                  <ChoiceCard
                    group={group}
                    value="custom"
                    active={choice() === "custom"}
                    onChoose={() => setChoice("custom")}
                    title={t(msg("Custom"))}
                    amount={
                      <T>
                        Up to <Var>{formatAlpha(maxLockUnits(current()))}</Var>{" "}
                        alpha
                      </T>
                    }
                    price={null}
                    detail={
                      <T>
                        <Var>
                          {formatUsage(BigInt(current().stepUsageUnits))}
                        </Var>{" "}
                        more usage a month per extra{" "}
                        <Var>{formatAlpha(BigInt(current().stepRao))}</Var>
                      </T>
                    }
                  />
                </div>
                <Show when={choice() === "custom"}>
                  <div class="space-y-1 pt-1">
                    <label
                      for={customId}
                      class="mb-2 block text-sm font-medium"
                    >
                      <T>Alpha to lock in total</T>
                    </label>
                    <Input
                      id={customId}
                      inputmode="decimal"
                      autocomplete="off"
                      class="min-h-11 max-w-xs"
                      placeholder="20,000"
                      value={custom()}
                      onInput={(event) => setCustom(event.currentTarget.value)}
                      aria-invalid={problem(current()) ? "true" : undefined}
                      aria-describedby={`${customId}-hint`}
                    />
                  </div>
                </Show>
              </fieldset>

              <p
                id={`${customId}-hint`}
                class="text-sm"
                aria-live="polite"
                data-testid="alpha-lock-offer"
              >
                <Show
                  when={offer(current())}
                  fallback={
                    <span class="text-destructive">{problem(current())}</span>
                  }
                >
                  {(deal) => (
                    <>
                      <T>
                        You get <Var>{deal().name}</Var> with{" "}
                        <Var>{formatUsage(deal().usageUnits)}</Var> of usage a
                        month.
                      </T>
                      <Show when={usd(current(), target(current()) ?? 0n)}>
                        {(value) => (
                          <span class="text-muted-foreground"> {value()}</span>
                        )}
                      </Show>
                    </>
                  )}
                </Show>
              </p>

              <p class="text-xs text-muted-foreground">
                <T>
                  The lock has no end date. You can start unlocking from your
                  wallet at any time, but it is slow: about half is free after
                  90 days. Your plan ends when the lock falls below its amount.
                </T>
              </p>

              <Show
                when={current().chainAvailable}
                fallback={
                  <p role="status" class="text-sm">
                    <span class="block font-medium">
                      <T>Couldn't reach the Bittensor network</T>
                    </span>
                    <T>
                      Any alpha you locked is safe in your wallet. Try again in
                      a few minutes.
                    </T>
                  </p>
                }
              >
                <Show
                  when={current().wallets.length > 0 && !linking()}
                  fallback={
                    <Show
                      when={linking()}
                      fallback={
                        <div class="space-y-2">
                          <p class="text-sm text-muted-foreground">
                            <T>
                              First link the coldkey that stakes your alpha, so
                              Ditto knows the lock is yours.
                            </T>
                          </p>
                          <Button
                            type="button"
                            class="min-h-11"
                            onClick={() => setLinking(true)}
                          >
                            <T>Link a coldkey</T>
                          </Button>
                        </div>
                      }
                    >
                      <BittensorWalletFlow
                        purpose="link"
                        onCancel={() => setLinking(false)}
                        onLinked={() => {
                          setLinking(false)
                          void client.invalidateQueries({
                            queryKey: ["bittensorIdentities"],
                          })
                          void check(1)
                        }}
                      />
                    </Show>
                  }
                >
                  <Show
                    when={!current().active && current().wallets.length > 1}
                    fallback={
                      <p class="text-sm text-muted-foreground">
                        <T>
                          From your linked coldkey{" "}
                          <Var>
                            {shortAddress(source(current())?.address ?? "")}
                          </Var>
                          , with <Var>{formatAlpha(locked(current()))}</Var>{" "}
                          alpha locked now.
                        </T>
                      </p>
                    }
                  >
                    <label class="block space-y-1 text-sm">
                      <span class="font-medium">
                        <T>Lock from</T>
                      </span>
                      <select
                        class="block min-h-11 w-full max-w-md rounded-md border bg-background px-3"
                        value={source(current())?.address}
                        onChange={(event) =>
                          setWallet(event.currentTarget.value)
                        }
                      >
                        <For each={[...current().wallets]}>
                          {(item) => (
                            <option value={item.address}>
                              {shortAddress(item.address)} ·{" "}
                              {formatAlpha(BigInt(item.lockedRao))}{" "}
                              {t(msg("locked"))}
                            </option>
                          )}
                        </For>
                      </select>
                    </label>
                  </Show>

                  <Show when={!step() && pending()}>
                    {(sent) => (
                      <p role="status" class="text-sm">
                        {waitingText(sent())}
                      </p>
                    )}
                  </Show>
                  <div class="flex flex-wrap gap-2">
                    <Show when={!desktop}>
                      <Button
                        type="button"
                        class="min-h-11"
                        disabled={
                          !!step() ||
                          !!pending() ||
                          !offer(current()) ||
                          (target(current()) ?? 0n) <= locked(current())
                        }
                        onClick={() => void lock(current())}
                      >
                        <Show when={step()}>
                          <Loader2 class="size-4 animate-spin" />
                        </Show>
                        <Show
                          when={step()}
                          fallback={
                            <T>
                              Lock{" "}
                              <Var>
                                {offer(current())
                                  ? formatAlpha(
                                      (target(current()) ?? 0n) >
                                        locked(current())
                                        ? (target(current()) ?? 0n) -
                                            locked(current())
                                        : 0n
                                    )
                                  : ""}
                              </Var>{" "}
                              alpha
                            </T>
                          }
                        >
                          {(now) =>
                            now() === "signing"
                              ? t(msg("Approve it in your wallet"))
                              : now() === "confirming"
                                ? t(msg("Waiting for the network"))
                                : t(msg("Checking your lock"))
                          }
                        </Show>
                      </Button>
                    </Show>
                    <Button
                      type="button"
                      variant="outline"
                      class="min-h-11"
                      disabled={!!step()}
                      onClick={() => void check(1)}
                    >
                      <T>Check my lock</T>
                    </Button>
                  </div>

                  <SettingsDisclosure
                    open={btcliOpen()}
                    onOpenChange={setBtcliOpen}
                    label={t(msg("Lock with btcli"))}
                    title={<T>Lock with btcli</T>}
                  >
                    <div class="space-y-3 text-sm">
                      <p class="text-muted-foreground">
                        <T>
                          Run both commands with your linked coldkey, then use
                          Check my lock. The second one makes the lock
                          permanent, which a plan needs.
                        </T>
                      </p>
                      <CommandBlock
                        testId="btcli-lock"
                        command={btcliLockCommand(
                          current().lockHotkey,
                          offer(current()) &&
                            (target(current()) ?? 0n) > locked(current())
                            ? formatCoinUnits(
                                (target(current()) ?? 0n) - locked(current())
                              )
                            : null
                        )}
                      />
                      <CommandBlock command={btcliPerpetualLockCommand()} />
                    </div>
                  </SettingsDisclosure>
                </Show>
              </Show>
            </Show>
          </div>
        </SettingsGroup>
      )}
    </Show>
  )
}

const ChoiceCard: Component<{
  group: string
  value: string
  active: boolean
  onChoose: () => void
  title: string
  amount: unknown
  price: string | null
  detail: unknown
}> = (props) => (
  <label
    class={cn(
      "relative flex min-h-11 cursor-pointer flex-col gap-0.5 rounded-xl border p-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring",
      props.active
        ? "border-foreground bg-muted"
        : "border-border hover:bg-muted/50"
    )}
  >
    <input
      class="sr-only"
      type="radio"
      name={props.group}
      value={props.value}
      checked={props.active}
      onChange={() => props.onChoose()}
    />
    <span class="font-medium">{props.title}</span>
    <span class="text-base font-semibold">{props.amount as never}</span>
    <Show when={props.price}>
      <span class="text-xs text-muted-foreground">{props.price}</span>
    </Show>
    <span class="text-xs text-muted-foreground">{props.detail as never}</span>
  </label>
)
