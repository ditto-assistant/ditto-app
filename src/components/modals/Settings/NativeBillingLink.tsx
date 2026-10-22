import { ExternalLink, Globe } from "@/components/v2/V2AppIcons"
import { Component } from "solid-js"
import {
  V2SettingsActionRow,
  V2SettingsGroup,
} from "@/components/v2/V2SettingsPrimitives"
import { msg, T, useT } from "@/i18n"
import { DITTO_WEB_USAGE_URL } from "@/lib/urls"

const NativeBillingLink: Component = () => {
  const t = useT()

  return (
    <V2SettingsGroup
      title={
        <span class="flex items-center gap-2">
          <Globe class="h-4 w-4 text-muted-foreground" />
          <T>Billing Through Ditto</T>
        </span>
      }
      description={
        <T>
          Go to heyditto.ai in your browser to manage your Ditto subscription.
        </T>
      }
    >
      <V2SettingsActionRow
        title={<T>Open heyditto.ai</T>}
        description={<T>Manage your subscription in your browser.</T>}
        icon={<ExternalLink class="h-4 w-4" />}
        iconStyle="bare"
        href={DITTO_WEB_USAGE_URL}
        target="_blank"
        rel="noopener noreferrer"
        ariaLabel={t(msg("Open heyditto.ai"))}
      />
    </V2SettingsGroup>
  )
}

export default NativeBillingLink
