import { Bot } from "@/components/v2/V2AppIcons"
import { T } from "@/i18n"

/** Visible provenance shared by normal turns and their recovery cards. */
export default function AgentMessageLabel(props: { compact?: boolean }) {
  return (
    <div
      class="chat-agent-message-label flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
      classList={{ "px-3 pt-2.5 sm:px-4": !props.compact }}
      data-testid="agent-message-label"
    >
      <span class="inline-flex items-center gap-1.5 text-xs font-semibold">
        <Bot size={14} aria-hidden="true" class="shrink-0" />
        <T>Agent message</T>
      </span>
      <span class="text-xs">
        <T>via MCP</T>
      </span>
    </div>
  )
}
