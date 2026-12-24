import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  disconnectMCPServerOAuth: vi.fn(),
  refreshMCPServerTools: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
  queryClient: {
    invalidateQueries: vi.fn(),
    setQueryData: vi.fn(),
  },
}))

vi.mock("@tanstack/solid-query", () => ({
  useMutation: (factory: () => unknown) => factory(),
  useQueryClient: () => mocks.queryClient,
}))

vi.mock("@/lib/toast", () => ({
  toast: mocks.toast,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/api/mcpServers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/mcpServers")>()),
  disconnectMCPServerOAuth: mocks.disconnectMCPServerOAuth,
  refreshMCPServerTools: mocks.refreshMCPServerTools,
}))

import {
  getNotification,
  getNotificationIds,
  resetNotificationsForTest,
} from "@/components/notifications/notificationList"
import { resetErrorInboxForTest } from "@/lib/errors/errorInbox"
import { DittoBackendError } from "@/types/errors"
import {
  useCreateMCPServer,
  useDisconnectMCPServerOAuth,
  useRefreshMCPServerTools,
} from "./useMCPServers"

beforeEach(() => {
  mocks.disconnectMCPServerOAuth.mockReset()
  mocks.refreshMCPServerTools.mockReset()
  mocks.toast.success.mockReset()
  mocks.toast.error.mockReset()
  mocks.queryClient.invalidateQueries.mockReset()
  mocks.queryClient.setQueryData.mockReset()
  resetNotificationsForTest()
  resetErrorInboxForTest()
})

describe("useCreateMCPServer", () => {
  it("shows a refused create with notifyError, not the raw backend text", () => {
    const refused = new DittoBackendError({
      status: 502,
      message: "dial tcp 10.0.0.8:8443: connect: connection refused",
      ref: "req-mcp-create-502",
    })
    const mutation = useCreateMCPServer() as unknown as {
      onError: (error: Error) => void
    }
    mutation.onError(refused)

    const entry = getNotificationIds()
      .map((id) => getNotification(id))
      .find((item) => item?.kind === "error")
    expect(entry?.error?.ref).toBe("req-mcp-create-502")
    expect(`${entry?.title} ${entry?.body}`).not.toMatch(
      /10\.0\.0\.8|connection refused|HTTP \d/
    )
    for (const call of mocks.toast.error.mock.calls) {
      expect(JSON.stringify(call)).not.toMatch(
        /10\.0\.0\.8|connection refused|HTTP \d/
      )
    }
  })
})

describe("useDisconnectMCPServerOAuth", () => {
  // DITTO-2816: a refused OAuth disconnect toasted the raw "HTTP 502: ..."
  // text with no reference.
  it("shows a refused disconnect with its reference, not the raw text", async () => {
    const refused = new DittoBackendError({
      status: 502,
      message: "token revoke at https://mcp.internal:8443 failed: EOF",
      ref: "req-mcp-2816",
    })
    mocks.disconnectMCPServerOAuth.mockResolvedValue({ err: refused })
    const mutation = useDisconnectMCPServerOAuth() as unknown as {
      mutationFn: (id: string) => Promise<unknown>
      onError: (error: Error, id: string) => void
    }

    const error = await mutation.mutationFn("srv-1").then(
      () => undefined,
      (e: Error) => e
    )
    expect(error).toBe(refused)
    mutation.onError(error!, "srv-1")

    const entry = getNotification("err:mcp-oauth-disconnect:srv-1")
    expect(entry?.error?.ref).toBe("req-mcp-2816")
    expect(entry?.error?.where).toBe("Settings › Custom tools (MCP)")
    expect(entry?.title).toMatch(/^Couldn't disconnect MCP server/)
    expect(`${entry?.title} ${entry?.body}`).not.toMatch(
      /mcp\.internal|EOF|HTTP \d/
    )
    for (const call of mocks.toast.error.mock.calls) {
      expect(JSON.stringify(call)).not.toMatch(/mcp\.internal|HTTP \d/)
    }
  })
})

describe("useRefreshMCPServerTools", () => {
  it("updates tools cache, invalidates servers list, and toasts diff counts", async () => {
    const response = {
      server_id: "srv-1",
      server_name: "sn118_backroom",
      added: ["score_miner"],
      updated: ["get_leaderboard"],
      removed: [],
      total: 3,
      refreshedAt: new Date("2026-11-29T19:00:00Z"),
      tools: [
        { name: "score_miner", description: "Score miner", inputSchema: {} },
        {
          name: "get_leaderboard",
          description: "Leaderboard",
          inputSchema: {},
        },
        { name: "list_miners", description: "List miners", inputSchema: {} },
      ],
    }
    mocks.refreshMCPServerTools.mockResolvedValue({ ok: response })
    const invalidationPromise = Promise.resolve()
    mocks.queryClient.invalidateQueries.mockReturnValueOnce(invalidationPromise)
    const mutation = useRefreshMCPServerTools() as unknown as {
      mutationFn: (vars: { id: string; name?: string }) => Promise<unknown>
      onSuccess: (
        data: typeof response,
        vars: { id: string; name?: string }
      ) => unknown
    }

    const res = await mutation.mutationFn({
      id: "srv-1",
      name: "sn118_backroom",
    })
    expect(res).toEqual(response)
    const onSuccessResult = mutation.onSuccess(response, {
      id: "srv-1",
      name: "sn118_backroom",
    })
    expect(onSuccessResult).toBe(invalidationPromise)

    expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(
      ["mcpServerTools", "srv-1", "user-1"],
      { tools: response.tools }
    )
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["mcpServers"],
    })
    expect(mocks.toast.success).toHaveBeenCalledWith(
      "Tools refreshed: +1 added, 1 updated (3 total)"
    )
  })

  it("routes refresh errors through notifyError with reference and no raw upstream details", async () => {
    const refused = new DittoBackendError({
      status: 409,
      code: "mcp_oauth_reconnect_required",
      message:
        "This MCP server needs to be reconnected before its tools can be refreshed.",
      ref: "req-mcp-refresh-409",
    })
    mocks.refreshMCPServerTools.mockResolvedValue({ err: refused })
    const mutation = useRefreshMCPServerTools() as unknown as {
      mutationFn: (vars: { id: string; name?: string }) => Promise<unknown>
      onError: (error: Error, vars: { id: string; name?: string }) => void
    }

    const error = await mutation
      .mutationFn({ id: "srv-1", name: "sn118_backroom" })
      .then(
        () => undefined,
        (e: Error) => e
      )
    expect(error).toBe(refused)
    mutation.onError(error!, { id: "srv-1", name: "sn118_backroom" })

    const entry = getNotification("err:mcp-tools-refresh:srv-1")
    expect(entry?.error?.ref).toBe("req-mcp-refresh-409")
    expect(entry?.error?.where).toBe("Settings › Custom tools (MCP)")
    expect(entry?.title).toMatch(/^Couldn't refresh tools for sn118_backroom/)
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["mcpServers"],
    })
  })
})
