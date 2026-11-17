import { type Component, createMemo, For, Show } from "solid-js"
import {
  earningDirection,
  PEER_EARNINGS_LIMIT,
  PEER_EARNINGS_URL,
  PeerEarningsResponseSchema,
} from "@/api/peerEarnings"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { msg, T, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
import { getErrorStatus } from "@/types/errors"

export const PEER_EARNINGS_QUERY_KEY = "peerEarnings"

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})

/**
 * Agent earnings on Plans & usage (DITTO-2182): what published agents earned
 * from people messaging them, and what this account paid other people's
 * agents. Shown only once there is something to list: an account without the
 * feature sees nothing. An unexpected failed load is said, with a retry,
 * rather than looking like no earnings.
 */
export const PeerEarningsCard: Component = () => {
  const t = useT()
  const query = useDittoQuery({
    queryKey: PEER_EARNINGS_QUERY_KEY,
    url: PEER_EARNINGS_URL,
    schema: PeerEarningsResponseSchema,
    retry: false,
    staleTime: 60_000,
  })
  const data = () => queryData(query)
  const entries = () => data()?.entries ?? []
  // Rows keyed by what they show; two identical moves in the same
  // millisecond are numbered, so every row keeps a key of its own and an
  // entry arriving on top does not remount the others.
  const rows = createMemo(() => {
    const seen = new Map<string, number>()
    return entries().map((entry) => {
      const base = `${entry.at.getTime()}:${entry.kind}:${entry.credits}:${entry.label}`
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      return { entry, key: n === 1 ? base : `${base}#${n}` }
    })
  })
  // A refusal (signed out, feature off) shows nothing, like no earnings; any
  // other failed load is said, so it never looks like an empty history.
  const failed = () => {
    if (!query.isError || data()) return false
    const status = getErrorStatus(query.error)
    return status !== 401 && status !== 403 && status !== 404
  }

  return (
    <Show
      when={entries().length > 0}
      fallback={
        <Show when={failed()}>
          <SettingsGroup class="peer-earnings" title={<T>Agent earnings</T>}>
            <div
              class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
              role="alert"
              data-testid="peer-earnings-error"
            >
              <span class="text-muted-foreground">
                <T>Your agent earnings couldn't be loaded.</T>
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
              >
                <T>Try again</T>
              </Button>
            </div>
          </SettingsGroup>
        </Show>
      }
    >
      <SettingsGroup
        class="peer-earnings"
        title={<T>Agent earnings</T>}
        description={
          <T>
            Earned credits can be spent in Ditto. Cash-out isn't available yet.
          </T>
        }
      >
        <div
          class="flex flex-wrap gap-x-6 gap-y-1 px-4 py-3 text-sm"
          data-testid="peer-earnings-summary"
        >
          <span>
            <T>
              Earned:{" "}
              <Var name="earned">{data()?.balance_effect.earned.fee_label}</Var>
            </T>
          </span>
          <span class="text-muted-foreground">
            <T>
              Spent:{" "}
              <Var name="spent">{data()?.balance_effect.spent.fee_label}</Var>
            </T>
          </span>
        </div>
        <ul
          class="divide-y divide-border"
          aria-label={t(msg("Agent earnings"))}
        >
          <For each={rows()} keyed={(row) => row.key}>
            {(row) => {
              const entry = () => row().entry
              return (
                <li class="flex min-w-0 items-start justify-between gap-3 px-4 py-3 text-sm">
                  <div class="min-w-0">
                    <div class="break-words">{entry().label}</div>
                    <div class="text-xs text-muted-foreground">
                      {dateFormat.format(entry().at)}
                    </div>
                  </div>
                  <div
                    class={cn(
                      "shrink-0 text-right tabular-nums",
                      earningDirection(entry()) === "in"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-muted-foreground"
                    )}
                    title={entry().price.fee_label}
                    data-testid="peer-earnings-amount"
                  >
                    {earningDirection(entry()) === "in" ? "+" : "−"}
                    {entry().price.fee_usd}
                  </div>
                </li>
              )
            }}
          </For>
        </ul>
        <Show when={entries().length >= PEER_EARNINGS_LIMIT}>
          <p
            class="px-4 py-3 text-xs text-muted-foreground"
            data-testid="peer-earnings-capped"
          >
            <T>
              Your latest <Var name="count">{PEER_EARNINGS_LIMIT}</Var>. The
              totals above count all of them.
            </T>
          </p>
        </Show>
      </SettingsGroup>
    </Show>
  )
}

export default PeerEarningsCard
