import { Component } from "solid-js"
import APIKeysTabContent from "@/components/modals/Settings/APIKeysTabContent"
import BillingTabContent from "@/components/modals/Settings/BillingTabContent"
import {
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import OrgUsageSection from "@/components/modals/Settings/OrgUsageSection"
import ReceiptsSection from "@/components/modals/Settings/ReceiptsSection"
import { T } from "@/i18n"

const UsageTabContent: Component = () => (
  <V2SettingsPage class="v2-usage-settings-page">
    <V2SettingsIntro
      title={<T>Plans & usage</T>}
      description={<T>Manage your plan, balance, and spending.</T>}
    />

    <BillingTabContent embedded />
    <OrgUsageSection />
    <ReceiptsSection />
    <details class="v2-usage-provider-disclosure">
      <summary class="cursor-pointer py-3 text-sm font-medium">
        <T>Your provider keys</T>
      </summary>
      <p class="mb-3 text-sm text-muted-foreground">
        <T>
          Operations handled by Ditto, including available fallbacks, use your
          balance at the listed price with the standard 15% service markup.
        </T>
      </p>
      <APIKeysTabContent embedded />
    </details>
  </V2SettingsPage>
)

export default UsageTabContent
