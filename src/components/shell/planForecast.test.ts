import { expect, it } from "vitest"
import type { UsagePlanFit } from "@/api/usageForecast"
import { useT } from "@/i18n"
import { planForecast } from "./planForecast"

const reset = "2027-01-01T00:00:00Z"
const hint = (changes: Partial<UsagePlanFit>) =>
  planForecast(
    {
      status: "estimate_ready",
      range_available: true,
      plan_fit: {
        plan: "Pro",
        reset_at: reset,
        included_remaining_usd: 2,
        purchased_available_usd: 100,
        verdict: "runs_out",
        runout_dates_supported: true,
        included_runout_earliest: "2026-12-18T12:00:00Z",
        included_runout_latest: "2026-12-20T12:00:00Z",
        ...changes,
      },
    },
    "Pro",
    reset,
    "en-US",
    useT(),
    Date.parse("2026-12-14")
  )

it("dates only the included allowance even when a wallet is funded", () => {
  expect(hint({})).toMatch(/Plan credits may run out Dec.*18.*20/)
})
it("keeps unsupported, partial or stale windows qualitative", () => {
  for (const flags of [
    { runout_dates_supported: false },
    { included_runout_latest: undefined },
    { included_runout_earliest: "2026-12-01" },
  ]) {
    expect(hint(flags)).toBe("Plan credits may run out before reset")
  }
})
it("omits unknown, exhausted and mismatched plans", () => {
  expect(hint({ verdict: "unknown" })).toBeUndefined()
  expect(hint({ included_remaining_usd: 0 })).toBeUndefined()
  expect(hint({ plan: "Plus" })).toBeUndefined()
  expect(hint({ reset_at: "2026-11-30" })).toBeUndefined()
})
