import type { Component } from "solid-js"
import PeerEarningsCard from "@/components/modals/Settings/PeerEarningsCard"
import ReceiptsSection from "@/components/modals/Settings/ReceiptsSection"
import UsageTipsCard from "@/components/modals/Settings/UsageTipsCard"
import {
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { msg, useT } from "@/i18n"

/**
 * Settings → Receipts: every call billed to this account, paged, plus agent
 * credit earnings. Receipts is the accounting view that shows dollar cost
 * equivalents alongside credit activity.
 */
const ReceiptsTabContent: Component = () => {
  const t = useT()
  return (
    <SettingsPage class="receipts-settings-page">
      <SettingsIntro
        title={t(msg("Receipts"))}
        description={t(
          msg(
            "Ditto-billed spend comes out of your credits and shows dollar cost equivalents for accounting; your own keys are billed by that provider, not Ditto; covered calls cost you nothing. For card payment invoices, open the Stripe portal from Plans & usage."
          )
        )}
      />
      <UsageTipsCard />
      <ReceiptsSection />
      <PeerEarningsCard />
    </SettingsPage>
  )
}

export default ReceiptsTabContent
