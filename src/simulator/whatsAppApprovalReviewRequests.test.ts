import { afterEach, describe, expect, it, vi } from "vitest"
import {
  clearWhatsAppApprovalReview,
  prepareWhatsAppApprovalReview,
  whatsAppApprovalReviewResponse as response,
} from "./whatsAppApprovalReviewRequests"
afterEach(() => {
  clearWhatsAppApprovalReview()
  vi.useRealTimers()
})
describe("WhatsApp approval review lifecycle", () => {
  it("stays pending across refetches until an approval actually completes", async () => {
    vi.useFakeTimers()
    const id = prepareWhatsAppApprovalReview()
    const path = `/api/v5/tool-approvals/${id}`
    expect((await response(path, "GET"))?.body).toMatchObject({
      status: "pending",
    })
    expect((await response(path + "?fresh=1", "GET"))?.body).toMatchObject({
      status: "pending",
    })
    const approval = response(path + "/approve", "POST")
    expect((await response(path, "GET"))?.body).toMatchObject({
      status: "applying",
    })
    await vi.advanceTimersByTimeAsync(800)
    expect((await approval)?.body).toMatchObject({
      status: "applied",
      result: { status: "succeeded", is_from_self: true },
    })
    expect(await response(path, "GET")).toMatchObject({
      delayMs: 5000,
      body: { status: "applied" },
    })
  })
  it("keeps rejection terminal without inventing a sent receipt", async () => {
    const id = prepareWhatsAppApprovalReview()
    const path = `/api/v5/tool-approvals/${id}`
    expect((await response(path + "/reject", "POST"))?.body).toMatchObject({
      status: "rejected",
    })
    expect((await response(path, "GET"))?.body).toMatchObject({
      status: "rejected",
    })
    expect(await response(path + "/approve", "POST")).toMatchObject({
      status: 409,
    })
  })
  it("retains uncertainty and discards late responses after a new review", async () => {
    vi.useFakeTimers()
    const id = prepareWhatsAppApprovalReview(true)
    const path = `/api/v5/tool-approvals/${id}`
    const approval = response(path + "/approve", "POST")
    await vi.advanceTimersByTimeAsync(800)
    expect((await approval)?.body).toMatchObject({
      status: "applied",
      result: { status: "uncertain", is_from_self: false },
    })
    const newer = prepareWhatsAppApprovalReview()
    const pending = response(`/api/v5/tool-approvals/${newer}/approve`, "POST")
    clearWhatsAppApprovalReview()
    await vi.advanceTimersByTimeAsync(800)
    expect(await pending).toMatchObject({ status: 404 })
    expect(await response(path, "GET")).toBeUndefined()
  })
})
