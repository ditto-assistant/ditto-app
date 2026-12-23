/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resetWalletConnections } from "@/lib/bittensorWallet"
import { DittoBackendError } from "@/types/errors"

// Substrate development key //Alice: a public test vector, never funds.
const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const CHALLENGE = {
  challengeId: "3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d",
  message: "localhost sign-in 5Grw nonce 1 expires 2026-11-13T20:00:00Z",
  expiresAt: "2026-11-13T20:00:00Z",
  address: ALICE,
  cryptoType: "sr25519" as const,
}

const api = vi.hoisted(() => ({
  getBittensorChallenge: vi.fn(),
  verifyBittensorChallenge: vi.fn(),
}))

const capMocks = vi.hoisted(() => ({
  native: false,
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => capMocks.native,
    getPlatform: () => (capMocks.native ? "ios" : "web"),
  },
}))

vi.mock("@/api/bittensorAuth", () => api)

const { default: BittensorApprove } = await import("./BittensorApprove")

function openPage(query = `c=${CHALLENGE.challengeId}`) {
  window.history.replaceState(null, "", `/oauth/bittensor?${query}`)
  return render(() => <BittensorApprove />)
}

const phaseRegion = () => screen.getByTestId("bittensor-approve-phase")

describe("BittensorApprove", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    capMocks.native = false
    resetWalletConnections()
  })
  afterEach(() => {
    cleanup()
    capMocks.native = false
    delete window.injectedWeb3
  })

  it("says the request is gone only when the backend says so (404)", async () => {
    api.getBittensorChallenge.mockRejectedValue(
      new DittoBackendError({ status: 404, code: "not_found", message: "x" })
    )
    openPage()
    expect(
      await screen.findByText(/This request expired or was already used/)
    ).toBeInTheDocument()
    expect(screen.queryByText("Try again")).toBeNull()
  })

  it("offers a retry for a transient failure, and the retry loads the request", async () => {
    api.getBittensorChallenge
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(
        new DittoBackendError({
          status: 503,
          code: "unavailable",
          message: "x",
        })
      )
      .mockResolvedValueOnce(CHALLENGE)
    openPage()

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Couldn't load the sign-in request")
    expect(screen.queryByText(/expired or was already used/)).toBeNull()

    fireEvent.click(screen.getByText("Try again"))
    await waitFor(() =>
      expect(api.getBittensorChallenge).toHaveBeenCalledTimes(2)
    )
    expect(await screen.findByText("Try again")).toBeInTheDocument()
    expect(screen.queryByText(/expired or was already used/)).toBeNull()

    fireEvent.click(screen.getByText("Try again"))
    expect(
      await screen.findByText("Continue only if Ditto Desktop shows this code:")
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(api.getBittensorChallenge).toHaveBeenCalledWith(
      CHALLENGE.challengeId
    )
  })

  it("announces each step in one persistent polite live region", async () => {
    let resolve!: (value: typeof CHALLENGE) => void
    api.getBittensorChallenge.mockReturnValue(
      new Promise((r) => {
        resolve = r
      })
    )
    openPage()

    const region = phaseRegion()
    expect(region).toHaveAttribute("aria-live", "polite")
    // The spinner alone says nothing; the loading step has words.
    expect(region).toHaveTextContent("Loading the sign-in request…")

    resolve(CHALLENGE)
    const prompt = await screen.findByText(
      "Continue only if Ditto Desktop shows this code:"
    )
    // The same region node holds the next step, so the change is announced.
    expect(phaseRegion()).toBe(region)
    expect(region.contains(prompt)).toBe(true)
  })

  it("explains a key-type mismatch instead of signing with the other type", async () => {
    api.getBittensorChallenge.mockResolvedValue(CHALLENGE)
    const signRaw = vi.fn(async () => ({ signature: `0x${"ab".repeat(64)}` }))
    window.injectedWeb3 = {
      talisman: {
        enable: vi.fn(async () => ({
          accounts: {
            get: async () => [
              { address: ALICE, name: "Coldkey", type: "ed25519" },
            ],
          },
          signer: { signRaw },
        })),
        version: "1",
      },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    openPage()

    fireEvent.click(await screen.findByText("Codes match"))
    fireEvent.click(await screen.findByText("Connect wallet and approve"))

    const explanation = await screen.findByText(/as an/)
    expect(explanation).toHaveTextContent("ed25519")
    expect(explanation).toHaveTextContent("sr25519")
    expect(signRaw).not.toHaveBeenCalled()
    expect(api.verifyBittensorChallenge).not.toHaveBeenCalled()
  })

  it("shows mobile copy and a Return to Ditto deep-link button after approval when client=mobile", async () => {
    api.getBittensorChallenge.mockResolvedValue(CHALLENGE)
    api.verifyBittensorChallenge.mockResolvedValue({ redeemRequired: true })
    const signRaw = vi.fn(async () => ({ signature: `0x${"ab".repeat(64)}` }))
    window.injectedWeb3 = {
      "subwallet-js": {
        enable: vi.fn(async () => ({
          accounts: {
            get: async () => [
              { address: ALICE, name: "SubWallet Coldkey", type: "sr25519" },
            ],
          },
          signer: { signRaw },
        })),
        version: "1",
      },
    } as unknown as NonNullable<Window["injectedWeb3"]>

    openPage(`c=${CHALLENGE.challengeId}&client=mobile`)

    expect(
      await screen.findByText("Continue only if the Ditto app shows this code:")
    ).toBeInTheDocument()
    expect(screen.getByText("Approve sign-in to Ditto")).toBeInTheDocument()

    fireEvent.click(screen.getByText("Codes match"))
    fireEvent.click(await screen.findByText("Connect wallet and approve"))

    const returnLink = await screen.findByTestId("bittensor-return-to-app")
    expect(returnLink).toHaveAttribute(
      "href",
      `ai.omniaura.ditto://bittensor/callback?c=${CHALLENGE.challengeId}`
    )
    expect(signRaw).toHaveBeenCalledOnce()
    expect(api.verifyBittensorChallenge).toHaveBeenCalledWith({
      challengeId: CHALLENGE.challengeId,
      signature: `0x${"ab".repeat(64)}`,
    })
  })

  it("refuses to load inside a native Capacitor WebView", async () => {
    capMocks.native = true
    openPage(`c=${CHALLENGE.challengeId}&client=mobile`)
    expect(
      await screen.findByText(
        /Open this sign-in link in a browser or wallet app, not inside the Ditto app/
      )
    ).toBeInTheDocument()
    expect(api.getBittensorChallenge).not.toHaveBeenCalled()
  })
})
