import { describe, expect, it } from "vitest"
import { sameAccountPlaceholder } from "./useReceiptsPage"

const rows = { receipts: [{ id: 1 }] }
const keyFor = (uid: string) => ({
  queryKey: ["me-receipts", "", "", 30, 0, 0, null, null, uid],
})

describe("sameAccountPlaceholder", () => {
  it("keeps the previous page while the same account turns pages", () => {
    expect(sameAccountPlaceholder("account-a", rows, keyFor("account-a"))).toBe(
      rows
    )
  })

  it("never shows another account's receipts after a switch", () => {
    expect(
      sameAccountPlaceholder("account-b", rows, keyFor("account-a"))
    ).toBeUndefined()
  })

  it("shows nothing while signed out or before any page loaded", () => {
    expect(
      sameAccountPlaceholder(undefined, rows, keyFor("account-a"))
    ).toBeUndefined()
    expect(
      sameAccountPlaceholder("account-a", undefined, undefined)
    ).toBeUndefined()
  })
})
