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
  // Sits at the top of the third-party servers page: people who wanted
  // Ditto's own MCP server landed there and saw only an empty server list
  // (DITTO-2651), so this answers them before anything else does.
  return (
    <SettingsGroup>
      <SettingsActionRow
        title={<T>Connect Ditto to ChatGPT, Claude or Cursor</T>}
        description={
          <T>
            Ditto's own MCP URL and the setup steps for each app are in Use
            Ditto in other apps.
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
        title={<T>Third-party MCP servers</T>}
        description={
          <T>
            Add third-party MCP servers whose tools Ditto can use in your chats.
          </T>
        }
        icon={<McpSettings size={16} />}
        onActivate={() => requestSettings("mcp")}
        ariaLabel={t(msg("Open Third-party MCP servers"))}
      />
    </SettingsGroup>
  )
}
