import { afterEach, describe, expect, it, vi } from "vitest"
import {
  clearTelegramApprovalReview,
  prepareTelegramApprovalReview,
  telegramApprovalReviewResponse as response,
} from "./telegramApprovalReviewRequests"

afterEach(() => {
  clearTelegramApprovalReview()
  vi.useRealTimers()
})

describe("Telegram approval review fixture", () => {
  it("sends the edited text, trimmed, once", async () => {
    vi.useFakeTimers()
    const id = prepareTelegramApprovalReview()
    const path = `/api/v5/tool-approvals/${id}`
    expect((await response(path, "GET"))?.body).toMatchObject({
      status: "pending",
      presentation: { recipient: "Saved Messages", editable: true },
    })
    const approval = response(path + "/approve", "POST", {
      text: "  My words  ",
    })
    await vi.advanceTimersByTimeAsync(800)
    expect((await approval)?.body).toMatchObject({
      status: "applied",
      arguments: { text: "My words" },
      presentation: { text: "My words", editable: false },
      result: {
        status: "succeeded",
        is_from_self: true,
        sent_text: "My words",
      },
    })
    expect(
      await response(path + "/approve", "POST", { text: "Again" })
    ).toMatchObject({ status: 409 })
  })

  it("refuses a blank edit without changing the draft", async () => {
    const id = prepareTelegramApprovalReview("contact")
    const path = `/api/v5/tool-approvals/${id}`
    expect(
      await response(path + "/approve", "POST", { text: "  " })
    ).toMatchObject({
      status: 400,
    })
    expect((await response(path, "GET"))?.body).toMatchObject({
      status: "pending",
      presentation: { recipient: "Sample Contact", recipientIsSelf: false },
    })
  })

  it("keeps an uncertain receipt uncertain", async () => {
    vi.useFakeTimers()
    const id = prepareTelegramApprovalReview("uncertain")
    const approval = response(`/api/v5/tool-approvals/${id}/approve`, "POST")
    await vi.advanceTimersByTimeAsync(800)
    expect((await approval)?.body).toMatchObject({
      status: "applied",
      result: { status: "uncertain", is_from_self: false },
    })
  })
})
