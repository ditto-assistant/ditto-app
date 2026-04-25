import type {
  Stripe,
  StripeElements,
  StripePaymentElement,
} from "@stripe/stripe-js"
import {
  Component,
  createEffect,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import { useTheme } from "@/components/theme-provider"
import { Skeleton } from "@/components/ui/skeleton"
import { getStripe } from "@/lib/stripeJs"

export interface StripePaymentElementHandle {
  /** The underlying Stripe instance (resolved after mount). */
  stripe: () => Stripe | null
  /** The Elements group attached to this clientSecret. */
  elements: () => StripeElements | null
  /** True once the PaymentElement DOM has rendered. */
  ready: () => boolean
  /** Latest "completion" state from the PaymentElement. */
  isComplete: () => boolean
}

interface StripePaymentElementProps {
  /** PaymentIntent or SetupIntent client secret. */
  clientSecret: string
  /**
   * Customer session client secret — required for the PaymentElement to show
   * the saved-payment-method picker. Optional for SetupIntent flows where
   * we're capturing a brand-new card.
   */
  customerSessionClientSecret?: string
  /**
   * Whether the PaymentElement should default to "save for future use".
   * Auto-topup needs the saved card, so we set this true everywhere except
   * the explicit "remove a card" flow.
   */
  saveByDefault?: boolean
  /** Called once mount completes so the parent can fire confirmation. */
  onReady?: (handle: StripePaymentElementHandle) => void
  /** Called when the PaymentElement reports an error (validation, etc.). */
  onError?: (message: string) => void
}

/**
 * SolidJS imperative wrapper around Stripe's PaymentElement.
 *
 * The codebase is SolidJS (not React), so we don't use @stripe/react-stripe-js.
 * Instead, we mount the element manually with `loadStripe → elements → create`
 * and clean up on unmount.
 *
 * Theme syncs to `effectiveTheme()` so the element matches light/dark mode.
 */
const StripePaymentElement: Component<StripePaymentElementProps> = (props) => {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let mountRef: HTMLDivElement | undefined
  const [stripe, setStripe] = createSignal<Stripe | null>(null)
  const [elements, setElements] = createSignal<StripeElements | null>(null)
  const [paymentEl, setPaymentEl] = createSignal<StripePaymentElement | null>(
    null
  )
  const [ready, setReady] = createSignal(false)
  const [isComplete, setIsComplete] = createSignal(false)
  const [loadError, setLoadError] = createSignal<string | null>(null)
  const { effectiveTheme } = useTheme()

  // Keep a stable handle so consumers can confirm at any time.
  const handle: StripePaymentElementHandle = {
    stripe: () => stripe(),
    elements: () => elements(),
    ready,
    isComplete,
  }

  // Mount once when clientSecret + Stripe.js + DOM ref are all ready.
  createEffect(() => {
    const secret = props.clientSecret
    if (!secret || !mountRef) return

    let cancelled = false
    let createdPaymentEl: StripePaymentElement | null = null

    void (async () => {
      try {
        const s = await getStripe()
        if (cancelled || !s) return
        setStripe(s)

        const e = s.elements({
          clientSecret: secret,
          customerSessionClientSecret: props.customerSessionClientSecret,
          appearance: {
            theme: effectiveTheme() === "dark" ? "night" : "stripe",
            variables: {
              fontFamily:
                'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
              borderRadius: "8px",
            },
          },
        })
        if (cancelled) return
        setElements(e)

        const pe = e.create("payment", {
          layout: { type: "tabs", defaultCollapsed: false },
          paymentMethodOrder: ["card"],
          terms: { card: "auto" },
          ...(props.saveByDefault !== false
            ? {
                defaultValues: {
                  billingDetails: { address: { country: "US" } },
                },
              }
            : {}),
        })
        if (cancelled) {
          pe.destroy()
          return
        }
        createdPaymentEl = pe
        setPaymentEl(pe)

        pe.on("ready", () => {
          if (cancelled) return
          setReady(true)
          props.onReady?.(handle)
        })
        pe.on("change", (event) => {
          if (cancelled) return
          setIsComplete(event.complete)
        })
        pe.on("loaderror", (event) => {
          if (cancelled) return
          const message =
            event.error?.message ?? "Failed to load Stripe payment form."
          setLoadError(message)
          props.onError?.(message)
        })

        if (mountRef) pe.mount(mountRef)
      } catch (err) {
        if (cancelled) return
        const message =
          err instanceof Error ? err.message : "Failed to initialize Stripe."
        setLoadError(message)
        props.onError?.(message)
      }
    })()

    onCleanup(() => {
      cancelled = true
      try {
        createdPaymentEl?.unmount()
        createdPaymentEl?.destroy()
      } catch {
        // Stripe throws if unmount races with mount; non-fatal.
      }
      setPaymentEl(null)
      setElements(null)
      setReady(false)
      setIsComplete(false)
    })
  })

  // Sync the appearance to theme changes so the element flips with the app.
  createEffect(() => {
    const e = elements()
    if (!e) return
    const theme = effectiveTheme()
    try {
      // `update` accepts an appearance object; only relevant variables change.
      e.update({
        appearance: {
          theme: theme === "dark" ? "night" : "stripe",
        },
      })
    } catch {
      // Older Stripe.js versions may not accept this update — non-fatal.
    }
  })

  // Ensure paymentEl reference is consumed so SolidJS keeps it reactive
  // and lints don't strip it.
  void paymentEl

  return (
    <div class="flex flex-col gap-2">
      <div ref={mountRef} class="min-h-[260px]" />
      <Show when={!ready() && !loadError()}>
        <Skeleton class="h-32 w-full" />
      </Show>
      <Show when={loadError()}>
        <p class="text-sm text-destructive" role="alert">
          {loadError()}
        </p>
      </Show>
    </div>
  )
}

export default StripePaymentElement
