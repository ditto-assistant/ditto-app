import { AlertCircle, CircleDollarSign, ExternalLink } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  type CheckoutSessionSource,
  createCheckoutSession,
  createSubscriptionCheckoutSession,
  type DodoPlanCode,
} from "@/api/v5/billing"
import MonthlyCreditPlanPicker from "@/components/billing/MonthlyCreditPlanPicker"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { hasPayAsYouGoSetup } from "@/lib/billing-state"
import { formatCentsAsUsd } from "@/lib/money"
import { cn } from "@/lib/utils"

const PRESET_AMOUNTS_CENTS = [500, 1000, 2000, 5000, 10000] as const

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
 * User picks a fixed credit pack. The backend creates a hosted checkout
 * session and we redirect to its checkout URL.
 */
const TopUpModal: Component<TopUpModalProps> = (props) => {
  const userQuery = useUser()

  type Stage = "select-amount" | "redirecting"
  const [stage, setStage] = createSignal<Stage>("select-amount")
  const [selectedAmountCents, setSelectedAmountCents] = createSignal<number>(
    props.defaultAmountCents ?? PRESET_AMOUNTS_CENTS[0]
  )
  const [redirecting, setRedirecting] = createSignal(false)
  const [settingUpPayAsYouGo, setSettingUpPayAsYouGo] =
    createSignal<DodoPlanCode | null>(null)
  const [paymentError, setPaymentError] = createSignal<string | null>(null)

  const effectiveAmountCents = createMemo<number>(() => {
    return selectedAmountCents()
  })

  const amountValidationError = createMemo<string | null>(() => {
    const cents = effectiveAmountCents()
    if (!PRESET_AMOUNTS_CENTS.some((amount) => amount === cents)) {
      return "Choose a credit pack."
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

  const handlePayAsYouGoSetup = async (plan: DodoPlanCode) => {
    if (redirecting() || settingUpPayAsYouGo()) return
    track("billing", {
      action: "pay_as_you_go_setup_continue",
      entry: "topup_modal",
      plan,
    })
    setPaymentError(null)
    setSettingUpPayAsYouGo(plan)
    try {
      const session = await createSubscriptionCheckoutSession(plan)
      track("billing", {
        action: "pay_as_you_go_checkout_redirect",
        plan,
        provider: session.provider,
      })
      window.location.href = session.checkoutUrl
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Couldn't start pay as you go setup. Try again."
      setPaymentError(message)
      setSettingUpPayAsYouGo(null)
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
            </div>
            <div class="mt-3">
              <MonthlyCreditPlanPicker
                compact
                startingPlan={settingUpPayAsYouGo()}
                onSelectPlan={handlePayAsYouGoSetup}
                disabled={redirecting()}
                ariaLabel="Set up pay as you go"
              />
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
                    onClick={() => setSelectedAmountCents(cents)}
                    class={cn(
                      "rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      selectedAmountCents() === cents
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border hover:bg-muted"
                    )}
                    aria-pressed={selectedAmountCents() === cents}
                  >
                    {formatCentsAsUsd(cents)}
                  </button>
                )}
              </For>
            </div>
            <Show when={amountValidationError()}>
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
