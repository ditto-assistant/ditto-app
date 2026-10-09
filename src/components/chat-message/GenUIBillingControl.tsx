import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createSignal,
  on,
  onCleanup,
  Show,
} from "solid-js"
import { CompaniesListSchema } from "@/api/companies"
import AutoTopUpCard from "@/components/modals/Settings/AutoTopUpCard"
import CreditTopUpCard from "@/components/modals/Settings/CreditTopUpCard"
import NativeRevenueCatBillingCard from "@/components/modals/Settings/NativeRevenueCatBillingCard"
import OrgSpendControlsCard from "@/components/modals/Settings/OrgSpendControlsCard"
import ResourcePlanCard from "@/components/modals/Settings/ResourcePlanCard"
import ResourceUsageCard from "@/components/modals/Settings/ResourceUsageCard"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { T } from "@/i18n"
import { invalidateBillingQueries } from "@/lib/invalidateBillingQueries"
import { isNativePlatform } from "@/lib/platform"
import { useDittoQuery } from "@/lib/useDittoQuery"
import type { GenUIBillingControl as BillingControl } from "./genUIProtocol"

const BillingPanel: Component<{ control: BillingControl }> = (props) => {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const billing = useResourceBilling(() => props.control.companyId)
  const companies = useDittoQuery({
    queryKey: "companies",
    url: "/api/v5/companies",
    schema: CompaniesListSchema,
    enabled: () => !!props.control.companyId && !!user()?.uid,
    staleTime: 0,
  })
  const [view, setView] = createSignal(props.control.view)
  createEffect(on(() => props.control.view, setView))
  const companyRole = () =>
    companies.isSuccess
      ? companies.data.companies.find(
          (company) => company.id === props.control.companyId
        )?.role
      : undefined
  const permissionPending = () =>
    !!props.control.companyId &&
    !billing.snapshot()?.ownerFunded &&
    !companies.isError &&
    !companies.isSuccess
  const permissionFailed = () =>
    !!props.control.companyId &&
    !billing.snapshot()?.ownerFunded &&
    companies.isError
  const canManage = () => {
    if (!billing.query.isSuccess || !billing.snapshot()?.enabled) return false
    if (!props.control.companyId) return true
    // Only the resolved wallet owner can authorize spending. An absent UID
    // is incomplete authority, not a grant to the organization owner/admin.
    if (billing.snapshot()?.ownerFunded)
      return billing.snapshot()?.fundingOwnerUID === user()?.uid
    return companyRole() === "owner" || companyRole() === "admin"
  }
  const canManageOrgFunding = () =>
    canManage() &&
    (billing.snapshot()?.ownerFunded || companyRole() === "owner")
  const allowanceExhausted = () => {
    const allowance = billing.snapshot()?.flexibleAllowance
    return (
      !!allowance &&
      allowance.granted > 0 &&
      allowance.used + allowance.reserved >= allowance.granted
    )
  }
  return (
    <div class="space-y-3" data-billing-control={view()}>
      <p class="text-sm">
        <T>
          Prices, balances and permissions are refreshed from your account.
          Opening this card does not authorize a payment.
        </T>
      </p>
      <div class="flex flex-wrap gap-2">
        <Button
          variant="outline"
          aria-pressed={view() === "overview"}
          onClick={() => setView("overview")}
        >
          <T>Usage</T>
        </Button>
        <Button
          variant="outline"
          aria-pressed={view() === "plans"}
          onClick={() => setView("plans")}
        >
          <T>Compare plans</T>
        </Button>
        <Button
          variant="outline"
          aria-pressed={view() === "topup"}
          onClick={() => setView("topup")}
        >
          <T>Credits and auto-top-up</T>
        </Button>
        <Button
          variant="outline"
          onClick={() => void queryClient.invalidateQueries()}
        >
          <T>Refresh billing</T>
        </Button>
      </div>
      <Show when={billing.query.isPending}>
        <p role="status">
          <T>Checking account billing access…</T>
        </p>
      </Show>
      <Show when={billing.query.isError}>
        <p role="alert">
          <T>
            Billing access could not be verified. Financial actions remain
            unavailable.
          </T>
        </p>
      </Show>
      <Show when={billing.query.isSuccess && billing.snapshot()}>
        <Show when={allowanceExhausted()}>
          <p role="status">
            <T>
              Your included allowance is used or reserved. Compare the next
              plan's total price and resource limits, or authorize wallet
              spending within your budget. An upgrade may cost more than usage
              credits alone.
            </T>
          </p>
        </Show>
        <Show when={view() === "overview"}>
          <ResourceUsageCard
            companyId={props.control.companyId}
            canManage={canManage()}
          />
          <Show when={props.control.companyId}>
            {(companyId) => (
              <OrgSpendControlsCard
                companyId={companyId()}
                canManage={canManageOrgFunding()}
                creditUnitsPerUSD={billing.snapshot()?.creditUnitsPerUSD ?? 0}
                onFundingChanged={() => void queryClient.invalidateQueries()}
              />
            )}
          </Show>
        </Show>
        <Show when={view() === "plans"}>
          <Show
            when={isNativePlatform() && !props.control.companyId}
            fallback={
              <Show
                when={!isNativePlatform()}
                fallback={
                  <p role="status">
                    <T>
                      Org plan changes are available in web billing controls.
                    </T>
                  </p>
                }
              >
                <ResourcePlanCard
                  companyId={props.control.companyId}
                  canManage={canManage()}
                />
              </Show>
            }
          >
            <NativeRevenueCatBillingCard embedded />
          </Show>
        </Show>
        <Show when={view() === "topup" && canManage()}>
          <Show
            when={!isNativePlatform() || !props.control.companyId}
            fallback={
              <p role="status">
                <T>
                  Org credit purchases are available in the web billing
                  controls.
                </T>
              </p>
            }
          >
            <CreditTopUpCard
              showBalance={!props.control.companyId}
              companyId={props.control.companyId}
            />
          </Show>
          <Show when={!isNativePlatform() || !props.control.companyId}>
            <AutoTopUpCard companyId={props.control.companyId} />
          </Show>
        </Show>
        <Show when={view() === "topup" && permissionPending()}>
          <p role="status">
            <T>Checking organization billing permissions…</T>
          </p>
        </Show>
        <Show when={view() === "topup" && permissionFailed()}>
          <p role="alert">
            <T>
              Organization billing permissions could not be verified. Refresh
              billing to try again.
            </T>
          </p>
        </Show>
        <Show
          when={
            view() === "topup" &&
            !canManage() &&
            !permissionPending() &&
            !permissionFailed()
          }
        >
          <Show
            when={props.control.companyId}
            fallback={
              <p role="status">
                <T>
                  Credit purchases and automatic payments are unavailable for
                  this account right now.
                </T>
              </p>
            }
          >
            <Show
              when={companies.isSuccess && companyRole() === undefined}
              fallback={
                <p role="status">
                  <T>
                    Only the billing manager can authorize credit purchases and
                    automatic payments for this scope.
                  </T>
                </p>
              }
            >
              <p role="status">
                <T>
                  This organization billing scope isn't available to your
                  account.
                </T>
              </p>
            </Show>
          </Show>
        </Show>
      </Show>
    </div>
  )
}

/** A fresh local cache prevents a persisted agent card from quoting old prices. */
const FreshBillingScope: Component<{
  control: BillingControl
  parentClient: QueryClient
}> = (props) => {
  const { user } = useAuth()
  const uid = user()?.uid

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type !== "updated" ||
      event.action.type !== "success" ||
      !uid ||
      user()?.uid !== uid
    )
      return
    const key = event.query.queryKey
    const scope = props.control.companyId ?? "personal"
    if (key[0] === "billingResources" && !key.includes(scope)) return
    if (
      ![
        "billingResources",
        "resourceSubscription",
        "paygBilling",
        "autoTopUp",
        "orgSpendControls",
        "balance",
      ].includes(String(key[0]))
    )
      return
    // Local refetches follow financial mutations; refresh the app-wide cache
    // without allowing it to become the authority for this fresh card.
    void invalidateBillingQueries(
      props.parentClient,
      uid,
      props.control.companyId ? [props.control.companyId] : []
    )
  })
  onCleanup(() => {
    unsubscribe()
    queryClient.clear()
  })
  return (
    <QueryClientProvider client={queryClient}>
      <BillingPanel control={props.control} />
    </QueryClientProvider>
  )
}

export const GenUIBillingControl: Component<{ control: BillingControl }> = (
  props
) => {
  const { user } = useAuth()
  const parentClient = useQueryClient()
  return (
    <Show
      keyed
      when={user()?.uid}
      fallback={
        <p role="status">
          <T>Sign in to view current billing and authorize payments.</T>
        </p>
      }
    >
      <FreshBillingScope control={props.control} parentClient={parentClient} />
    </Show>
  )
}
