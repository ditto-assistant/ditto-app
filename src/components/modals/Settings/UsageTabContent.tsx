import { queryData } from "@/lib/queryData"
import { Component, createMemo, Show } from "solid-js"
import BillingTabContent from "@/components/modals/Settings/BillingTabContent"
import PeerEarningsCard from "@/components/modals/Settings/PeerEarningsCard"
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { ReceiptSettings } from "@/components/shell/AppIcons"
import { requestSettings } from "@/hooks/useHomeScreen"
import { Skeleton } from "@/components/ui/skeleton"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"
import { isNativePlatform } from "@/lib/platform"
import { Button } from "@/components/ui/button"
import { openProviderKeys } from "@/lib/providerKeys"

const UsageTabContent: Component = () => {
  const t = useT()
  const userQuery = useUser()
  // Guard pending data so a cold or disabled query stays local to this panel.
  const balance = createMemo(() => {
    if (userQuery.isPending)
      return userQuery.fetchStatus === "idle" ? "—" : null
    if (userQuery.isError) return t(msg("Unavailable"))
    const amount = queryData(userQuery)?.balance
    return amount == null ? "—" : formatDollarBalance(amount)
  })

  return (
    <SettingsPage class="usage-settings-page">
      <Show when={!isNativePlatform()}>
        <SettingsIntro
          class="usage-balance-intro"
          title={<T>Balance</T>}
          description={<T>Credits you can spend on usage, shown in dollars.</T>}
          action={
            <span class="usage-balance">
              <Show
                when={balance() !== null}
                fallback={<Skeleton class="h-6 w-20 rounded" />}
              >
                {balance()}
              </Show>
            </span>
          }
        />
      </Show>

      {/* The native billing surface renders its own balance. */}
      <BillingTabContent embedded showBalance={false} />
      {/* Receipts have their own paged page; listing every call here made
          Plans & usage hundreds of rows long. */}
      <SettingsGroup class="usage-receipts-link">
        <SettingsActionRow
          title={<T>Receipts</T>}
          description={
            <T>Every call billed to this account, by billing type and app.</T>
          }
          icon={<ReceiptSettings size={16} />}
          onActivate={() => requestSettings("receipts")}
          ariaLabel={t(msg("View receipts"))}
        />
      </SettingsGroup>
      {/* What published agents earned (DITTO-2182); renders nothing until
          there is an entry. */}
      <PeerEarningsCard />
      {/* Provider keys decide which model runs, so they live on Models
          (DITTO-2127); this page only points there. */}
      <p class="usage-provider-pointer text-sm text-muted-foreground">
        <T>Using your own keys?</T>{" "}
        <Button
          type="button"
          variant="link"
          class="h-auto p-0 text-sm"
          onClick={openProviderKeys}
        >
          <T>Manage them in Models</T>
        </Button>
      </p>
    </SettingsPage>
  )
}

export default UsageTabContent
