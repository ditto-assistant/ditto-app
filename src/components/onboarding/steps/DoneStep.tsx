import { Check, Coins, Minus } from "lucide-solid"
import { For, Show } from "solid-js"
import type { OnboardingCredits } from "@/api/onboardingProfile"
import StepFrame from "@/components/onboarding/StepFrame"
import { formatTokens } from "@/components/onboarding/onboardingModel"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

export type DoneSummaryItem = {
  id: string
  done: boolean
  label: string
}

/**
 * The close. It tells the truth about what happened — an account that skipped
 * everything is not "all set" — and hands off to the one thing that matters
 * next: chatting, or opening the template agent this person came here for.
 */
export default function DoneStep(props: {
  eyebrow: JSX.Element
  items: DoneSummaryItem[]
  credits: OnboardingCredits | null | undefined
  template?: { agentName: string; opening: boolean; open: () => void }
  finishing: boolean
  onFinish: () => void
  onBack?: () => void
}) {
  const t = useT()
  const doneCount = () => props.items.filter((item) => item.done).length
  const allDone = () => doneCount() === props.items.length

  const title = () => {
    if (props.template) {
      return t(msg("{{name}} is ready"), { name: props.template.agentName })
    }
    if (allDone()) return t(msg("You're all set"))
    if (doneCount() > 1) return t(msg("Good start"))
    return t(msg("Ready when you are"))
  }

  const balance = () =>
    props.credits ? props.credits.signupGrant + props.credits.earned : 0

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={title()}
      lede={
        props.template ? (
          <T>
            Open it and tell it which document to start with. The first prompt
            is waiting in the composer — nothing runs until you send it.
          </T>
        ) : allDone() ? (
          <T>Everything is in place. Ask Ditto anything.</T>
        ) : (
          <T>
            You can pick up anything you skipped from Settings, or from the
            "Finish setting up" button on an empty chat.
          </T>
        )
      }
      primary={
        props.template
          ? {
              label: t(msg("Open {{name}}"), {
                name: props.template.agentName,
              }),
              onClick: props.template.open,
              busy: props.template.opening || props.finishing,
              testId: "onboarding-open-agent",
            }
          : {
              label: <T>Start chatting</T>,
              onClick: props.onFinish,
              busy: props.finishing,
              testId: "onboarding-finish",
            }
      }
      secondary={
        props.template
          ? {
              label: <T>Go to Ditto</T>,
              onClick: props.onFinish,
              variant: "ghost",
            }
          : undefined
      }
    >
      <ul class="divide-y divide-border rounded-2xl border border-border">
        <For each={props.items}>
          {(item) => (
            <li class="flex items-center gap-3 px-4 py-3.5">
              <span
                class={cn(
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
                  item.done
                    ? "bg-foreground text-background"
                    : "border border-border text-muted-foreground"
                )}
                aria-hidden="true"
              >
                <Show when={item.done} fallback={<Minus class="h-3 w-3" />}>
                  <Check class="h-3.5 w-3.5" />
                </Show>
              </span>
              <span
                class={cn("text-sm", !item.done && "text-muted-foreground")}
              >
                {item.label}
              </span>
              <span class="sr-only">
                {item.done ? t(msg("done")) : t(msg("not yet"))}
              </span>
            </li>
          )}
        </For>
      </ul>

      <Show when={balance() > 0}>
        <p class="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Coins class="h-4 w-4" aria-hidden="true" />
          {t(msg("{{amount}} free credits are in your balance."), {
            amount: formatTokens(balance()),
          })}
        </p>
      </Show>
    </StepFrame>
  )
}
