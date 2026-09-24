import "./V2UsageSettings.css"
import { Receipt as ReceiptIcon } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  Show,
} from "solid-js"
import {
  type ReceiptLeg,
  receiptsPath,
  ReceiptsResponseSchema,
} from "@/api/receipts"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import ErrorState from "@/components/ui/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { msg, T, useT, Var } from "@/i18n"
import { formatSpendingUSD } from "@/lib/oauthSpendingConsent"
import { formatDateTime } from "@/lib/time"
import { useDittoQuery } from "@/lib/useDittoQuery"

const LEG_LABELS: Record<string, string> = {
  ditto: msg("Ditto-billed"),
  byok: msg("Your own keys"),
  covered: msg("Covered by Ditto"),
}

const LEG_FILTERS: { id: ReceiptLeg; label: string }[] = [
  { id: "", label: msg("All") },
  { id: "ditto", label: msg("Ditto-billed") },
  { id: "byok", label: msg("Your own keys") },
  { id: "covered", label: msg("Covered") },
]
const PAGE_SIZE = 10

/**
 * Where the credits went: every receipt on this account by billing leg
 * (Ditto-billed, your own provider keys — no Ditto charge — or covered by
 * Ditto) and by the app that spent them under your consent. Spend an app
 * sponsors itself never shows here; it lands on the sponsor's account.
 */
const ReceiptsSection: Component = () => {
  const t = useT()
  const { user } = useAuth()
  const [leg, setLeg] = createSignal<ReceiptLeg>("")
  const [app, setApp] = createSignal("")
  const [page, setPage] = createSignal(0)
  const query = useDittoQuery({
    queryKey: () => ["me-receipts", leg(), app(), page()],
    url: () =>
      receiptsPath({
        leg: leg(),
        app: app(),
        limit: PAGE_SIZE + 1,
        offset: page() * PAGE_SIZE,
      }),
    schema: ReceiptsResponseSchema,
    staleTime: 30_000,
  })
  const data = () => (query.isSuccess ? query.data : undefined)
  const [apps, setApps] = createSignal<[string, string][]>([])
  createEffect(
    on(
      () => user()?.uid,
      () => {
        setApps([])
        setApp("")
        setLeg("")
        setPage(0)
      }
    )
  )
  createEffect(() => {
    if (!query.isSuccess) return
    const summary = query.data?.summary ?? []
    // Options outlive individual filter responses so loading, empty results,
    // and errors never remove the focused select or its reset option.
    setApps((previous) => {
      const seen = new Map(previous)
      for (const line of summary) {
        if (line.appID) seen.set(line.appID, line.appName || line.appID)
      }
      return [...seen.entries()]
    })
  })
  const totals = createMemo(() => {
    const out: Record<string, number> = {}
    for (const line of data()?.summary ?? []) {
      out[line.leg] = (out[line.leg] ?? 0) + line.dittoTokens
    }
    return out
  })
  const receipts = () => data()?.receipts.slice(0, PAGE_SIZE) ?? []
  const hasNext = () => (data()?.receipts.length ?? 0) > PAGE_SIZE

  return (
    <section class="v2-receipts-settings min-w-0 rounded-lg border bg-card/80 p-5 shadow-sm">
      <div class="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <h3 class="flex items-center gap-2 text-base font-semibold">
            <ReceiptIcon class="h-4 w-4 text-primary" />
            <T>Receipts</T>
          </h3>
          <p class="mt-1 text-sm text-muted-foreground">
            <T>
              Last 30 days. Ditto-billed spend comes out of your balance; your
              own keys are billed by that provider, not Ditto; covered calls
              cost you nothing. Apps you authorized to spend are listed by name.
            </T>
          </p>
        </div>
      </div>

      <div class="v2-receipt-filters mt-3 flex min-w-0 flex-wrap items-center gap-2">
        <For each={LEG_FILTERS}>
          {(f) => (
            <Button
              size="sm"
              variant={leg() === f.id ? "default" : "outline"}
              aria-pressed={leg() === f.id}
              onClick={() => {
                setPage(0)
                setLeg(f.id)
              }}
            >
              {t(f.label)}
            </Button>
          )}
        </For>
        <label class="v2-receipt-app-filter ml-auto flex min-w-0 items-center gap-2 text-sm">
          <span class="text-muted-foreground">
            <T>App</T>
          </span>
          <select
            class="h-11 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
            value={app()}
            onChange={(e) => {
              setPage(0)
              setApp(e.currentTarget.value)
            }}
            aria-label={t(msg("Filter receipts by app"))}
          >
            <option value="">{t(msg("Everything"))}</option>
            <option value="-">{t(msg("Ditto only (no app)"))}</option>
            <For each={apps()}>
              {([id, name]) => <option value={id}>{name}</option>}
            </For>
          </select>
        </label>
      </div>

      <Show when={query.isSuccess && Object.keys(totals()).length > 0}>
        <dl class="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          <For each={Object.entries(totals())}>
            {([legId, tokens]) => (
              <div class="rounded-md border bg-background/60 px-3 py-2">
                <dt class="text-xs text-muted-foreground">
                  {t(LEG_LABELS[legId] ?? legId)}
                </dt>
                <dd class="font-medium">
                  {legId === "ditto"
                    ? formatSpendingUSD(tokens)
                    : t(msg("No Ditto charge"))}
                </dd>
              </div>
            )}
          </For>
        </dl>
      </Show>

      <Show when={query.isPending}>
        <div class="mt-3 space-y-2">
          <Skeleton class="h-8 w-full" />
          <Skeleton class="h-8 w-full" />
        </div>
      </Show>
      <Show when={query.isError}>
        <div class="mt-3">
          <ErrorState
            title={t(msg("Couldn't load receipts"))}
            message={query.error?.message ?? ""}
            onRetry={() => void query.refetch()}
          />
        </div>
      </Show>
      <Show when={query.isSuccess && receipts().length === 0}>
        <p class="mt-3 text-sm text-muted-foreground">
          {page() === 0
            ? t(msg("No receipts in this window."))
            : t(msg("No more receipts."))}
        </p>
      </Show>
      <Show when={query.isSuccess && receipts().length > 0}>
        <div class="mt-3 overflow-x-auto">
          <table class="v2-receipts-table w-full text-left text-sm">
            <thead class="text-xs text-muted-foreground">
              <tr>
                <th class="py-1 pr-3 font-medium">
                  <T>When</T>
                </th>
                <th class="py-1 pr-3 font-medium">
                  <T>What</T>
                </th>
                <th class="py-1 pr-3 font-medium">
                  <T>Billing</T>
                </th>
                <th class="py-1 pr-3 text-right font-medium">
                  <T>Cost</T>
                </th>
              </tr>
            </thead>
            <tbody>
              <For each={receipts()}>
                {(r) => (
                  <tr class="border-t">
                    <td class="py-1.5 pr-3 whitespace-nowrap text-muted-foreground">
                      {formatDateTime(r.timestamp)}
                    </td>
                    <td class="py-1.5 pr-3">
                      <div class="break-words">
                        {r.model || r.serviceName || "—"}
                      </div>
                      <Show when={r.appID}>
                        <div class="text-xs text-muted-foreground">
                          <T>
                            via{" "}
                            <Var>
                              {apps().find(([id]) => id === r.appID)?.[1] ??
                                r.appID}
                            </Var>
                          </T>
                          <Show when={r.billing === "sponsor"}>
                            {" · "}
                            <T>sponsored</T>
                          </Show>
                        </div>
                      </Show>
                    </td>
                    <td class="py-1.5 pr-3 whitespace-nowrap">
                      {t(LEG_LABELS[r.leg] ?? r.leg)}
                    </td>
                    <td class="py-1.5 text-right whitespace-nowrap">
                      {r.leg === "ditto"
                        ? formatSpendingUSD(r.dittoTokens)
                        : t(msg("—"))}
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
      <Show when={query.isSuccess && (page() > 0 || hasNext())}>
        <nav
          class="v2-receipts-pagination"
          aria-label={t(msg("Receipt pages"))}
        >
          <Button
            variant="outline"
            disabled={page() === 0}
            onClick={() => setPage((current) => Math.max(0, current - 1))}
          >
            <T>Previous</T>
          </Button>
          <span aria-live="polite">
            <T>Page</T> {page() + 1}
          </span>
          <Button
            variant="outline"
            disabled={!hasNext()}
            onClick={() => setPage((current) => current + 1)}
          >
            <T>Next</T>
          </Button>
        </nav>
      </Show>
    </section>
  )
}

export default ReceiptsSection
