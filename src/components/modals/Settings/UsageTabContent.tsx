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
import { msg, T, useT, Var } from "@/i18n"
import { formatDollarBalance } from "@/lib/billingFormat"
import { isNativePlatform } from "@/lib/platform"
import { harnessOption } from "@/lib/harness"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { returnFromSettings } from "@/hooks/useHomeScreen"
import {
  completeHarnessSetup,
  harnessSetupRequest,
} from "@/lib/harnessSetupFlow"

const UsageTabContent: Component = () => {
  const t = useT()
  const userQuery = useUser()
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const setup = () => {
    const request = harnessSetupRequest()
    return request &&
      request.userId === user()?.uid &&
      request.kgID === activeKgID()
      ? request
      : null
  }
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
      <details class="v2-usage-provider-disclosure" open={!!setup()}>
        <summary class="cursor-pointer py-3 text-sm font-medium">
          <T>Your provider keys</T>
        </summary>
        <Show when={!setup()}>
          <p class="mb-3 text-sm text-muted-foreground">
            <T>
              Anything that runs on your own key is free in Ditto: no credits
              and no markup. On Free, Flex and Plus, a model key also lets you
              pick that key's models instead of Auto. Operations Ditto runs for
              you, including fallbacks, use your balance at the listed price
              with the standard 15% service markup.
            </T>
          </p>
        </Show>
        <Show when={setup()}>
          {(request) => (
            <p class="mb-3 text-sm text-foreground" role="status">
              <T>
                Add the execution key for{" "}
                <Var>{harnessOption(request().harness).label}</Var> here. Agent
                integrations connect Ditto to your coding agent; this key lets
                it run the pending task. After saving, you will return to that
                task.
              </T>
            </p>
          )}
        </Show>
        <APIKeysTabContent
          embedded
          focusProvider={setup()?.provider}
          onProviderReady={(provider) => {
            const uid = user()?.uid
            const kgID = activeKgID()
            if (
              uid &&
              kgID !== undefined &&
              completeHarnessSetup(uid, kgID, provider)
            )
              returnFromSettings()
          }}
        />
      </details>
    </V2SettingsPage>
  )
}

export default UsageTabContent
