import { createSignal, flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import KgKeyClaim from "./KgKeyClaim"

type Preview = {
  appID: string
  graphName: string
  managedByAgentId: string
  status: string
  claimable: boolean
  expiresAt: string
}

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  claim: vi.fn(),
  mint: vi.fn(),
  refetch: vi.fn(),
  // null = the preview 404'd (not the caller's claim, or no such token).
  preview: null as Preview | null,
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
  useParams: () => ({ token: "claim-token" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "owner", email: "owner@example.com" }),
  }),
}))
vi.mock("@/hooks/useKgKeyClaim", () => ({
  useClaimKgKey: () => ({ mutate: mocks.claim }),
  useKgKeyClaimPreview: () => ({
    get data() {
      return mocks.preview ?? undefined
    },
    get isSuccess() {
      return mocks.preview !== null
    },
    isRefetchError: false,
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/hooks/useAppStore", () => ({
  useMintGraphKey: () => ({ mutate: mocks.mint }),
}))
vi.mock("@/components/ActingAccountChooser", () => ({
  ActingAccountChooser: () => <div data-testid="acting-account-chooser" />,
}))
vi.mock("@/components/modals/Settings/GraphKeyToolEditor", () => ({
  default: () => <div data-testid="tool-editor" />,
}))
vi.mock("@/components/modals/Settings/CIInstructions", () => ({
  default: () => <div data-testid="ci-instructions" />,
}))

const preview = (over: Partial<Preview>): Preview => ({
  appID: "cursor-space-a1b2c3",
  graphName: "Cursor space",
  managedByAgentId: "mcp_key_7",
  status: "pending_human_verification",
  claimable: true,
  expiresAt: "2026-11-01T00:00:00Z",
  ...over,
})

// The preview is a signal so a change after render (the link expiring while
// the page is open) reaches the component the way a refetch would.
const [previewState, setPreviewState] = createSignal<Preview | null>(null)
Object.defineProperty(mocks, "preview", {
  get: previewState,
  set: (v: Preview | null) => {
    setPreviewState(() => v)
  },
})

describe("KgKeyClaim (DITTO-2014)", () => {
  beforeEach(() => {
    mocks.navigate.mockReset()
    mocks.claim.mockReset()
    mocks.mint.mockReset()
    mocks.refetch.mockReset()
    mocks.preview = null
  })
  afterEach(cleanup)

  it("offers the owner a fresh key when the link has expired", async () => {
    mocks.preview = preview({ status: "expired", claimable: false })
    mocks.mint.mockResolvedValue({
      apiKey: "ditto_mcp_fresh",
      keyID: 42,
      name: "Space key: Cursor space",
      appID: "cursor-space-a1b2c3",
      alias: "cursor-space-a1b2c3",
      kgID: "app_cursor-space-a1b2c3_owner",
      createdAt: "",
    })
    render(() => <KgKeyClaim />)

    expect(screen.getByText(/has expired or was already used/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Claim key" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Mint a new key" }))
    flush()
    await waitFor(() => expect(mocks.mint).toHaveBeenCalledOnce())
    expect(mocks.mint).toHaveBeenCalledWith({
      appId: "cursor-space-a1b2c3",
      name: "Space key: Cursor space",
    })
    expect(await screen.findByText("ditto_mcp_fresh")).toBeTruthy()
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it("keeps the recovery actions when minting fails", async () => {
    mocks.preview = preview({ status: "expired", claimable: false })
    mocks.mint.mockRejectedValueOnce(new Error("upstream detail"))
    render(() => <KgKeyClaim />)

    fireEvent.click(screen.getByRole("button", { name: "Mint a new key" }))
    flush()
    expect(
      await screen.findByText("Couldn't mint a key for this space. Try again.")
    ).toBeTruthy()
    expect(screen.queryByText("upstream detail")).toBeNull()
    expect(screen.getByRole("button", { name: "Mint a new key" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Manage spaces" })).toBeTruthy()
  })

  it("treats an already-used link the same way", () => {
    mocks.preview = preview({ status: "claimed", claimable: false })
    render(() => <KgKeyClaim />)
    expect(screen.getByRole("button", { name: "Mint a new key" })).toBeTruthy()
  })

  it("sends the owner to Settings to manage or delete the space", () => {
    mocks.preview = preview({ status: "expired", claimable: false })
    render(() => <KgKeyClaim />)

    fireEvent.click(screen.getByRole("button", { name: "Manage spaces" }))
    expect(mocks.navigate).toHaveBeenCalledWith("/settings/groups")
  })

  it("keeps the normal claim for a live link", () => {
    mocks.preview = preview({})
    render(() => <KgKeyClaim />)
    expect(screen.getByRole("button", { name: "Claim key" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Mint a new key" })).toBeNull()
  })

  it("keeps Claim key for a live link whose preview omits claimable", () => {
    // The schema defaults a missing claimable to false; status still says live.
    mocks.preview = preview({ claimable: false })
    render(() => <KgKeyClaim />)
    expect(screen.getByRole("button", { name: "Claim key" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Mint a new key" })).toBeNull()
  })

  it("treats an expired claim from an older backend (status pending) as spent", () => {
    mocks.preview = preview({ status: "pending", claimable: false })
    render(() => <KgKeyClaim />)
    expect(screen.getByRole("button", { name: "Mint a new key" })).toBeTruthy()
  })

  it("offers no recovery when the preview is not the caller's", async () => {
    // The backend 404s the preview for anyone but the owner, so another
    // account has no appID to mint for and sees only the plain claim, which
    // the server refuses.
    mocks.preview = null
    mocks.claim.mockRejectedValue(
      new Error("claim not found, expired, or already used")
    )
    mocks.refetch.mockResolvedValue({ data: undefined })
    render(() => <KgKeyClaim />)

    expect(screen.queryByRole("button", { name: "Mint a new key" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Claim key" }))
    flush()
    expect(
      await screen.findByText("claim not found, expired, or already used")
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Mint a new key" })).toBeNull()
    expect(mocks.mint).not.toHaveBeenCalled()
  })

  it("moves an owner to recovery when the link expires while the page is open", async () => {
    mocks.preview = preview({})
    mocks.claim.mockImplementation(async () => {
      mocks.preview = preview({ status: "expired", claimable: false })
      throw new Error("claim not found, expired, or already used")
    })
    mocks.refetch.mockImplementation(async () => ({ data: mocks.preview }))
    render(() => <KgKeyClaim />)

    fireEvent.click(screen.getByRole("button", { name: "Claim key" }))
    flush()
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce())
    expect(
      await screen.findByRole("button", { name: "Mint a new key" })
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Claim key" })).toBeNull()
    expect(
      screen.queryByText("claim not found, expired, or already used")
    ).toBeNull()
  })
})
