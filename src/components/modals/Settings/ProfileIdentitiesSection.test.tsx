/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ProfileIdentity } from "@/api/profileIdentities"

const COLDKEY = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"

const mocks = vi.hoisted(() => ({
  identities: [] as unknown[],
  providers: [] as string[],
  add: vi.fn(),
  verifyGitHub: vi.fn(),
  challenge: vi.fn(),
  verify: vi.fn(),
  link: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "u",
      providerData: mocks.providers.map((providerId) => ({ providerId })),
    }),
    refreshUser: vi.fn(),
  }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get data() {
      return { identities: mocks.identities, history: [] }
    },
    isError: false,
    isPending: false,
    isSuccess: true,
    status: "success",
  }),
}))
vi.mock("@/api/profileIdentities", async (original) => ({
  ...(await original<typeof import("@/api/profileIdentities")>()),
  addProfileIdentity: mocks.add,
  verifyProfileGitHub: mocks.verifyGitHub,
  createProfileIdentityChallenge: mocks.challenge,
  verifyProfileIdentity: mocks.verify,
}))
vi.mock("@/lib/authCredentials", async (original) => ({
  ...(await original<typeof import("@/lib/authCredentials")>()),
  linkSignInProvider: mocks.link,
}))
vi.mock("@/lib/confirmIdentity", async (original) => ({
  ...(await original<typeof import("@/lib/confirmIdentity")>()),
  withConfirmation: (step: string, run: () => unknown) => {
    mocks.confirm(step)
    return run()
  },
}))

const { ProfileIdentitiesSection } = await import("./ProfileIdentitiesSection")

const entry = (over: Partial<ProfileIdentity>): ProfileIdentity => ({
  id: "1",
  kind: "bittensor_coldkey",
  value: COLDKEY,
  public: true,
  verified: false,
  verifiable: true,
  addedAt: "2027-01-01T00:00:00Z",
  ...over,
})

const show = () =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <ProfileIdentitiesSection />
    </QueryClientProvider>
  ))

/** Clicks once the button takes clicks: signals settle after the event. */
const press = async (name: string) => {
  const button = await screen.findByRole<HTMLButtonElement>("button", { name })
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
}

describe("ProfileIdentitiesSection", () => {
  beforeEach(() => {
    mocks.identities = []
    mocks.providers = []
    for (const mock of [
      mocks.add,
      mocks.verifyGitHub,
      mocks.challenge,
      mocks.verify,
      mocks.link,
      mocks.confirm,
    ])
      mock.mockReset()
  })
  afterEach(cleanup)

  it("keeps what is claimed apart from what is proved", () => {
    mocks.identities = [
      entry({}),
      entry({
        id: "2",
        kind: "github",
        value: "octocat",
        verified: true,
        verifiedAt: "2027-01-01T00:00:00Z",
      }),
      entry({ id: "3", kind: "bitcoin", value: "bc1q", verifiable: false }),
    ]
    show()
    const [claimed, proved, never] = screen.getAllByRole("listitem")
    expect(within(claimed!).getByText("Unverified")).toBeTruthy()
    expect(within(claimed!).queryByText("Verified")).toBeNull()
    expect(
      within(claimed!).getByRole("button", { name: "Verify" })
    ).toBeTruthy()
    expect(within(proved!).getByText("Verified")).toBeTruthy()
    expect(within(never!).getByText("Unverified")).toBeTruthy()
    expect(within(never!).getByText(/can't verify this kind yet/)).toBeTruthy()
    expect(within(never!).queryByRole("button", { name: "Verify" })).toBeNull()
  })

  it("verifies an address with a signature made somewhere else", async () => {
    mocks.identities = [entry({})]
    mocks.challenge.mockResolvedValue({
      message: "I control it | no fee",
      expiresAt: "2027-01-01T01:00:00Z",
    })
    mocks.verify.mockResolvedValue(entry({ verified: true }))
    show()
    await press("Verify")
    await press("Sign somewhere else")
    expect(await screen.findByText("I control it | no fee")).toBeTruthy()
    expect(
      screen.getByText(/btcli wallet sign --message .*I control it/)
    ).toBeTruthy()
    const field = screen.getByLabelText("Signature")

    fireEvent.input(field, {
      target: { value: Array(12).fill("abandon").join(" ") },
    })
    await press("Check signature")
    expect((await screen.findByRole("alert")).textContent).toContain(
      "never needs your seed phrase"
    )
    expect(mocks.verify).not.toHaveBeenCalled()

    fireEvent.input(field, { target: { value: "ab".repeat(64) } })
    await press("Check signature")
    await waitFor(() =>
      expect(mocks.verify).toHaveBeenCalledWith("1", {
        signature: `0x${"ab".repeat(64)}`,
        cryptoType: "sr25519",
      })
    )
  })

  it("opens GitHub's sign-in before it asks the backend", async () => {
    mocks.link.mockResolvedValue({ email: null })
    mocks.verifyGitHub.mockResolvedValue(
      entry({ kind: "github", value: "octocat", verified: true })
    )
    show()
    await press("Add account or address")
    await press("Sign in with GitHub")
    await waitFor(() => expect(mocks.verifyGitHub).toHaveBeenCalledWith(true))
    expect(mocks.link).toHaveBeenCalledOnce()
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it("doesn't ask for GitHub again when it is a sign-in method", async () => {
    mocks.providers = ["github.com"]
    mocks.identities = [entry({ kind: "github", value: "typed" })]
    mocks.verifyGitHub.mockResolvedValue(entry({ kind: "github" }))
    show()
    await press("Verify with GitHub")
    await waitFor(() => expect(mocks.verifyGitHub).toHaveBeenCalledOnce())
    expect(mocks.link).not.toHaveBeenCalled()
  })

  it("confirms who is there before it adds an address", async () => {
    mocks.identities = [entry({ id: "g", kind: "github", value: "octocat" })]
    mocks.add.mockResolvedValue(entry({ kind: "bittensor_hotkey" }))
    show()
    await press("Add account or address")
    fireEvent.input(await screen.findByLabelText("Address"), {
      target: { value: ` ${COLDKEY} ` },
    })
    await press("Add as unverified")
    await waitFor(() => expect(mocks.add).toHaveBeenCalledOnce())
    expect(mocks.confirm).toHaveBeenCalledWith("profile:address")
    expect(mocks.add.mock.calls[0]![0]).toEqual({
      kind: "bittensor_hotkey",
      network: "",
      value: COLDKEY,
      public: true,
    })
  })
})
