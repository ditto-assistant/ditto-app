import { flush } from "solid-js"
/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CompanyInviteAccept from "./CompanyInviteAccept"

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  location: {
    pathname: "/companies/join/invite-token",
    search: "",
    hash: "",
  },
  authUser: {
    uid: "user-123",
    email: "test@example.com",
    displayName: "Test User",
    photoURL: null as string | null,
  },
  accountSessions: [
    {
      id: "default",
      uid: "user-123",
      email: "test@example.com",
      displayName: "Test User",
      photoURL: null,
      lastActiveAt: 2,
    },
    {
      id: "work",
      uid: "user-456",
      email: "work@example.com",
      displayName: "Work User",
      photoURL: null,
      lastActiveAt: 1,
    },
  ],
  activeAccountID: "default",
  addAccount: vi.fn(),
  switchAccount: vi.fn(),
  inviteInfo: {
    companyName: "Acme",
    companySlug: "acme",
    audience: "anyone",
    valid: true,
    isOwnerHandoff: false,
    showcase: undefined as
      | {
          headline?: string
          subtitle?: string
          summary?: string
          builtByName?: string
          ctaLabel?: string
          highlights?: Array<{
            icon?: string
            title: string
            description?: string
          }>
          showOrgStats?: boolean
        }
      | undefined,
    stats: undefined as
      | {
          spaceCount: number
          audioLessonCount: number
          documentCount: number
          agentCount: number
        }
      | undefined,
  },
  companies: {
    get isSuccess() {
      return !this.isPending
    },
    isLoading: false,
    isPending: false,
    data: { companies: [] } as { companies: Array<Record<string, string>> },
  },
  redeem: {
    isError: false,
    isSuccess: false,
    isPending: false,
    error: null as unknown,
    mutate: vi.fn(),
    reset: vi.fn(),
  },
  invalidateQueries: vi.fn(),
}))

vi.mock("@solidjs/router", () => ({
  useParams: () => ({ token: "invite-token" }),
  useLocation: () => mocks.location,
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/api/companies", () => ({
  getCompanyInviteLinkInfo: vi.fn(async () => ({ ok: mocks.inviteInfo })),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
    isLoading: () => false,
    error: () => null,
    accountSessions: () => mocks.accountSessions,
    activeAccountID: () => mocks.activeAccountID,
    accountScopedStateVersion: () => 0,
    addAccount: mocks.addAccount,
    switchAccount: mocks.switchAccount,
    removeAccount: vi.fn(),
    signOut: vi.fn(),
    getToken: vi.fn(),
  }),
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => mocks.companies,
  useRedeemCompanyInviteLink: () => mocks.redeem,
}))

function renderInvite() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const invalidateQueries = queryClient.invalidateQueries.bind(queryClient)
  queryClient.invalidateQueries = ((...args) => {
    mocks.invalidateQueries(...args)
    return invalidateQueries(...args)
  }) as typeof queryClient.invalidateQueries

  return render(() => (
    <QueryClientProvider client={queryClient}>
      <CompanyInviteAccept />
    </QueryClientProvider>
  ))
}

describe("CompanyInviteAccept", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.location.pathname = "/companies/join/invite-token"
    mocks.location.search = ""
    mocks.location.hash = ""
    mocks.authUser.uid = "user-123"
    mocks.authUser.email = "test@example.com"
    mocks.authUser.displayName = "Test User"
    mocks.authUser.photoURL = null
    mocks.activeAccountID = "default"
    mocks.inviteInfo.companyName = "Acme"
    mocks.inviteInfo.companySlug = "acme"
    mocks.inviteInfo.valid = true
    mocks.inviteInfo.isOwnerHandoff = false
    mocks.inviteInfo.showcase = undefined
    mocks.inviteInfo.stats = undefined
    mocks.companies.isLoading = false
    mocks.companies.isPending = false
    mocks.companies.data = { companies: [] }
    mocks.redeem.isError = false
    mocks.redeem.isSuccess = false
    mocks.redeem.isPending = false
    mocks.redeem.error = null
    mocks.redeem.mutate.mockResolvedValue({ companySlug: "acme" })
    mocks.addAccount.mockResolvedValue(undefined)
    mocks.switchAccount.mockResolvedValue(undefined)
  })

  afterEach(() => cleanup())

  it("shows the active account and saved alternatives", async () => {
    renderInvite()

    await screen.findByRole("button", { name: "Join Acme" })
    expect(screen.getByText("Joining as")).toBeInTheDocument()
    expect(screen.getByText("Test User")).toBeInTheDocument()
    expect(screen.getByText("test@example.com")).toBeInTheDocument()
    expect(screen.getByText("T")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()

    expect(
      screen.getByRole("button", { name: "Use Work User" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Use Test User" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Add account" })
    ).toBeInTheDocument()
  })

  it("switches saved accounts without redeeming the invite", async () => {
    mocks.redeem.isError = true
    mocks.redeem.error = new Error("This account cannot use the invite")
    renderInvite()

    await screen.findByText("This account cannot use the invite")
    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Use Work User" }))
    flush()

    await waitFor(() => {
      expect(mocks.switchAccount).toHaveBeenCalledWith("work")
    })
    expect(mocks.redeem.reset).toHaveBeenCalledOnce()
    expect(mocks.redeem.mutate).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("returns a new account sign-in to the complete invite URL", async () => {
    mocks.location.search = "?apiBase=staging-8"
    mocks.location.hash = "#details"
    renderInvite()

    await screen.findByRole("button", { name: "Join Acme" })
    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add account" }))
    flush()

    await waitFor(() => expect(mocks.addAccount).toHaveBeenCalledOnce())
    expect(mocks.navigate).toHaveBeenCalledWith(
      "/login?redirect=%2Fcompanies%2Fjoin%2Finvite-token%3FapiBase%3Dstaging-8%23details"
    )
  })

  it("blocks joining while an account switch is pending", async () => {
    let finishSwitch: (() => void) | undefined
    mocks.switchAccount.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishSwitch = resolve
        })
    )
    renderInvite()

    await screen.findByRole("button", { name: "Join Acme" })
    fireEvent.click(screen.getByRole("button", { name: /Switch account/ }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Use Work User" }))
    flush()

    expect(
      await screen.findByText("Checking invitation and account")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Join Acme" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add account" })).toBeDisabled()

    finishSwitch?.()
    await waitFor(() => {
      expect(
        screen.queryByText("Checking invitation and account")
      ).not.toBeInTheDocument()
    })
  })

  it("hides the join action while membership is unresolved", async () => {
    mocks.companies.isLoading = true
    mocks.companies.isPending = true
    renderInvite()

    expect(
      await screen.findByText("Checking invitation and account")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Join Acme" })
    ).not.toBeInTheDocument()
    expect(screen.getByText("test@example.com")).toBeInTheDocument()
  })

  it("keeps account context visible when the account is already a member", async () => {
    mocks.companies.data = {
      companies: [
        {
          id: "company-1",
          slug: "acme",
          name: "Acme",
          role: "member",
        },
      ],
    }
    renderInvite()

    expect(await screen.findByText(/You've already joined/)).toBeInTheDocument()
    expect(screen.getByText("test@example.com")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Join Acme" })
    ).not.toBeInTheDocument()
  })

  it("keeps account context visible for an inactive invite", async () => {
    mocks.inviteInfo.valid = false
    renderInvite()

    expect(
      await screen.findByText(/This invite link is no longer active/)
    ).toBeInTheDocument()
    expect(screen.getByText("test@example.com")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Join Acme" })
    ).not.toBeInTheDocument()
  })

  it("redeems the invite only after account membership is ready", async () => {
    renderInvite()

    fireEvent.click(await screen.findByRole("button", { name: "Join Acme" }))
    flush()

    await waitFor(() => {
      expect(mocks.redeem.mutate).toHaveBeenCalledWith("invite-token")
    })
    expect(mocks.navigate).toHaveBeenCalledWith("/?graph=acme")
  })

  it("renders a public showcase landing page before sign-in without redirecting", async () => {
    mocks.authUser.uid = ""
    mocks.inviteInfo.isOwnerHandoff = true
    mocks.inviteInfo.showcase = {
      headline: "Your Private Course Vault on Ditto",
      subtitle: "Protected audio lessons and a 24/7 Course Coach.",
      builtByName: "Ditto Partner Team",
      ctaLabel: "Claim Your Organization",
      showOrgStats: true,
      highlights: [
        {
          icon: "lock",
          title: "Zero shareable links",
          description: "Audio streams only to active members.",
        },
      ],
    }
    mocks.inviteInfo.stats = {
      spaceCount: 1,
      audioLessonCount: 24,
      documentCount: 4,
      agentCount: 1,
    }

    renderInvite()

    expect(
      await screen.findByText("Your Private Course Vault on Ditto")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Prepared for you by Ditto Partner Team")
    ).toBeInTheDocument()
    expect(screen.getByText("Owner Handoff")).toBeInTheDocument()
    expect(screen.getByText("24")).toBeInTheDocument()
    expect(screen.getByText("Protected Audio Lessons")).toBeInTheDocument()
    expect(screen.getByText("Zero shareable links")).toBeInTheDocument()
    expect(mocks.navigate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId("showcase-signin-cta"))
    flush()
    expect(mocks.navigate).toHaveBeenCalledWith(
      "/login?redirect=%2Fcompanies%2Fjoin%2Finvite-token"
    )
  })

  it("redirects logged-out visitors to login for plain non-showcase links", async () => {
    mocks.authUser.uid = ""
    renderInvite()

    await waitFor(() => {
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/login?redirect=%2Fcompanies%2Fjoin%2Finvite-token",
        { replace: true }
      )
    })
  })

  it("lets an existing non-owner member claim an owner handoff showcase link", async () => {
    mocks.inviteInfo.isOwnerHandoff = true
    mocks.inviteInfo.showcase = {
      headline: "Take the Keys to Acme",
      ctaLabel: "Claim Ownership",
    }
    mocks.companies.data = {
      companies: [
        { id: "company-1", slug: "acme", name: "Acme", role: "member" },
      ],
    }

    renderInvite()

    const cta = await screen.findByTestId("showcase-claim-cta")
    expect(cta).toHaveTextContent("Claim Ownership")
    fireEvent.click(cta)
    flush()

    await waitFor(() => {
      expect(mocks.redeem.mutate).toHaveBeenCalledWith("invite-token")
    })
  })
})
