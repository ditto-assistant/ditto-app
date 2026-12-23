import { createMemo, For } from "solid-js"
import { useBrandedConnectors } from "@/api/brandedConnectors"
import { ACCOUNT_PLUGIN_SCOPE } from "@/api/plugins"
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { InstalledPluginsGroup } from "@/components/skills/InstalledPlugins"
import { PluginImporter } from "@/components/skills/PluginImporter"
import { useCompanies } from "@/hooks/useCompanies"
import { msg, T, useT } from "@/i18n"
import {
  canManageOrganizationPlugins,
  isTeamOrganization,
} from "@/lib/pluginSkills"
import { queryData } from "@/lib/queryData"

/**
 * Settings → Skills (DITTO-1580): Markdown skills from Claude Code, Codex and
 * Cursor plugin stores, installed for the person's account or a team
 * organization they manage, each pinned to the commit they reviewed.
 */
export default function SkillsTabContent() {
  const t = useT()
  const companies = useCompanies()
  const teams = createMemo(() =>
    (queryData(companies)?.companies ?? []).filter(isTeamOrganization)
  )
  const managed = createMemo(() => teams().filter(canManageOrganizationPlugins))
  // A vendor's bundled skills name the branded connector they came with.
  const connectors = useBrandedConnectors()
  const appNames = createMemo(() =>
    Object.fromEntries(
      (queryData(connectors)?.connectors ?? []).map((c) => [c.id, c.name])
    )
  )

  return (
    <SettingsPage class="settings-skills-page">
      <SettingsGroup
        title={<T>Skills from plugin stores</T>}
        description={
          <T>
            Use Markdown skills published for Claude Code, Codex and Cursor.
            Ditto shows every skill, its licence and what it leaves out before
            anything installs. Installs are pinned to the commit you review and
            never update on their own.
          </T>
        }
      >
        <div class="settings-form-body">
          <PluginImporter organizations={managed()} />
        </div>
      </SettingsGroup>

      <InstalledPluginsGroup
        scope={ACCOUNT_PLUGIN_SCOPE}
        title={<T>Installed for your account</T>}
        description={
          <T>
            Your agents use these everywhere except an organization's Spaces,
            which use that organization's installs.
          </T>
        }
        canManage
        appNames={appNames()}
        emptyHint={
          <T>Preview a repository above to choose skills to install.</T>
        }
      />

      <For each={teams()} keyed={(company) => company.id}>
        {(company) => (
          <InstalledPluginsGroup
            scope={{ scope: "company", companyId: company().id }}
            title={t(msg("Installed for {{organization}}"), {
              organization: company().name,
            })}
            description={
              canManageOrganizationPlugins(company())
                ? t(
                    msg(
                      "Agents in {{organization}}'s Spaces use these. Owners and admins manage them."
                    ),
                    { organization: company().name }
                  )
                : t(
                    msg(
                      "Agents in {{organization}}'s Spaces use these. Only its owners and admins can change them."
                    ),
                    { organization: company().name }
                  )
            }
            canManage={canManageOrganizationPlugins(company())}
            hideWhenEmpty={!canManageOrganizationPlugins(company())}
            appNames={appNames()}
          />
        )}
      </For>

      <SettingsGroup title={<T>Skills for one agent</T>}>
        <SettingsRow
          title={<T>Write or import a single SKILL.md</T>}
          description={
            <T>
              Open an agent's menu in the sidebar and choose Skills. Those
              skills stay with that agent.
            </T>
          }
        />
      </SettingsGroup>
    </SettingsPage>
  )
}
