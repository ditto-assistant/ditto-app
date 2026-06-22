import { ExternalLink, Globe } from "lucide-solid"
import { Component, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { useUser } from "@/hooks/useUser"
import {
  formatDollarBalance,
  formatSubscriptionStatus,
} from "@/lib/billingFormat"
import { DITTO_WEB_USAGE_URL } from "@/lib/urls"

const NativeBillingLink: Component = () => {
  const userQuery = useUser()
  const isAccountLoading = () => userQuery.isLoading || userQuery.isPending
  const account = () => (isAccountLoading() ? undefined : userQuery.data)

  return (
    <Card class="rounded-lg border bg-card/80 shadow-sm">
      <CardHeader class="pb-3">
        <CardTitle class="flex items-center gap-2 text-base">
          <Globe class="h-4 w-4 text-muted-foreground" />
          Billing Through Ditto
        </CardTitle>
        <CardDescription>
          Go to heyditto.ai in your browser to manage your Ditto subscription.
        </CardDescription>
      </CardHeader>
      <CardContent class="space-y-4">
        <div class="grid gap-3 sm:grid-cols-2">
          <div class="rounded-md border bg-background/60 p-3">
            <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Status
            </div>
            <Show
              when={!isAccountLoading()}
              fallback={<Skeleton class="mt-2 h-5 w-20" />}
            >
              <div class="mt-1 text-sm font-medium">
                {formatSubscriptionStatus(account()?.subscriptionStatus)}
              </div>
            </Show>
          </div>
          <div class="rounded-md border bg-background/60 p-3">
            <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Balance
            </div>
            <Show
              when={!isAccountLoading()}
              fallback={<Skeleton class="mt-2 h-5 w-24" />}
            >
              <div class="mt-1 text-sm font-medium">
                {formatDollarBalance(account()?.balance)}
              </div>
            </Show>
          </div>
        </div>

        <Button
          as="a"
          href={DITTO_WEB_USAGE_URL}
          target="_blank"
          rel="noopener noreferrer"
          class="w-full"
        >
          <ExternalLink class="h-4 w-4" />
          Open heyditto.ai
        </Button>
      </CardContent>
    </Card>
  )
}

export default NativeBillingLink
