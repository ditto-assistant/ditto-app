import { For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { useOAuthGrants, useRevokeOAuthGrant } from "@/hooks/useChatAgents"
import { msg, T, useT } from "@/i18n"
import { formatSpendingUSD, requestsSpending } from "@/lib/oauthSpendingConsent"

/** Spending grants share the existing OAuth revocation and query cache. */
export default function AppSpendingGrants() {
  const t = useT()
  const grantsQuery = useOAuthGrants()
  const revoke = useRevokeOAuthGrant()
  const grants = () =>
    grantsQuery.isSuccess
      ? (grantsQuery.data?.grants ?? []).filter(
          (grant) => !grant.revokedAt && requestsSpending(grant.scope)
        )
      : []
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <T>Apps using your credits</T>
        </CardTitle>
        <p class="text-sm text-muted-foreground">
          <T>
            Daily spending limits apply across all connections to the same app.
            Revoking a connection stops its access immediately.
          </T>
        </p>
      </CardHeader>
      <CardContent class="space-y-3">
        <Show when={grantsQuery.isPending}>
          <Skeleton class="h-16 w-full" />
        </Show>
        <Show when={grantsQuery.isError}>
          <p role="alert" class="text-sm text-destructive">
            <T>Could not load app spending.</T>
          </p>
          <Button variant="outline" onClick={() => void grantsQuery.refetch()}>
            <T>Retry</T>
          </Button>
        </Show>
        <Show when={grantsQuery.isSuccess && grants().length === 0}>
          <p class="text-sm text-muted-foreground">
            <T>No apps have permission to spend your credits.</T>
          </p>
        </Show>
        <For each={grants()}>
          {(grant) => (
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
              <div class="min-w-0 space-y-1">
                <p class="break-words text-sm font-medium">
                  {grant.name || grant.clientId}
                </p>
                <Show
                  when={
                    grant.spentTokens !== undefined &&
                    grant.spendLimitTokens !== undefined
                  }
                  fallback={
                    <p class="text-xs text-muted-foreground">
                      <T>Spending details unavailable</T>
                    </p>
                  }
                >
                  <p class="text-sm tabular-nums">
                    <T>Spent today</T>:{" "}
                    {formatSpendingUSD(grant.spentTokens ?? 0)}{" "}
                    <span class="text-muted-foreground">
                      {" "}
                      / {formatSpendingUSD(grant.spendLimitTokens ?? 0)}{" "}
                      <T>daily limit</T>
                    </span>
                  </p>
                </Show>
                <Show
                  when={
                    grant.authorizationExpiresAt &&
                    grant.authorizationExpiresAt.getTime() <= Date.now()
                  }
                >
                  <p class="text-xs text-muted-foreground">
                    <T>Connection expired</T>
                  </p>
                </Show>
              </div>
              <Button
                variant="outline"
                class="min-h-11"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(grant.id)}
                aria-label={t(msg("Revoke {{name}}"), {
                  name: grant.name || grant.clientId,
                })}
              >
                <T>Revoke</T>
              </Button>
            </div>
          )}
        </For>
      </CardContent>
    </Card>
  )
}
