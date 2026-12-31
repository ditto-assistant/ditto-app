import {
  type AutoTopUp,
  autoTopUpTerms,
  FEE_FREE_TERMS,
  validAutoTopUpLimits,
} from "@/api/autoTopUp"
import { estimateCreditProcessingFeeCents } from "@/api/buyTokens"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import catalog from "./billingCatalog.json"
import { isCardAskScenario } from "../simulatorScenario"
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
 * `?scenario=new-user&cardAsk` can save a card and turn on auto top-up, so the
 * card ask can be walked end to end: the card is saved the moment setup starts
 * (Stripe's hosted page cannot run here) and nothing is ever charged. Every
 * other account keeps the unavailable answer.
 */
const freshCardAskAutoTopUp = (): AutoTopUp => ({
  ...unavailableAutoTopUp(),
  status: "disabled",
  minimumAmountCents: 500,
  processingFeeCents: estimateCreditProcessingFeeCents(25),
  processingFeeAccepted: false,
})
let cardAskAutoTopUp = freshCardAskAutoTopUp()
/** Test-only: forget the simulated card and setting. */
export function resetSimulatorCardAskBilling(): void {
  cardAskAutoTopUp = freshCardAskAutoTopUp()
}
const personalAutoTopUp = () =>
  isCardAskScenario() ? cardAskAutoTopUp : unavailableAutoTopUp()
const setupPersonalAutoTopUp = () => {
  if (!isCardAskScenario()) return unavailablePayment()
  cardAskAutoTopUp = { ...cardAskAutoTopUp, paymentMethodReady: true }
  return { url: "https://checkout.stripe.com/c/setup/simulator" }
}
const updatePersonalAutoTopUp = ({ body }: RouteContext) => {
  if (!isCardAskScenario()) return unavailablePayment()
  const cents = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isInteger(value) && value >= 0
      ? value
      : fallback
  const next: AutoTopUp = {
    ...cardAskAutoTopUp,
    enabled:
      typeof body.enabled === "boolean"
        ? body.enabled
        : cardAskAutoTopUp.enabled,
    amountCents: cents(body.amountCents, cardAskAutoTopUp.amountCents),
    thresholdCents: cents(body.thresholdCents, cardAskAutoTopUp.thresholdCents),
    monthlyBudgetCents: cents(
      body.monthlyBudgetCents,
      cardAskAutoTopUp.monthlyBudgetCents
    ),
  }
  // Like the backend: without the fee agreed to, refills start at $25.
  const terms =
    body.acceptProcessingFee === true
      ? autoTopUpTerms(cardAskAutoTopUp, next.amountCents)
      : FEE_FREE_TERMS
  if (
    next.enabled &&
    (!next.paymentMethodReady ||
      !validAutoTopUpLimits(
        next.amountCents,
        next.thresholdCents,
        next.monthlyBudgetCents,
        terms
      ))
  )
    return failure(
      400,
      "save a payment method and set a monthly budget before enabling auto-top-up"
    )
  next.status = next.enabled ? "ready" : "disabled"
  next.processingFeeAccepted = terms.acceptFee
  next.processingFeeCents = estimateCreditProcessingFeeCents(
    next.amountCents / 100
  )
  cardAskAutoTopUp = next
  return next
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
  // Billing is unavailable in the simulator, so the estimate is too.
  route("GET", "/api/v5/billing/usage-forecast", () => ({
    status: "usage_history_unavailable",
    range_available: false,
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
