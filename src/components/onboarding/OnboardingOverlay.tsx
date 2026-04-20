import {
  Brain,
  CircleDollarSign,
  MessageSquare,
  Settings,
  Sparkles,
  WandSparkles,
} from "lucide-solid"
import { Component, For, JSX, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { track } from "@/lib/analytics"

interface FeatureCardProps {
  icon: JSX.Element
  title: string
  description: string
}

const FeatureCard: Component<FeatureCardProps> = (props) => (
  <div class="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
    <div class="mt-0.5 shrink-0 text-primary">{props.icon}</div>
    <div>
      <p class="text-sm font-medium text-foreground">{props.title}</p>
      <p class="text-xs text-muted-foreground mt-0.5">{props.description}</p>
    </div>
  </div>
)

const FEATURES: FeatureCardProps[] = [
  {
    icon: <MessageSquare class="h-5 w-5" />,
    title: "Send text, voice, images, or documents",
    description:
      "Use the input bar at the bottom to chat, attach files, or record your voice.",
  },
  {
    icon: <Brain class="h-5 w-5" />,
    title: "Ditto remembers what matters",
    description:
      "As you chat, Ditto builds a memory of you — no more repeating yourself.",
  },
  {
    icon: <WandSparkles class="h-5 w-5" />,
    title: "Choose your AI model",
    description:
      "Tap the model switcher to pick from Gemini, GPT, Kimi, and more.",
  },
  {
    icon: <Settings class="h-5 w-5" />,
    title: "Customize your experience",
    description:
      "Open Settings to manage your profile, subscription, and preferences.",
  },
]

interface OnboardingOverlayProps {
  onDismiss: (source: "x-button" | "get-started" | "backdrop") => void
  /** User's current plan tier — used to conditionally show the free-credit callout. */
  planTier?: number
}

/**
 * OnboardingOverlay — shown on first login (or on rollout via the
 * onboarding_dismissed backend flag) to orient users.
 *
 * Covers Phase 1 of the onboarding flow (issue #716):
 * highlights SendMessage, memory, model switcher, and settings.
 *
 * - Uses the app's Dialog primitive for proper focus trap and ESC handling
 * - Credit callout only shown for free-tier users (planTier === 0)
 * - Mobile-friendly (full-screen on small screens, centered card on desktop)
 */
const OnboardingOverlay: Component<OnboardingOverlayProps> = (props) => {
  const handleGetStarted = () => {
    track("onboarding_get_started")
    props.onDismiss("get-started")
  }

  const isFreeTier = () => props.planTier === undefined || props.planTier === 0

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
              Here's what Ditto can do
            </DialogTitle>
            <p class="text-sm text-muted-foreground mt-1">
              Your personal AI — I remember what matters to you and get smarter
              over time.
            </p>
          </div>
        </div>

        {/* Feature highlights */}
        <div class="flex flex-col gap-2">
          <For each={FEATURES}>
            {(feature) => (
              <FeatureCard
                icon={feature.icon}
                title={feature.title}
                description={feature.description}
              />
            )}
          </For>
        </div>

        {/* Free trial credit callout — only for free-tier users */}
        <Show when={isFreeTier()}>
          <div
            class="rounded-lg border border-primary/30 bg-primary/5 p-3 flex flex-col gap-1.5"
            role="note"
            aria-label="Free trial information"
          >
            <div class="flex items-center gap-2">
              <CircleDollarSign class="h-4 w-4 text-primary shrink-0" />
              <p class="text-sm font-semibold text-foreground">
                $5 free credits included — no card needed
              </p>
            </div>
            <p class="text-xs text-muted-foreground pl-6">
              Credits are dollars of AI usage — no confusing token counts. Your
              $5 trial is yours to explore. Subscribe for fresh monthly credits:
              Flex ($5/mo), Plus ($10/mo), or Pro ($20/mo). Ditto will suggest
              the right plan as you go.
            </p>
          </div>
        </Show>

        {/* CTA */}
        <Button
          class="w-full"
          onClick={handleGetStarted}
          aria-label="Get started with Ditto"
        >
          {isFreeTier() ? "Get Started — Claim Your $5 Credits" : "Got it"}
        </Button>
      </DialogContent>
    </Dialog>
  )
}

export default OnboardingOverlay
