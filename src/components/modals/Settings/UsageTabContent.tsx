import { Component, createMemo, Show, untrack } from "solid-js"
import APIKeysTabContent from "@/components/modals/Settings/APIKeysTabContent"
import BillingTabContent from "@/components/modals/Settings/BillingTabContent"
import {
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import OrgUsageSection from "@/components/modals/Settings/OrgUsageSection"
import ReceiptsSection from "@/components/modals/Settings/ReceiptsSection"
import { Skeleton } from "@/components/ui/skeleton"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"
import { isNativePlatform } from "@/lib/platform"

const UsageTabContent: Component = () => {
  const t = useT()
  const userQuery = useUser()
  // A tracked query.data read here can resuspend the entire Settings surface
  // during a balance refresh, so track the update timestamp instead.
  const balance = createMemo(() => {
    if (userQuery.isPending)
      return userQuery.fetchStatus === "idle" ? "—" : null
    if (userQuery.isError) return t(msg("Unavailable"))
    void userQuery.dataUpdatedAt
    const amount = untrack(() => userQuery.data)?.balance
    return amount == null ? "—" : formatDollarBalance(amount)
  })

  return (
    <V2SettingsPage class="v2-usage-settings-page">
      <Show when={!isNativePlatform()}>
        <V2SettingsIntro
          class="v2-usage-balance-intro"
          title={<T>Balance</T>}
          action={
            <span class="v2-usage-balance">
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
}

export default UsageTabContent
