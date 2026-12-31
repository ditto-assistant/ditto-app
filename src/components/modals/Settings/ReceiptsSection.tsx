import { deepData, queryData } from "@/lib/queryData"
import "./UsageSettings.css"
import { ChevronLeft, ChevronRight } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import {
  type Receipt,
  type ReceiptLeg,
  type ReceiptPageAnchor,
  type ReceiptSummaryLine,
  snapshotReceiptAnchor,
} from "@/api/receipts"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import ErrorState from "@/components/ui/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { msg, T, useT, Var } from "@/i18n"
import { formatCreditAmount, formatUsageShare } from "@/lib/billingFormat"
import { readableModelName } from "@/lib/model-display-names"
import { formatSpendingUSD, TOKENS_PER_USD } from "@/lib/oauthSpendingConsent"
import { formatDateTime } from "@/lib/time"
import { useReceiptsPage } from "@/hooks/useReceiptsPage"

/** Receipts shown per page. Extra rows are fetched to know a next page exists. */
export const RECEIPTS_PAGE_SIZE = 25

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

const WINDOWS: { days: number; label: string }[] = [
  { days: 7, label: msg("Last 7 days") },
  { days: 30, label: msg("Last 30 days") },
  { days: 90, label: msg("Last 90 days") },
]

/** Formats a duration in seconds as compact human-readable compute time (e.g. "45s", "12m 30s", "1h 15m"). */
export function formatComputeDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total}s`
  const hours = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  }
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`
}

/** Builds the compute transparency subtitle: machine size (vCPU / RAM), duration, and hourly rate. */
export function formatComputeDetail(receipt: Receipt): string | null {
  const parts: string[] = []
  if (receipt.vcpu && receipt.memoryGiB) {
    const sizeLabel = receipt.machineSize ? `${receipt.machineSize} · ` : ""
    parts.push(`${sizeLabel}${receipt.vcpu} vCPU / ${receipt.memoryGiB} GiB`)
  } else if (receipt.machineSize) {
    parts.push(receipt.machineSize)
  }
  if (receipt.durationSeconds && receipt.durationSeconds > 0) {
    parts.push(formatComputeDuration(receipt.durationSeconds))
  }
  // Plan usage is shown as a share of the week, never as money.
  if (
    receipt.planShare === undefined &&
    receipt.hourlyRateMicroUsd &&
    receipt.hourlyRateMicroUsd > 0
  ) {
    parts.push(`$${(receipt.hourlyRateMicroUsd / 1_000_000).toFixed(3)}/hr`)
  }
  return parts.length > 0 ? parts.join(" · ") : null
}

/**
 * What a receipt paid for, in words. Named from the model id alone, not the
 * model catalog, so "claude-haiku-5-5" and "anthropic/claude-haiku-5.5" always
 * read the same.
 */
export function receiptTitle(receipt: Receipt): string {
  if (receipt.model) return readableModelName(receipt.model)
  return receipt.serviceName || receipt.provider || "—"
}

/** Who paid a Ditto-billed receipt on an account with weekly plan usage. */
function fundingLabel(receipt: Receipt): string {
  const credits = (receipt.walletCredits ?? 0) > 0
  if (receipt.planShare !== undefined && credits) {
    return msg("Plan usage and usage credits")
  }
  return credits ? msg("Usage credits") : msg("Plan usage")
}

/** Whether a summary line belongs to the active billing and app filters. */
const matchesFilters = (
  line: ReceiptSummaryLine,
  leg: string,
  app: string
): boolean =>
  (!leg || line.leg === leg) &&
  (!app || (app === "-" ? !line.appID : line.appID === app))

/** Calls in the window that match the active filters, from the summary. */
export function matchingCalls(
  summary: readonly ReceiptSummaryLine[],
  leg: string,
  app: string
): number {
  let total = 0
  for (const line of summary) {
    if (matchesFilters(line, leg, app)) total += line.calls
  }
  return total
}

/**
 * Where the credits went: every receipt on this account by billing leg
 * (Ditto-billed, your own provider keys — no Ditto charge — or covered by
 * Ditto) and by the app that spent them under your consent. Spend an app
 * sponsors itself never shows here; it lands on the sponsor's account.
 *
 * Lives on its own Settings page (Settings → Receipts) and pages through the
 * window instead of listing every call on Plans & usage.
 */
const ReceiptsSection: Component = () => {
  const t = useT()
  const formatCharge = (tokens: number) =>
    tokens > 0 && tokens < TOKENS_PER_USD / 10_000
      ? t(msg("Less than {{amount}}"), {
          amount: formatSpendingUSD(TOKENS_PER_USD / 10_000),
        })
      : formatSpendingUSD(tokens)
  // What a charge took: a share of the week's plan usage, Ditto usage credits,
  // or both. A charge with neither was paid by an earlier monthly allowance.
  const chargeParts = (charge: {
    planShare?: number
    walletCredits?: number
  }): string[] => {
    const parts: string[] = []
    if (charge.planShare !== undefined) {
      parts.push(
        t(msg("{{percent}} of weekly usage"), {
          percent: formatUsageShare(charge.planShare),
        })
      )
    }
    if ((charge.walletCredits ?? 0) > 0) {
      parts.push(
        t(msg("{{amount}} Ditto usage credits"), {
          amount: formatCreditAmount(charge.walletCredits),
        })
      )
    }
    return parts.length > 0 ? parts : [t(msg("Included in your plan"))]
  }
  const { user } = useAuth()
  const [leg, setLegSignal] = createSignal<ReceiptLeg>("")
  const [app, setAppSignal] = createSignal("")
  const [days, setDaysSignal] = createSignal(30)
  // One anchor per page opened in this browsing session; the last is the page
  // on screen. Each later page lists receipts older than the last row of the
  // page before it, so receipts written while someone pages through never
  // repeat a row or push one out of view.
  const FIRST_PAGE: ReceiptPageAnchor[] = [{ offset: 0 }]
  const [anchors, setAnchors] = createSignal<ReceiptPageAnchor[]>(FIRST_PAGE)
  const page = () => anchors().length - 1
  // Every filter change starts again from the first page.
  const setLeg = (value: ReceiptLeg) => {
    setLegSignal(value)
    setAnchors(FIRST_PAGE)
  }
  const setApp = (value: string) => {
    setAppSignal(value)
    setAnchors(FIRST_PAGE)
  }
  const setDays = (value: number) => {
    setDaysSignal(value)
    setAnchors(FIRST_PAGE)
  }
  const query = useReceiptsPage(() => ({
    leg: leg(),
    app: app(),
    days: days(),
    page: page(),
    pageSize: RECEIPTS_PAGE_SIZE,
    anchor: anchors()[page()]!,
  }))
  const data = () => (query.isSuccess ? queryData(query) : undefined)
  const rows = () => data()?.receipts ?? []
  const hasNext = () => data()?.hasNext === true
  const loadingPage = () => query.isPlaceholderData === true
  const [apps, setApps] = createSignal<[string, string][]>([])
  createEffect(
    () => user()?.uid,
    () => {
      setApps([])
      setAppSignal("")
      setLegSignal("")
      setAnchors(FIRST_PAGE)
    }
  )
  createEffect(
    () => deepData(data()?.summary),
    (summary) => {
      if (!summary) return
      // Options outlive individual filter responses so loading, empty results,
      // and errors never remove the focused select or its reset option.
      setApps((previous) => {
        const seen = new Map(previous)
        for (const line of summary) {
          if (line.appID) seen.set(line.appID, line.appName || line.appID)
        }
        return [...seen.entries()]
      })
    }
  )
  // The summary covers the whole window whatever the filters are, so narrow it
  // here: totals for other receipts would contradict the list below them.
  const totals = createMemo(() => {
    const out: Record<
      string,
      {
        tokens: number
        calls: number
        planShare: number
        walletCredits: number
      }
    > = {}
    for (const line of data()?.summary ?? []) {
      if (!matchesFilters(line, leg(), app())) continue
      const entry = (out[line.leg] ??= {
        tokens: 0,
        calls: 0,
        planShare: 0,
        walletCredits: 0,
      })
      entry.tokens += line.dittoTokens
      entry.planShare += line.planShare ?? 0
      entry.walletCredits += line.walletCredits ?? 0
      entry.calls += line.calls
    }
    return out
  })
  // A weekly plan pays before the balance does, so any weekly share in the
  // window means this account is on weekly usage. Other accounts keep amounts.
  const weekly = createMemo(() =>
    (data()?.summary ?? []).some((line) => (line.planShare ?? 0) > 0)
  )
  // Ranges describe the rows on screen. While the next page loads those are
  // still the previous page's rows, so read the count that page carries
  // rather than the page just requested. It counts rows actually shown, so a
  // page that came back empty does not push later ranges ahead.
  const shownOffset = () => data()?.shownBefore ?? 0
  const firstRow = () => shownOffset() + 1
  const lastRow = () => shownOffset() + rows().length
  // The summary is per (leg, app) for the whole window, so it gives a total
  // for the active filters. Show it only when it agrees with what was listed.
  const total = () => {
    const count = matchingCalls(data()?.summary ?? [], leg(), app())
    // With a next page the total must exceed what is listed; on the last page
    // it must equal it.
    if (hasNext() ? count <= lastRow() : count !== lastRow()) return null
    return count
  }
  let tableTop: HTMLDivElement | undefined
  const shownPage = () => data()?.page ?? page()
  const atFirstPage = () => shownPage() === 0
  // The pager stays when a later page fails to load, so its focused button
  // survives and Previous leads back.
  const showPager = () =>
    query.isError
      ? !atFirstPage()
      : query.isSuccess && (!atFirstPage() || hasNext())
  // The buttons stay focusable while a page loads (aria-disabled, not
  // disabled), so keyboard focus never falls back to the document.
  const goNext = () => {
    const shown = data()
    if (loadingPage() || !shown?.hasNext) return
    const nextAnchor = snapshotReceiptAnchor(shown.nextAnchor)
    setAnchors((current) => [...current.slice(0, shown.page + 1), nextAnchor])
    tableTop?.scrollIntoView?.({ block: "nearest" })
  }
  const goPrevious = () => {
    if (loadingPage() || page() === 0) return
    setAnchors((current) => current.slice(0, -1))
    tableTop?.scrollIntoView?.({ block: "nearest" })
  }

  return (
    <section class="receipts-settings min-w-0" aria-label={t(msg("Receipts"))}>
      <div class="receipt-filters flex min-w-0 flex-wrap items-center gap-2">
        <div
          class="flex min-w-0 flex-wrap gap-2"
          role="group"
          aria-label={t(msg("Billing"))}
        >
          <For each={LEG_FILTERS}>
            {(f) => (
              <Button
                size="sm"
                variant={leg() === f.id ? "default" : "outline"}
                aria-pressed={leg() === f.id ? "true" : "false"}
                onClick={() => setLeg(f.id)}
              >
                {t(f.label)}
              </Button>
            )}
          </For>
        </div>
        <div class="receipt-selects ml-auto flex min-w-0 flex-wrap items-center gap-2">
          <select
            class="h-11 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
            value={String(days())}
            onChange={(e) => setDays(Number(e.currentTarget.value))}
            aria-label={t(msg("Time range"))}
          >
            <For each={WINDOWS}>
              {(w) => <option value={String(w.days)}>{t(w.label)}</option>}
            </For>
          </select>
          <label class="receipt-app-filter flex min-w-0 items-center gap-2 text-sm">
            <span class="text-muted-foreground">
              <T>App</T>
            </span>
            <select
              class="h-11 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
              value={app()}
              onChange={(e) => setApp(e.currentTarget.value)}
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
      </div>

      <div
        class={[
          "receipts-results transition-opacity",
          { "opacity-60": loadingPage() },
        ]}
        aria-busy={loadingPage() ? "true" : "false"}
      >
        <Show when={query.isSuccess && Object.keys(totals()).length > 0}>
          <dl class="receipt-totals mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            <For each={Object.entries(totals())}>
              {([legId, entry]) => (
                <div class="rounded-md border bg-background/60 px-3 py-2">
                  <dt class="text-xs text-muted-foreground">
                    {t(LEG_LABELS[legId] ?? legId)}
                  </dt>
                  <dd class="font-medium">
                    <Show
                      when={legId === "ditto" && weekly()}
                      fallback={
                        legId === "ditto"
                          ? formatCharge(entry.tokens)
                          : t(msg("No Ditto charge"))
                      }
                    >
                      <For
                        each={chargeParts({
                          ...entry,
                          planShare: entry.planShare || undefined,
                        })}
                      >
                        {(part) => <div>{part}</div>}
                      </For>
                    </Show>
                  </dd>
                  <dd class="text-xs text-muted-foreground">
                    {entry.calls === 1
                      ? t(msg("1 call"))
                      : t(msg("{{count}} calls"), {
                          count: entry.calls.toLocaleString(),
                        })}
                  </dd>
                </div>
              )}
            </For>
          </dl>
        </Show>

        <div ref={(el) => (tableTop = el)} class="scroll-mt-4" />
        <Show when={query.isPending}>
          <div class="mt-4 space-y-2">
            <Skeleton class="h-8 w-full" />
            <Skeleton class="h-8 w-full" />
            <Skeleton class="h-8 w-full" />
          </div>
        </Show>
        <Show when={query.isError}>
          <div class="mt-4">
            <ErrorState
              title={t(msg("Couldn't load receipts"))}
              message={query.error?.message ?? ""}
              onRetry={() => void query.refetch()}
            />
          </div>
        </Show>
        <Show when={query.isSuccess && rows().length === 0}>
          <p class="mt-4 text-sm text-muted-foreground">
            <Show
              when={atFirstPage()}
              fallback={<T>No more receipts in this window.</T>}
            >
              <T>No receipts in this window.</T>
            </Show>
          </p>
        </Show>
        <Show when={query.isSuccess && rows().length > 0}>
          <div class="receipts-table-wrap mt-4 overflow-x-auto">
            <table class="receipts-table w-full text-left text-sm">
              <thead class="text-xs text-muted-foreground">
                <tr>
                  <th class="py-2 pr-3 font-medium">
                    <T>When</T>
                  </th>
                  <th class="py-2 pr-3 font-medium">
                    <T>What</T>
                  </th>
                  <th class="py-2 pr-3 font-medium">
                    <T>Billing</T>
                  </th>
                  <th class="py-2 text-right font-medium">
                    <T>Cost</T>
                  </th>
                </tr>
              </thead>
              <tbody>
                <For each={rows()} keyed={(r) => r.id}>
                  {(r) => (
                    <tr class="border-t">
                      <td class="py-2 pr-3 whitespace-nowrap text-muted-foreground">
                        {formatDateTime(r().timestamp)}
                      </td>
                      <td class="py-2 pr-3">
                        <div class="break-words" title={r().model || undefined}>
                          {receiptTitle(r())}
                        </div>
                        <Show when={formatComputeDetail(r())}>
                          {(detail) => (
                            <div class="text-xs text-muted-foreground tabular-nums">
                              {detail()}
                              <Show when={r().provider}>
                                {` · ${r().provider}`}
                              </Show>
                            </div>
                          )}
                        </Show>
                        <Show when={(r().receiptCount ?? 1) > 1}>
                          <div class="text-xs text-muted-foreground">
                            {t(msg("{{count}} calls"), {
                              count: r().receiptCount!.toLocaleString(),
                            })}
                          </div>
                        </Show>
                        <Show when={r().appID}>
                          <div class="text-xs text-muted-foreground">
                            <T>
                              via{" "}
                              <Var>
                                {apps().find(([id]) => id === r().appID)?.[1] ??
                                  r().appID}
                              </Var>
                            </T>
                            <Show when={r().billing === "sponsor"}>
                              {" · "}
                              <T>sponsored</T>
                            </Show>
                          </div>
                        </Show>
                      </td>
                      <td class="py-2 pr-3 whitespace-nowrap">
                        {weekly() && r().leg === "ditto"
                          ? t(fundingLabel(r()))
                          : t(LEG_LABELS[r().leg] ?? r().leg)}
                      </td>
                      <td class="py-2 text-right whitespace-nowrap tabular-nums">
                        <Show
                          when={weekly() && r().leg === "ditto"}
                          fallback={
                            r().leg === "ditto"
                              ? formatCharge(r().dittoTokens)
                              : t(msg("—"))
                          }
                        >
                          <For each={chargeParts(r())}>
                            {(part) => <div>{part}</div>}
                          </For>
                        </Show>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
        <Show when={showPager()}>
          <nav
            class="receipts-pager mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm"
            aria-label={t(msg("Receipts pages"))}
          >
            <span class="text-muted-foreground tabular-nums" aria-live="polite">
              <Show
                when={rows().length > 0}
                fallback={
                  <T>
                    Page <Var>{shownPage() + 1}</Var>
                  </T>
                }
              >
                <Show
                  when={total()}
                  fallback={
                    <T>
                      <Var>{firstRow()}</Var>–<Var>{lastRow()}</Var>
                    </T>
                  }
                >
                  {(count) => (
                    <T>
                      <Var>{firstRow()}</Var>–<Var>{lastRow()}</Var> of{" "}
                      <Var>{count().toLocaleString()}</Var>
                    </T>
                  )}
                </Show>
              </Show>
            </span>
            <span class="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                aria-disabled={
                  atFirstPage() || loadingPage() ? "true" : "false"
                }
                class="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                onClick={() => {
                  if (!atFirstPage()) goPrevious()
                }}
              >
                <ChevronLeft class="h-4 w-4" />
                <T>Previous</T>
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-disabled={!hasNext() || loadingPage() ? "true" : "false"}
                class="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                onClick={() => {
                  if (hasNext()) goNext()
                }}
              >
                <T>Next</T>
                <ChevronRight class="h-4 w-4" />
              </Button>
            </span>
          </nav>
        </Show>
      </div>
    </section>
  )
}

export default ReceiptsSection
