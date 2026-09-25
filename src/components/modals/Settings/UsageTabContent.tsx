import { CreditCard, KeyRound } from "lucide-solid"
import { Component } from "solid-js"
import APIKeysTabContent from "@/components/modals/Settings/APIKeysTabContent"
import BillingTabContent from "@/components/modals/Settings/BillingTabContent"
import OrgUsageSection from "@/components/modals/Settings/OrgUsageSection"
import ReceiptsSection from "@/components/modals/Settings/ReceiptsSection"
import { T } from "@/i18n"

const UsageTabContent: Component = () => (
  <div class="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
    <div class="rounded-lg border bg-card/80 p-5 shadow-sm">
      <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <h2 class="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <KeyRound class="h-5 w-5 text-primary" />
            <T>Usage</T>
          </h2>
          <p class="mt-1 max-w-3xl text-sm text-muted-foreground">
            <T>
              A matching key takes priority for each supported provider
              operation. Your provider&apos;s rates, quotas, and charges apply;
              Ditto adds no markup or token charge. Operations handled by Ditto,
              including available fallbacks, use your balance at the listed
              price with the standard 15% service markup.
            </T>
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-2 rounded-md border bg-background/60 px-3 py-2 text-xs text-muted-foreground">
          <CreditCard class="h-4 w-4" />
          <T>BYOK applies per provider operation.</T>
        </div>
      </div>
    </div>

    <APIKeysTabContent embedded />
    <OrgUsageSection />
    <BillingTabContent embedded />
    <ReceiptsSection />
  </div>
)

export default UsageTabContent
