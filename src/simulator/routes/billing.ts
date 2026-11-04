import { type AutoTopUp, validAutoTopUpLimits } from "@/api/autoTopUp"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import catalog from "./billingCatalog.json"
import { isNewUserScenario } from "../simulatorScenario"
import {
  failure,
  route,
  type RouteContext,
  type SimulatorRoute,
} from "./router"

/** Auto-top-up is unavailable in the simulator, matching the default-off backend. */
const unavailableAutoTopUp = (): AutoTopUp => ({
  enabled: false,
  amountCents: 2500,
  thresholdCents: 500,
  monthlyBudgetCents: 0,
  monthlySpentCents: 0,
  monthlyReservedCents: 0,
  pending: false,
  status: "unavailable",
  paymentMethodReady: false,
})

const unavailablePayment = () =>
  failure(503, "Billing mutations are unavailable in the simulator")

/**
 * A fresh account (`?scenario=new-user` / `empty`) can put a card down and
 * opt into auto top-up, so the onboarding card ask can be walked end to end:
 * card setup "completes" the moment it starts (the hosted Stripe page cannot
 * run here) and the setting saves like the backend's. Maya's established
 * account keeps the default-off answer the Billing tab tests rely on.
 */
let newUserAutoTopUp: AutoTopUp | undefined
const freshAutoTopUp = (): AutoTopUp => {
  newUserAutoTopUp ??= {
    ...unavailableAutoTopUp(),
    status: "disabled",
  }
  return newUserAutoTopUp
}
const personalAutoTopUp = () =>
  isNewUserScenario() ? freshAutoTopUp() : unavailableAutoTopUp()
const setupPersonalAutoTopUp = () => {
  if (!isNewUserScenario()) return unavailablePayment()
  newUserAutoTopUp = { ...freshAutoTopUp(), paymentMethodReady: true }
  return { url: "https://checkout.stripe.com/c/pay/simulator-setup" }
}
const updatePersonalAutoTopUp = ({ body: patch }: RouteContext) => {
  if (!isNewUserScenario()) return unavailablePayment()
  const current = freshAutoTopUp()
  if (patch.enabled === true && !current.paymentMethodReady)
    return failure(409, "Add a payment method before enabling auto-top-up")
  const pick = (value: unknown, fallback: number) =>
    typeof value === "number" ? value : fallback
  if (
    patch.enabled === true &&
    !validAutoTopUpLimits(
      pick(patch.amountCents, current.amountCents),
      pick(patch.thresholdCents, current.thresholdCents),
      pick(patch.monthlyBudgetCents, current.monthlyBudgetCents)
    )
  )
    return failure(400, "Auto-top-up limits are out of range")
  newUserAutoTopUp = {
    ...current,
    ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
    ...(typeof patch.amountCents === "number"
      ? { amountCents: patch.amountCents }
      : {}),
    ...(typeof patch.thresholdCents === "number"
      ? { thresholdCents: patch.thresholdCents }
      : {}),
    ...(typeof patch.monthlyBudgetCents === "number"
      ? { monthlyBudgetCents: patch.monthlyBudgetCents }
      : {}),
  }
  newUserAutoTopUp.status = newUserAutoTopUp.enabled ? "ready" : "disabled"
  return newUserAutoTopUp
}

const unavailableSubscription = () => ({
  available: false,
  testOnlyEconomics: false,
  planVersion: "",
  planKey: "",
  legacy: false,
  status: "unavailable",
  paidSeats: 0,
  assignedSeats: 0,
  assignedMemberUIDs: [],
  periodStart: "",
  periodEnd: "",
  price: { available: false, amountCents: 0, currency: "", interval: "" },
  pendingChange: null,
})

// Current Review access over the frozen v5 terms. Payments and grants remain disabled.
const comparisonCatalog = {
  ...catalog,
  hostedSubscriptions: true,
  plans: catalog.plans.map((plan) => ({
    ...plan,
    features: {
      ...plan.features,
      review: true,
      parallelReviews: plan.features.review,
    },
  })),
}
export const billingRoutes: SimulatorRoute[] = [
  // Campaign fulfillment uses real recipient identities and audited receipts.
  // Keep both calls inside the simulator and deny grants like other mutations.
  route("POST", "/api/v5/campaign-rewards/preview", unavailablePayment),
  route("POST", "/api/v5/campaign-rewards/redeem", unavailablePayment),
  route("GET", "/api/v5/users/:userId/billing/newsletter-offer", () => ({
    available: false,
    eligible: false,
    claimed: false,
  })),
  route(
    "POST",
    "/api/v5/users/:userId/billing/newsletter-offer",
    unavailablePayment
  ),
  route("GET", "/api/v5/users/:userId/billing/payg", () => ({
    purchaseType: "deposit",
    depositAmountCents: 500,
    activated: false,
    creditUnits: 0,
    available: false,
  })),
  route(
    "POST",
    "/api/v5/users/:userId/billing/payg/checkout",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/users/:userId/billing/payg/preview",
    unavailablePayment
  ),
  route("GET", "/api/v5/companies/:companyId/billing/spend-controls", () => ({
    ownerFunded: false,
    ownerUID: "",
    periodStart: "",
    periodEnd: "",
    orgLimitCreditUnits: 0,
    defaultMemberLimitCreditUnits: 0,
    usedCreditUnits: 0,
    reservedCreditUnits: 0,
    remainingCreditUnits: 0,
    orgLimitAutomatic: true,
    defaultMemberLimitAutomatic: true,
    members: [],
  })),
  route(
    "PATCH",
    "/api/v5/companies/:companyId/billing/spend-controls",
    unavailablePayment
  ),
  route("GET", "/api/v5/billing/plans", () => comparisonCatalog),
  route("GET", "/api/v5/billing/resources", ({ query }) => ({
    enabled: false,
    status: "unavailable",
    creditUnitsPerUSD: 1000000000,
    payerScope: query.has("companyId") ? "company" : "personal",
    payerId: query.get("companyId") ?? SIMULATOR_USER_ID,
    planVersion: "",
    planKey: "",
    planName: "",
    paidSeats: 0,
    periodStart: "",
    periodEnd: "",
    resources: [],
    capacities: [],
    wallet: {
      balance: 0,
      reserved: 0,
      available: 0,
      debt: 0,
      overageEnabled: false,
      spendingBudgetCreditUnits: 0,
    },
    features: { review: false, customDomains: false, remoteControl: false },
  })),
  route("PATCH", "/api/v5/billing/resources/settings", unavailablePayment),
  route(
    "GET",
    "/api/v5/users/:userId/billing/subscription",
    unavailableSubscription
  ),
  route(
    "GET",
    "/api/v5/companies/:companyId/billing/subscription",
    unavailableSubscription
  ),
  route(
    "POST",
    "/api/v5/users/:userId/billing/subscription/checkout",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/users/:userId/billing/subscription/hosted-checkout",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/companies/:companyId/billing/subscription/hosted-checkout",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/companies/:companyId/billing/subscription/checkout",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/users/:userId/billing/subscription/checkout/preview",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/companies/:companyId/billing/subscription/checkout/preview",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/users/:userId/billing/subscription/preview",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/companies/:companyId/billing/subscription/preview",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/users/:userId/billing/subscription/change",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/companies/:companyId/billing/subscription/change",
    unavailablePayment
  ),
  route(
    "PUT",
    "/api/v5/companies/:companyId/billing/subscription/seats/:userId",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/users/:userId/billing/credit-checkout",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/companies/:companyId/billing/credit-checkout",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/users/:userId/billing/funding/setup",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/companies/:companyId/billing/funding/setup",
    unavailablePayment
  ),
  route("GET", "/api/v5/users/:userId/billing/autotopup", personalAutoTopUp),
  route(
    "PATCH",
    "/api/v5/users/:userId/billing/autotopup",
    updatePersonalAutoTopUp
  ),
  route(
    "POST",
    "/api/v5/users/:userId/billing/autotopup/setup",
    setupPersonalAutoTopUp
  ),
  route(
    "GET",
    "/api/v5/companies/:companyId/billing/autotopup",
    unavailableAutoTopUp
  ),
  route(
    "PATCH",
    "/api/v5/companies/:companyId/billing/autotopup",
    unavailablePayment
  ),
  route(
    "POST",
    "/api/v5/companies/:companyId/billing/autotopup/setup",
    unavailablePayment
  ),
]
