import { expect, it, vi } from "vitest"
import { deliveryReceipt } from "./chatDelivery"
const request = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: request }))
it("distinguishes completed, pending, failed and unknown queue outcomes", async () => {
  const receipt = deliveryReceipt("user", "agent")
  const signal = new AbortController().signal
  for (const status of [
    "queued",
    "running",
    "completed",
    "canceled",
    "failed",
    undefined,
  ]) {
    request.mockResolvedValueOnce({
      items: [{ clientMessageID: "one", status }],
    })
    const result = await receipt.check("one", signal)
    expect(result.waiting).toBe(status === "queued" || status === "running")
    expect(result.message.includes("completed")).toBe(status === "completed")
    if (!status) expect(result.message).toContain("unconfirmed")
  }
})
