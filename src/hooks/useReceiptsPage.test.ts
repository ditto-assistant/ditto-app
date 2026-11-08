import { describe, expect, it } from "vitest"
import type { ReceiptsPageArgs } from "./useReceiptsPage"
import { receiptsPageKey, samePagingPlaceholder } from "./useReceiptsPage"

const rows = { receipts: [{ id: 1 }] }
const args = (over: Partial<ReceiptsPageArgs> = {}): ReceiptsPageArgs => ({
  leg: "",
  app: "",
  days: 30,
  page: 0,
  pageSize: 25,
  anchor: { offset: 0 },
  ...over,
})
const previousQuery = (over: Partial<ReceiptsPageArgs>, uid = "account-a") => ({
  queryKey: receiptsPageKey(args(over), uid),
})

describe("samePagingPlaceholder", () => {
  it("keeps the previous page while the same account turns pages", () => {
    const next = receiptsPageKey(
      args({
        page: 1,
        anchor: { offset: 25, after: { timestamp: "t", id: 9 } },
      }),
      "account-a"
    )
    expect(samePagingPlaceholder(next, rows, previousQuery({}))).toBe(rows)
  })

  it("never shows another account's receipts after a switch", () => {
    const next = receiptsPageKey(args(), "account-b")
    expect(samePagingPlaceholder(next, rows, previousQuery({}))).toBeUndefined()
  })

  it.each([
    ["billing type", { leg: "ditto" }],
    ["app", { app: "-" }],
    ["time range", { days: 7 }],
    ["page size", { pageSize: 50 }],
  ] as const)("never shows rows from another %s", (_label, change) => {
    const next = receiptsPageKey(args(change), "account-a")
    expect(samePagingPlaceholder(next, rows, previousQuery({}))).toBeUndefined()
  })

  it("shows nothing while signed out or before any page loaded", () => {
    expect(
      samePagingPlaceholder(
        receiptsPageKey(args(), undefined),
        rows,
        previousQuery({})
      )
    ).toBeUndefined()
    expect(
      samePagingPlaceholder(
        receiptsPageKey(args(), "account-a"),
        undefined,
        undefined
      )
    ).toBeUndefined()
  })
})
