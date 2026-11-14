/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const MESSAGE = "localhost sign-in 5Grw nonce 1 expires 2026-11-13T20:00:00Z"
const SIG = `0x${"7c".repeat(64)}`

const api = vi.hoisted(() => ({
  createBittensorChallenge: vi.fn(),
  verifyBittensorChallenge: vi.fn(),
  redeemBittensorChallenge: vi.fn(),
}))

vi.mock("@/api/bittensorAuth", () => api)

const { BittensorWalletFlow } = await import("./BittensorWalletFlow")

function desktopShell(options: { btcli: boolean }) {
  const openExternal = vi.fn(async () => ({ ok: true as const }))
  window.dittoDesktop = {
    platform: "electron",
    bittensor: { btcliAvailable: vi.fn(async () => options.btcli) },
    openExternal,
  } as unknown as typeof window.dittoDesktop
  return { openExternal }
}

describe("BittensorWalletFlow on Ditto Desktop", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.createBittensorChallenge.mockResolvedValue({
      challengeId: "3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d",
      message: MESSAGE,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    })
  })
  afterEach(() => {
    cleanup()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("signs with btcli: shows the command, verifies the pasted signature", async () => {
    desktopShell({ btcli: true })
    api.verifyBittensorChallenge.mockResolvedValue({
      userID: "uid-wallet",
      customToken: "token-from-btcli",
      newAccount: true,
    })
    const onSession = vi.fn()
    render(() => (
      <BittensorWalletFlow purpose="sign-in" onSession={onSession} />
    ))

    fireEvent.input(screen.getByLabelText("Coldkey address"), {
      target: { value: ALICE },
    })
    flush()
    fireEvent.click(await screen.findByText("Sign with btcli"))

    expect(await screen.findByTestId("btcli-command")).toHaveTextContent(
      `btcli wallet sign --message '${MESSAGE}'`
    )
    expect(api.createBittensorChallenge).toHaveBeenCalledWith({
      address: ALICE,
      cryptoType: "sr25519",
      purpose: "sign-in",
    })

    fireEvent.input(screen.getByLabelText("Signature"), {
      target: { value: `Signature: ${SIG}` },
    })
    flush()
    fireEvent.click(screen.getByText("Sign in"))

    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "token-from-btcli",
        newAccount: true,
      })
    )
    expect(api.verifyBittensorChallenge).toHaveBeenCalledWith({
      challengeId: "3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d",
      signature: SIG,
    })
  })

  it("without btcli, approves in the browser and redeems with the verifier", async () => {
    const { openExternal } = desktopShell({ btcli: false })
    api.redeemBittensorChallenge.mockResolvedValue({
      userID: "uid-wallet",
      customToken: "token-from-redeem",
    })
    const onSession = vi.fn()
    render(() => (
      <BittensorWalletFlow purpose="sign-in" onSession={onSession} />
    ))

    // btcli is not offered at all.
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByText("Sign with btcli")).toBeNull()

    fireEvent.input(screen.getByLabelText("Coldkey address"), {
      target: { value: ALICE },
    })
    flush()
    fireEvent.click(screen.getByText("Approve in browser"))

    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "token-from-redeem",
        newAccount: false,
      })
    )
    const challenge = api.createBittensorChallenge.mock.calls[0]![0]
    expect(challenge.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(openExternal).toHaveBeenCalledWith(
      `${window.location.origin}/oauth/bittensor?c=3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d`
    )
    const redeem = api.redeemBittensorChallenge.mock.calls[0]![0]
    expect(redeem.challengeId).toBe("3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d")
    expect(redeem.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // The custom token never rides in the URL the browser opens.
    expect(JSON.stringify(openExternal.mock.calls)).not.toContain("token")
  })

  it("does not start a sign-in when linking without btcli", async () => {
    desktopShell({ btcli: false })
    render(() => <BittensorWalletFlow purpose="link" />)
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByText("Approve in browser")).toBeNull()
    expect(screen.queryByLabelText("Coldkey address")).toBeNull()
    expect(
      screen.getByText(/To link a coldkey from the desktop app, install btcli/)
    ).toBeInTheDocument()
    expect(api.createBittensorChallenge).not.toHaveBeenCalled()
  })
})
