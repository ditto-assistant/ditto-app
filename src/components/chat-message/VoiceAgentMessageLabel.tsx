// The waveform Live Mode's own button uses (LiveModeDock), not the app
// icon set's "audio" glyph, which draws a speaker.
import { AudioLines } from "lucide-solid"
import { T } from "@/i18n"

/**
 * Heads a user message Live Mode's Voice Agent sent on the user's behalf
 * (`prompt_agent`, ditto-app#3910), so it does not read as text they typed.
 * Same placement and type as AgentMessageLabel ("Agent message via MCP").
 */
export default function VoiceAgentMessageLabel() {
  return (
    <div
      class="chat-agent-message-label flex min-w-0 max-w-full items-center px-3 pt-2.5 sm:px-4"
      data-testid="voice-agent-message-label"
    >
      <span class="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs font-semibold">
        <AudioLines size={14} aria-hidden="true" class="shrink-0" />
        <span class="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
          <T>Voice Agent message</T>
        </span>
      </span>
    </div>
  )
}
