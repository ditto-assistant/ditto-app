import { afterEach, describe, expect, it, vi } from "vitest"
import { dueAtForDay, dueDay, dueLabel } from "./todoDueDate"

const tz = process.env.TZ
afterEach(() => {
  if (tz === undefined) delete process.env.TZ
  else process.env.TZ = tz
  vi.useRealTimers()
})

describe.each([
  "Pacific/Pago_Pago",
  "America/Denver",
  "UTC",
  "Europe/Berlin",
  "Pacific/Auckland",
  "Pacific/Kiritimati",
])("in %s", (zone) => {
  it("shows the day that was picked", () => {
    process.env.TZ = zone
    // Includes days the clocks change, a leap day and the year's ends.
    for (const day of [
      "2027-01-01",
      "2027-03-14",
      "2027-03-28",
      "2027-09-26",
      "2027-12-31",
      "2028-02-29",
    ])
      expect(dueDay(dueAtForDay(day) ?? "")).toBe(day)
  })
})

it("saves noon, which is the same day for a reader hours away", () => {
  process.env.TZ = "America/Denver"
  const saved = dueAtForDay("2027-03-15") ?? ""
  expect(saved).toBe("2027-03-15T18:00:00.000Z")
  process.env.TZ = "Europe/Berlin"
  expect(dueDay(saved)).toBe("2027-03-15")
})

it("has no day, label or time without a date", () => {
  expect(dueDay(undefined)).toBe("")
  expect(dueDay("nope")).toBe("")
  expect(dueLabel("nope")).toBe("")
  expect(dueAtForDay("")).toBeNull()
})

it("names the year only when it isn't this one", () => {
  process.env.TZ = "UTC"
  vi.useFakeTimers({ now: new Date("2027-01-01T12:00:00Z") })
  expect(dueLabel("2027-03-15T12:00:00Z")).toBe("Mar 15")
  expect(dueLabel("2028-03-15T12:00:00Z")).toBe("Mar 15, 2028")
})
