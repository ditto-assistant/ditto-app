import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import { createSignal, type Setter } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import GitHubSetup from "./GitHubSetup"

const mocks = vi.hoisted(() => ({
  user: (() => null) as () => User | null,
  slot: (() => "a") as () => string,
  identity: vi.fn(),
  access: vi.fn(),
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
    data: { connected: false },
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
