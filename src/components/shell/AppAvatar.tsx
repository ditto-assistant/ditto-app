import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { appTileBrandFor } from "./appTileBrand"
import { centeredMarkSize } from "./PaperAvatar"

/**
 * A connected app's icon tile (Telegram, Slack, Discord, Claude, ChatGPT/Codex…)
 * wherever the pane, rail, or drill-in header displays it.
 *
 * Always uses a solid brand-color squircle tile backdrop with a high-contrast
 * glyph so marks remain legible on every Ditto theme (light or dark).
 */
export default function AppAvatar(props: {
  provider: string
  size: number
  /** The app whose chat is open. */
  active?: boolean
  /** Enable MCP AI-app brand marks (Claude, Codex, OpenAI, Grok, Cursor…). */
  mcpClient?: boolean
}) {
  const brand = () => appTileBrandFor(props.provider)
  const glyphSize = (): number => {
    if (brand().solidGlyph === "full-bleed") return props.size
    return centeredMarkSize(props.size, brand().solidScale ?? 0.6)
  }

  return (
    <span
      class="app-avatar"
      aria-hidden="true"
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        "--app-tile-bg": brand().solidBg,
      }}
      data-provider={props.provider}
      data-tile-style="solid"
      data-tile-glyph={brand().solidGlyph}
      data-active={props.active ? "" : undefined}
    >
      <ConnectorLogo
        provider={props.provider}
        logoKey={props.mcpClient ? props.provider : undefined}
        mcpClient={props.mcpClient}
        decorative
        swayable
        size={glyphSize()}
      />
    </span>
  )
}
