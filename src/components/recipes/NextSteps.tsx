import { ArrowRight, Check } from "@/components/v2/V2AppIcons"
import { Component, createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { T } from "@/i18n"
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
        <h4 class="mb-1.5 text-sm font-medium">
          <T>Suggested next steps</T>
        </h4>
        <ul class="flex flex-col gap-2">
          <For each={props.steps}>
            {(s) => (
              <li class="flex items-start justify-between gap-3 rounded-md border border-border p-2.5">
                <div class="min-w-0">
                  <p class="text-sm font-medium">{s.title}</p>
                  <Show when={s.reason}>
                    <p class="mt-0.5 text-xs text-muted-foreground">
                      {s.reason}
                    </p>
                  </Show>
                </div>
                <Show
                  when={!sent().has(s.title)}
                  fallback={
                    <span class="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                      <Check size={12} />
                      <T>Asked</T>
                    </span>
                  }
                >
                  <Button
                    size="sm"
                    variant="outline"
                    class="shrink-0"
                    onClick={() => doIt(s)}
                  >
                    <T>Do it</T> <ArrowRight size={14} />
                  </Button>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}
