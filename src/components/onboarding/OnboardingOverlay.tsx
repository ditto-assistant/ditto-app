import {
  Brain,
  CircleDollarSign,
  MessageSquare,
  Sparkles,
  WandSparkles,
} from "lucide-solid"
import { Component, createSignal, For, JSX, Show } from "solid-js"
import AddPaymentMethodDialog from "@/components/billing/AddPaymentMethodDialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { track } from "@/lib/analytics"
import { isNativePlatform } from "@/lib/platform"
import type { OnboardingDismissSource } from "@/hooks/useOnboarding"

interface FeatureCardProps {
  icon: JSX.Element
  title: string
}

const FeatureCard: Component<FeatureCardProps> = (props) => (
  <div class="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
    <div class="mt-0.5 shrink-0 text-primary">{props.icon}</div>
    <p class="text-sm font-medium text-foreground">{props.title}</p>
  </div>
)

const FEATURES: FeatureCardProps[] = [
  {
    icon: <MessageSquare class="h-5 w-5" />,
    title: "Text, voice, and images in one thread.",
  },
  {
    icon: <Brain class="h-5 w-5" />,
    title: "Ditto remembers what matters across conversations.",
  },
  {
    icon: <WandSparkles class="h-5 w-5" />,
    title: "Switch models freely: Gemini, GPT, Claude, and more.",
  },
]

interface OnboardingOverlayProps {
  onDismiss: (source: OnboardingDismissSource) => void
  /** User's current plan tier. Used for future tier-aware messaging. */
  planTier?: number
  /** Whether billing is already configured (suppresses the "Set up billing" CTA). */
  hasPaymentMethod?: boolean
}

/**
 * Onboarding overlay shown on first login after TOS clears.
 *
 * Shipped with the prepaid billing rollout. Centered modal; copy sticks to
 * the dollar-denominated credit model and avoids the word "tokens".
 */
const OnboardingOverlay: Component<OnboardingOverlayProps> = (props) => {
  const [showAddCard, setShowAddCard] = createSignal(false)

  const handleSetupBilling = () => {
    track("onboarding_cta", { context: "setup_billing" })
    // Open the in-app SetupIntent flow — captures a card without spending.
    setShowAddCard(true)
  }

  const handleStartChatting = () => {
    track("onboarding_cta", { context: "start_chatting" })
    props.onDismiss("get-started")
  }

  const showBillingCTA = () =>
    !isNativePlatform() && props.hasPaymentMethod !== true

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onDismiss("backdrop")
      }}
      modal
    >
      <DialogContent
        class="w-full max-w-md rounded-2xl p-6 flex flex-col gap-5 overflow-y-auto max-h-[90dvh]"
        hideCloseButton
      >
        {/* Header */}
        <div class="flex flex-col items-center text-center gap-3 pt-1">
          <div class="flex items-center justify-center h-14 w-14 rounded-full bg-primary/10">
            <Sparkles class="h-7 w-7 text-primary" />
          </div>
          <div>
            <DialogTitle class="text-xl font-bold text-foreground">
              Welcome to Ditto
            </DialogTitle>
            <p class="text-sm text-muted-foreground mt-1">
              Your AI assistant with memory.
            </p>
          </div>
        </div>

        {/* Feature highlights */}
        <div class="flex flex-col gap-2">
          <For each={FEATURES}>
            {(feature) => (
              <FeatureCard icon={feature.icon} title={feature.title} />
            )}
          </For>
        </div>

        {/* Pricing section */}
        <div
          class="rounded-lg border border-primary/30 bg-primary/5 p-3 flex flex-col gap-2"
          role="note"
          aria-label="How credits work"
        >
          <div class="flex items-center gap-2">
            <CircleDollarSign class="h-4 w-4 text-primary shrink-0" />
            <p class="text-sm font-semibold text-foreground">
              How credits work
            </p>
          </div>
          <p class="text-xs text-muted-foreground">
            Chats cost credits, denominated in dollars. You start with $2 free.
            Set up billing to unlock every model and get a $3 bonus on your
            first deposit.
          </p>
          <p class="text-xs text-muted-foreground">
            Auto top-up keeps your balance full in the background, so you never
            run out mid-conversation. Turn it off anytime if you prefer to pay
            manually.
          </p>
        </div>

        {/* CTAs */}
        <div class="flex flex-col gap-2">
          <Show when={showBillingCTA()}>
            <Button
              class="w-full"
              onClick={handleSetupBilling}
              aria-label="Set up billing"
            >
              Set up billing
            </Button>
          </Show>
          <Button
            class="w-full"
            variant={showBillingCTA() ? "outline" : "default"}
            onClick={handleStartChatting}
            aria-label="Start chatting"
          >
            Start chatting
          </Button>
        </div>
      </DialogContent>
      <Show when={showAddCard()}>
        <AddPaymentMethodDialog
          message="Save a card to unlock every model. We won't charge it until you top up."
          onClose={() => setShowAddCard(false)}
          onSuccess={() => {
            setShowAddCard(false)
            // Treat saving a card as completing onboarding.
            props.onDismiss("checkout")
          }}
        />
      </Show>
    </Dialog>
  )
}

export default OnboardingOverlay
