import {
  AlertCircle,
  Clock3,
  Download,
  Loader2,
  ReceiptText,
  RefreshCw,
} from "lucide-solid"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Component,
  createEffect,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  BillingHistoryResponseSchema,
  type BillingPayment,
  downloadBillingInvoice,
  parseGoDate,
} from "@/api/v5/billing"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
import { formatCentsAsUsd } from "@/lib/money"
import { useAuth } from "@/hooks/useAuth"
import { toast } from "sonner-solid"

const STATUS_LABELS: Record<BillingPayment["status"], string> = {
  "payment.processing": "Processing",
  "payment.succeeded": "Succeeded",
  "payment.failed": "Failed",
  "payment.cancelled": "Cancelled",
}

const STATUS_BADGE_CLASSES: Record<BillingPayment["status"], string> = {
  "payment.processing":
    "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  "payment.succeeded":
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  "payment.failed": "border-destructive/30 bg-destructive/10 text-destructive",
  "payment.cancelled":
    "border-muted-foreground/30 bg-muted text-muted-foreground",
}

const SOURCE_LABELS: Record<string, string> = {
  manual: "Manual top-up",
  migration: "Migration",
  subscription: "Usage billing",
  auto_topup_setup: "Payment setup",
  auto_topup: "Usage billing",
}

interface BillingHistoryProps {
  framed?: boolean
  embedded?: boolean
}

const BillingHistory: Component<BillingHistoryProps> = (props) => {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const framed = () => props.framed ?? true
  const embedded = () => props.embedded ?? false
  let lastProfileSyncSignature = ""
  const historyQuery = useDittoQuery({
    queryKey: "billing-history",
    url: (userId) => `/api/v5/users/${userId}/billing/history?limit=20`,
    schema: BillingHistoryResponseSchema,
    staleTime: 5 * 1000,
    refetchInterval: 5 * 1000,
    refetchOnWindowFocus: true,
  })

  const payments = () => historyQuery.data?.payments ?? []

  createEffect(() => {
    const signature = payments()
      .map(
        (payment) =>
          `${payment.id}:${payment.status}:${parseGoDate(payment.updatedAt).getTime()}`
      )
      .join("|")
    if (!signature || signature === lastProfileSyncSignature) return
    lastProfileSyncSignature = signature
    const uid = user()?.uid
    if (!uid) return
    queryClient.invalidateQueries({ queryKey: ["user", uid] })
  })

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
            <div class="font-medium">Billing History</div>
            <p class="mt-1 text-sm text-muted-foreground">
              Payments, subscriptions, and invoices.
            </p>
          </div>
        </Show>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class={cn("h-8 w-8 shrink-0", embedded() && "ml-auto")}
          onClick={() => historyQuery.refetch()}
          aria-label="Refresh billing history"
          title="Refresh billing history"
        >
          <RefreshCw class="h-4 w-4" />
        </Button>
      </div>

      <Switch>
        <Match when={historyQuery.isLoading}>
          <div class="space-y-3">
            <Skeleton class="h-12 w-full rounded-md" />
            <Skeleton class="h-12 w-full rounded-md" />
            <Skeleton class="h-12 w-full rounded-md" />
          </div>
        </Match>
        <Match when={historyQuery.error}>
          <div
            class="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/5 p-3"
            role="alert"
          >
            <AlertCircle class="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div class="text-sm">
              <div class="font-medium text-foreground">
                Couldn&apos;t load billing history.
              </div>
              <div class="text-muted-foreground">
                {historyQuery.error?.message || "Try refreshing this panel."}
              </div>
            </div>
          </div>
        </Match>
        <Match when={payments().length === 0}>
          <div class="flex items-center gap-3 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            <ReceiptText class="h-4 w-4 shrink-0" />
            <span>No payments recorded yet.</span>
          </div>
        </Match>
        <Match when={payments().length > 0}>
          <div class="divide-y rounded-md border">
            <For each={payments()}>
              {(payment) => <BillingHistoryRow payment={payment} />}
            </For>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

interface BillingHistoryRowProps {
  payment: BillingPayment
}

const BillingHistoryRow: Component<BillingHistoryRowProps> = (props) => {
  const [downloadingInvoice, setDownloadingInvoice] = createSignal(false)
  const payment = () => props.payment
  const createdAt = () => parseGoDate(payment().createdAt)
  const amount = () => {
    const charged = payment().chargedAmountCents
    const nominal = payment().amountCents
    if (payment().source === "auto_topup_setup") {
      return formatCentsAsUsd(charged)
    }
    return formatCentsAsUsd(charged > 0 ? charged : nominal)
  }
  const sourceLabel = () =>
    SOURCE_LABELS[payment().source] || payment().source || "Credit purchase"
  const formattedDate = () =>
    new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(createdAt())
  const canDownloadInvoice = () =>
    payment().status === "payment.succeeded" &&
    payment().chargedAmountCents > 0 &&
    !!payment().providerPaymentId

  const handleDownloadInvoice = async () => {
    if (!canDownloadInvoice() || downloadingInvoice()) return
    setDownloadingInvoice(true)
    try {
      const blob = await downloadBillingInvoice(payment().providerPaymentId)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = `ditto-invoice-${payment().providerPaymentId}.pdf`
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Invoice download failed."
      )
    } finally {
      setDownloadingInvoice(false)
    }
  }

  return (
    <div class="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-medium text-sm">{amount()}</span>
          <Badge
            variant="outline"
            class={cn("rounded px-2", STATUS_BADGE_CLASSES[payment().status])}
          >
            {STATUS_LABELS[payment().status]}
          </Badge>
        </div>
        <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{sourceLabel()}</span>
          <Show when={payment().chargedCurrency}>
            <span aria-hidden="true">/</span>
            <span>{payment().chargedCurrency.toUpperCase()}</span>
          </Show>
        </div>
        <Show when={payment().errorMessage || payment().errorCode}>
          <div class="mt-1 text-xs text-destructive">
            {payment().errorMessage || payment().errorCode}
          </div>
        </Show>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <Show when={canDownloadInvoice()}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="h-8 gap-1 px-2 text-xs"
            onClick={handleDownloadInvoice}
            disabled={downloadingInvoice()}
          >
            <Show
              when={downloadingInvoice()}
              fallback={<Download class="h-3.5 w-3.5" />}
            >
              <Loader2 class="h-3.5 w-3.5 animate-spin" />
            </Show>
            Invoice
          </Button>
        </Show>
        <div class="flex items-center gap-1 text-xs text-muted-foreground">
          <Clock3 class="h-3.5 w-3.5" />
          <time dateTime={createdAt().toISOString()}>{formattedDate()}</time>
        </div>
      </div>
    </div>
  )
}

export default BillingHistory
