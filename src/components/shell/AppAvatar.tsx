import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { centeredMarkSize } from "./PaperAvatar"

/**
 * A chat app's face (Telegram, Slack, WhatsApp…) wherever the pane or the
 * rail lists it beside agents. It is AgentAvatar's counterpart: the glyph is
 * grouped (`swayable`) so it takes the same hover lift and spring as a Pixel
 * face, and `active` gives it the same selected glow, so app rows feel like
 * agent rows instead of static icons.
 */
export default function AppAvatar(props: {
  provider: string
  size: number
  /** The app whose chat is open. */
  active?: boolean
  /** Enable MCP AI-app brand marks (Claude, Codex, OpenAI, Grok, Cursor…). */
  mcpClient?: boolean
}) {
  return (
    <span
      class="app-avatar"
      aria-hidden="true"
      style={{ width: `${props.size}px`, height: `${props.size}px` }}
      data-provider={props.provider}
      data-active={props.active ? "" : undefined}
    >
      <ConnectorLogo
        provider={props.provider}
        logoKey={props.mcpClient ? props.provider : undefined}
        mcpClient={props.mcpClient}
        decorative
        swayable
        size={centeredMarkSize(props.size, 0.56)}
      />
    </span>
  )
}
