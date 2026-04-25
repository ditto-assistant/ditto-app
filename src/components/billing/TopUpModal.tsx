import { useQueryClient } from "@tanstack/solid-query"
import { AlertCircle, CheckCircle2, CircleDollarSign } from "lucide-solid"
import {
  Component,
  createMemo,
  createResource,
  createSignal,
  For,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  createCustomerSession,
  createPaymentIntent,
  TOPUP_AMOUNT_MAX_CENTS,
  TOPUP_AMOUNT_MIN_CENTS,
} from "@/api/v5/billing"
import StripePaymentElement, {
  type StripePaymentElementHandle,
} from "@/components/billing/StripePaymentElement"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { formatCentsAsUsd, parseUsdToCents } from "@/lib/stripeJs"
import { cn } from "@/lib/utils"

const PRESET_AMOUNTS_CENTS = [500, 1000, 2000, 5000] as const

interface TopUpModalProps {
  /** Called when the user closes the modal (success or cancel). */
  onClose: () => void
  /** Pre-selected top-up amount in cents. Defaults to $5. */
  defaultAmountCents?: number
}

/**
 * In-app top-up flow.
 *
 * 1. User picks a preset or types a custom amount ($1–$500).
 * 2. We create a PaymentIntent + CustomerSession in parallel.
 * 3. The PaymentElement renders inside a Dialog with the saved-PM picker.
 * 4. On Pay → `stripe.confirmPayment({ elements, redirect: "if_required" })`.
 * 5. On success, refresh user profile so the credit balance updates.
 */
const TopUpModal: Component<TopUpModalProps> = (props) => {
  const userQuery = useUser()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  type Stage = "select-amount" | "pay" | "success"
  const [stage, setStage] = createSignal<Stage>("select-amount")
  const [selectedAmountCents, setSelectedAmountCents] = createSignal<number>(
    props.defaultAmountCents ?? PRESET_AMOUNTS_CENTS[0]
  )
  const [customUsd, setCustomUsd] = createSignal("")
  const [confirming, setConfirming] = createSignal(false)
  const [stripeHandle, setStripeHandle] =
    createSignal<StripePaymentElementHandle | null>(null)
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

  // Resource is keyed on the amount the user committed to when they hit
  // "Continue". Using `fetcher` returning both clientSecrets in parallel.
  const [intentResource] = createResource(
    () => (stage() === "pay" ? effectiveAmountCents() : null),
    async (amountCents) => {
      if (!amountCents) return null
      const [paymentIntent, customerSession] = await Promise.all([
        createPaymentIntent(amountCents, "manual"),
        createCustomerSession(),
      ])
      return {
        paymentIntent,
        customerSession,
      }
    }
  )

  const previousFailedAt = () => userQuery.data?.billing.paymentFailedAt
  const failedRecently = createMemo(() => {
    const failedAt = previousFailedAt()
    if (!failedAt) return false
    const age = Date.now() - failedAt.getTime()
    return age >= 0 && age <= 7 * 24 * 60 * 60 * 1000
  })

  const handleClose = () => {
    if (confirming()) return
    props.onClose()
  }

  const handleContinue = () => {
    const err = amountValidationError()
    if (err) {
      toast.error(err)
      return
    }
    track("billing", {
      action: "topup_continue",
      amount_cents: String(effectiveAmountCents() ?? 0),
    })
    setPaymentError(null)
    setStage("pay")
  }

  const handlePay = async () => {
    const handle = stripeHandle()
    if (!handle) return
    const stripe = handle.stripe()
    const elements = handle.elements()
    if (!stripe || !elements) {
      setPaymentError(
        "Stripe isn't ready yet — give it a second and try again."
      )
      return
    }
    setConfirming(true)
    setPaymentError(null)
    try {
      const result = await stripe.confirmPayment({
        elements,
        redirect: "if_required",
        confirmParams: {
          return_url: `${window.location.origin}/?topupSuccess=true`,
        },
      })

      if (result.error) {
        // confirmPayment surfaces validation + auth errors here; redirect-style
        // failures redirect the page so we never reach this code.
        const message =
          result.error.message ?? "Payment failed. Try a different card."
        setPaymentError(message)
        track("billing", {
          action: "topup_failed",
          reason: result.error.type ?? "unknown",
        })
        return
      }

      const intent = result.paymentIntent
      const status = intent?.status
      if (status === "succeeded" || status === "processing") {
        track("billing", {
          action: "topup_succeeded",
          amount_cents: String(intent?.amount ?? effectiveAmountCents() ?? 0),
        })
        toast.success("Credits added. Ready to chat.")
        // Refresh profile so the new balance shows everywhere immediately.
        const uid = authUser()?.uid
        if (uid) {
          await queryClient.invalidateQueries({ queryKey: ["user", uid] })
        }
        setStage("success")
      } else if (status === "requires_action") {
        // 3DS / SCA — Stripe.js handled the prompt; treat as in-progress.
        toast.info("Payment is pending verification.")
      } else {
        setPaymentError(`Unexpected payment status: ${status ?? "unknown"}`)
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Payment failed unexpectedly."
      setPaymentError(message)
    } finally {
      setConfirming(false)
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
        hideCloseButton={confirming()}
      >
        {/* Header */}
        <div class="flex flex-col items-center text-center gap-3 pt-1">
          <div class="flex items-center justify-center h-14 w-14 rounded-full bg-primary/10">
            <CircleDollarSign class="h-7 w-7 text-primary" />
          </div>
          <div>
            <DialogTitle class="text-xl font-bold text-foreground">
              <Show when={stage() === "success"} fallback="Add credits">
                Credits added
              </Show>
            </DialogTitle>
            <Show when={stage() !== "success"}>
              <p class="text-sm text-muted-foreground mt-1">
                Pay-as-you-go credits, denominated in dollars.
              </p>
            </Show>
          </div>
        </div>

        <Show when={failedRecently() && stage() === "select-amount"}>
          <div
            class="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
            role="status"
          >
            <AlertCircle class="h-4 w-4 mt-0.5 shrink-0 text-destructive" />
            <p class="text-xs text-foreground">
              Last payment failed — try a different card or check that your
              billing details are correct.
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
          </div>
          <div class="flex gap-2">
            <Button
              type="button"
              variant="outline"
              class="flex-1"
              onClick={handleClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              class="flex-1"
              onClick={handleContinue}
              disabled={!!amountValidationError()}
            >
              Continue
            </Button>
          </div>
        </Show>

        {/* Stage 2: pay */}
        <Show when={stage() === "pay"}>
          <div class="flex flex-col gap-4">
            <div class="rounded-lg border bg-muted/30 p-3 flex items-center justify-between">
              <span class="text-sm text-muted-foreground">Top up</span>
              <span class="text-lg font-semibold font-mono">
                {formatCentsAsUsd(effectiveAmountCents() ?? 0)}
              </span>
            </div>
            <Show
              when={!intentResource.loading && intentResource()}
              fallback={
                <div class="flex flex-col gap-2">
                  <p class="text-sm text-muted-foreground">
                    Setting up secure payment…
                  </p>
                  <div class="h-32 rounded-md bg-muted/40 animate-skeleton-pulse" />
                </div>
              }
            >
              {(data) => (
                <StripePaymentElement
                  clientSecret={data().paymentIntent.clientSecret}
                  customerSessionClientSecret={
                    data().customerSession.clientSecret
                  }
                  saveByDefault
                  onReady={(h) => setStripeHandle(h)}
                  onError={(msg) => setPaymentError(msg)}
                />
              )}
            </Show>
            <Show when={intentResource.error}>
              <p class="text-sm text-destructive" role="alert">
                Couldn't load payment form:{" "}
                {intentResource.error instanceof Error
                  ? intentResource.error.message
                  : "Unknown error"}
              </p>
            </Show>
            <Show when={paymentError()}>
              <p class="text-sm text-destructive" role="alert">
                {paymentError()}
              </p>
            </Show>
            <div class="flex gap-2">
              <Button
                type="button"
                variant="outline"
                class="flex-1"
                onClick={() => setStage("select-amount")}
                disabled={confirming()}
              >
                Back
              </Button>
              <Button
                type="button"
                class="flex-1"
                onClick={handlePay}
                disabled={
                  confirming() ||
                  !stripeHandle()?.ready() ||
                  !stripeHandle()?.isComplete()
                }
              >
                <Show when={confirming()} fallback={<>Pay</>}>
                  Processing…
                </Show>
              </Button>
            </div>
          </div>
        </Show>

        {/* Stage 3: success */}
        <Show when={stage() === "success"}>
          <div class="flex flex-col items-center text-center gap-3">
            <CheckCircle2 class="h-10 w-10 text-emerald-500" />
            <p class="text-sm text-muted-foreground">
              Your balance is up to date. You can keep chatting.
            </p>
          </div>
          <Button class="w-full" onClick={handleClose}>
            Done
          </Button>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

export default TopUpModal
