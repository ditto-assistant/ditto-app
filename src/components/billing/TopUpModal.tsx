import { AlertCircle, CircleDollarSign, ExternalLink } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import {
  type CheckoutSessionSource,
  createSubscriptionCheckoutSession,
} from "@/api/v5/billing"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"

interface TopUpModalProps {
  /** Called when the user closes the modal (success or cancel). */
  onClose: () => void
  /** Deprecated. Usage billing no longer accepts one-time top-up amounts. */
  defaultAmountCents?: number
  /** Metadata source for the checkout session. */
  source?: CheckoutSessionSource
}

/**
 * In-app billing setup flow.
 *
 * New Dodo billing is a single usage-based subscription. There are no
 * frontend-selected credit packs or monthly credit tiers.
 */
const TopUpModal: Component<TopUpModalProps> = (props) => {
  const userQuery = useUser()

  const [redirecting, setRedirecting] = createSignal(false)
  const [paymentError, setPaymentError] = createSignal<string | null>(null)

  const previousFailedAt = () => userQuery.data?.billing.paymentFailedAt
  const failedRecently = () => {
    const failedAt = previousFailedAt()
    if (!failedAt) return false
    const age = Date.now() - failedAt.getTime()
    return age >= 0 && age <= 7 * 24 * 60 * 60 * 1000
  }

  const handleClose = () => {
    if (redirecting()) return
    props.onClose()
  }

  const handleSetupBilling = async () => {
    if (redirecting()) return
    track("billing", {
      action: "usage_subscription_continue",
      source: props.source ?? "manual",
    })
    setPaymentError(null)
    setRedirecting(true)
    try {
      const session = await createSubscriptionCheckoutSession()
      track("billing", {
        action: "usage_subscription_checkout_redirect",
        provider: session.provider,
      })
      window.location.href = session.checkoutUrl
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Couldn't start checkout. Try again."
      setPaymentError(message)
      setRedirecting(false)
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
        hideCloseButton={redirecting()}
      >
        {/* Header */}
        <div class="flex flex-col items-center text-center gap-3 pt-1">
          <div class="flex items-center justify-center h-14 w-14 rounded-full bg-primary/10">
            <CircleDollarSign class="h-7 w-7 text-primary" />
          </div>
          <div>
            <DialogTitle class="text-xl font-bold text-foreground">
              Set up billing
            </DialogTitle>
            <p class="text-sm text-muted-foreground mt-1">
              Usage-based billing through secure Dodo checkout.
            </p>
          </div>
        </div>

        <Show when={failedRecently() && !redirecting()}>
          <div
            class="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
            role="status"
          >
            <AlertCircle class="h-4 w-4 mt-0.5 shrink-0 text-destructive" />
            <p class="text-xs text-foreground">
              Last payment failed. Start a new checkout to keep billing active.
            </p>
          </div>
        </Show>

        <Show
          when={!redirecting()}
          fallback={
            <div class="flex flex-col gap-4 text-center">
              <ExternalLink class="mx-auto h-8 w-8 text-primary" />
              <p class="text-sm text-muted-foreground">
                Opening secure checkout.
              </p>
              <Show when={paymentError()}>
                <p class="text-sm text-destructive" role="alert">
                  {paymentError()}
                </p>
              </Show>
            </div>
          }
        >
          <div class="rounded-xl border bg-muted/30 p-4">
            <div class="text-sm font-medium text-foreground">Pay as you go</div>
            <p class="mt-1 text-sm leading-6 text-muted-foreground">
              Connect a payment method once. Ditto bills for usage in each
              billing cycle instead of selling prepaid credit packs.
            </p>
            <Show when={paymentError()}>
              <p class="mt-3 text-sm text-destructive" role="alert">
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
              disabled={redirecting()}
            >
              Cancel
            </Button>
            <Button
              type="button"
              class="flex-1"
              onClick={handleSetupBilling}
              disabled={redirecting()}
            >
              <Show when={redirecting()} fallback={<>Continue</>}>
                Opening…
              </Show>
            </Button>
          </div>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

export default TopUpModal
