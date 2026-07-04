import { CreditCard, KeyRound } from "lucide-solid"
import { Component, Match, Switch } from "solid-js"
import APIKeysTabContent from "@/components/modals/Settings/APIKeysTabContent"
import BillingTabContent from "@/components/modals/Settings/BillingTabContent"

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
    <BillingTabContent embedded />
  </div>
)

const usageTargetFromSettingsTarget = (target: string | undefined) => {
  const normalized = target?.trim().toLowerCase().replace(/_/g, "-") ?? ""
  if (!normalized) return "all"
  const parts = normalized.split(".").filter(Boolean)
  const usageTarget = parts[0] === "usage" ? parts[1] : parts[0]

  if (
    usageTarget?.includes("api") ||
    usageTarget?.includes("key") ||
    usageTarget?.includes("byok") ||
    usageTarget?.includes("provider")
  ) {
    return "api-keys"
  }

  if (
    usageTarget?.includes("billing") ||
    usageTarget?.includes("subscription") ||
    usageTarget?.includes("plan") ||
    usageTarget?.includes("credit")
  ) {
    return "billing"
  }

  return "all"
}

export const UsageInlineContent: Component<{ target?: string }> = (props) => {
  const target = () => usageTargetFromSettingsTarget(props.target)

  return (
    <div class="settings-usage-content space-y-4">
      <Switch
        fallback={
          <>
            <APIKeysTabContent embedded />
            <BillingTabContent embedded />
          </>
        }
      >
        <Match when={target() === "api-keys"}>
          <APIKeysTabContent embedded />
        </Match>
        <Match when={target() === "billing"}>
          <BillingTabContent embedded />
        </Match>
      </Switch>
    </div>
  )
}

export default UsageTabContent
