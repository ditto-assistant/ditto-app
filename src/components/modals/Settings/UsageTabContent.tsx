import { CreditCard, KeyRound } from "lucide-solid"
import { Component, Show } from "solid-js"
import APIKeysTabContent from "@/components/modals/Settings/APIKeysTabContent"
import BillingTabContent from "@/components/modals/Settings/BillingTabContent"
import NativeBillingLink from "@/components/modals/Settings/NativeBillingLink"
import { isNativePlatform } from "@/lib/platform"

const UsageTabContent: Component = () => (
  <div class="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
    <div class="rounded-lg border bg-card/80 p-5 shadow-sm">
      <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <h2 class="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <KeyRound class="h-5 w-5 text-primary" />
            Usage
          </h2>
          <p class="mt-1 max-w-3xl text-sm text-muted-foreground">
            Bring your own provider key first, or let Ditto handle provider
            access through billing.
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-2 rounded-md border bg-background/60 px-3 py-2 text-xs text-muted-foreground">
          <CreditCard class="h-4 w-4" />
          API keys take priority when enabled.
        </div>
      </div>
    </div>

    <APIKeysTabContent embedded />
    <Show when={isNativePlatform()} fallback={<BillingTabContent embedded />}>
      <NativeBillingLink />
    </Show>
  </div>
)

export default UsageTabContent
