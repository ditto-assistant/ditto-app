import { Brain, Keyboard, X } from "lucide-solid"
import { Component, createEffect, JSX, onCleanup } from "solid-js"
import { Portal } from "solid-js/web"
import { type MilestoneToastId } from "@/hooks/useOnboarding"
import { cn } from "@/lib/utils"

interface MilestoneToastProps {
  id: MilestoneToastId
  onDismiss: () => void
}

const TOAST_CONFIG: Record<
  MilestoneToastId,
  { icon: JSX.Element; title: string; body: string }
> = {
  memory: {
    icon: <Brain class="h-5 w-5" />,
    title: "Ditto is forming memories",
    body: "As you chat, Ditto builds a personal memory of you — no more repeating yourself.",
  },
  shortcuts: {
    icon: <Keyboard class="h-5 w-5" />,
    title: "You're a power user now",
    body: "Press ⌘+/ (or Ctrl+/) anytime to see all keyboard shortcuts.",
  },
}

/**
 * MilestoneToast — a small, auto-dismissing notification for onboarding milestones.
 *
 * Phase 2: shown after first message (memory formation)
 * Phase 4: shown after 5th message (keyboard shortcuts hint)
 *
 * Auto-dismisses after 6 seconds. Always manually dismissible.
 */
const MilestoneToast: Component<MilestoneToastProps> = (props) => {
  const config = TOAST_CONFIG[props.id]

  // Auto-dismiss after 6 seconds
  createEffect(() => {
    const timer = setTimeout(() => props.onDismiss(), 6000)
    onCleanup(() => clearTimeout(timer))
  })

  return (
    <Portal>
      <div
        class={cn(
          "fixed bottom-28 left-1/2 -translate-x-1/2 z-50",
          "w-full max-w-sm px-4",
          "motion-safe:animate-in motion-safe:slide-in-from-bottom-3 motion-safe:fade-in motion-safe:duration-300"
        )}
        role="status"
        aria-live="polite"
      >
        <div class="flex items-start gap-3 rounded-xl border border-border bg-card shadow-lg p-4">
          <div class="mt-0.5 shrink-0 text-primary">{config.icon}</div>
          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold text-foreground">{config.title}</p>
            <p class="text-xs text-muted-foreground mt-0.5">{config.body}</p>
          </div>
          <button
            type="button"
            class="shrink-0 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            onClick={props.onDismiss}
            aria-label="Dismiss tip"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
      </div>
    </Portal>
  )
}

export default MilestoneToast
