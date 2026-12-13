import { orgOwner } from "./org-owner";
import type { Scenario } from "./types";

/**
 * org-owner, with the world clock ten seconds before midnight UTC on the
 * last day of a month: "this month" becomes "last month" while you watch.
 * For testing month windows and budgets at the boundary; every other
 * scenario starts mid-month (DEFAULT_CLOCK_AT).
 */
export const monthBoundary: Scenario = {
  name: "month-boundary",
  label: "Review: month boundary",
  description:
    "Org owner at 23:59:50 UTC on Jan 31: month windows, monthly budgets and spend flip to February within seconds.",
  qa: orgOwner.qa,
  clockAt: "2026-01-31T23:59:50Z",
  build: (state) => orgOwner.build(state),
};
