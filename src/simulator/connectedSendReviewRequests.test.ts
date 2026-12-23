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

// Final review G2, G4/L2, G7: the sample decides once, enforces the
// server's subject/body limits, and refuses wrong types as the server does.
describe("connected-send fixture decisions", () => {
  afterEach(() => clearConnectedSendReview())
  const approve = (id: string, body: unknown, composio = false) =>
    connectedSendReviewResponse(
      composio
        ? `/api/v2/users/u1/composio/actions/${id}/approve`
        : `/api/v5/tool-approvals/${id}/approve`,
      "POST",
      body
    )

  it.each([
    ["native", "gmail", false],
    ["connected", "outlook", true],
  ] as const)(
    "lets only one of two simultaneous %s approvals run",
    async (_label, variant, composio) => {
      const id = prepareConnectedSendReview(variant)
      const [a, b] = await Promise.all([
        approve(id, { edits: { subject: "First" } }, composio),
        approve(id, { edits: { subject: "Second" } }, composio),
      ])
      const statuses = [a?.status, b?.status].sort()
      expect(statuses).toEqual([200, 409])
      const winner = (a?.status === 200 ? a : b)?.body as {
        presentation: { subject: string }
      }
      expect(["First", "Second"]).toContain(winner.presentation.subject)
    }
  )

  it("leaves a refused edit repairable, and reports a running decision honestly", async () => {
    const id = prepareConnectedSendReview("gmail")
    expect(
      await approve(id, { edits: { to: ["not an address"] } })
    ).toMatchObject({ status: 400 })
    const running = approve(id, { edits: { subject: "Fixed" } })
    const read = await connectedSendReviewResponse(
      `/api/v5/tool-approvals/${id}`,
      "GET"
    )
    expect(read).toMatchObject({ body: { status: "applying" } })
    expect(
      await connectedSendReviewResponse(
        "/api/v5/approval-contacts/search",
        "POST",
        {
          source: "tool",
          id,
          query: "ana",
        }
      )
    ).toMatchObject({ status: 404 })
    expect(await running).toMatchObject({ status: 200 })
  })

  it.each([
    [{ subject: "Hi\tthere" }, "approval_edit_invalid_subject"],
    [{ subject: "Hi\u0000" }, "approval_edit_invalid_subject"],
    [{ subject: "Hi\r\nBcc: x" }, "approval_edit_invalid_subject"],
    [{ subject: "😀".repeat(501) }, "approval_edit_invalid_subject"],
    [{ body: "x".repeat(100_001) }, "approval_edit_too_long"],
    [{ subject: 7 }, "approval_edit_not_allowed"],
    [{ body: true }, "approval_edit_not_allowed"],
    [{ to: "a@example.com" }, "approval_edit_not_allowed"],
  ])("refuses %j with the server's code", async (edits, code) => {
    const id = prepareConnectedSendReview("gmail")
    expect(await approve(id, { edits })).toMatchObject({
      status: 400,
      body: { code },
    })
  })

  it("takes the boundaries, null fields and a null edits as the server does", async () => {
    for (const edits of [
      { subject: "😀".repeat(500) },
      { body: null, subject: "Kept" },
      null,
    ]) {
      const id = prepareConnectedSendReview("gmail")
      expect(await approve(id, { edits }), JSON.stringify(edits)).toMatchObject(
        { status: 200 }
      )
    }
    const id = prepareConnectedSendReview("slack-self")
    expect(await approve(id, { edits: { text: 42 } })).toMatchObject({
      status: 400,
      body: { code: "approval_edit_not_allowed" },
    })
    expect(await approve(id, { edits: "subject" })).toMatchObject({
      status: 400,
    })
  })
})

describe("connected-send fixture recipients", () => {
  afterEach(() => clearConnectedSendReview())
  const approve = (id: string, edits: unknown) =>
    connectedSendReviewResponse(
      `/api/v2/users/u1/composio/actions/${id}/approve`,
      "POST",
      { edits }
    )

  it("lets a fixed reply with no listed To be approved as is (f_2016d3a000fd)", async () => {
    // The card keeps Send off while the destination is unknown; the
    // fixture's rule alone must not refuse a fixed reply for lacking a To.
    const id = prepareConnectedSendReview("outlook-reply-unknown")
    expect(await approve(id, {})).toMatchObject({ status: 200 })
  })

  it("bounds addresses at 254 bytes with the card's own rule (f_17cee5feb856)", async () => {
    const domain = "@example.com"
    const at254 = "a".repeat(254 - domain.length) + domain
    let id = prepareConnectedSendReview("outlook")
    expect(await approve(id, { cc: [at254 + "x"] })).toMatchObject({
      status: 400,
      body: { code: "approval_edit_invalid_recipient" },
    })
    id = prepareConnectedSendReview("outlook")
    expect(await approve(id, { cc: [at254] })).toMatchObject({ status: 200 })
  })
})
