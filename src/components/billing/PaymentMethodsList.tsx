import { useQueryClient } from "@tanstack/solid-query"
import { CreditCard, Plus, Star, Trash2 } from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  deletePaymentMethod,
  PaymentMethodsListResponseSchema,
  type PaymentMethodView,
  setDefaultPaymentMethod,
} from "@/api/v5/billing"
import AddPaymentMethodDialog from "@/components/billing/AddPaymentMethodDialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import ErrorState from "@/components/ui/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { track } from "@/lib/analytics"
import { useDittoQuery } from "@/lib/useDittoQuery"

const BRAND_LABEL: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
  diners: "Diners Club",
  jcb: "JCB",
  unionpay: "UnionPay",
  unknown: "Card",
}

function formatBrand(brand: string): string {
  const key = brand.toLowerCase()
  return BRAND_LABEL[key] ?? brand.charAt(0).toUpperCase() + brand.slice(1)
}

function formatExpiry(month: number, year: number): string {
  const mm = String(month).padStart(2, "0")
  const yy = String(year % 100).padStart(2, "0")
  return `${mm}/${yy}`
}

interface PaymentMethodsListProps {
  /** Optional callback for when the list state changes (for parent refresh). */
  onChange?: () => void
}

/**
 * Saved payment methods card. Reads `/api/v5/.../payment-methods`, lets the
 * user set a default, remove a card (with confirmation), or add a new one
 * via SetupIntent. After every mutation we invalidate the list query so the
 * UI reflects the new state immediately.
 */
const PaymentMethodsList: Component<PaymentMethodsListProps> = (props) => {
  const { user: authUser } = useAuth()
  const queryClient = useQueryClient()
  const { showConfirmationDialog, hideConfirmationDialog } =
    useConfirmationDialog()
  const [pendingId, setPendingId] = createSignal<string | null>(null)
  const [showAddDialog, setShowAddDialog] = createSignal(false)

  const paymentMethods = useDittoQuery({
    queryKey: "payment-methods",
    url: (uid) => `/api/v5/users/${uid}/billing/payment-methods`,
    schema: PaymentMethodsListResponseSchema,
    staleTime: 60 * 1000,
    fallback: { paymentMethods: [] },
  })

  const invalidate = async () => {
    const uid = authUser()?.uid
    if (!uid) return
    await queryClient.invalidateQueries({
      queryKey: ["payment-methods", uid],
    })
    // Also bust the user profile cache so `hasPaymentMethod` refreshes.
    await queryClient.invalidateQueries({ queryKey: ["user", uid] })
    props.onChange?.()
  }

  const handleSetDefault = async (pm: PaymentMethodView) => {
    if (pm.isDefault) return
    setPendingId(pm.id)
    try {
      await setDefaultPaymentMethod(pm.id)
      track("billing", { action: "set_default_pm" })
      toast.success("Default card updated.")
      await invalidate()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to update default card."
      )
    } finally {
      setPendingId(null)
    }
  }

  const handleDelete = (pm: PaymentMethodView) => {
    showConfirmationDialog({
      title: "Remove card?",
      variant: "destructive",
      confirmLabel: "Remove",
      content: (
        <p class="text-sm text-muted-foreground">
          {formatBrand(pm.brand)} ending in {pm.last4} will be detached from
          your account.{" "}
          <Show when={pm.isDefault}>
            This is your default card — you'll need to add another before
            auto-topup can run.
          </Show>
        </p>
      ),
      onConfirm: async () => {
        hideConfirmationDialog()
        setPendingId(pm.id)
        try {
          await deletePaymentMethod(pm.id)
          track("billing", { action: "delete_pm" })
          toast.success("Card removed.")
          await invalidate()
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : "Failed to remove card."
          )
        } finally {
          setPendingId(null)
        }
      },
    })
  }

  return (
    <Card>
      <CardHeader class="flex flex-row items-center justify-between gap-2">
        <CardTitle>Saved cards</CardTitle>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setShowAddDialog(true)}
        >
          <Plus class="h-4 w-4 mr-1" />
          Add card
        </Button>
      </CardHeader>
      <CardContent class="space-y-3">
        <Show
          when={!paymentMethods.isLoading}
          fallback={
            <div class="space-y-2">
              <Skeleton class="h-14 w-full" />
              <Skeleton class="h-14 w-full" />
            </div>
          }
        >
          <Show
            when={paymentMethods.error}
            fallback={
              <Show
                when={(paymentMethods.data?.paymentMethods.length ?? 0) > 0}
                fallback={
                  <div class="rounded-md border border-dashed p-4 text-center">
                    <CreditCard class="h-6 w-6 mx-auto text-muted-foreground" />
                    <p class="mt-2 text-sm text-muted-foreground">
                      No saved cards. Add one to enable auto-topup.
                    </p>
                  </div>
                }
              >
                <ul class="space-y-2">
                  <For each={paymentMethods.data?.paymentMethods ?? []}>
                    {(pm: PaymentMethodView) => (
                      <li class="flex items-center justify-between gap-2 rounded-md border p-3">
                        <div class="flex items-center gap-3 min-w-0">
                          <div class="flex h-8 w-12 shrink-0 items-center justify-center rounded bg-muted text-xs font-semibold uppercase tracking-wide">
                            {pm.brand.slice(0, 4)}
                          </div>
                          <div class="min-w-0">
                            <div class="flex items-center gap-2">
                              <span class="text-sm font-medium truncate">
                                {formatBrand(pm.brand)} •••• {pm.last4}
                              </span>
                              <Show when={pm.isDefault}>
                                <Badge variant="secondary" class="text-xs">
                                  Default
                                </Badge>
                              </Show>
                            </div>
                            <p class="text-xs text-muted-foreground">
                              Exp {formatExpiry(pm.expMonth, pm.expYear)}
                            </p>
                          </div>
                        </div>
                        <div class="flex items-center gap-1">
                          <Show when={!pm.isDefault}>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => handleSetDefault(pm)}
                              disabled={pendingId() === pm.id}
                              aria-label={`Make ${formatBrand(pm.brand)} ending in ${pm.last4} the default card`}
                            >
                              <Star class="h-4 w-4 mr-1" />
                              Make default
                            </Button>
                          </Show>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => handleDelete(pm)}
                            disabled={pendingId() === pm.id}
                            aria-label={`Remove ${formatBrand(pm.brand)} ending in ${pm.last4}`}
                          >
                            <Trash2 class="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            }
          >
            <ErrorState
              icon={<CreditCard class="h-6 w-6 text-destructive" />}
              title="Couldn't load saved cards"
              message={
                paymentMethods.error instanceof Error
                  ? paymentMethods.error.message
                  : "Try again in a moment."
              }
              onRetry={() => paymentMethods.refetch?.()}
              retryLabel="Retry"
            />
          </Show>
        </Show>
      </CardContent>
      <Show when={showAddDialog()}>
        <AddPaymentMethodDialog
          onClose={() => setShowAddDialog(false)}
          onSuccess={async () => {
            setShowAddDialog(false)
            await invalidate()
          }}
        />
      </Show>
    </Card>
  )
}

export default PaymentMethodsList
