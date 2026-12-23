import { describe, expect, it } from "vitest"
import { formatCron } from "./cronFormat"

describe("formatCron", () => {
  // Chat saves weekday schedules as a range; the "Workflow scheduled" toast
  // showed it raw ("0 8 * * 1-5 (America/Denver)").
  it("reads day ranges as the days they cover", () => {
    expect(formatCron("0 8 * * 1-5", "America/Denver")).toBe(
      "Weekdays at 8:00 AM (America/Denver)"
    )
    expect(formatCron("30 9 * * 0,6")).toBe("Weekends at 9:30 AM")
    expect(formatCron("0 17 * * 1-3,5")).toMatch(/^Weekly on /)
  })

  it("describes regularly spaced intervals without rounding custom schedules", () => {
    expect(formatCron("*/30 * * * *")).toBe("Every 30 minutes")
    expect(formatCron("0 */6 * * *", "UTC")).toBe(
      "Every 6 hours from midnight (UTC)"
    )
    expect(formatCron("*/40 * * * *")).toBe("*/40 * * * *")
    expect(formatCron("0 */5 * * *")).toBe("0 */5 * * *")
  })

  it("keeps an expression it cannot read as written", () => {
    expect(formatCron("0 8 * * 5-1")).toBe("0 8 * * 5-1")
    expect(formatCron("0 8 * * 1-9")).toBe("0 8 * * 1-9")
  })
})
