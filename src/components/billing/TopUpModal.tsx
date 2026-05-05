import { AlertCircle, CircleDollarSign, ExternalLink } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  type CheckoutSessionSource,
  createCheckoutSession,
  createSubscriptionCheckoutSession,
  TOPUP_AMOUNT_MAX_CENTS,
  TOPUP_AMOUNT_MIN_CENTS,
} from "@/api/v5/billing"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { hasPayAsYouGoSetup } from "@/lib/billing-state"
import { formatCentsAsUsd, parseUsdToCents } from "@/lib/money"
import { cn } from "@/lib/utils"

const PRESET_AMOUNTS_CENTS = [500, 1000, 2000, 5000] as const

interface TopUpModalProps {
  /** Called when the user closes the modal (success or cancel). */
  onClose: () => void
  /** Pre-selected top-up amount in cents. Defaults to $5. */
  defaultAmountCents?: number
  /** Metadata source for the checkout session. */
  source?: CheckoutSessionSource
}

/**
 * In-app top-up flow.
 *
 * User picks a preset or types a custom amount ($5-$500). The backend creates
 * a hosted checkout session and we redirect to its checkout URL.
 */
const TopUpModal: Component<TopUpModalProps> = (props) => {
  const userQuery = useUser()

  type Stage = "select-amount" | "redirecting"
  const [stage, setStage] = createSignal<Stage>("select-amount")
  const [selectedAmountCents, setSelectedAmountCents] = createSignal<number>(
    props.defaultAmountCents ?? PRESET_AMOUNTS_CENTS[0]
  )
  const [customUsd, setCustomUsd] = createSignal("")
  const [redirecting, setRedirecting] = createSignal(false)
  const [settingUpPayAsYouGo, setSettingUpPayAsYouGo] = createSignal(false)
  const [paymentError, setPaymentError] = createSignal<string | null>(null)

  const customCentsParsed = createMemo<number | null>(() => {
    const trimmed = customUsd().trim()
    if (!trimmed) return null
    return parseUsdToCents(trimmed)
  })

  const isCustomActive = createMemo(() => customUsd().trim().length > 0)

  const effectiveAmountCents = createMemo<number | null>(() => {
    if (isCustomActive()) return customCentsParsed()
    return selectedAmountCents()
  })

  const amountValidationError = createMemo<string | null>(() => {
    const cents = effectiveAmountCents()
    if (cents === null) return "Enter a valid amount."
    if (cents < TOPUP_AMOUNT_MIN_CENTS) {
      return `Minimum top-up is ${formatCentsAsUsd(TOPUP_AMOUNT_MIN_CENTS)}.`
    }
    if (cents > TOPUP_AMOUNT_MAX_CENTS) {
      return `Maximum top-up is ${formatCentsAsUsd(TOPUP_AMOUNT_MAX_CENTS)}.`
    }
    return null
  })

  const previousFailedAt = () => userQuery.data?.billing.paymentFailedAt
  const failedRecently = createMemo(() => {
    const failedAt = previousFailedAt()
    if (!failedAt) return false
    const age = Date.now() - failedAt.getTime()
    return age >= 0 && age <= 7 * 24 * 60 * 60 * 1000
  })

  const handleClose = () => {
    if (redirecting() || settingUpPayAsYouGo()) return
    props.onClose()
  }

  const handleContinue = async () => {
    const err = amountValidationError()
    if (err) {
      toast.error(err)
      return
    }
    const amountCents = effectiveAmountCents()
    if (!amountCents) return
    track("billing", {
      action: "topup_continue",
      amount_cents: String(amountCents),
      provider: "dodo",
    })
    setPaymentError(null)
    setRedirecting(true)
    setStage("redirecting")
    try {
      const session = await createCheckoutSession(
        amountCents,
        props.source ?? "manual"
      )
      track("billing", {
        action: "topup_checkout_redirect",
        amount_cents: String(amountCents),
        provider: session.provider,
      })
      window.location.href = session.checkoutUrl
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Couldn't start checkout. Try again."
      setPaymentError(message)
      setStage("select-amount")
      setRedirecting(false)
    } finally {
      // Successful checkout creation navigates away before this matters.
    }
  }

  const handlePayAsYouGoSetup = async () => {
    if (redirecting() || settingUpPayAsYouGo()) return
    track("billing", {
      action: "pay_as_you_go_setup_continue",
      entry: "topup_modal",
    })
    setPaymentError(null)
    setSettingUpPayAsYouGo(true)
    try {
      const session = await createSubscriptionCheckoutSession("flex")
      track("billing", {
        action: "pay_as_you_go_checkout_redirect",
        provider: session.provider,
      })
      window.location.href = session.checkoutUrl
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Couldn't start pay as you go setup. Try again."
      setPaymentError(message)
      setSettingUpPayAsYouGo(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) handleClose()
      }}
      modal
    >
      <DialogContent
        class="w-full max-w-md rounded-2xl p-6 flex flex-col gap-5 overflow-y-auto max-h-[90dvh]"
        hideCloseButton={redirecting() || settingUpPayAsYouGo()}
      >
        {/* Header */}
        <div class="flex flex-col items-center text-center gap-3 pt-1">
          <div class="flex items-center justify-center h-14 w-14 rounded-full bg-primary/10">
            <CircleDollarSign class="h-7 w-7 text-primary" />
          </div>
          <div>
            <DialogTitle class="text-xl font-bold text-foreground">
              Add credits
            </DialogTitle>
            <p class="text-sm text-muted-foreground mt-1">
              Hosted checkout. No subscription required.
            </p>
          </div>
        </div>

        <Show when={!hasPayAsYouGoSetup(userQuery.data?.billing)}>
          <div class="rounded-xl border bg-muted/30 p-3">
            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0">
                <div class="text-sm font-medium text-foreground">
                  Prefer automatic refills?
                </div>
                <p class="mt-1 text-xs leading-5 text-muted-foreground">
                  Set up pay as you go so credits refill when your balance gets
                  low.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handlePayAsYouGoSetup}
                disabled={redirecting() || settingUpPayAsYouGo()}
                class="shrink-0"
              >
                <Show
                  when={settingUpPayAsYouGo()}
                  fallback="Set up pay as you go"
                >
                  Opening…
                </Show>
              </Button>
            </div>
          </div>
        </Show>

        <Show when={failedRecently() && stage() === "select-amount"}>
          <div
            class="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
            role="status"
          >
            <AlertCircle class="h-4 w-4 mt-0.5 shrink-0 text-destructive" />
            <p class="text-xs text-foreground">
              Last payment failed. Start a new checkout to add credits.
            </p>
          </div>
        </Show>

        {/* Stage 1: pick amount */}
        <Show when={stage() === "select-amount"}>
          <div class="flex flex-col gap-3">
            <div class="grid grid-cols-2 gap-2">
              <For each={PRESET_AMOUNTS_CENTS}>
                {(cents) => (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedAmountCents(cents)
                      setCustomUsd("")
                    }}
                    class={cn(
                      "rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      !isCustomActive() && selectedAmountCents() === cents
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border hover:bg-muted"
                    )}
                    aria-pressed={
                      !isCustomActive() && selectedAmountCents() === cents
                    }
                  >
                    {formatCentsAsUsd(cents)}
                  </button>
                )}
              </For>
            </div>
            <label class="flex flex-col gap-1 text-sm">
              <span class="font-medium text-foreground">
                Or enter a custom amount
              </span>
              <div class="relative">
                <span class="absolute inset-y-0 left-3 flex items-center text-muted-foreground">
                  $
                </span>
                <Input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min={String(TOPUP_AMOUNT_MIN_CENTS / 100)}
                  max={String(TOPUP_AMOUNT_MAX_CENTS / 100)}
                  placeholder="10.00"
                  class="pl-7"
                  value={customUsd()}
                  onInput={(e) => setCustomUsd(e.currentTarget.value)}
                />
              </div>
              <span class="text-xs text-muted-foreground">
                Between {formatCentsAsUsd(TOPUP_AMOUNT_MIN_CENTS)} and{" "}
                {formatCentsAsUsd(TOPUP_AMOUNT_MAX_CENTS)}.
              </span>
            </label>
            <Show when={amountValidationError() && isCustomActive()}>
              <p class="text-xs text-destructive">{amountValidationError()}</p>
            </Show>
            <Show when={paymentError()}>
              <p class="text-sm text-destructive" role="alert">
                {paymentError()}
              </p>
            </Show>
          </div>
          <div class="flex gap-2">
            <Button
              type="button"
              variant="outline"
              class="flex-1"
              onClick={handleClose}
              disabled={settingUpPayAsYouGo()}
            >
              Cancel
            </Button>
            <Button
              type="button"
              class="flex-1"
              onClick={handleContinue}
              disabled={
                !!amountValidationError() ||
                redirecting() ||
                settingUpPayAsYouGo()
              }
            >
              <Show when={redirecting()} fallback={<>Continue</>}>
                Opening…
              </Show>
            </Button>
          </div>
        </Show>

        <Show when={stage() === "redirecting"}>
          <div class="flex flex-col gap-4 text-center">
            <ExternalLink class="mx-auto h-8 w-8 text-primary" />
            <p class="text-sm text-muted-foreground">
              Opening secure checkout for{" "}
              {formatCentsAsUsd(effectiveAmountCents() ?? 0)}.
            </p>
            <Show when={paymentError()}>
              <p class="text-sm text-destructive" role="alert">
                {paymentError()}
              </p>
            </Show>
          </div>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

export default TopUpModal
