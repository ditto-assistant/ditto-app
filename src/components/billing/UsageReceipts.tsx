import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ExternalLink,
  ReceiptText,
  RefreshCw,
} from "lucide-solid"
import { Component, createSignal, For, Match, Show, Switch } from "solid-js"
import { ReceiptGroupsResponseSchema } from "@/api/v5/billing"
import type { ReceiptGroupItem, ReceiptLineItem } from "@/api/v5/billing"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 50
const DITTO_TOKENS_PER_DOLLAR = 1_000_000_000

const formatDittoTokenCost = (cost?: number | null) => {
  if (!cost) return "$0"
  const dollars = cost / DITTO_TOKENS_PER_DOLLAR
  if (dollars >= 0.01) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(dollars)
  }
  if (dollars >= 0.000001) {
    return `$${dollars.toFixed(6)}`
  }
  return `$${dollars.toExponential(2)}`
}

const formatMicroCents = (cost?: number | null) => {
  if (!cost) return ""
  const microCents = cost / 1_000
  if (microCents >= 100) return `${Math.round(microCents)} microcents`
  if (microCents >= 1) return `${microCents.toFixed(1)} microcents`
  return `${microCents.toFixed(3)} microcents`
}

const formatDuration = (seconds?: number | null) => {
  if (!seconds) return ""
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`
  const minutes = Math.floor(seconds / 60)
  const remainder = Math.round(seconds % 60)
  return `${minutes}m ${remainder}s`
}

const formatTimestamp = (value?: string) => {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

const providerLabel = (receipt: ReceiptLineItem) =>
  receipt.serviceName ||
  [receipt.provider, receipt.serviceType].filter(Boolean).join(" ") ||
  "Service"

const totalUsage = (receipt: ReceiptLineItem) => {
  const parts = []
  if (receipt.totalTokens) parts.push(`${receipt.totalTokens} tokens`)
  if (receipt.inputMediaTokens)
    parts.push(`${receipt.inputMediaTokens} input media`)
  if (receipt.outputAudioTokens)
    parts.push(`${receipt.outputAudioTokens} output audio`)
  if (receipt.cachedInputTokens || receipt.cachedInputMediaTokens) {
    const cached =
      (receipt.cachedInputTokens ?? 0) + (receipt.cachedInputMediaTokens ?? 0)
    parts.push(`${cached} cached`)
  }
  if (receipt.callDurationSeconds)
    parts.push(formatDuration(receipt.callDurationSeconds))
  if (receipt.numImages) parts.push(`${receipt.numImages} images`)
  if (receipt.numSearches) parts.push(`${receipt.numSearches} searches`)
  if (receipt.numApiCalls) parts.push(`${receipt.numApiCalls} API calls`)
  return parts.join(" / ")
}

interface UsageReceiptsProps {
  framed?: boolean
  embedded?: boolean
}

const UsageReceipts: Component<UsageReceiptsProps> = (props) => {
  const [page, setPage] = createSignal(1)
  const framed = () => props.framed ?? true
  const embedded = () => props.embedded ?? false
  const receiptsQuery = useDittoQuery({
    queryKey: ["usage-receipts", page()],
    url: (userId) =>
      `/api/v5/users/${userId}/receipts?page=${page()}&pageSize=${PAGE_SIZE}`,
    schema: ReceiptGroupsResponseSchema,
    staleTime: 15 * 1000,
    refetchOnWindowFocus: true,
  })

  const items = () => receiptsQuery.data?.items ?? []
  const hasPrevious = () => page() > 1
  const hasNext = () => items().length >= PAGE_SIZE

  return (
    <div
      class={cn(
        framed() ? "rounded-md border p-4" : "px-4 pb-4 pt-3",
        embedded() && "pt-2"
      )}
    >
      <div class="mb-3 flex items-center justify-between gap-3">
        <Show when={!embedded()}>
          <div>
            <div class="font-medium">Usage Receipts</div>
            <p class="mt-1 text-sm text-muted-foreground">
              Itemized usage by prompt or action.
            </p>
          </div>
        </Show>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class={cn("h-8 w-8 shrink-0", embedded() && "ml-auto")}
          onClick={() => receiptsQuery.refetch()}
          aria-label="Refresh usage receipts"
          title="Refresh usage receipts"
        >
          <RefreshCw class="h-4 w-4" />
        </Button>
      </div>

      <Switch>
        <Match when={receiptsQuery.isLoading}>
          <div class="space-y-3">
            <Skeleton class="h-20 w-full rounded-md" />
            <Skeleton class="h-20 w-full rounded-md" />
            <Skeleton class="h-20 w-full rounded-md" />
          </div>
        </Match>
        <Match when={receiptsQuery.error}>
          <div
            class="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/5 p-3"
            role="alert"
          >
            <AlertCircle class="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div class="text-sm">
              <div class="font-medium text-foreground">
                Couldn&apos;t load usage receipts.
              </div>
              <div class="text-muted-foreground">
                {receiptsQuery.error?.message || "Try refreshing this panel."}
              </div>
            </div>
          </div>
        </Match>
        <Match when={items().length === 0}>
          <div class="flex items-center gap-3 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            <ReceiptText class="h-4 w-4 shrink-0" />
            <span>No usage receipts recorded yet.</span>
          </div>
        </Match>
        <Match when={items().length > 0}>
          <div class="space-y-3">
            <For each={items()}>
              {(item) => <UsageReceiptGroup item={item} />}
            </For>
          </div>
        </Match>
      </Switch>

      <div class="mt-4 flex items-center justify-between gap-3 border-t pt-3">
        <div class="text-xs text-muted-foreground">Page {page()}</div>
        <div class="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!hasPrevious() || receiptsQuery.isFetching}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            <ChevronLeft class="mr-1 h-4 w-4" />
            Previous
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!hasNext() || receiptsQuery.isFetching}
            onClick={() => setPage((current) => current + 1)}
          >
            Next
            <ChevronRight class="ml-1 h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}

const UsageReceiptGroup: Component<{ item: ReceiptGroupItem }> = (props) => {
  const memoryViewer = useMemoryViewer()
  const item = () => props.item
  const grouped = () => !!item().memoryPairId
  const title = () => (grouped() ? "Prompt" : "Usage event")
  const occurredAt = () => formatTimestamp(item().occurredAt)

  return (
    <div class="rounded-md border">
      <div class="flex flex-col gap-3 border-b p-3 sm:flex-row sm:items-start sm:justify-between">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium">{title()}</span>
            <Badge variant="outline" class="rounded px-2">
              {item().receiptCount}{" "}
              {item().receiptCount === 1 ? "receipt" : "receipts"}
            </Badge>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>{formatDittoTokenCost(item().totalDittoTokenCost)}</span>
            <Show when={occurredAt()}>
              <span aria-hidden="true">/</span>
              <span class="inline-flex items-center gap-1">
                <Clock3 class="h-3.5 w-3.5" />
                {occurredAt()}
              </span>
            </Show>
          </div>
        </div>
        <Show when={item().memoryPairId}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="h-8 gap-1 px-2"
            disabled={memoryViewer.isSourcePairLoading(item().memoryPairId)}
            onClick={() =>
              memoryViewer.viewMemoryBySourcePairID(item().memoryPairId)
            }
          >
            <ExternalLink class="h-3.5 w-3.5" />
            Source
          </Button>
        </Show>
      </div>
      <div class="divide-y">
        <For each={item().receipts}>
          {(receipt) => <UsageReceiptLine receipt={receipt} />}
        </For>
      </div>
    </div>
  )
}

const UsageReceiptLine: Component<{ receipt: ReceiptLineItem }> = (props) => {
  const receipt = () => props.receipt
  const usage = () => totalUsage(receipt())
  return (
    <div class="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div class="min-w-0">
        <div class="font-medium">{providerLabel(receipt())}</div>
        <Show when={usage()}>
          <div class="mt-0.5 text-xs text-muted-foreground">{usage()}</div>
        </Show>
      </div>
      <div class="shrink-0 font-mono text-sm">
        <div>{formatDittoTokenCost(receipt().dittoTokenCost)}</div>
        <Show when={formatMicroCents(receipt().dittoTokenCost)}>
          {(microCents) => (
            <div class="mt-0.5 text-right text-[11px] text-muted-foreground">
              {microCents()}
            </div>
          )}
        </Show>
      </div>
    </div>
  )
}

export default UsageReceipts
