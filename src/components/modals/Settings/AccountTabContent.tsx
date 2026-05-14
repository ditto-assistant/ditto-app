import { CheckCircle2, KeyRound, UserCircle } from "lucide-solid"
import { Component, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"

function formatStatus(status?: string) {
  if (!status) return "Free"
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

function formatLegacyBalance(balance?: number) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(balance ?? 0)
}

const AccountTabContent: Component = () => {
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  const user = () => userQuery.data
  const hasLegacyTokenState = () => {
    const status = user()?.subscriptionStatus
    return (
      (status && status !== "free" && status !== "canceled") ||
      (user()?.balance ?? 0) > 0
    )
  }
  const hasOpenRouterKey = () => !!user()?.openRouterKey?.enabled

  return (
    <div class="mx-auto flex max-w-4xl flex-col gap-4 p-4 md:p-6">
      <Card class="rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-3">
          <CardTitle class="flex items-center gap-2 text-base">
            <UserCircle class="h-4 w-4 text-muted-foreground" />
            Account
          </CardTitle>
          <CardDescription>
            {authUser()?.email || user()?.email || "Signed in"}
          </CardDescription>
        </CardHeader>
        <CardContent class="grid gap-3 sm:grid-cols-2">
          <div class="rounded-md border bg-background/60 p-3">
            <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Handle
            </div>
            <div class="mt-1 truncate text-sm font-medium">
              {user()?.handle || user()?.username || "Not set"}
            </div>
          </div>
          <div class="rounded-md border bg-background/60 p-3">
            <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              API Keys
            </div>
            <div class="mt-1 flex items-center gap-2 text-sm font-medium">
              <Show
                when={hasOpenRouterKey()}
                fallback={
                  <span class="text-muted-foreground">OpenRouter not set</span>
                }
              >
                <CheckCircle2 class="h-3.5 w-3.5 text-[var(--status-positive)]" />
                OpenRouter connected
              </Show>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card class="rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-3">
          <CardTitle class="flex items-center gap-2 text-base">
            <KeyRound class="h-4 w-4 text-muted-foreground" />
            Bring Your Own Keys
          </CardTitle>
          <CardDescription>
            Connect provider accounts for models, search, and link reading.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div class="text-sm text-muted-foreground">
            OpenRouter is used for chat, subject sync, and personality sync when
            connected.
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => setSettingsSurfaceTab("api-keys")}
          >
            <KeyRound class="h-4 w-4" />
            API Keys
          </Button>
        </CardContent>
      </Card>

      <Show when={hasLegacyTokenState()}>
        <Card class="rounded-lg border bg-card/80 shadow-sm">
          <CardHeader class="pb-3">
            <CardTitle class="text-base">Legacy Token System</CardTitle>
            <CardDescription>
              Existing paid accounts continue on the legacy token path.
            </CardDescription>
          </CardHeader>
          <CardContent class="grid gap-3 sm:grid-cols-2">
            <div class="rounded-md border bg-background/60 p-3">
              <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Status
              </div>
              <div class="mt-1 text-sm font-medium">
                {formatStatus(user()?.subscriptionStatus)}
              </div>
            </div>
            <div class="rounded-md border bg-background/60 p-3">
              <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Token Balance
              </div>
              <div class="mt-1 text-sm font-medium">
                {formatLegacyBalance(user()?.balance)}
              </div>
            </div>
          </CardContent>
        </Card>
      </Show>
    </div>
  )
}

export default AccountTabContent
