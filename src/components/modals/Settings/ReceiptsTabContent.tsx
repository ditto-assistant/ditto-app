import type { Component } from "solid-js"
import ReceiptsSection from "@/components/modals/Settings/ReceiptsSection"
import {
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { msg, useT } from "@/i18n"

/**
 * Settings → Receipts: every call billed to this account, paged. It used to
 * sit at the bottom of Plans & usage, where a busy month made that page
 * hundreds of rows long; Plans & usage now links here instead.
 */
const ReceiptsTabContent: Component = () => {
  const t = useT()
  return (
    <SettingsPage class="receipts-settings-page">
      <SettingsIntro
        title={t(msg("Receipts"))}
        description={t(
          msg(
            "Ditto-billed spend comes out of your balance; your own keys are billed by that provider, not Ditto; covered calls cost you nothing. Apps you authorized to spend are listed by name."
          )
        )}
      />
      <ReceiptsSection />
    </SettingsPage>
  )
}

export default ReceiptsTabContent
