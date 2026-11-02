import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AgentClaim from "./AgentClaim"

const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  navigate: vi.fn(),
  switchAccount: vi.fn(),
  addAccount: vi.fn(),
  params: { t: "claim-token" } as { t?: string },
  location: { pathname: "/agent/claim", search: "?t=claim-token", hash: "" },
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => mocks.location,
  useSearchParams: () => [mocks.params],
}))
vi.mock("@/hooks/useAgentAccounts", () => ({
  useClaimAgentAccount: () => ({ mutate: mocks.claim }),
}))
vi.mock("@/hooks/usePlanTierName", () => ({
  usePlanTierName: () => () => "Hero",
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "user",
      email: "personal@example.com",
      displayName: "Personal User",
      photoURL: null,
    }),
    isLoading: () => false,
    accountSessions: () => [
      {
        id: "default",
        uid: "user",
        email: "personal@example.com",
        displayName: "Personal User",
        photoURL: null,
        lastActiveAt: 2,
      },
      {
        id: "work",
        uid: "work-uid",
        email: "work@example.com",
        displayName: "Work User",
        photoURL: null,
        lastActiveAt: 1,
      },
    ],
    activeAccountID: () => "default",
    switchAccount: mocks.switchAccount,
    addAccount: mocks.addAccount,
  }),
}))

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const claimButton = () => screen.getByRole("button", { name: "Claim agent" })

describe("AgentClaim", () => {
  beforeEach(() => {
    mocks.claim.mockReset()
    mocks.claim.mockResolvedValue({
      userID: "agent-user-1",
      pendingEndpoints: [],
      activatedEndpoints: [],
    })
    mocks.navigate.mockReset()
    mocks.switchAccount.mockReset()
    mocks.switchAccount.mockResolvedValue(undefined)
    mocks.addAccount.mockReset()
    mocks.addAccount.mockResolvedValue(undefined)
    mocks.params.t = "claim-token"
  })
  afterEach(cleanup)

  it("prefills the URL token but claims only on an explicit press", async () => {
    render(() => <AgentClaim />)

    expect(screen.getByText("Claiming as")).toBeInTheDocument()
    expect(screen.getByText("Personal User")).toBeInTheDocument()
    expect(screen.getByLabelText("Agent claim link")).toHaveValue("claim-token")
    await settle()
    expect(mocks.claim).not.toHaveBeenCalled()

    fireEvent.click(claimButton())
    flush()
    expect(await screen.findByText("Agent Account Claimed")).toBeInTheDocument()
    expect(mocks.claim).toHaveBeenCalledOnce()
    expect(mocks.claim).toHaveBeenCalledWith("claim-token")
    expect(screen.queryByTestId("acting-account-chooser")).toBeNull()
  })

  it("returns to the confirmation, keeping the link, when the user switches accounts", async () => {
    mocks.claim.mockRejectedValueOnce(new Error("already claimed"))
    render(() => <AgentClaim />)

    fireEvent.click(claimButton())
    flush()
    expect(await screen.findByText("already claimed")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Use Work User" }))
    flush()
    await waitFor(() =>
      expect(mocks.switchAccount).toHaveBeenCalledWith("work")
    )
    expect(screen.queryByText("already claimed")).toBeNull()
    expect(screen.getByLabelText("Agent claim link")).toHaveValue("claim-token")
    await waitFor(() => expect(claimButton()).not.toBeDisabled())
    expect(mocks.claim).toHaveBeenCalledOnce()

    fireEvent.click(claimButton())
    flush()
    await waitFor(() => expect(mocks.claim).toHaveBeenCalledTimes(2))
  })

  it("adds an account and returns to the full claim URL", async () => {
    render(() => <AgentClaim />)

    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add account" }))
    flush()

    await waitFor(() => expect(mocks.addAccount).toHaveBeenCalledOnce())
    expect(mocks.navigate).toHaveBeenCalledWith(
      "/login?redirect=%2Fagent%2Fclaim%3Ft%3Dclaim-token"
    )
    expect(mocks.claim).not.toHaveBeenCalled()
  })
})
