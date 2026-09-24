import "./V2UsageSettings.css"
import { useSearchParams } from "@solidjs/router"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"
import { isNativePlatform } from "@/lib/platform"

type UsageSection = "plan" | "organizations" | "receipts" | "providers"
const usageSections: UsageSection[] = [
  "plan",
  "organizations",
  "receipts",
  "providers",
]

const UsageTabContent: Component = () => {
  const t = useT()
  const [params, setParams] = useSearchParams()
  const section = (): UsageSection =>
    usageSections.includes(params.usageSection as UsageSection)
      ? (params.usageSection as UsageSection)
      : "plan"
  const selectSection = (value: string) =>
    setParams(
      { usageSection: value === "plan" ? undefined : value },
      { replace: true }
    )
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
      <Tabs value={section()} onChange={selectSection} class="min-w-0">
        <div class="v2-usage-tabs-scroll">
          <TabsList
            class="v2-usage-tabs"
            aria-label={t(msg("Plans and usage sections"))}
          >
            <TabsTrigger value="plan">
              <T>Plan &amp; credits</T>
            </TabsTrigger>
            <TabsTrigger value="organizations">
              <T>Organizations</T>
            </TabsTrigger>
            <TabsTrigger value="receipts">
              <T>Receipts</T>
            </TabsTrigger>
            <TabsTrigger value="providers">
              <T>Provider keys</T>
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="plan" forceMount class="v2-usage-panel">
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
        </TabsContent>
        <TabsContent value="organizations" forceMount class="v2-usage-panel">
          <OrgUsageSection />
        </TabsContent>
        <TabsContent value="receipts" forceMount class="v2-usage-panel">
          <ReceiptsSection />
        </TabsContent>
        <TabsContent value="providers" forceMount class="v2-usage-panel">
          <p class="v2-usage-provider-intro text-sm text-muted-foreground">
            <T>
              Operations handled by Ditto, including available fallbacks, use
              your balance at the listed price with the standard 15% service
              markup.
            </T>
          </p>
          <APIKeysTabContent embedded />
        </TabsContent>
      </Tabs>
    </V2SettingsPage>
  )
}

export default UsageTabContent
