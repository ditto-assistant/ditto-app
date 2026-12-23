import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useRevokeOAuthGrant } from "./useChatAgents"
const mocks = vi.hoisted(() => ({
  revoke: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/api/oauth", async (original) => ({
  ...(await original<typeof import("@/api/oauth")>()),
  revokeOAuthGrant: mocks.revoke,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error },
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
describe("OAuth revocation", () => {
  it("invalidates the grant list after a 204 empty success", async () => {
    mocks.revoke.mockResolvedValue({ ok: undefined })
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    })
    const invalidate = vi.spyOn(client, "invalidateQueries")
    function Probe() {
      const mutation = useRevokeOAuthGrant()
      return <button onClick={() => mutation.mutate("grant-1")}>Revoke</button>
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }))
    await waitFor(() => expect(mocks.success).toHaveBeenCalled())
    flush()
    expect(mocks.revoke).toHaveBeenCalledWith("grant-1")
    flush()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["oauthGrants"] })
    flush()
    expect(mocks.error).not.toHaveBeenCalled()
  })
})
