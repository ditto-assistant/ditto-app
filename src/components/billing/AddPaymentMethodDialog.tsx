import { CheckCircle2, CreditCard } from "lucide-solid"
import { Component, createResource, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { createCustomerSession, createSetupIntent } from "@/api/v5/billing"
import StripePaymentElement, {
  type StripePaymentElementHandle,
} from "@/components/billing/StripePaymentElement"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { track } from "@/lib/analytics"

interface AddPaymentMethodDialogProps {
  onClose: () => void
  onSuccess: () => void
  /** Hint shown above the card form (e.g. "Required for auto-topup"). */
  message?: string
}

/**
 * Dialog that captures a new card via Stripe SetupIntent — no charge.
 *
 * Flow: createSetupIntent + createCustomerSession → mount PaymentElement →
 * `stripe.confirmSetup({ elements, redirect: "if_required" })`. On success
 * Stripe attaches the PaymentMethod to the customer; we then ping
 * `onSuccess()` so the parent can refresh its `payment-methods` query.
 */
const AddPaymentMethodDialog: Component<AddPaymentMethodDialogProps> = (
  props
) => {
  const [confirming, setConfirming] = createSignal(false)
  const [stripeHandle, setStripeHandle] =
    createSignal<StripePaymentElementHandle | null>(null)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [done, setDone] = createSignal(false)

  const [intentResource] = createResource(async () => {
    const [setupIntent, customerSession] = await Promise.all([
      createSetupIntent(),
      createCustomerSession(),
    ])
    return { setupIntent, customerSession }
  })

  const handleClose = () => {
    if (confirming()) return
    props.onClose()
  }

  const handleConfirm = async () => {
    const handle = stripeHandle()
    if (!handle) return
    const stripe = handle.stripe()
    const elements = handle.elements()
    if (!stripe || !elements) {
      setErrorMessage("Stripe isn't ready yet — try again.")
      return
    }
    setConfirming(true)
    setErrorMessage(null)
    try {
      const result = await stripe.confirmSetup({
        elements,
        redirect: "if_required",
        confirmParams: {
          return_url: `${window.location.origin}/?cardSaved=true`,
        },
      })
      if (result.error) {
        const msg =
          result.error.message ?? "We couldn't save that card. Try another."
        setErrorMessage(msg)
        track("billing", {
          action: "add_pm_failed",
          reason: result.error.type ?? "unknown",
        })
        return
      }
      const status = result.setupIntent?.status
      if (status === "succeeded" || status === "processing") {
        track("billing", { action: "add_pm_succeeded" })
        toast.success("Card saved.")
        setDone(true)
        // Let the success state flash briefly so the user sees confirmation.
        setTimeout(() => props.onSuccess(), 600)
      } else if (status === "requires_action") {
        toast.info("Card verification is pending.")
      } else {
        setErrorMessage(`Unexpected status: ${status ?? "unknown"}`)
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Something went wrong saving the card."
      )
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
        <div class="flex flex-col items-center text-center gap-3 pt-1">
          <div class="flex items-center justify-center h-12 w-12 rounded-full bg-primary/10">
            <CreditCard class="h-6 w-6 text-primary" />
          </div>
          <DialogTitle class="text-lg font-bold text-foreground">
            <Show when={done()} fallback="Add a card">
              Card saved
            </Show>
          </DialogTitle>
          <Show when={!done() && props.message}>
            <p class="text-sm text-muted-foreground">{props.message}</p>
          </Show>
        </div>

        <Show when={!done()}>
          <Show
            when={!intentResource.loading && intentResource()}
            fallback={
              <div class="flex flex-col gap-2">
                <p class="text-sm text-muted-foreground">
                  Setting up secure form…
                </p>
                <div class="h-32 rounded-md bg-muted/40 animate-skeleton-pulse" />
              </div>
            }
          >
            {(data) => (
              <StripePaymentElement
                clientSecret={data().setupIntent.clientSecret}
                customerSessionClientSecret={
                  data().customerSession.clientSecret
                }
                saveByDefault
                onReady={(h) => setStripeHandle(h)}
                onError={(msg) => setErrorMessage(msg)}
              />
            )}
          </Show>
          <Show when={intentResource.error}>
            <p class="text-sm text-destructive" role="alert">
              Couldn't load form:{" "}
              {intentResource.error instanceof Error
                ? intentResource.error.message
                : "Unknown error"}
            </p>
          </Show>
          <Show when={errorMessage()}>
            <p class="text-sm text-destructive" role="alert">
              {errorMessage()}
            </p>
          </Show>
          <div class="flex gap-2">
            <Button
              type="button"
              variant="outline"
              class="flex-1"
              onClick={handleClose}
              disabled={confirming()}
            >
              Cancel
            </Button>
            <Button
              type="button"
              class="flex-1"
              onClick={handleConfirm}
              disabled={
                confirming() ||
                !stripeHandle()?.ready() ||
                !stripeHandle()?.isComplete()
              }
            >
              <Show when={confirming()} fallback={<>Save card</>}>
                Saving…
              </Show>
            </Button>
          </div>
        </Show>

        <Show when={done()}>
          <div class="flex flex-col items-center gap-2 text-center">
            <CheckCircle2 class="h-10 w-10 text-emerald-500" />
            <p class="text-sm text-muted-foreground">
              Your card is on file. Auto-topup is now ready to use.
            </p>
          </div>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

export default AddPaymentMethodDialog
