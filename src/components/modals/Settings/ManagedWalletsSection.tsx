import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  Archive,
  Check,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Star,
  Wallet,
  X,
} from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import { FLAG_MANAGED_BITTENSOR_WALLET } from "@/api/features"
import {
  approveManagedWalletPayment,
  archiveManagedWallet,
  createManagedWallet,
  denyManagedWalletPayment,
  formatAssetAmount,
  formatMicroUSD,
  getManagedWalletBalance,
  getManagedWalletLimits,
  listManagedWalletApprovals,
  listManagedWalletPayments,
  listManagedWallets,
  type ManagedWallet,
  renameManagedWallet,
  setDefaultManagedWallet,
  updateManagedWalletAccountLimits,
  updateManagedWalletSingleLimits,
  usdStringToMicros,
} from "@/api/managedWallets"
import {
  formatPasskeyError,
  isPasskeyGuidanceError,
  requestPasskeyVerificationProof,
  resolveApprovalWithPasskeyRetry,
} from "@/api/passkeys"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { shortAddress } from "@/lib/bittensorWallet"
import { copyTextToClipboard } from "@/lib/clipboard"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { getErrorCode, getErrorStatus } from "@/types/errors"

const WHERE = "Settings › Account › Managed wallets"

const WALLETS_KEY = "managedWallets"
const BALANCE_KEY = "managedWalletBalance"
const LIMITS_KEY = "managedWalletLimits"
const PAYMENTS_KEY = "managedWalletPayments"
const APPROVALS_KEY = "managedWalletApprovals"

/**
 * Settings › Account: On-demand Managed Bittensor Agent Spending Wallets
 * (DITTO-3510 / DITTO-3515).
 *
 * Strictly separate from the user's Sign-In Wallet (WalletKeysSection).
 * Hidden completely while `managed_bittensor_wallet` is off (default).
 * Never displays or exports private keys, seeds, or mnemonics.
 */
export function ManagedWalletsSection() {
  const enabled = useFeature(FLAG_MANAGED_BITTENSOR_WALLET)
  return (
    <Show when={enabled()}>
      <ManagedWalletsCard />
    </Show>
  )
}

export function ManagedWalletsCard() {
  const t = useT()
  const { user } = useAuth()
  const client = useQueryClient()

  const [includeArchived, setIncludeArchived] = createSignal(false)
  const [newLabel, setNewLabel] = createSignal("")
  const [creating, setCreating] = createSignal(false)
  const [selectedWalletId, setSelectedWalletId] = createSignal<string | null>(
    null
  )
  const [editingWalletId, setEditingWalletId] = createSignal<string | null>(
    null
  )
  const [editLabel, setEditLabel] = createSignal("")
  const [busyWalletId, setBusyWalletId] = createSignal<string | null>(null)
  const [busyPaymentId, setBusyPaymentId] = createSignal<string | null>(null)
  const [savingLimits, setSavingLimits] = createSignal(false)

  // Account limit form drafts (dollars)
  const [thresholdInput, setThresholdInput] = createSignal("")
  const [dailyCapInput, setDailyCapInput] = createSignal("")
  const [monthlyCapInput, setMonthlyCapInput] = createSignal("")
  const [serviceCapInput, setServiceCapInput] = createSignal("")

  // Per-wallet tighter daily cap draft
  const [walletDailyCapInput, setWalletDailyCapInput] = createSignal("")

  const currentUid = () => user()?.uid ?? null

  const walletsQuery = useQuery(() => {
    const uid = currentUid()
    const archived = includeArchived()
    return {
      queryKey: [WALLETS_KEY, uid, archived],
      queryFn: () => listManagedWallets(archived),
      enabled: Boolean(uid),
      staleTime: 15_000,
    }
  })

  const limitsQuery = useQuery(() => {
    const uid = currentUid()
    return {
      queryKey: [LIMITS_KEY, uid],
      queryFn: () => getManagedWalletLimits(),
      enabled: Boolean(uid),
      staleTime: 15_000,
    }
  })

  const approvalsQuery = useQuery(() => {
    const uid = currentUid()
    return {
      queryKey: [APPROVALS_KEY, uid],
      queryFn: () => listManagedWalletApprovals(),
      enabled: Boolean(uid),
      staleTime: 10_000,
    }
  })

  const paymentsQuery = useQuery(() => {
    const uid = currentUid()
    return {
      queryKey: [PAYMENTS_KEY, uid],
      queryFn: () => listManagedWalletPayments(),
      enabled: Boolean(uid),
      staleTime: 15_000,
    }
  })

  const wallets = () => queryData(walletsQuery) ?? []
  const limits = () => queryData(limitsQuery)
  const approvals = () => queryData(approvalsQuery) ?? []
  const payments = () => queryData(paymentsQuery) ?? []

  const activeSelectedId = () => {
    const explicit = selectedWalletId()
    if (explicit) return explicit
    const list = wallets()
    const def = list.find((w) => w.isDefault && !w.archivedAt)
    return def?.id ?? list.find((w) => !w.archivedAt)?.id ?? null
  }

  const balanceQuery = useQuery(() => {
    const uid = currentUid()
    const wid = activeSelectedId()
    return {
      queryKey: [BALANCE_KEY, uid, wid],
      queryFn: () =>
        wid ? getManagedWalletBalance(wid) : Promise.resolve(null),
      enabled: Boolean(uid && wid),
      staleTime: 15_000,
    }
  })

  const refreshAll = () => {
    void client.invalidateQueries({ queryKey: [WALLETS_KEY] })
    void client.invalidateQueries({ queryKey: [BALANCE_KEY] })
    void client.invalidateQueries({ queryKey: [LIMITS_KEY] })
    void client.invalidateQueries({ queryKey: [PAYMENTS_KEY] })
    void client.invalidateQueries({ queryKey: [APPROVALS_KEY] })
  }

  const handleCreateWallet = async (e: SubmitEvent) => {
    e.preventDefault()
    const expectedUserID = user()?.uid
    if (creating() || !expectedUserID) return
    setCreating(true)
    try {
      const created = await createManagedWallet(
        {
          label: newLabel().trim() || undefined,
        },
        { expectedUserID }
      )
      setNewLabel("")
      setSelectedWalletId(created.id)
      toast.success(t(msg("Managed spending wallet created.")))
      refreshAll()
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Could not create managed wallet.")),
        where: WHERE,
      })
    } finally {
      setCreating(false)
    }
  }

  const handleCopyAddress = async (address: string) => {
    const copied = await copyTextToClipboard(address)
    if (copied) {
      toast.success(t(msg("Managed wallet address copied.")))
    } else {
      toast.error(t(msg("Could not copy the wallet address.")))
    }
  }

  const handleRename = async (walletId: string) => {
    const label = editLabel().trim()
    const expectedUserID = user()?.uid
    if (!label || busyWalletId() || !expectedUserID) return
    setBusyWalletId(walletId)
    try {
      await renameManagedWallet(walletId, label, { expectedUserID })
      setEditingWalletId(null)
      toast.success(t(msg("Wallet renamed.")))
      refreshAll()
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Could not rename wallet.")),
        where: WHERE,
      })
    } finally {
      setBusyWalletId(null)
    }
  }

  const handleSetDefault = async (wallet: ManagedWallet) => {
    const expectedUserID = user()?.uid
    if (busyWalletId() || wallet.archivedAt || !expectedUserID) return
    setBusyWalletId(wallet.id)
    try {
      await setDefaultManagedWallet(wallet.id, { expectedUserID })
      setSelectedWalletId(wallet.id)
      toast.success(t(msg("Default spending wallet updated.")))
      refreshAll()
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Could not set default wallet.")),
        where: WHERE,
      })
    } finally {
      setBusyWalletId(null)
    }
  }

  const handleArchive = async (wallet: ManagedWallet) => {
    const expectedUserID = user()?.uid
    if (busyWalletId() || wallet.archivedAt || !expectedUserID) return
    setBusyWalletId(wallet.id)
    try {
      await archiveManagedWallet(wallet.id, { expectedUserID })
      if (selectedWalletId() === wallet.id) {
        setSelectedWalletId(null)
      }
      toast.success(
        t(
          msg(
            "Wallet archived (history preserved; archived wallets cannot pay)."
          )
        )
      )
      refreshAll()
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Could not archive wallet.")),
        where: WHERE,
      })
    } finally {
      setBusyWalletId(null)
    }
  }

  const handleDecidePayment = async (
    paymentId: string,
    action: "approve" | "deny",
    approvalTargetId?: string | null
  ) => {
    if (busyPaymentId()) return
    const expectedUserID = user()?.uid
    if (!expectedUserID) {
      toast.error(
        t(msg("Your session is refreshing. Try deciding this payment again."))
      )
      return
    }
    setBusyPaymentId(paymentId)
    try {
      if (action === "approve") {
        let usedPasskey = false
        const targetId = approvalTargetId || paymentId
        const result = await resolveApprovalWithPasskeyRetry(
          targetId,
          async (passkeyProof) => {
            try {
              const payment = await approveManagedWalletPayment(paymentId, {
                expectedUserID,
                ...(passkeyProof ? { passkeyProof } : {}),
              })
              return { ok: payment }
            } catch (err) {
              return {
                err: err instanceof Error ? err : new Error(String(err)),
              }
            }
          },
          () => {
            usedPasskey = true
          }
        )
        if (result.err) {
          if (isPasskeyGuidanceError(result.err)) {
            toast.error(formatPasskeyError(result.err, t).message)
          } else {
            notifyError(result.err, t, {
              operation: t(msg("Could not approve payment.")),
              where: WHERE,
            })
          }
          return
        }
        toast.success(
          usedPasskey
            ? t(msg("Payment approved with passkey and settled."))
            : t(msg("Payment approved and settled."))
        )
      } else {
        await denyManagedWalletPayment(
          paymentId,
          "Denied by user in Settings",
          { expectedUserID }
        )
        toast.success(t(msg("Payment denied.")))
      }
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Could not update payment approval.")),
        where: WHERE,
      })
    } finally {
      setBusyPaymentId(null)
      refreshAll()
    }
  }

  const handleSaveAccountLimits = async (e: SubmitEvent) => {
    e.preventDefault()
    const expectedUserID = user()?.uid
    if (savingLimits() || !expectedUserID) return
    const patch: Record<string, number | string> = {}
    const thr = usdStringToMicros(thresholdInput())
    const day = usdStringToMicros(dailyCapInput())
    const mon = usdStringToMicros(monthlyCapInput())
    const svc = usdStringToMicros(serviceCapInput())
    if (thr !== null) patch.perPaymentThresholdMicros = thr
    if (day !== null) patch.dailyCapMicros = day
    if (mon !== null) patch.monthlyCapMicros = mon
    if (svc !== null) patch.perServiceDailyCapMicros = svc
    if (Object.keys(patch).length === 0) return

    setSavingLimits(true)
    try {
      await updateManagedWalletAccountLimits(patch, { expectedUserID })
      setThresholdInput("")
      setDailyCapInput("")
      setMonthlyCapInput("")
      setServiceCapInput("")
      toast.success(t(msg("Spend limits updated.")))
      refreshAll()
    } catch (err) {
      if (
        getErrorStatus(err) === 428 ||
        getErrorCode(err) === "managed_wallet_limit_step_up_required"
      ) {
        const proof = await requestPasskeyVerificationProof(
          "managed_wallet:limits:account"
        )
        if (proof.err || !proof.ok) {
          toast.error(
            proof.err
              ? formatPasskeyError(proof.err, t).message
              : t(
                  msg(
                    "Raising a spend limit requires passkey verification or a recent sign-in."
                  )
                )
          )
          return
        }
        try {
          await updateManagedWalletAccountLimits(
            {
              ...patch,
              passkeyProof: proof.ok,
            },
            { expectedUserID }
          )
          setThresholdInput("")
          setDailyCapInput("")
          setMonthlyCapInput("")
          setServiceCapInput("")
          toast.success(t(msg("Spend limits raised with passkey approval.")))
          refreshAll()
        } catch (retryErr) {
          notifyError(retryErr, t, {
            operation: t(msg("Could not raise spend limits.")),
            where: WHERE,
          })
        }
      } else {
        notifyError(err, t, {
          operation: t(msg("Could not update spend limits.")),
          where: WHERE,
        })
      }
    } finally {
      setSavingLimits(false)
    }
  }

  const handleSaveWalletDailyLimit = async (e: SubmitEvent) => {
    e.preventDefault()
    const wid = activeSelectedId()
    const day = usdStringToMicros(walletDailyCapInput())
    const expectedUserID = user()?.uid
    if (!wid || day === null || savingLimits() || !expectedUserID) return
    setSavingLimits(true)
    try {
      await updateManagedWalletSingleLimits(
        wid,
        { dailyCapMicros: day },
        { expectedUserID }
      )
      setWalletDailyCapInput("")
      toast.success(t(msg("Per-wallet daily cap updated.")))
      refreshAll()
    } catch (err) {
      if (
        getErrorStatus(err) === 428 ||
        getErrorCode(err) === "managed_wallet_limit_step_up_required"
      ) {
        const proof = await requestPasskeyVerificationProof(
          `managed_wallet:limits:${wid}`
        )
        if (proof.err || !proof.ok) {
          toast.error(
            proof.err
              ? formatPasskeyError(proof.err, t).message
              : t(
                  msg(
                    "Raising a wallet limit requires passkey verification or a recent sign-in."
                  )
                )
          )
          return
        }
        try {
          await updateManagedWalletSingleLimits(
            wid,
            {
              dailyCapMicros: day,
              passkeyProof: proof.ok,
            },
            { expectedUserID }
          )
          setWalletDailyCapInput("")
          toast.success(
            t(msg("Per-wallet limit raised with passkey approval."))
          )
          refreshAll()
        } catch (retryErr) {
          notifyError(retryErr, t, {
            operation: t(msg("Could not raise per-wallet limit.")),
            where: WHERE,
          })
        }
      } else {
        notifyError(err, t, {
          operation: t(msg("Could not update per-wallet limit.")),
          where: WHERE,
        })
      }
    } finally {
      setSavingLimits(false)
    }
  }

  return (
    <Card data-testid="managed-wallets-section">
      <CardHeader class="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle class="flex items-center gap-2 text-base font-semibold">
          <Wallet class="h-4 w-4" />
          <T>Agent Spending Wallets (Managed)</T>
        </CardTitle>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={refreshAll}
          aria-label={t(msg("Refresh managed wallets"))}
        >
          <RefreshCw class="h-4 w-4" />
        </Button>
      </CardHeader>

      <CardContent class="space-y-5">
        {/* Explicit two-wallet separation notice */}
        <div
          class="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground"
          role="note"
        >
          <p class="font-medium text-foreground">
            <T>Strictly separate from your Sign-In Wallet (Identity Only)</T>
          </p>
          <p class="mt-1">
            <T>
              Your agent spends only from managed wallets created below. It
              never spends from your sign-in wallet. Managed wallets start with
              zero balance (no free grant on creation); top up a wallet&apos;s
              SS58 address with TAO before paying services. Keys are held in AWS
              KMS and never displayed or exported.
            </T>
          </p>
        </div>

        {/* Pending Approvals Inbox */}
        <Show when={approvals().length > 0}>
          <div class="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
            <div class="flex items-center gap-2 text-sm font-medium">
              <ShieldAlert class="h-4 w-4 text-amber-500" />
              <T>Pending Payment Approvals</T>
              <Badge variant="outline">{approvals().length}</Badge>
            </div>
            <For each={approvals()}>
              {(item) => (
                <div class="flex flex-wrap items-start justify-between gap-2 rounded border border-border bg-background p-2.5 text-xs">
                  <div class="min-w-0 flex-1 space-y-1">
                    <div class="font-medium">
                      <span class="font-mono">
                        {formatAssetAmount(
                          item.amountUnits,
                          item.asset,
                          item.netuid
                        )}
                      </span>{" "}
                      <span class="text-muted-foreground">
                        (est. {formatMicroUSD(item.usdMicros)})
                      </span>
                    </div>
                    <div class="flex flex-wrap items-center gap-1 text-[11px]">
                      <span class="font-medium text-foreground">
                        <T>Payee:</T>
                      </span>
                      <span class="font-mono break-all text-foreground">
                        {item.payeeAddress}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="h-5 px-1"
                        onClick={() =>
                          void handleCopyAddress(item.payeeAddress)
                        }
                        aria-label={t(msg("Copy payee address"))}
                      >
                        <Copy class="h-3 w-3" />
                      </Button>
                    </div>
                    <div class="text-[11px] text-muted-foreground">
                      <T>Agent-provided service:</T> {item.serviceId}
                      <Show when={item.serviceUrl}>
                        <span class="ml-1 font-mono break-all">
                          ({item.serviceUrl})
                        </span>
                      </Show>
                    </div>
                    <Show when={item.memo}>
                      <div class="text-[11px] text-muted-foreground">
                        <T>Agent note:</T> {item.memo}
                      </div>
                    </Show>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyPaymentId() !== null}
                      onClick={() =>
                        void handleDecidePayment(
                          item.id,
                          "approve",
                          item.approvalId
                        )
                      }
                    >
                      <Check class="mr-1 h-3.5 w-3.5" />
                      <T>Approve</T>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busyPaymentId() !== null}
                      onClick={() => void handleDecidePayment(item.id, "deny")}
                    >
                      <X class="mr-1 h-3.5 w-3.5" />
                      <T>Deny</T>
                    </Button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>

        {/* On-demand wallet creation */}
        <form
          onSubmit={(e) => void handleCreateWallet(e)}
          class="flex flex-wrap items-end gap-2"
        >
          <div class="min-w-[200px] flex-1 space-y-1">
            <Label for="managed-wallet-label" class="mb-2 block text-xs">
              <T>Create managed wallet on demand</T>
            </Label>
            <Input
              id="managed-wallet-label"
              value={newLabel()}
              onInput={(e) => setNewLabel(e.currentTarget.value)}
              placeholder={t(msg("Label (e.g. Lium SN51 Compute)"))}
              maxlength={64}
            />
          </div>
          <Button type="submit" size="sm" disabled={creating()}>
            <Show
              when={!creating()}
              fallback={<Loader2 class="mr-1 h-4 w-4 animate-spin" />}
            >
              <Plus class="mr-1 h-4 w-4" />
            </Show>
            <T>Create wallet</T>
          </Button>
        </form>

        {/* Wallet list */}
        <div class="space-y-2">
          <div class="flex items-center justify-between text-xs">
            <span class="font-medium text-muted-foreground">
              <T>Managed Wallets</T> ({wallets().length})
            </span>
            <label class="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
              <input
                type="checkbox"
                checked={includeArchived()}
                onChange={(e) => setIncludeArchived(e.currentTarget.checked)}
              />
              <T>Show archived</T>
            </label>
          </div>

          <Show
            when={wallets().length > 0}
            fallback={
              <p class="rounded border border-dashed border-border p-3 text-xs text-muted-foreground">
                <T>
                  No managed wallets yet. Wallets are created only when you
                  request one here or via your agent.
                </T>
              </p>
            }
          >
            <div class="space-y-2">
              <For each={wallets()}>
                {(w) => {
                  const archived = () => Boolean(w.archivedAt)
                  const selected = () => activeSelectedId() === w.id
                  return (
                    <div
                      class={`rounded-md border p-3 text-xs ${
                        selected()
                          ? "border-primary bg-muted/30"
                          : "border-border"
                      }`}
                    >
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="space-y-1">
                          <Show
                            when={editingWalletId() !== w.id}
                            fallback={
                              <div class="flex items-center gap-1.5">
                                <Input
                                  value={editLabel()}
                                  onInput={(e) =>
                                    setEditLabel(e.currentTarget.value)
                                  }
                                  class="h-7 w-44 text-xs"
                                  maxlength={64}
                                />
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => void handleRename(w.id)}
                                >
                                  <T>Save</T>
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setEditingWalletId(null)}
                                >
                                  <T>Cancel</T>
                                </Button>
                              </div>
                            }
                          >
                            <div class="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                class="font-medium underline-offset-2 hover:underline"
                                onClick={() => setSelectedWalletId(w.id)}
                              >
                                {w.label}
                              </button>
                              <Show when={w.isDefault && !archived()}>
                                <Badge variant="secondary">
                                  <T>Default</T>
                                </Badge>
                              </Show>
                              <Show when={archived()}>
                                <Badge variant="outline">
                                  <T>Archived</T>
                                </Badge>
                              </Show>
                            </div>
                          </Show>

                          <div class="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                            <span>{w.ss58Address}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              class="h-6 px-1.5"
                              onClick={() =>
                                void handleCopyAddress(w.ss58Address)
                              }
                              aria-label={t(msg("Copy address"))}
                            >
                              <Copy class="h-3 w-3" />
                            </Button>
                          </div>
                        </div>

                        <Show when={!archived()}>
                          <div class="flex flex-wrap items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditingWalletId(w.id)
                                setEditLabel(w.label)
                              }}
                            >
                              <T>Rename</T>
                            </Button>
                            <Show when={!w.isDefault}>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busyWalletId() === w.id}
                                onClick={() => void handleSetDefault(w)}
                              >
                                <Star class="mr-1 h-3 w-3" />
                                <T>Set default</T>
                              </Button>
                            </Show>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busyWalletId() === w.id}
                              onClick={() => void handleArchive(w)}
                            >
                              <Archive class="mr-1 h-3 w-3" />
                              <T>Archive</T>
                            </Button>
                          </div>
                        </Show>
                      </div>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>

        {/* Selected wallet TAO + per-subnet gamma balances */}
        <Show when={queryData(balanceQuery)}>
          {(bal) => (
            <div class="space-y-2 rounded-md border border-border p-3 text-xs">
              <div class="flex items-center justify-between">
                <span class="font-medium">
                  <T>Balance &amp; Per-Service Gamma Deposits</T>
                </span>
                <Badge variant="outline">{bal().network}</Badge>
              </div>
              <div class="text-muted-foreground">
                TAO:{" "}
                <span class="font-mono text-foreground">
                  {bal().freeTao} TAO
                </span>
              </div>
              <Show
                when={bal().gammaDeposits.length > 0}
                fallback={
                  <p class="text-muted-foreground">
                    <T>
                      No per-subnet gamma deposits yet. A dedicated deposit
                      hotkey is provisioned automatically per service (e.g. Lium
                      SN51) on first use.
                    </T>
                  </p>
                }
              >
                <div class="space-y-1.5">
                  <For each={bal().gammaDeposits}>
                    {(dep) => (
                      <div class="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/40 p-2">
                        <div>
                          <div class="font-medium">
                            SN{dep.netuid} · {dep.serviceId}
                          </div>
                          <div class="font-mono text-[11px] text-muted-foreground">
                            Hotkey: {shortAddress(dep.depositHotkeySs58)}
                          </div>
                        </div>
                        <div class="text-right">
                          <div class="font-mono font-medium">
                            {dep.balanceGamma} gamma
                          </div>
                          <div class="text-[11px] text-muted-foreground">
                            Spendable: {dep.spendableGamma}
                          </div>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          )}
        </Show>

        {/* Hierarchical Spend Limits */}
        <Show when={limits()}>
          {(lim) => (
            <div class="space-y-3 rounded-md border border-border p-3 text-xs">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="font-medium">
                  <T>Spend Limits (Account Ceiling &amp; Per-Wallet)</T>
                </span>
                <span class="text-muted-foreground">
                  Today: {formatMicroUSD(lim().spentTodayMicros)} /{" "}
                  {formatMicroUSD(lim().account.dailyCapMicros)} · Month:{" "}
                  {formatMicroUSD(lim().spentMonthMicros)} /{" "}
                  {formatMicroUSD(lim().account.monthlyCapMicros)}
                </span>
              </div>
              <p class="text-muted-foreground">
                <T>
                  Payments at or below the auto-approve threshold settle within
                  your caps; larger payments wait for your approval. Lowering a
                  limit takes effect immediately; raising any limit requires
                  explicit passkey or recent sign-in approval.
                </T>
              </p>

              <form
                onSubmit={(e) => void handleSaveAccountLimits(e)}
                class="grid grid-cols-2 gap-2 sm:grid-cols-4"
              >
                <div class="space-y-1">
                  <Label class="mb-2 block text-[11px]">
                    <T>Auto-approve</T> (
                    {formatMicroUSD(lim().account.perPaymentThresholdMicros)})
                  </Label>
                  <Input
                    value={thresholdInput()}
                    onInput={(e) => setThresholdInput(e.currentTarget.value)}
                    placeholder="1.00"
                    class="h-8 text-xs"
                  />
                </div>
                <div class="space-y-1">
                  <Label class="mb-2 block text-[11px]">
                    <T>Account daily</T> (
                    {formatMicroUSD(lim().account.dailyCapMicros)})
                  </Label>
                  <Input
                    value={dailyCapInput()}
                    onInput={(e) => setDailyCapInput(e.currentTarget.value)}
                    placeholder="10.00"
                    class="h-8 text-xs"
                  />
                </div>
                <div class="space-y-1">
                  <Label class="mb-2 block text-[11px]">
                    <T>Account monthly</T> (
                    {formatMicroUSD(lim().account.monthlyCapMicros)})
                  </Label>
                  <Input
                    value={monthlyCapInput()}
                    onInput={(e) => setMonthlyCapInput(e.currentTarget.value)}
                    placeholder="50.00"
                    class="h-8 text-xs"
                  />
                </div>
                <div class="space-y-1">
                  <Label class="mb-2 block text-[11px]">
                    <T>Per-service daily</T> (
                    {formatMicroUSD(lim().account.perServiceDailyCapMicros)})
                  </Label>
                  <Input
                    value={serviceCapInput()}
                    onInput={(e) => setServiceCapInput(e.currentTarget.value)}
                    placeholder="5.00"
                    class="h-8 text-xs"
                  />
                </div>
                <div class="col-span-2 flex items-center gap-2 sm:col-span-4">
                  <Button type="submit" size="sm" disabled={savingLimits()}>
                    <T>Update account limits</T>
                  </Button>
                </div>
              </form>

              <Show when={activeSelectedId()}>
                <form
                  onSubmit={(e) => void handleSaveWalletDailyLimit(e)}
                  class="flex flex-wrap items-end gap-2 border-t border-border pt-2"
                >
                  <div class="space-y-1">
                    <Label class="mb-2 block text-[11px]">
                      <T>Selected wallet daily cap (inside account ceiling)</T>
                    </Label>
                    <Input
                      value={walletDailyCapInput()}
                      onInput={(e) =>
                        setWalletDailyCapInput(e.currentTarget.value)
                      }
                      placeholder="2.00"
                      class="h-8 w-36 text-xs"
                    />
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    variant="outline"
                    disabled={savingLimits()}
                  >
                    <T>Set wallet cap</T>
                  </Button>
                </form>
              </Show>
            </div>
          )}
        </Show>

        {/* Payment History */}
        <div class="space-y-2 text-xs">
          <div class="font-medium text-muted-foreground">
            <T>Recent Agent Payments</T> ({payments().length})
          </div>
          <Show
            when={payments().length > 0}
            fallback={
              <p class="text-muted-foreground">
                <T>No agent payments recorded yet.</T>
              </p>
            }
          >
            <div class="space-y-1.5">
              <For each={payments()}>
                {(p) => (
                  <div class="flex flex-wrap items-start justify-between gap-2 rounded border border-border p-2">
                    <div class="min-w-0 flex-1 space-y-0.5">
                      <div class="font-medium">
                        <span class="font-mono">
                          {formatAssetAmount(p.amountUnits, p.asset, p.netuid)}
                        </span>{" "}
                        <span class="text-muted-foreground">
                          (est. {formatMicroUSD(p.usdMicros)})
                        </span>
                      </div>
                      <div class="text-[11px] text-muted-foreground">
                        <span class="font-medium text-foreground">
                          <T>Payee:</T>
                        </span>{" "}
                        <span class="font-mono break-all">
                          {p.payeeAddress}
                        </span>
                      </div>
                      <div class="text-[11px] text-muted-foreground">
                        <T>Agent-provided service:</T> {p.serviceId}
                        <Show when={p.memo}>
                          <span>
                            {" "}
                            · <T>Agent note:</T> {p.memo}
                          </span>
                        </Show>
                        <Show when={p.refusalReason}>
                          <span> — {p.refusalReason}</span>
                        </Show>
                      </div>
                    </div>
                    <Badge variant="outline">{p.status}</Badge>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </CardContent>
    </Card>
  )
}
