import { Home } from "lucide-solid"
import { T } from "@/i18n"

/**
 * Heads a turn the person asked on the Home screen (DITTO-2915): Home chat is
 * a session in the main agent's thread, so its turns appear here with where
 * they were asked. Same placement and type as VoiceAgentMessageLabel.
 */
export default function HomeChatMessageLabel() {
  return (
    <div
      class="chat-agent-message-label flex min-w-0 max-w-full items-center px-3 pt-2.5 sm:px-4"
      data-testid="home-chat-message-label"
    >
      <span class="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs font-semibold">
        <Home size={14} aria-hidden="true" class="shrink-0" />
        <span class="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
          <T>Asked on Home</T>
        </span>
      </span>
    </div>
  )
}
