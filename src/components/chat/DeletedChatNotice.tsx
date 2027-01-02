import { Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import type { DeletedChat } from "@/lib/deletedChats"
import { removesListItem } from "@/lib/doubleClick"
import { toast } from "@/lib/toast"

const REASONS = {
  agent: msg("This agent was deleted, so it can't get messages."),
  chat: msg("This chat was deleted, so it can't get messages."),
  unknown: msg("This chat was deleted or moved, so it can't get messages."),
} as const

/**
 * Sits by the message box of a chat that was deleted somewhere else, to
 * hand back the text typed there but never sent (DITTO-5440).
 */
export function DeletedChatNotice(props: {
  reason: DeletedChat
  /** The unsent text. */
  text: string
  /** Drop the unsent message and leave the chat. */
  onDismiss: () => void
}) {
  const t = useT()
  const hasText = () => props.text.trim().length > 0
  const copy = async () => {
    if (await copyTextToClipboard(props.text))
      toast.success(t(msg("Copied to clipboard")))
    else toast.error(t(msg("Failed to copy")))
  }
  return (
    <div
      class="composer-deleted-chat mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-destructive/50 bg-destructive/5 px-3 py-2 text-sm"
      data-testid="composer-deleted-chat"
    >
      <p
        id="composer-deleted-chat-reason"
        role="alert"
        class="min-w-0 flex-1 basis-60"
      >
        {t(REASONS[props.reason])}
        <Show when={hasText()}>
          {" "}
          <T>Copy your unsent message before dismissing this.</T>
        </Show>
      </p>
      <div class="flex gap-2">
        <Show when={hasText()}>
          <Button
            type="button"
            size="sm"
            class="max-md:min-h-11"
            aria-describedby="composer-deleted-chat-reason"
            onClick={() => void copy()}
          >
            <T>Copy</T>
          </Button>
        </Show>
        <Button
          ref={removesListItem}
          type="button"
          size="sm"
          class="max-md:min-h-11"
          variant="secondary"
          aria-describedby="composer-deleted-chat-reason"
          onClick={() => props.onDismiss()}
        >
          <T>Dismiss</T>
        </Button>
      </div>
    </div>
  )
}
