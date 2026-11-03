import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import type { GitHubStatus } from "@/api/github"
import { createSignal, type Setter } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import GitHubSetup from "./GitHubSetup"

const mocks = vi.hoisted(() => ({
  user: (() => null) as () => User | null,
  slot: (() => "a") as () => string,
  identity: vi.fn(),
  access: vi.fn(),
  repository: {} as GitHubStatus,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mocks.user, activeAccountID: mocks.slot }),
}))
vi.mock("@/api/githubIdentity", () => ({ getGitHubIdentity: mocks.identity }))
vi.mock("@/api/githubCodeEntitlements", () => ({
  getGitHubCodeEntitlements: mocks.access,
}))
vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => ({
    isSuccess: true,
    data: { companies: [{ id: "company-a", name: "Team A", kind: "company" }] },
  }),
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    isSuccess: true,
    status: "success",
    get data() {
      return mocks.repository
    },
    refetch: vi.fn(),
  }),
  useGitHubOAuth: () => ({ isConnecting: () => false, connect: vi.fn() }),
}))

let setUser: Setter<User | null>
let setSlot: Setter<string>
let client: QueryClient
const account = (uid: string) =>
  ({
    uid,
    email: `${uid}@example.test`,
    emailVerified: true,
    providerData: [],
  }) as unknown as User
const access = (state = "not_purchased") => ({
  state,
  features: { review: false, code: false },
})
beforeEach(() => {
  vi.resetAllMocks()
  const [user, updateUser] = createSignal<User | null>(account("ditto-a"))
  const [slot, updateSlot] = createSignal("a")
  mocks.user = user
  mocks.slot = slot
  setUser = updateUser
  setSlot = updateSlot
  mocks.identity.mockResolvedValue({ linked: false, canUnlink: false })
  mocks.access.mockResolvedValue(access())
  mocks.repository = {
    connected: false,
    reauthorizationRequired: false,
    connection: null,
    dittoAccounts: [],
  }
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  cleanup()
  client.clear()
})
function mount() {
  render(() => (
    <QueryClientProvider client={client}>
      <GitHubSetup />
    </QueryClientProvider>
  ))
}

describe("GitHub setup on Solid 2", () => {
  it.each([null, undefined])(
    "keeps repositories disconnected when details are %s",
    async (connection) => {
      mocks.identity.mockResolvedValue({
        linked: true,
        githubUserID: "123",
        canUnlink: true,
      })
      mocks.repository = {
        connected: true,
        reauthorizationRequired: false,
        connection,
        dittoAccounts: [],
      }
      mount()
      await screen.findByTestId("github-sign-in-linked")
      expect(
        screen.getByRole("button", { name: "Connect GitHub repositories" })
      ).toBeVisible()
      expect(
        screen.queryByTestId("github-repositories-connected")
      ).not.toBeInTheDocument()
      expect(
        screen.queryByTestId("github-account-mismatch")
      ).not.toBeInTheDocument()
    }
  )

  it("shows a mismatch for a verified repository connection with a different GitHub ID", async () => {
    mocks.identity.mockResolvedValue({
      linked: true,
      githubUserID: "123",
      canUnlink: true,
    })
    mocks.repository = {
      connected: true,
      reauthorizationRequired: false,
      dittoAccounts: [],
      connection: {
        id: "connection-a",
        githubLogin: "octo-test",
        githubUserId: 456,
        avatarUrl: "",
        createdAt: "2026-11-01T00:00:00Z",
      },
    }
    mount()
    await screen.findByTestId("github-account-mismatch")
    expect(
      screen.getByTestId("github-repositories-connected")
    ).toHaveTextContent("octo-test")
    expect(
      screen.getByRole("button", { name: "Reconnect repositories" })
    ).toBeVisible()
  })

  it("keeps the heading and sign-in panel visible while the first access read is pending", async () => {
    mocks.access.mockReturnValue(new Promise(() => {}))
    mount()
    expect(
      screen.getByRole("heading", { name: "Review and Code" })
    ).toBeVisible()
    await screen.findByRole("button", { name: "Link GitHub sign-in" })
    expect(screen.getByText("Checking product access…")).toBeVisible()
    expect(screen.getByRole("link", { name: "Back to Ditto" })).toBeVisible()
  })

  it("retries a failed product read without showing the provider error", async () => {
    mocks.access.mockRejectedValueOnce(new Error("provider-secret-sentinel"))
    mount()
    await screen.findByText(/Product access couldn't be checked/)
    expect(document.body).not.toHaveTextContent("provider-secret-sentinel")
    await fireEvent.click(
      screen.getByRole("button", { name: "Refresh product access" })
    )
    await screen.findByText(
      "No verified Marketplace plan is linked to this workspace."
    )
  })

  it("drops a company selection and its late entitlement response when the account changes", async () => {
    let finish!: (value: unknown) => void
    mocks.access.mockImplementation((_user, companyID) =>
      companyID
        ? new Promise((resolve) => {
            finish = resolve
          })
        : Promise.resolve(access())
    )
    mount()
    await screen.findByText(
      "No verified Marketplace plan is linked to this workspace."
    )
    await fireEvent.change(screen.getByLabelText("Workspace"), {
      target: { value: "company-a" },
    })
    await waitFor(() => expect(finish).toBeTypeOf("function"))
    setUser(account("ditto-b"))
    await waitFor(() =>
      expect(screen.getByLabelText("Workspace")).toHaveValue("")
    )
    finish({
      ...access("awaiting_launch"),
      features: { review: true, code: true },
    })
    await waitFor(() =>
      expect(mocks.access).toHaveBeenLastCalledWith(
        expect.objectContaining({ uid: "ditto-b" }),
        undefined,
        expect.any(AbortSignal)
      )
    )
    expect(
      screen.queryByText(/This plan includes Review and Code/)
    ).not.toBeInTheDocument()
  })

  it("resets the workspace when the account slot changes even for the same UID", async () => {
    mount()
    await screen.findByText(
      "No verified Marketplace plan is linked to this workspace."
    )
    await fireEvent.change(screen.getByLabelText("Workspace"), {
      target: { value: "company-a" },
    })
    await waitFor(() =>
      expect(mocks.access).toHaveBeenLastCalledWith(
        expect.anything(),
        "company-a",
        expect.any(AbortSignal)
      )
    )
    setSlot("b")
    await waitFor(() =>
      expect(screen.getByLabelText("Workspace")).toHaveValue("")
    )
    await waitFor(() =>
      expect(mocks.access).toHaveBeenLastCalledWith(
        expect.anything(),
        undefined,
        expect.any(AbortSignal)
      )
    )
  })
})
