import { expect, it } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import { retryUnlessGone } from "./retryUnlessGone"

it.each([400, 401, 402, 403, 404, 405, 410, 422])(
  "doesn't retry a %i",
  (status) => {
    expect(retryUnlessGone(0, new DittoHTTPError(status, "no"))).toBe(false)
  }
)

it.each([
  ["a server fault", new DittoHTTPError(500, "failed")],
  ["a network failure", new Error("Failed to fetch")],
])("retries %s three times", (_, error) => {
  expect([0, 1, 2, 3].map((n) => retryUnlessGone(n, error))).toEqual([
    true,
    true,
    true,
    false,
  ])
})
