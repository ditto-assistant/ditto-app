import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { type AppTileStyle, appTileBrandFor } from "./appTileBrand"
import { chatAppsTileStyle } from "./chatAppsPrefs"
import { centeredMarkSize } from "./PaperAvatar"

/**
 * A connected app's icon tile (Telegram, Slack, Discord, Claude, ChatGPT/Codex…)
 * wherever the pane, rail, or drill-in header displays it.
 *
 * Uses a high-contrast squircle tile backdrop ("light" neutral white by default,
 * or "solid" brand color when chosen by the user) so blue and monochrome marks
 * never disappear against blue or dark Ditto themes.
 */
export default function AppAvatar(props: {
  provider: string
  size: number
  /** The app whose chat is open. */
  active?: boolean
  /** Enable MCP AI-app brand marks (Claude, Codex, OpenAI, Grok, Cursor…). */
  mcpClient?: boolean
  /** Override the user's chosen tile style when needed. */
  tileStyle?: AppTileStyle
}) {
  const style = (): AppTileStyle => props.tileStyle ?? chatAppsTileStyle()
  const brand = () => appTileBrandFor(props.provider)
  const glyphSize = (): number => {
    const currentStyle = style()
    if (currentStyle === "solid") {
      if (brand().solidGlyph === "full-bleed") return props.size
      return centeredMarkSize(props.size, brand().solidScale ?? 0.6)
    }
    if (brand().solidGlyph === "full-bleed") {
      return centeredMarkSize(props.size, 0.64)
    }
    return centeredMarkSize(props.size, 0.6)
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
      data-tile-style={style()}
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
