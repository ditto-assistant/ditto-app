import { AlertTriangle, X } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { track } from "@/lib/analytics"
import { isNativePlatform } from "@/lib/platform"
import { openStripePortal } from "@/lib/stripeActions"

const DAYS_30_MS = 30 * 24 * 60 * 60 * 1000
const DISMISS_STORAGE_KEY = "ditto-dismissed-payment-failure"

function readDismissedAt(): string | null {
  try {
    return localStorage.getItem(DISMISS_STORAGE_KEY)
  } catch {
    return null
  }
}

function writeDismissedAt(iso: string) {
  try {
    localStorage.setItem(DISMISS_STORAGE_KEY, iso)
  } catch {
    // Non-fatal; localStorage may be unavailable.
  }
}

interface PaymentFailureBannerProps {
  /** Timestamp of the latest failed payment, or null when everything is fine. */
  paymentFailedAt: Date | null
  stripeCustomerID?: string
}

/**
 * Banner shown at the top of the app when the user's last payment failed.
 *
 * Local dismissal is keyed on the timestamp, so a fresh failure re-opens the
 * banner even if the user previously dismissed an older failure.
 */
const PaymentFailureBanner: Component<PaymentFailureBannerProps> = (props) => {
  const [dismissedAt, setDismissedAt] = createSignal(readDismissedAt())

  const isRecent = createMemo(() => {
    const failedAt = props.paymentFailedAt
    if (!failedAt) return false
    const age = Date.now() - failedAt.getTime()
    return age >= 0 && age <= DAYS_30_MS
  })

  const shouldShow = createMemo(() => {
    if (!isRecent()) return false
    const failedAt = props.paymentFailedAt
    if (!failedAt) return false
    const dismissed = dismissedAt()
    if (!dismissed) return true
    // Reopen on a newer failure.
    return failedAt.toISOString() !== dismissed
  })

  const dismiss = () => {
    const failedAt = props.paymentFailedAt
    if (!failedAt) return
    const iso = failedAt.toISOString()
    writeDismissedAt(iso)
    setDismissedAt(iso)
    track("billing", { action: "dismiss", context: "payment_failed_banner" })
  }

  return (
    <Show when={shouldShow()}>
      <div
        role="alert"
        class="w-full bg-destructive/10 border-b border-destructive/30 px-4 py-2.5 flex items-center gap-3"
      >
        <AlertTriangle class="h-4 w-4 shrink-0 text-destructive" />
        <div class="flex-1 min-w-0 text-sm text-foreground">
          Last payment didn't go through. Update your card to keep auto top-up
          running.
        </div>
        <Show when={!isNativePlatform()}>
          <Button
            type="button"
            size="sm"
            variant="default"
            onClick={async () => {
              track("billing", {
                action: "update_card",
                context: "payment_failed_banner",
              })
              await openStripePortal({
                stripeCustomerID: props.stripeCustomerID,
              })
            }}
          >
            Update card
          </Button>
        </Show>
        <button
          type="button"
          onClick={dismiss}
          class="rounded-md p-1 hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive"
          aria-label="Dismiss payment failure notice"
        >
          <X class="h-4 w-4 text-muted-foreground" />
        </button>
      </div>
    </Show>
  )
}

export default PaymentFailureBanner
