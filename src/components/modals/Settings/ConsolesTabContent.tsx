import {
  CompaniesSettings,
  DeveloperSettings,
} from "@/components/v2/V2AppIcons"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  V2SettingsActionRow,
  V2SettingsGroup,
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import { msg, T, useT } from "@/i18n"
import { serviceURL } from "@/lib/previewEnvironment"

/** Hostname shown under each console, without the scheme. */
const displayHost = (url: string): string => new URL(url).host

/**
 * Organization administration and developer tooling live in the console repo
 * (admin.heyditto.ai and developer.heyditto.ai). The app only links out to
 * them; the consoles share the app's signed-in session.
 */
export default function ConsolesTabContent() {
  const t = useT()
  const adminURL = () => serviceURL("admin")
  const developerURL = () => serviceURL("platform")

  return (
    <V2SettingsPage class="v2-settings-consoles-page">
      <V2SettingsIntro
        description={
          <T>
            Organizations and developer tools have their own consoles. They open
            in a new tab and use the account you are signed in with.
          </T>
        }
      />
      <V2SettingsGroup>
        <V2SettingsActionRow
          title={<T>Admin console</T>}
          description={
            <T>
              Organizations, people and roles, shared Dittos, access, join links
              and organization billing.
            </T>
          }
          icon={<CompaniesSettings size={16} />}
          trailing={
            <span class="v2-settings-console-link">
              <span>{displayHost(adminURL())}</span>
              <V2Icon name="external" size={14} />
            </span>
          }
          href={adminURL()}
          target="_blank"
          rel="noopener noreferrer"
          ariaLabel={t(msg("Open the Admin console in a new tab"))}
        />
        <V2SettingsActionRow
          title={<T>Developer console</T>}
          description={
            <T>
              Ditto Router endpoints and keys, apps and Sign in with Ditto,
              dedicated Dittos, agents and MCP keys.
            </T>
          }
          icon={<DeveloperSettings size={16} />}
          trailing={
            <span class="v2-settings-console-link">
              <span>{displayHost(developerURL())}</span>
              <V2Icon name="external" size={14} />
            </span>
          }
          href={developerURL()}
          target="_blank"
          rel="noopener noreferrer"
          ariaLabel={t(msg("Open the Developer console in a new tab"))}
        />
      </V2SettingsGroup>
    </V2SettingsPage>
  )
}
