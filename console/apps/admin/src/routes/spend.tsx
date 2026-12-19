import { createFileRoute } from "@tanstack/solid-router";
import { SpendPage } from "@heyditto/console-features";

export const Route = createFileRoute("/spend")({ component: AdminSpendPage });

/** Spend for the organization in the switcher, or the signed-in account's own plan. */
function AdminSpendPage() {
  return <SpendPage billingPath={(companyId) => `/orgs/${companyId}/billing`} />;
}
