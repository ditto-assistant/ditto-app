import { Show } from "solid-js"

import { Bot } from "@/components/shell/AppIcons"
import { T } from "@/i18n"
import type { MessageContext } from "@/types/messageContext"

/** Visible provenance shared by normal turns and their recovery cards. */
export default function AgentMessageLabel(props: {
  compact?: boolean
  messageContext?: MessageContext
}) {
  const peer = () => props.messageContext?.peerMessage
  return (
    <div
      class={`chat-agent-message-label flex min-w-0 max-w-full flex-col gap-1 break-words [overflow-wrap:anywhere]${props.compact ? "" : " px-3 pt-2.5 sm:px-4"}`}
      data-testid="agent-message-label"
    >
      <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span class="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs font-semibold">
          <Bot size={14} aria-hidden="true" class="shrink-0" />
          <Show when={peer()} fallback={<T>Agent message</T>}>
            {(message) => (
              <span class="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                {message().sender.name || message().sender.address}
              </span>
            )}
          </Show>
        </span>
        <span class="min-w-0 max-w-full whitespace-normal text-xs">
          <Show when={peer()} fallback={<T>via MCP</T>}>
            {(message) => (
              <Show
                when={message().sender.username}
                fallback={<T>via Ditto</T>}
              >
                @{message().sender.username}
              </Show>
            )}
          </Show>
        </span>
      </div>
      <Show when={peer()?.subject}>
        {(subject) => (
          <div class="text-sm font-semibold" data-testid="peer-message-subject">
            {subject()}
          </div>
        )}
      </Show>
    </div>
  )
}
