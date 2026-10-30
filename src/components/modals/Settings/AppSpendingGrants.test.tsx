import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import AppSpendingGrants from "./AppSpendingGrants"
const mocks = vi.hoisted(() => ({
  revoke: vi.fn(),
  grants: [
    {
      id: "paid",
      name: "Example app",
      clientId: "client",
      scope: "openid credits:spend",
      spendLimitTokens: 5_000_000_000,
      spentTokens: 1_250_000_000,
    },
    { id: "memory", name: "Memory app", scope: "memory:read" },
    {
      id: "revoked",
      name: "Revoked app",
      scope: "credits:spend",
      revokedAt: new Date(),
    },
  ],
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useOAuthGrants: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    data: { grants: mocks.grants },
  }),
  useRevokeOAuthGrant: () => ({ isPending: false, mutate: mocks.revoke }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "spending-user" }) }),
}))
afterEach(cleanup)
describe("App spending settings", () => {
  it("shows spending usage and revokes the exact active grant", async () => {
    render(() => <AppSpendingGrants />)
    expect(screen.getByText("Example app")).toBeInTheDocument()
    expect(screen.getByText(/Spent today/).textContent).toContain("$1.25")
    expect(screen.getByText(/Spent today/).textContent).toContain("$5.00")
    expect(screen.queryByText("Memory app")).toBeNull()
    expect(screen.queryByText("Revoked app")).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Revoke Example app" })
    )
    expect(mocks.revoke).toHaveBeenCalledWith("paid")
  })
})
