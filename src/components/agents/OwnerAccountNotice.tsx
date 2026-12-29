import { type Component, createMemo, Show } from "solid-js"
import { getSharedAgentForThread } from "@/api/agentShares"
import { Info } from "@/components/shell/AppIcons"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { mainSurface } from "@/hooks/useHomeScreen"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useThreads } from "@/hooks/useThreads"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"

/** Says that a guest's messages can reach the owner's AI account. */
export const OwnerAccountNotice: Component<{ class?: string }> = (props) => (
  <p
    role="note"
    class={cn(
      "mx-auto flex max-w-prose items-start justify-center gap-1.5 text-xs leading-snug text-muted-foreground",
      props.class
    )}
    data-testid="owner-account-notice"
  >
    <Info class="mt-px size-3.5! shrink-0" aria-hidden="true" />
    <span class="min-w-0">
      <T>
        Your messages to this agent can be processed with the owner's AI
        account. Its privacy settings then apply.
      </T>
    </span>
  </p>
)

/**
 * The notice for the open chat. Only a guest has the agent in the shared
 * registry, so its owner never sees this.
 */
export const SharedAgentAccountNotice: Component<{ class?: string }> = (
  props
) => {
  const threads = useThreads()
  const graph = useActiveGraphState()
  const applies = createMemo(
    () =>
      mainSurface() === "chat" &&
      !pendingAgentThread() &&
      graph().ready &&
      graph().kgID === "" &&
      getSharedAgentForThread(threads.activeThreadId())?.ownerAccountAnswers ===
        true
  )
  return (
    <Show when={applies()}>
      <OwnerAccountNotice class={props.class} />
    </Show>
  )
}
