/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"

const mocks = vi.hoisted(() => ({
  native: false,
  platform: "web",
  features: new Map<string, boolean>(),
  identities: [] as Array<{
    id: string
    address: string
    publicKey: string
    cryptoType: string
    kind: string
    createdAt: string
  }>,
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.native,
    getPlatform: () => mocks.platform,
  },
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () => mocks.features.get(flag) === true,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get data() {
      return { identities: mocks.identities }
    },
    isError: false,
    isPending: false,
    isSuccess: true,
    status: "success",
  }),
}))

const { WalletKeysSection } = await import("./WalletKeysSection")

function renderSection() {
  const client = new QueryClient()
  return render(() => (
    <QueryClientProvider client={client}>
      <WalletKeysSection />
    </QueryClientProvider>
  ))
}

describe("WalletKeysSection on native mobile", () => {
  beforeEach(() => {
    mocks.native = true
    mocks.platform = "ios"
    mocks.features.clear()
    mocks.identities = []
  })

  afterEach(() => {
    cleanup()
    mocks.native = false
    mocks.platform = "web"
  })

  it("stays hidden when sign_in_with_bittensor_mobile is off, even if sign_in_with_bittensor is on", () => {
    mocks.features.set("sign_in_with_bittensor", true)
    mocks.features.set("sign_in_with_bittensor_mobile", false)
    mocks.identities = [
      {
        id: "id-1",
        address: ALICE,
        publicKey: `0x${"11".repeat(32)}`,
        cryptoType: "sr25519",
        kind: "sign-in",
        createdAt: "2026-11-29T00:00:00Z",
      },
    ]
    const { container } = renderSection()
    expect(container.textContent).toBe("")
  })

  it("stays hidden on native when both flags are on but the account has no linked coldkeys", () => {
    mocks.features.set("sign_in_with_bittensor", true)
    mocks.features.set("sign_in_with_bittensor_mobile", true)
    const { container } = renderSection()
    expect(container.textContent).toBe("")
  })

  it("shows linked coldkeys on native with browser-link guidance when both flags are on", async () => {
    mocks.features.set("sign_in_with_bittensor", true)
    mocks.features.set("sign_in_with_bittensor_mobile", true)
    mocks.identities = [
      {
        id: "id-1",
        address: ALICE,
        publicKey: `0x${"11".repeat(32)}`,
        cryptoType: "sr25519",
        kind: "sign-in",
        createdAt: "2026-11-29T00:00:00Z",
      },
    ]
    renderSection()
    await waitFor(() =>
      expect(screen.getByText("Bittensor wallet")).toBeInTheDocument()
    )
    expect(screen.getByText("5GrwvaEF…oHGKutQY")).toBeInTheDocument()
    expect(
      screen.getByText("Link additional coldkeys from Ditto in a browser.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Link a coldkey")).toBeNull()
  })
})
