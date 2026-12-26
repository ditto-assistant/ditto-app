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
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { cn } from "@/lib/utils"
import type { NextStep } from "./runPresentation"

/**
 * Only send from an idle chat. Preserve existing drafts and return true
 * only when the composer accepts the request.
 */
export function useAskDitto(opts: { inChat: boolean }) {
  const compose = useOptionalComposeContext()
  const fillIfEmpty = (prompt: string) => {
    if (!compose) return false
    // Read the destination draft after navigation and any deferred edits.
    flush()
    if (
      compose.message().trim() ||
      compose.editingMessage() ||
      compose.replyingTo() ||
      compose.images().length ||
      compose.documents().length ||
      compose.audios().length ||
      compose.isValidatingDocuments()
    ) {
      compose.focusMainInput()
      return false
    }
    compose.setMessage(prompt)
    return true
  }
  return async (prompt: string) => {
    if (!compose) return false
    if (!opts.inChat) {
      // Leave approval can be asynchronous. Keep navigation and prefill
      // together so cancellation or a newer destination drops both.
      runAfterSurfaceLeave(() => {
        requestMainAgent()
        if (fillIfEmpty(prompt)) compose.focusMainInput()
      })
      return false
    }
    if (!fillIfEmpty(prompt)) return false
    if (compose.isWaitingForResponse()) {
      compose.focusMainInput()
      return false
    }
    // Submission reads the composer immediately.
    flush()
    const { status } = await compose.handleSubmit()
    return status === "started" || status === "queued" || status === "completed"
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
  const [submitting, setSubmitting] = createSignal(false)
  const doIt = async (s: NextStep) => {
    if (submitting()) return
    setSubmitting(true)
    try {
      if (await ask(s.prompt)) setSent((prev) => new Set(prev).add(s.title))
    } finally {
      setSubmitting(false)
    }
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
                  <SecondaryAction
                    class="shrink-0"
                    disabled={submitting()}
                    onClick={() => void doIt(s)}
                  >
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
