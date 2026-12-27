import PixelTyping from "@/components/pixel3d/PixelTyping"
import { T } from "@/i18n"

import "./ChatResponsePresentation.css"

/**
 * The live "replying…" mark on a folded agent row (an MCP exchange note, a
 * peer message, a cross-agent mention reply) while its turn streams (FB-116).
 *
 * Those rows keep the reply body in a closed dialog or collapsed panel, so the
 * typing Pixel a normal reply shows never reaches the screen. This draws the
 * same Pixel inline with the word (or dots, without 3D), so a reply Ditto is
 * writing to another agent looks as alive as one written to the person.
 * Decorative only: the owning control names the live state in its accessible
 * label, and `prefers-reduced-motion` stills it.
 */
export function AgentReplyingIndicator() {
  return (
    <span
      class="agent-activity-note-live"
      data-testid="agent-replying-indicator"
      aria-hidden="true"
    >
      <PixelTyping activity="writing" inline>
        <span class="chat-typing-dots chat-typing-dots-inline not-prose">
          <span />
          <span />
          <span />
        </span>
      </PixelTyping>
      <span class="agent-activity-note-live-text">
        <T>replying…</T>
      </span>
    </span>
  )
}
