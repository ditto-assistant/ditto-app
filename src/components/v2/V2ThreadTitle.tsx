import { Show } from "solid-js"
import { msg, useT } from "@/i18n"
import {
  isThreadTitlePending,
  threadTitleFallback,
} from "@/hooks/useThreadTitlePending"
import { threadTitleDisplay } from "@/lib/threadTitleDisplay"

/**
 * A thread row's name, with a loading shimmer in place of the writer default.
 *
 * A thread created for a first message is stored as "New Thread" until a model
 * names it. Rendering that string tells the user the chat is CALLED "New
 * Thread"; a shimmer says the name is on its way, which is what is actually
 * happening. See `threadTitleDisplay` for the resolution order.
 *
 * `streaming` is part of the pending condition, not just the in-flight title
 * request: a thread whose first reply is still streaming has a post-turn title
 * job coming for it even when this device did not start the titling (another
 * tab did, or the row predates the interactive titler).
 */
export function V2ThreadTitle(props: {
  /** Thread id; `null` for an agent's main row, which is never a placeholder. */
  threadId: string | null
  title: string
  /** A reply is in flight on this thread, so a title job will follow. */
  streaming?: boolean
  /** Overrides the default "Untitled chat" label. */
  untitledLabel?: string
}) {
  const t = useT()
  const display = () =>
    threadTitleDisplay(props.title, {
      generating: isThreadTitlePending(props.threadId) || !!props.streaming,
      fallbackTitle: threadTitleFallback(props.threadId),
      untitledLabel: props.untitledLabel ?? t(msg("Untitled chat")),
    })
  return (
    <Show
      when={display().kind === "pending"}
      fallback={
        <strong>{(display() as { kind: "title"; text: string }).text}</strong>
      }
    >
      <strong
        class="v2-thread-title-pending"
        role="status"
        aria-label={t(msg("Naming this chat…"))}
      >
        <span class="v2-thread-title-pending__bar" aria-hidden="true" />
      </strong>
    </Show>
  )
}
