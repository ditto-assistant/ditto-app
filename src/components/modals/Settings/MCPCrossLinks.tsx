import { McpSettings, Plug } from "@/components/shell/AppIcons"
import {
  SettingsActionRow,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { requestSettings } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"

/**
 * "MCP servers & tools" was one page doing two opposite jobs (DITTO-2524).
 * These rows point each half at the other, so someone who lands on the wrong
 * one — an old /settings/mcp bookmark, say — is one tap from the right one.
 */
export function UseDittoElsewhereLink() {
  const t = useT()
  return (
    <SettingsGroup>
      <SettingsActionRow
        title={<T>Use Ditto in other apps</T>}
        description={
          <T>
            Connect Claude, Codex, Cursor and other MCP clients to your Ditto
            memories, and manage your personal MCP keys.
          </T>
        }
        icon={<Plug size={16} />}
        onActivate={() => requestSettings("ditto-mcp")}
        ariaLabel={t(msg("Open Use Ditto in other apps"))}
      />
    </SettingsGroup>
  )
}

export function MCPServersLink() {
  const t = useT()
  return (
    <SettingsGroup>
      <SettingsActionRow
        title={<T>MCP servers</T>}
        description={
          <T>
            Add third-party MCP servers whose tools Ditto can use in your
            chats.
          </T>
        }
        icon={<McpSettings size={16} />}
        onActivate={() => requestSettings("mcp")}
        ariaLabel={t(msg("Open MCP servers"))}
      />
    </SettingsGroup>
  )
}
