import { CreditCard } from "@/components/v2/V2AppIcons"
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
      title={<T>Provider usage</T>}
      description={
        <T>
          A matching key takes priority for each supported provider operation.
          Your provider's rates, quotas, and charges apply; Ditto adds no markup
          or token charge. Operations handled by Ditto, including available
          fallbacks, use your balance at the listed price with the standard 15%
          service markup.
        </T>
      }
      action={
        <div class="v2-settings-context-note">
          <CreditCard class="h-4 w-4" />
          <T>BYOK applies per provider operation.</T>
        </div>
      }
    />

    <APIKeysTabContent embedded />
    <OrgUsageSection />
    <BillingTabContent embedded />
    <ReceiptsSection />
  </V2SettingsPage>
)

export default UsageTabContent
