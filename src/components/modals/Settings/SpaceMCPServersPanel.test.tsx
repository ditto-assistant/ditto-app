/// <reference lib="dom" />
import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setNotificationScope } from "@/components/notifications/notificationList"

const mocks = vi.hoisted(() => ({
  featureEnabled: true,
  requests: [] as Array<{ method: string; path: string; body?: string }>,
  listResponse: {
    spaceAppId: "space-1",
    spaceName: "T3 Collab",
    spaceSlug: "t3-collab",
    canShare: false,
    servers: [] as Array<Record<string, unknown>>,
  },
  toolsResponse: {
    serverId: "srv-1",
    tools: [{ name: "send_task", description: "Create a T3 task" }],
  },
  personalServers: [] as Array<Record<string, unknown>>,
  confirmAction: null as null | (() => void),
  confirmText: "",
  cancelAction: null as null | (() => void),
  asked: 0,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.featureEnabled,
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: (opts: {
      onConfirm: () => void
      onCancel?: () => void
      title: string
      content: string
    }) => {
      mocks.asked++
      mocks.confirmAction = opts.onConfirm
      mocks.cancelAction = opts.onCancel ?? null
      mocks.confirmText = `${opts.title} ${opts.content}`
    },
  }),
}))

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: async (
    urlOrBuilder: string | ((userId: string) => string),
    init?: RequestInit
  ) => {
    const url =
      typeof urlOrBuilder === "function" ? urlOrBuilder("user-1") : urlOrBuilder
    const path = url.startsWith("http") ? new URL(url).pathname : url
    const method = (init?.method ?? "GET").toUpperCase()
    mocks.requests.push({
      method,
      path,
      body: typeof init?.body === "string" ? init.body : undefined,
    })

    if (path.endsWith("/mcp-servers") && method === "GET") {
      if (path.includes("/graphs/")) {
        return new Response(JSON.stringify(mocks.listResponse), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      return new Response(JSON.stringify({ servers: mocks.personalServers }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    if (path.endsWith("/mcp/servers") && method === "GET") {
      return new Response(JSON.stringify({ servers: mocks.personalServers }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    if (path.endsWith("/tools") && method === "GET") {
      return new Response(JSON.stringify(mocks.toolsResponse), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    if (
      path.includes("/graphs/") &&
      path.endsWith("/mcp-servers") &&
      method === "POST"
    ) {
      return new Response(
        JSON.stringify({
          server: {
            grantId: "grant-2",
            spaceAppId: "space-1",
            serverId: "srv-2",
            name: "Second MCP",
            ownerUid: "user-1",
            sharedByHandle: "alice",
            enabled: true,
            canRevoke: true,
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      )
    }
    if (
      path.includes("/graphs/") &&
      path.includes("/mcp-servers/") &&
      method === "DELETE"
    ) {
      return new Response(JSON.stringify({ revoked: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  },
  fetchWithDittoHeadersForUser: async (
    _user: unknown,
    urlOrBuilder: string | ((userId: string) => string),
    init?: RequestInit
  ) => {
    const url =
      typeof urlOrBuilder === "function" ? urlOrBuilder("user-1") : urlOrBuilder
    const path = url.startsWith("http") ? new URL(url).pathname : url
    const method = (init?.method ?? "GET").toUpperCase()
    mocks.requests.push({ method, path })
    if (path.includes("/graphs/") && path.endsWith("/mcp-servers")) {
      return new Response(JSON.stringify(mocks.listResponse), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    if (path.endsWith("/tools")) {
      return new Response(JSON.stringify(mocks.toolsResponse), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    return new Response(JSON.stringify({ servers: mocks.personalServers }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  },
}))

import { SpaceMCPServersPanel } from "./SpaceMCPServersPanel"

let queryClient: QueryClient

beforeEach(() => {
  mocks.featureEnabled = true
  mocks.requests.length = 0
  mocks.confirmAction = null
  mocks.cancelAction = null
  mocks.asked = 0
  mocks.personalServers = []
  mocks.listResponse = {
    spaceAppId: "space-1",
    spaceName: "T3 Collab",
    spaceSlug: "t3-collab",
    canShare: false,
    servers: [],
  }
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe("SpaceMCPServersPanel", () => {
  it("shows shared connection with 'Shared by @handle' and tools for a non-owner member without a revoke control", async () => {
    mocks.listResponse = {
      spaceAppId: "space-1",
      spaceName: "T3 Collab",
      spaceSlug: "t3-collab",
      canShare: false,
      servers: [
        {
          grantId: "grant-1",
          spaceAppId: "space-1",
          serverId: "srv-1",
          name: "T3 MCP",
          description: "Task dispatch server",
          ownerUid: "owner-a",
          sharedByHandle: "alice",
          enabled: true,
          canRevoke: false,
        },
      ],
    }

    const [appId] = createSignal("space-1")
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <SpaceMCPServersPanel appId={appId} />
      </QueryClientProvider>
    ))

    await waitFor(() => {
      expect(view.getByText("T3 MCP")).toBeTruthy()
    })
    expect(view.getByText(/Shared by @alice/)).toBeTruthy()
    expect(view.queryByTestId("space-mcp-revoke-srv-1")).toBeNull()
    expect(view.queryByTestId("space-mcp-share-select")).toBeNull()

    fireEvent.click(view.getByTestId("space-mcp-tools-toggle-srv-1"))
    await waitFor(() => {
      expect(view.getByText("send_task")).toBeTruthy()
    })
    expect(view.getByText("Create a T3 task")).toBeTruthy()
  })

  it("shows owner-only revoke button and calls DELETE after confirmation", async () => {
    mocks.listResponse = {
      spaceAppId: "space-1",
      spaceName: "T3 Collab",
      spaceSlug: "t3-collab",
      canShare: true,
      servers: [
        {
          grantId: "grant-1",
          spaceAppId: "space-1",
          serverId: "srv-1",
          name: "T3 MCP",
          ownerUid: "user-1",
          sharedByHandle: "alice",
          enabled: true,
          canRevoke: true,
        },
      ],
    }

    const [appId] = createSignal("space-1")
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <SpaceMCPServersPanel appId={appId} />
      </QueryClientProvider>
    ))

    const revokeBtn = await waitFor(() =>
      view.getByTestId("space-mcp-revoke-srv-1")
    )
    fireEvent.click(revokeBtn)
    expect(mocks.confirmAction).not.toBeNull()
    mocks.confirmAction?.()

    await waitFor(() => {
      expect(
        mocks.requests.some(
          (r) =>
            r.method === "DELETE" &&
            r.path === "/api/v5/graphs/space-1/mcp-servers/srv-1"
        )
      ).toBe(true)
    })
  })

  it("shares only after the owner confirms who can use the connection", async () => {
    mocks.confirmAction = null
    mocks.listResponse.canShare = true
    mocks.personalServers = [
      {
        id: "srv-2",
        name: "Second MCP",
        transport: "streamable_http",
        config: { url: "https://mcp.example.test" },
        enabled: true,
        user_id: "user-1",
        created_at: "2026-12-01T12:00:00Z",
        updated_at: "2026-12-01T12:00:00Z",
      },
    ]
    const [appId, setAppId] = createSignal("space-1")
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <SpaceMCPServersPanel appId={appId} />
      </QueryClientProvider>
    ))
    await waitFor(() => view.getByRole("option", { name: "Second MCP" }))
    fireEvent.change(view.getByTestId("space-mcp-share-select"), {
      target: { value: "srv-2" },
    })
    await waitFor(() =>
      expect(view.getByTestId("space-mcp-share-submit")).toBeEnabled()
    )
    fireEvent.click(view.getByTestId("space-mcp-share-submit"))
    const posts = () =>
      mocks.requests.filter(
        (request) =>
          request.method === "POST" && request.path.includes("/graphs/")
      )
    // A request sent by the click would be recorded before this one answers.
    await queryClient.refetchQueries()
    expect(posts()).toHaveLength(0)
    expect(mocks.confirmText).toBe(
      "Share Second MCP with T3 Collab? Members of T3 Collab can use Second MCP through your account, even if they have no access to it themselves. To undo it, choose Revoke next to it in Spaces & sharing."
    )
    // A question left open must not share with the Space opened since.
    setAppId("space-2")
    flush()
    mocks.confirmAction!()
    setAppId("space-1")
    flush()
    mocks.confirmAction!()
    await waitFor(() =>
      expect(posts().map((request) => request.path)).toEqual([
        "/api/v5/graphs/space-1/mcp-servers",
      ])
    )
  })

  it("asks without a Space name, and drops a connection that is gone", async () => {
    mocks.listResponse.canShare = true
    mocks.listResponse.spaceName = ""
    mocks.confirmText = ""
    const second = {
      id: "srv-2",
      name: "Second MCP",
      transport: "streamable_http",
      config: { url: "https://mcp.example.test" },
      enabled: true,
      user_id: "user-1",
      created_at: "2026-12-01T12:00:00Z",
      updated_at: "2026-12-01T12:00:00Z",
    }
    mocks.personalServers = [second]
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <SpaceMCPServersPanel appId={() => "space-1"} />
      </QueryClientProvider>
    ))
    await waitFor(() => view.getByRole("option", { name: "Second MCP" }))
    fireEvent.change(view.getByTestId("space-mcp-share-select"), {
      target: { value: "srv-2" },
    })
    const share = view.getByTestId("space-mcp-share-submit")
    await waitFor(() => expect(share).toBeEnabled())
    // A double click asks once. After a No it can be asked again.
    fireEvent.click(share)
    fireEvent.click(share)
    expect(mocks.asked).toBe(1)
    mocks.cancelAction!()
    fireEvent.click(share)
    expect(mocks.asked).toBe(2)
    // A reset drops the open question without an answer.
    setNotificationScope("another-account")
    fireEvent.click(share)
    expect(mocks.asked).toBe(3)
    mocks.cancelAction!()
    expect(mocks.confirmText).toContain("Share Second MCP with this Space?")
    mocks.confirmText = ""
    mocks.personalServers = [{ ...second, enabled: false }]
    await queryClient.refetchQueries()
    await waitFor(() =>
      expect(view.queryByRole("option", { name: "Second MCP" })).toBeNull()
    )
    fireEvent.click(share)
    await waitFor(() => expect(share).toBeDisabled())
    expect(mocks.confirmText).toBe("")
  })
})
