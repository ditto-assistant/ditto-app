import { AlertTriangle, X } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { createSubscriptionCheckoutSession } from "@/api/v5/billing"
import { Button } from "@/components/ui/button"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { isNativePlatform } from "@/lib/platform"

const DAYS_7_MS = 7 * 24 * 60 * 60 * 1000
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
  /** User's billing mode — controls whether we open the in-app PM list or the legacy portal. */
  billingMode?:
    | "free"
    | "prepaid_manual"
    | "prepaid_auto"
    | "legacy_subscription"
  billingProvider?: "none" | "dodo" | "stripe"
}

/**
 * Banner shown at the top of the app when the user's last payment failed.
 *
 * Local dismissal is keyed on the timestamp, so a fresh failure re-opens the
 * banner even if the user previously dismissed an older failure.
 */
const PaymentFailureBanner: Component<PaymentFailureBannerProps> = (props) => {
  const [dismissedAt, setDismissedAt] = createSignal(readDismissedAt())
  const [settingUpPayAsYouGo, setSettingUpPayAsYouGo] = createSignal(false)
  const { createOpenHandler } = useModal()
  const openSettingsBilling = createOpenHandler(ModalId.settings, "general")
  const openTopUpModal = createOpenHandler(ModalId.tokenCheckout)

  const isRecent = createMemo(() => {
    const failedAt = props.paymentFailedAt
    if (!failedAt) return false
    const age = Date.now() - failedAt.getTime()
    return age >= 0 && age <= DAYS_7_MS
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

  const setupPayAsYouGo = async () => {
    track("billing", {
      action: "update_card",
      context: "payment_failed_banner",
    })
    if (
      props.billingMode === "legacy_subscription" ||
      props.billingProvider === "stripe"
    ) {
      openSettingsBilling()
      return
    }
    setSettingUpPayAsYouGo(true)
    try {
      const session = await createSubscriptionCheckoutSession("flex")
      window.location.href = session.checkoutUrl
    } catch {
      setSettingUpPayAsYouGo(false)
      openSettingsBilling()
    }
  }

  return (
    <Show when={shouldShow()}>
      <div
        role="alert"
        class="w-full bg-destructive/10 border-b border-destructive/30 px-4 py-2.5 flex items-center gap-3"
      >
        <AlertTriangle class="h-4 w-4 shrink-0 text-destructive" />
        <div class="flex-1 min-w-0 text-sm text-foreground">
          Payment failed. Choose a different card or buy credits one time.
        </div>
        <Show when={!isNativePlatform()}>
          <div class="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={settingUpPayAsYouGo()}
              onClick={setupPayAsYouGo}
            >
              Set up pay as you go with a different card
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                track("billing", {
                  action: "buy_credits",
                  context: "payment_failed_banner",
                })
                openTopUpModal()
              }}
            >
              Buy credits one time
            </Button>
          </div>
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
