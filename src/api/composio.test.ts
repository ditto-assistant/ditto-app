import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  completeComposioConnection,
  ComposioAppsResponseSchema,
  ComposioConnectResponseSchema,
  ComposioDisconnectResponseSchema,
  ComposioUpdateConnectionResponseSchema,
  connectComposioApp,
  disconnectComposioApp,
  listComposioApps,
  updateComposioConnectionAlias,
} from "./composio"

const fetchDittoAPI = vi.hoisted(() => vi.fn())

vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI }))
vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://staging-api-5.heyditto.ai",
}))

it("pins app completion to the initiating chat and explicit personal graph", async () => {
  await completeComposioConnection("u1", "googledocs", "ca-origin", {
    threadId: "romanee/child",
    kgID: "",
  })
  expect(fetchDittoAPI).toHaveBeenCalledWith(
    "/api/v2/users/u1/composio/apps/googledocs/connections/ca-origin/complete?replyThreadId=romanee%2Fchild&replyKG=",
    expect.anything(),
    { method: "POST" }
  )
})

const catalogResponse = {
  apps: [
    {
      slug: "google-calendar",
      name: "Google Calendar",
      description: "Scheduling and booking",
      categories: ["productivity", "calendar"],
      toolCount: 45,
      triggerCount: 4,
      authSchemes: ["OAUTH2"],
      noAuth: false,
      iconUrl: "/api/v2/composio/icons/google-calendar",
      source: "composio" as const,
      connections: [
        {
          id: "ca_123",
          status: "ACTIVE" as const,
          alias: "omniaura.ai",
          label: "Work",
          identity: { email: "peyton@omniaura.ai", name: "Peyton Spencer" },
        },
      ],
      connectionStatus: "connected" as const,
      maxConnections: 10,
    },
  ],
  nextCursor: "next page",
  total: 1432,
  categories: ["calendar", "productivity"],
}

describe("Composio response schemas", () => {
  it("keeps the catalog usable when a recommendation reason is unknown", () => {
    const parsed = ComposioAppsResponseSchema.parse({
      ...catalogResponse,
      apps: [
        { ...catalogResponse.apps[0], recommendationReason: "future-reason" },
      ],
    })
    expect(parsed.apps[0].recommendationReason).toBeUndefined()
    expect(parsed.apps[0].slug).toBe("google-calendar")
  })
  it("validates the catalog and connection lifecycle responses", () => {
    expect(ComposioAppsResponseSchema.parse(catalogResponse)).toEqual({
      ...catalogResponse,
      apps: [
        {
          ...catalogResponse.apps[0],
          iconUrl:
            "https://staging-api-5.heyditto.ai/api/v2/composio/icons/google-calendar",
        },
      ],
    })
    expect(
      ComposioConnectResponseSchema.parse({
        redirectUrl: "https://app.composio.dev/link/lt_123",
        connectedAccountId: "ca_123",
      })
    ).toEqual({
      redirectUrl: "https://app.composio.dev/link/lt_123",
      connectedAccountId: "ca_123",
    })
    expect(ComposioDisconnectResponseSchema.parse({ success: true })).toEqual({
      success: true,
    })
  })

  it("rejects a non-HTTPS hosted connection redirect", () => {
    expect(() =>
      ComposioConnectResponseSchema.parse({
        redirectUrl: "javascript:alert(1)",
        connectedAccountId: "ca_123",
      })
    ).toThrow("Composio redirect URL must use HTTPS")
  })

  it("keeps absolute cached icon URLs unchanged", () => {
    const parsed = ComposioAppsResponseSchema.parse({
      ...catalogResponse,
      apps: [
        {
          ...catalogResponse.apps[0],
          iconUrl: "https://cdn.heyditto.ai/composio/google-calendar.png",
        },
      ],
    })

    expect(parsed.apps[0].iconUrl).toBe(
      "https://cdn.heyditto.ai/composio/google-calendar.png"
    )
  })

  it("rejects unknown normalized and upstream connection statuses", () => {
    expect(() =>
      ComposioAppsResponseSchema.parse({
        ...catalogResponse,
        apps: [
          {
            ...catalogResponse.apps[0],
            connectionStatus: "broken",
          },
        ],
      })
    ).toThrow()
    expect(() =>
      ComposioAppsResponseSchema.parse({
        ...catalogResponse,
        apps: [
          {
            ...catalogResponse.apps[0],
            connections: [{ id: "ca_123", status: "UNKNOWN", alias: "Work" }],
          },
        ],
      })
    ).toThrow()
  })
})

describe("Composio API", () => {
  beforeEach(() => {
    fetchDittoAPI.mockReset()
  })

  it("requests one encoded, server-filtered catalog page", async () => {
    fetchDittoAPI.mockResolvedValue({ ok: catalogResponse })

    const result = await listComposioApps("user/one", {
      query: "  Google & docs  ",
      status: "needs_attention",
      category: "  project management ",
      sort: "recently_updated",
      cursor: "next/page+1",
      limit: 75,
    })

    expect(result).toEqual({ ok: catalogResponse })
    expect(fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/users/user%2Fone/composio/apps?query=Google+%26+docs&status=needs_attention&category=project+management&sort=recently_updated&cursor=next%2Fpage%2B1&limit=75",
      ComposioAppsResponseSchema
    )
  })

  it("asks for a curated bundle by slug in one request", async () => {
    fetchDittoAPI.mockResolvedValue({ ok: catalogResponse })

    await listComposioApps("u1", {
      slugs: [" gmail ", "googlecalendar", ""],
      limit: 11,
    })

    expect(fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/users/u1/composio/apps?slugs=gmail%2Cgooglecalendar&limit=11",
      ComposioAppsResponseSchema
    )
  })

  it("omits empty catalog filters", async () => {
    fetchDittoAPI.mockResolvedValue({ ok: catalogResponse })

    await listComposioApps("u1", { query: "  ", category: "", slugs: [] })

    expect(fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/users/u1/composio/apps",
      ComposioAppsResponseSchema
    )
  })

  it("starts a hosted connection without accepting a browser callback URL", async () => {
    const response = {
      redirectUrl: "https://app.composio.dev/link/lt_123",
      connectedAccountId: "ca_123",
    }
    fetchDittoAPI.mockResolvedValue({ ok: response })

    const result = await connectComposioApp("user/one", "gmail/work", {
      alias: "Work inbox",
    })

    expect(result).toEqual({ ok: response })
    expect(fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/users/user%2Fone/composio/apps/gmail%2Fwork/connect",
      ComposioConnectResponseSchema,
      { method: "POST", body: { alias: "Work inbox" } }
    )
  })

  it("sends an empty connect body when no alias is provided", async () => {
    fetchDittoAPI.mockResolvedValue({ ok: catalogResponse })

    await connectComposioApp("u1", "gmail")

    expect(fetchDittoAPI.mock.calls[0][2]).toEqual({
      method: "POST",
      body: {},
    })
  })

  it("disconnects one encoded connection", async () => {
    fetchDittoAPI.mockResolvedValue({ ok: { success: true } })

    const result = await disconnectComposioApp(
      "user/one",
      "google/calendar",
      "ca/123"
    )

    expect(result).toEqual({ ok: { success: true } })
    expect(fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/users/user%2Fone/composio/apps/google%2Fcalendar/connections/ca%2F123",
      ComposioDisconnectResponseSchema,
      { method: "DELETE" }
    )
  })

  it("updates one encoded connection alias", async () => {
    fetchDittoAPI.mockResolvedValue({ ok: { success: true } })

    const result = await updateComposioConnectionAlias(
      "user/one",
      "google/calendar",
      "ca/123",
      "Work"
    )

    expect(result).toEqual({ ok: { success: true } })
    expect(fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/users/user%2Fone/composio/apps/google%2Fcalendar/connections/ca%2F123",
      ComposioUpdateConnectionResponseSchema,
      { method: "PATCH", body: { alias: "Work" } }
    )
  })
})

it.each(["yes", "skip"] as const)(
  "carries the Gmail choice %s on completion",
  async (gmailScan) => {
    await completeComposioConnection("u1", "gmail", "ca-origin", {
      threadId: "main",
      kgID: "",
      gmailScan,
    })
    expect(fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/users/u1/composio/apps/gmail/connections/ca-origin/complete?replyThreadId=main&replyKG=&gmailScan=" +
        gmailScan,
      expect.anything(),
      { method: "POST" }
    )
  }
)
it.each([
  ["gmail", "gmailScan"],
  ["googlecalendar", "calendarScan"],
  ["googlesuper", "googleScan"],
])("sends %s scan consent only on Go", async (slug, key) => {
  const target = { threadId: "main", kgID: "" }
  const base =
    "/api/v2/users/u1/composio/apps/" +
    slug +
    "/connections/ca/complete?replyThreadId=main&replyKG="
  await completeComposioConnection("u1", slug, "ca", target)
  expect(fetchDittoAPI).toHaveBeenLastCalledWith(base, expect.anything(), {
    method: "POST",
  })
  await completeComposioConnection("u1", slug, "ca", target, "yes")
  expect(fetchDittoAPI).toHaveBeenLastCalledWith(
    base + "&" + key + "=yes",
    expect.anything(),
    { method: "POST" }
  )
})
