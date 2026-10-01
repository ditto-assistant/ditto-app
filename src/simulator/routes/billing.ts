import type { AutoTopUp } from "@/api/autoTopUp"
import { failure, route, type SimulatorRoute } from "./router"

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
  failure(503, "Automatic credit top-ups are unavailable in the simulator")

// No payment method, checkout URL, purchase, or credit grant is simulated.
export const billingRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/users/:userId/billing/autotopup", unavailableAutoTopUp),
  route("PATCH", "/api/v5/users/:userId/billing/autotopup", unavailablePayment),
  route(
    "POST",
    "/api/v5/users/:userId/billing/autotopup/setup",
    unavailablePayment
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
