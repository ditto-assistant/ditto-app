import { afterEach, describe, expect, it } from "vitest"
import {
  clearConnectedSendReview,
  connectedSendReviewResponse,
  prepareConnectedSendReview,
} from "./connectedSendReviewRequests"

// Code review R1 (app) F7/F10: the fixture answers only its own ids; a
// stale one is refused here, and anyone else's passes through.
describe("connected-send fixture namespace", () => {
  afterEach(() => clearConnectedSendReview())

  it("answers the current sample", async () => {
    const id = prepareConnectedSendReview("gmail")
    const response = await connectedSendReviewResponse(
      `/api/v5/tool-approvals/${id}`,
      "GET"
    )
    expect(response?.status).toBe(200)
  })

  it("refuses a stale or cleared sample id, GET and POST, without passing it on", async () => {
    const stale = prepareConnectedSendReview("gmail")
    prepareConnectedSendReview("outlook")
    const staleComposio = prepareConnectedSendReview("outlook")
    clearConnectedSendReview()
    for (const [path, method] of [
      [`/api/v5/tool-approvals/${stale}`, "GET"],
      [`/api/v5/tool-approvals/${stale}/approve`, "POST"],
      [`/api/v2/users/u1/composio/actions/${staleComposio}`, "GET"],
      [`/api/v2/users/u1/composio/actions/${staleComposio}/approve`, "POST"],
    ] as const) {
      const response = await connectedSendReviewResponse(path, method, {
        edits: { subject: "x" },
      })
      expect(response, `${method} ${path}`).toMatchObject({
        handled: true,
        status: 404,
      })
    }
    expect(
      await connectedSendReviewResponse(
        "/api/v5/approval-contacts/search",
        "POST",
        {
          source: "tool",
          id: stale,
          query: "ana",
        }
      )
    ).toMatchObject({ handled: true, status: 404 })
  })

  it("passes through ids it doesn't own", async () => {
    prepareConnectedSendReview("gmail")
    const real = "4fe876a5-485a-4fa8-b771-b9c1570f2832"
    expect(
      await connectedSendReviewResponse(`/api/v5/tool-approvals/${real}`, "GET")
    ).toBeUndefined()
    expect(
      await connectedSendReviewResponse(
        `/api/v2/users/u1/composio/actions/${real}`,
        "GET"
      )
    ).toBeUndefined()
    expect(
      await connectedSendReviewResponse(
        "/api/v5/approval-contacts/search",
        "POST",
        {
          source: "tool",
          id: real,
          query: "ana",
        }
      )
    ).toBeUndefined()
  })
})

// App local review R2 F3: the sample enforces Slack's byte cap too.
describe("connected-send fixture limits", () => {
  afterEach(() => clearConnectedSendReview())

  it("refuses a Slack edit over the byte cap and takes an ordinary one", async () => {
    let id = prepareConnectedSendReview("slack-self")
    const over = await connectedSendReviewResponse(
      `/api/v5/tool-approvals/${id}/approve`,
      "POST",
      {
        edits: { text: "🎉".repeat(1500) },
      }
    )
    expect(over).toMatchObject({
      handled: true,
      status: 400,
      body: { code: "approval_edit_too_long" },
    })
    id = prepareConnectedSendReview("slack-self")
    const ok = await connectedSendReviewResponse(
      `/api/v5/tool-approvals/${id}/approve`,
      "POST",
      {
        edits: { text: "Ship it" },
      }
    )
    expect(ok).toMatchObject({ handled: true, status: 200 })
  })
})
