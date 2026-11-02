import { Check } from "@/components/shell/AppIcons"
import { Component, createSignal, flush, For, Show } from "solid-js"
import {
  helperText,
  itemTitle,
  SecondaryAction,
  sectionHeading,
} from "@/components/workflows/WorkflowActions"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"
import type { NextStep } from "./runPresentation"

/**
 * Sends a suggestion's request to Ditto. Inside a chat (the run card) it is
 * sent as the user's next message, so the follow-up happens right there and
 * goes through the usual cards and approvals. Elsewhere (the run page, or a
 * chat whose composer holds a draft) it opens chat with the request filled in
 * for the user to send.
 */
export function useAskDitto(opts: { inChat: boolean }) {
  const compose = useOptionalComposeContext()
  return (prompt: string) => {
    if (!compose) return
    const idle = !compose.message().trim() && !compose.isWaitingForResponse()
    if (opts.inChat && idle) {
      compose.setMessage(prompt)
      // Submission reads the composer immediately; publish the deferred write first.
      flush()
      void compose.handleSubmit()
      return
    }
    if (!opts.inChat) requestMainAgent()
    compose.setMessage(prompt)
    compose.focusMainInput()
  }
}

/**
 * A run's suggested next steps: what to do, one plain reason why, and a
 * button that asks Ditto to do it.
 */
export const NextStepsList: Component<{
  steps: NextStep[]
  inChat: boolean
}> = (props) => {
  const ask = useAskDitto({ inChat: props.inChat })
  const [sent, setSent] = createSignal<ReadonlySet<string>>(new Set())
  const doIt = (s: NextStep) => {
    ask(s.prompt)
    setSent((prev) => new Set(prev).add(s.title))
  }
  return (
    <Show when={props.steps.length > 0}>
      <section aria-label="Suggested next steps" class="mt-3">
        <h4 class={cn(sectionHeading, "mb-3")}>
          <T>Suggested next steps</T>
        </h4>
        <ul class="flex flex-col gap-3">
          <For each={props.steps}>
            {(s) => (
              <li class="flex items-start justify-between gap-3 rounded-lg border border-border p-3">
                <div class="min-w-0">
                  <p class={itemTitle}>{s.title}</p>
                  <Show when={s.reason}>
                    <p class={cn("mt-1", helperText)}>{s.reason}</p>
                  </Show>
                </div>
                <Show
                  when={!sent().has(s.title)}
                  fallback={
                    <span
                      class={cn("flex shrink-0 items-center gap-1", helperText)}
                    >
                      <Check size={12} />
                      <T>Asked</T>
                    </span>
                  }
                >
                  <SecondaryAction class="shrink-0" onClick={() => doIt(s)}>
                    <T>Do it</T>
                  </SecondaryAction>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}
