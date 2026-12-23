import type { Component } from "solid-js"
import BillingTabContent from "@/components/modals/Settings/BillingTabContent"
import { SettingsPage } from "@/components/shell/SettingsPrimitives"
import { T } from "@/i18n"
import { Button } from "@/components/ui/button"
import { openProviderKeys } from "@/lib/providerKeys"

const UsageTabContent: Component = () => {
  return (
    <SettingsPage class="usage-settings-page">
      <h2 class="sr-only">
        <T>Plans &amp; usage</T>
      </h2>
      {/* Web renders the unified 3-band layout (summary strip, plans, unified
          credits & auto-refill); native renders its own platform billing. */}
      <BillingTabContent embedded showBalance={false} />
      {/* Provider keys decide which model runs, so they live on Models
          (DITTO-2127); this page only points there. */}
      <p class="usage-provider-pointer text-sm text-muted-foreground">
        <T>Using your own keys?</T>{" "}
        <Button
          type="button"
          variant="link"
          class="h-auto p-0 text-sm"
          onClick={() => openProviderKeys()}
        >
          <T>Manage them in Models</T>
        </Button>
      </p>
    </SettingsPage>
  )
}

export default UsageTabContent
