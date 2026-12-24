import { expect, it } from "vitest"
import { groupMeDateTimeToISO } from "./groupMeDateTime"
it.each([
  ["2026-12-01T12:00", "America/New_York", "2026-12-01T17:00:00.000Z"],
  ["2026-07-01T12:00", "America/New_York", "2026-07-01T16:00:00.000Z"],
  ["2026-12-01T12:00", "America/Los_Angeles", "2026-12-01T20:00:00.000Z"],
  ["2026-12-01T12:00", "Asia/Kolkata", "2026-12-01T06:30:00.000Z"],
  ["2026-12-01T12:00", "Asia/Kathmandu", "2026-12-01T06:15:00.000Z"],
  ["2026-11-01T01:30", "America/New_York", "2026-11-01T05:30:00.000Z"],
  ["2026-12-01T12:00:01.125", "UTC", "2026-12-01T12:00:01.125Z"],
])("interprets %s in displayed %s", (value, zone, expected) =>
  expect(groupMeDateTimeToISO(value, zone)).toBe(expected)
)
it.each([
  "2026-03-08T02:30",
  "2026-02-30T12:00",
  "2026-12-01T25:00",
  "invalid",
])("rejects nonexistent or invalid wall time %s", (value) =>
  expect(() => groupMeDateTimeToISO(value, "America/New_York")).toThrow(
    RangeError
  )
)
it("rejects an unreadable zone rather than switching silently to the device zone", () =>
  expect(() =>
    groupMeDateTimeToISO("2026-12-01T12:00", "invalid-zone")
  ).toThrow(RangeError))
