import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  disconnectMCPServerOAuth: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
  queryClient: {
    invalidateQueries: vi.fn(),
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
}))

import {
  getNotification,
  resetNotificationsForTest,
} from "@/components/notifications/notificationList"
import { resetErrorInboxForTest } from "@/lib/errors/errorInbox"
import { DittoBackendError } from "@/types/errors"
import { useDisconnectMCPServerOAuth } from "./useMCPServers"

beforeEach(() => {
  mocks.disconnectMCPServerOAuth.mockReset()
  mocks.toast.error.mockReset()
  resetNotificationsForTest()
  resetErrorInboxForTest()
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
