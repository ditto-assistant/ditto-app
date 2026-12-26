import { For, Show } from "solid-js"
import { BrandIcon } from "@/components/shell/Brand"
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { useCompanies } from "@/hooks/useCompanies"
import { useOrgSpendLimitsLink } from "@/hooks/useOrgSpendLimitsLink"
import { msg, T, useT } from "@/i18n"
import { orgSpendLimitsURL } from "@/lib/orgSpendLimits"
import { queryData } from "@/lib/queryData"

/**
 * The way from Settings › Usage, which covers the personal plan, to each
 * organization's spending limits in the Admin console. Renders nothing for
 * someone in no organization.
 */
export default function OrgSpendLimitsLinks() {
  const t = useT()
  const companies = useCompanies()
  const canOpen = useOrgSpendLimitsLink()
  const organizations = () =>
    (queryData(companies)?.companies ?? []).filter(
      (company) => company.kind === "company"
    )
  const description = (role: string) =>
    role === "owner"
      ? t(
          msg(
            "Set the monthly limits for the organization and its members if your plan funds it."
          )
        )
      : t(
          msg(
            "Only the owner who funds the organization can change its limits."
          )
        )

  return (
    <Show when={organizations().length > 0}>
      <SettingsGroup
        title={<T>Organization spending limits</T>}
        description={
          <T>
            Organization spending is separate from your own plan and is managed
            in the Admin console on the web.
          </T>
        }
      >
        <For each={organizations()} keyed={(company) => company.id}>
          {(company) => (
            <Show
              when={canOpen()}
              fallback={
                <SettingsRow
                  title={company().name || company().slug}
                  description={description(company().role)}
                />
              }
            >
              <SettingsActionRow
                title={company().name || company().slug}
                description={description(company().role)}
                trailing={<BrandIcon name="external" size={14} />}
                href={orgSpendLimitsURL(company().id)}
                target="_blank"
                rel="noopener noreferrer"
                ariaLabel={t(
                  msg("Open spending limits for {{organization}} in a new tab"),
                  { organization: company().name || company().slug }
                )}
              />
            </Show>
          )}
        </For>
      </SettingsGroup>
    </Show>
  )
}
