import {
  CompaniesSettings,
  DeveloperSettings,
} from "@/components/shell/AppIcons"
import { BrandIcon } from "@/components/shell/Brand"
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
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
    <SettingsPage class="v2-settings-consoles-page">
      <SettingsIntro
        description={
          <T>
            Organizations and developer tools have their own consoles. They open
            in a new tab and use the account you are signed in with.
          </T>
        }
      />
      <SettingsGroup>
        <SettingsActionRow
          title={<T>Admin console</T>}
          description={
            <T>
              Organizations, people and roles, shared Dittos, access, join links
              and organization billing.
            </T>
          }
          icon={<CompaniesSettings size={16} />}
          trailing={
            <span class="settings-console-link">
              <span>{displayHost(adminURL())}</span>
              <BrandIcon name="external" size={14} />
            </span>
          }
          href={adminURL()}
          target="_blank"
          rel="noopener noreferrer"
          ariaLabel={t(msg("Open the Admin console in a new tab"))}
        />
        <SettingsActionRow
          title={<T>Developer console</T>}
          description={
            <T>
              Ditto Router endpoints and keys, apps and Sign in with Ditto,
              dedicated Dittos, agents and MCP keys.
            </T>
          }
          icon={<DeveloperSettings size={16} />}
          trailing={
            <span class="settings-console-link">
              <span>{displayHost(developerURL())}</span>
              <BrandIcon name="external" size={14} />
            </span>
          }
          href={developerURL()}
          target="_blank"
          rel="noopener noreferrer"
          ariaLabel={t(msg("Open the Developer console in a new tab"))}
        />
      </SettingsGroup>
    </SettingsPage>
  )
}
