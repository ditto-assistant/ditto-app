import { describe, expect, it, vi } from "vitest"

// The capability catalogue is a lazy chunk (DITTO-2802). A chunk that fails to
// load must leave the prompt to the conversation backend, not abort the send.
vi.mock("./capabilities", () => {
  throw new Error("Failed to fetch dynamically imported module")
})

import { provideCard } from "./live"

describe("when the capability catalogue cannot load", () => {
  it("answers no card, so the prompt is sent as usual", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await provideCard("show me github settings")).toBeNull()
    expect(warn).toHaveBeenCalledWith(
      "[cards] capability catalogue unavailable",
      expect.anything()
    )
    warn.mockRestore()
  })
})
