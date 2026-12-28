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

const nativeMocks = vi.hoisted(() => ({
  native: false,
  platform: "web",
  openInExternalBrowser: vi.fn(async (_opts: { url: string }) => undefined),
  listeners: new Map<string, Set<(event: unknown) => void>>(),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => nativeMocks.native,
    getPlatform: () => nativeMocks.platform,
  },
}))

vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: {
    openInExternalBrowser: nativeMocks.openInExternalBrowser,
  },
}))

vi.mock("@capacitor/app", () => ({
  App: {
    addListener: vi.fn(
      async (eventName: string, listener: (event: unknown) => void) => {
        let bucket = nativeMocks.listeners.get(eventName)
        if (!bucket) {
          bucket = new Set()
          nativeMocks.listeners.set(eventName, bucket)
        }
        bucket.add(listener)
        return {
          remove: vi.fn(async () => {
            bucket.delete(listener)
          }),
        }
      }
    ),
  },
}))

vi.mock("@/api/bittensorAuth", () => api)

const { BittensorWalletFlow } = await import("./BittensorWalletFlow")
const { resetWalletConnections } = await import("@/lib/bittensorWallet")
const { clearPendingMobileApproval, readPendingMobileApproval } =
  await import("@/lib/bittensorSignIn")

function desktopShell(options: { btcli: boolean | Promise<boolean> }) {
  const openExternal = vi.fn(
    async (_url: string): Promise<{ ok: boolean }> => ({ ok: true })
  )
  window.dittoDesktop = {
    platform: "electron",
    bittensor: { btcliAvailable: vi.fn(() => Promise.resolve(options.btcli)) },
    openExternal,
  } as unknown as typeof window.dittoDesktop
  return { openExternal }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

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
    expect(api.createBittensorChallenge.mock.calls[0]?.[0]).toEqual({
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

  it("waits for the btcli probe before choosing a way to sign", async () => {
    const probe = deferred<boolean>()
    const { openExternal } = desktopShell({ btcli: probe.promise })
    render(() => <BittensorWalletFlow purpose="sign-in" />)

    const input = screen.getByLabelText("Coldkey address")
    fireEvent.input(input, { target: { value: ALICE } })
    flush()
    expect(screen.getByText("Checking for btcli…")).toBeInTheDocument()
    expect(
      screen.getByText("Approve in browser").closest("button")
    ).toBeDisabled()

    // Enter while the probe is pending starts neither flow.
    fireEvent.submit(input.closest("form")!)
    await tick()
    expect(api.createBittensorChallenge).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()

    probe.resolve(true)
    expect(await screen.findByText("Sign with btcli")).toBeInTheDocument()
    expect(screen.queryByText("Checking for btcli…")).toBeNull()
    fireEvent.submit(input.closest("form")!)
    expect(await screen.findByTestId("btcli-command")).toBeInTheDocument()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it("does not tell a linking person to install btcli before the probe answers", async () => {
    const probe = deferred<boolean>()
    desktopShell({ btcli: probe.promise })
    render(() => <BittensorWalletFlow purpose="link" />)
    await tick()
    expect(screen.queryByText(/install btcli/)).toBeNull()
    expect(screen.getByText("Checking for btcli…")).toBeInTheDocument()

    probe.resolve(true)
    expect(await screen.findByText("Sign with btcli")).toBeInTheDocument()
    expect(screen.queryByText(/install btcli/)).toBeNull()
  })

  it("shows the link to open by hand when Open again fails", async () => {
    const { openExternal } = desktopShell({ btcli: false })
    // The browser never approves during this test, so polling keeps waiting.
    api.redeemBittensorChallenge.mockReturnValue(new Promise(() => {}))
    render(() => <BittensorWalletFlow purpose="sign-in" />)
    await tick()
    fireEvent.input(screen.getByLabelText("Coldkey address"), {
      target: { value: ALICE },
    })
    flush()
    fireEvent.click(screen.getByText("Approve in browser"))
    expect(await screen.findByText("Waiting for approval…")).toBeInTheDocument()
    const url = `${window.location.origin}/oauth/bittensor?c=3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d`
    // The first open worked, so the link is not shown.
    expect(screen.queryByText(url)).toBeNull()

    openExternal.mockResolvedValueOnce({ ok: false })
    fireEvent.click(screen.getByText("Open again"))
    expect(await screen.findByText(url)).toBeInTheDocument()
    expect(openExternal).toHaveBeenCalledTimes(2)
  })

  it("shows the link to open by hand when opening the browser throws", async () => {
    const { openExternal } = desktopShell({ btcli: false })
    api.redeemBittensorChallenge.mockReturnValue(new Promise(() => {}))
    render(() => <BittensorWalletFlow purpose="sign-in" />)
    await tick()
    fireEvent.input(screen.getByLabelText("Coldkey address"), {
      target: { value: ALICE },
    })
    flush()
    fireEvent.click(screen.getByText("Approve in browser"))
    expect(await screen.findByText("Waiting for approval…")).toBeInTheDocument()

    openExternal.mockRejectedValueOnce(new Error("shell gone"))
    fireEvent.click(screen.getByText("Open again"))
    expect(
      await screen.findByText(/oauth\/bittensor\?c=3f2a9c41/)
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("on Windows, shows a Command Prompt command and names that shell", async () => {
    desktopShell({ btcli: true })
    const original = Object.getOwnPropertyDescriptor(navigator, "platform")
    Object.defineProperty(navigator, "platform", {
      value: "Win32",
      configurable: true,
    })
    try {
      render(() => <BittensorWalletFlow purpose="sign-in" />)
      fireEvent.input(screen.getByLabelText("Coldkey address"), {
        target: { value: ALICE },
      })
      flush()
      fireEvent.click(await screen.findByText("Sign with btcli"))
      expect(await screen.findByTestId("btcli-command")).toHaveTextContent(
        `btcli wallet sign --message "${MESSAGE}"`
      )
      expect(screen.getByText(/Run this in Command Prompt/)).toBeInTheDocument()
    } finally {
      if (original) Object.defineProperty(navigator, "platform", original)
      else delete (navigator as { platform?: string }).platform
    }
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

describe("BittensorWalletFlow in the browser", () => {
  const BOB = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"

  function makeExtension(accounts: { address: string; name?: string }[]) {
    const signRaw = vi.fn(async () => ({ id: 1, signature: SIG }))
    const enable = vi.fn(async () => ({
      accounts: { get: vi.fn(async () => accounts) },
      signer: { signRaw },
    }))
    return { enable, signRaw }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    resetWalletConnections()
    delete window.injectedWeb3
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    api.createBittensorChallenge.mockResolvedValue({
      challengeId: "3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d",
      message: MESSAGE,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    })
    api.verifyBittensorChallenge.mockResolvedValue({
      userID: "uid-tao",
      customToken: "token-from-taostats",
      newAccount: true,
    })
  })

  afterEach(() => {
    cleanup()
    resetWalletConnections()
    delete window.injectedWeb3
  })

  it("auto-connects and signs when a single wallet with one coldkey is installed", async () => {
    const taostats = makeExtension([{ address: ALICE, name: "Main Coldkey" }])
    window.injectedWeb3 = {
      taostats: { enable: taostats.enable, version: "1.0.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    const onSession = vi.fn()

    render(() => (
      <BittensorWalletFlow purpose="sign-in" onSession={onSession} />
    ))

    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "token-from-taostats",
        newAccount: true,
      })
    )
    expect(taostats.enable).toHaveBeenCalledWith("Ditto")
    expect(taostats.signRaw).toHaveBeenCalledTimes(1)
  })

  it("switches from connecting to wallet approval status while waiting for the signature", async () => {
    const connectGate = deferred<{
      accounts: { get: () => Promise<{ address: string; name?: string }[]> }
      signer: {
        signRaw: ReturnType<typeof vi.fn>
      }
    }>()
    const signGate = deferred<{ id: number; signature: string }>()
    const signRaw = vi.fn(() => signGate.promise)
    const enable = vi.fn(() => connectGate.promise)
    window.injectedWeb3 = {
      "polkadot-js": { enable, version: "0.64.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    const onSession = vi.fn()

    render(() => (
      <BittensorWalletFlow purpose="sign-in" onSession={onSession} />
    ))

    expect(
      await screen.findByText("Connecting to Polkadot.js…")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Approve the sign-in/)).toBeNull()

    connectGate.resolve({
      accounts: {
        get: vi.fn(async () => [{ address: ALICE, name: "Main Coldkey" }]),
      },
      signer: { signRaw },
    })

    expect(
      await screen.findByText("Approve the sign-in in Polkadot.js…")
    ).toBeInTheDocument()
    expect(screen.queryByText("Connecting to Polkadot.js…")).toBeNull()
    await waitFor(() => expect(signRaw).toHaveBeenCalledTimes(1))
    expect(
      screen.getByText("Approve the sign-in in Polkadot.js…")
    ).toBeInTheDocument()

    signGate.resolve({ id: 1, signature: SIG })
    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "token-from-taostats",
        newAccount: true,
      })
    )
  })

  it("shows wallet-named approval status when picking an account from the list", async () => {
    const signGate = deferred<{ id: number; signature: string }>()
    const signRaw = vi.fn(() => signGate.promise)
    const polkadot = {
      enable: vi.fn(async () => ({
        accounts: {
          get: vi.fn(async () => [
            { address: ALICE, name: "Coldkey A" },
            { address: BOB, name: "Coldkey B" },
          ]),
        },
        signer: { signRaw },
      })),
    }
    window.injectedWeb3 = {
      "polkadot-js": { enable: polkadot.enable, version: "0.64.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    const onSession = vi.fn()

    render(() => (
      <BittensorWalletFlow purpose="sign-in" onSession={onSession} />
    ))

    expect(await screen.findByText("Coldkey B")).toBeInTheDocument()
    fireEvent.click(screen.getByText("Coldkey B"))

    expect(
      await screen.findByText("Approve the sign-in in Polkadot.js…")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Connecting to/)).toBeNull()

    signGate.resolve({ id: 1, signature: SIG })
    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "token-from-taostats",
        newAccount: true,
      })
    )
  })

  it("shows connecting then approval status for a single-account wallet picked from multiple extensions", async () => {
    const connectGate = deferred<{
      accounts: { get: () => Promise<{ address: string; name?: string }[]> }
      signer: { signRaw: ReturnType<typeof vi.fn> }
    }>()
    const signGate = deferred<{ id: number; signature: string }>()
    const signRaw = vi.fn(() => signGate.promise)
    const taostatsEnable = vi.fn(() => connectGate.promise)
    const polkadot = makeExtension([{ address: BOB, name: "Polkadot Key" }])
    window.injectedWeb3 = {
      taostats: { enable: taostatsEnable, version: "1.0.0" },
      "polkadot-js": { enable: polkadot.enable, version: "0.64.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    const onSession = vi.fn()

    render(() => (
      <BittensorWalletFlow purpose="sign-in" onSession={onSession} />
    ))

    fireEvent.click(screen.getByText("Taostats"))
    expect(
      await screen.findByText("Connecting to Taostats…")
    ).toBeInTheDocument()

    connectGate.resolve({
      accounts: {
        get: vi.fn(async () => [{ address: ALICE, name: "Solo Key" }]),
      },
      signer: { signRaw },
    })

    expect(
      await screen.findByText("Approve the sign-in in Taostats…")
    ).toBeInTheDocument()
    expect(screen.queryByText("Connecting to Taostats…")).toBeNull()

    signGate.resolve({ id: 1, signature: SIG })
    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "token-from-taostats",
        newAccount: true,
      })
    )
  })

  it("keeps link instructions and uses link approval copy when linking a coldkey", async () => {
    const signGate = deferred<{ id: number; signature: string }>()
    const signRaw = vi.fn(() => signGate.promise)
    const polkadot = {
      enable: vi.fn(async () => ({
        accounts: {
          get: vi.fn(async () => [{ address: ALICE, name: "Main Coldkey" }]),
        },
        signer: { signRaw },
      })),
    }
    api.verifyBittensorChallenge.mockResolvedValue({
      identity: {
        id: "id-1",
        address: ALICE,
        publicKey: `0x${"11".repeat(32)}`,
        cryptoType: "sr25519",
        kind: "sign-in",
        createdAt: "2026-12-15T00:00:00Z",
      },
    })
    window.injectedWeb3 = {
      "polkadot-js": { enable: polkadot.enable, version: "0.64.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    const onLinked = vi.fn()

    render(() => <BittensorWalletFlow purpose="link" onLinked={onLinked} />)

    expect(
      screen.getByText(/Connect your Bittensor wallet/)
    ).toBeInTheDocument()

    fireEvent.click(screen.getByText("Connect Polkadot.js"))
    expect(await screen.findByText("Main Coldkey")).toBeInTheDocument()

    fireEvent.click(screen.getByText("Main Coldkey"))
    expect(
      await screen.findByText("Approve the request in Polkadot.js…")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Approve the sign-in/)).toBeNull()

    signGate.resolve({ id: 1, signature: SIG })
    await waitFor(() => expect(onLinked).toHaveBeenCalledTimes(1))
  })

  it("omits the start-step sign-in intro when hideIntro is set", () => {
    const polkadot = makeExtension([{ address: ALICE, name: "Main Coldkey" }])
    window.injectedWeb3 = {
      "polkadot-js": { enable: polkadot.enable, version: "0.64.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>

    render(() => <BittensorWalletFlow purpose="sign-in" hideIntro />)

    expect(screen.queryByText(/Sign in with your Bittensor coldkey/)).toBeNull()
  })

  it("lets the user pick one wallet when multiple Substrate extensions are installed", async () => {
    const taostats = makeExtension([
      { address: ALICE, name: "Coldkey A" },
      { address: BOB, name: "Coldkey B" },
    ])
    const talisman = makeExtension([{ address: BOB, name: "Talisman Key" }])
    window.injectedWeb3 = {
      talisman: { enable: talisman.enable, version: "1.0.0" },
      taostats: { enable: taostats.enable, version: "1.0.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    const onSession = vi.fn()

    render(() => (
      <BittensorWalletFlow purpose="sign-in" onSession={onSession} />
    ))

    // Neither extension is prompted before the user chooses.
    const walletList = screen.getByLabelText("Wallet extensions")
    const buttons = Array.from(walletList.querySelectorAll("button"))
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([
      "Taostats",
      "Talisman",
    ])
    expect(taostats.enable).not.toHaveBeenCalled()
    expect(talisman.enable).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText("Taostats"))
    expect(await screen.findByText("Coldkey A")).toBeInTheDocument()
    expect(screen.getByText("Coldkey B")).toBeInTheDocument()
    expect(talisman.enable).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText("Coldkey B"))
    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "token-from-taostats",
        newAccount: true,
      })
    )
    expect(api.createBittensorChallenge).toHaveBeenCalledWith({
      address: BOB,
      cryptoType: "sr25519",
      purpose: "sign-in",
    })
  })
})

describe("BittensorWalletFlow on native mobile", () => {
  const CHALLENGE_ID = "3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d"

  function emitNative(eventName: string, payload: unknown) {
    for (const listener of nativeMocks.listeners.get(eventName) ?? []) {
      listener(payload)
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    nativeMocks.native = true
    nativeMocks.platform = "ios"
    nativeMocks.listeners.clear()
    nativeMocks.openInExternalBrowser.mockResolvedValue(undefined)
    clearPendingMobileApproval()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    api.createBittensorChallenge.mockResolvedValue({
      challengeId: CHALLENGE_ID,
      message: MESSAGE,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    })
  })

  afterEach(() => {
    cleanup()
    nativeMocks.native = false
    nativeMocks.platform = "web"
    nativeMocks.listeners.clear()
    clearPendingMobileApproval()
  })

  it("opens SubWallet Universal Link, wakes on deep-link callback, and redeems with PKCE verifier", async () => {
    api.redeemBittensorChallenge
      .mockRejectedValueOnce({
        status: 410,
        code: "bittensor_redeem_invalid",
      })
      .mockResolvedValueOnce({
        userID: "uid-mobile",
        customToken: "token-from-subwallet-mobile",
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
    fireEvent.click(screen.getByTestId("bittensor-open-subwallet"))

    await waitFor(() =>
      expect(nativeMocks.openInExternalBrowser).toHaveBeenCalledTimes(1)
    )
    const openedUrl = nativeMocks.openInExternalBrowser.mock.calls[0]![0].url
    const parsedSw = new URL(openedUrl)
    expect(parsedSw.origin + parsedSw.pathname).toBe(
      "https://mobile.subwallet.app/browser"
    )
    const targetApproval = new URL(parsedSw.searchParams.get("url")!)
    expect(targetApproval.origin).toBe("https://app.heyditto.ai")
    expect(targetApproval.pathname).toBe("/oauth/bittensor")
    expect(targetApproval.searchParams.get("c")).toBe(CHALLENGE_ID)
    expect(targetApproval.searchParams.get("client")).toBe("mobile")
    // Custom token and PKCE verifier never appear in any opened URL.
    expect(openedUrl).not.toContain("token")
    expect(screen.getByTestId("approval-code")).toBeInTheDocument()
    expect(screen.getByTestId("mobile-approval-url")).toHaveTextContent(
      `https://app.heyditto.ai/oauth/bittensor?c=${CHALLENGE_ID}&client=mobile`
    )

    // Pending approval is persisted while waiting and wakes on callback deep link.
    await waitFor(() =>
      expect(api.redeemBittensorChallenge).toHaveBeenCalledTimes(1)
    )
    expect(readPendingMobileApproval()?.challengeId).toBe(CHALLENGE_ID)

    emitNative("appUrlOpen", {
      url: `ai.omniaura.ditto://bittensor/callback?c=${CHALLENGE_ID}`,
    })

    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "token-from-subwallet-mobile",
        newAccount: true,
      })
    )
    // Cleared immediately once redeemed.
    expect(readPendingMobileApproval()).toBeNull()
  })

  it("opens the hosted approval URL in the external browser and clears storage on cancel", async () => {
    api.redeemBittensorChallenge.mockReturnValue(new Promise(() => {}))
    const onCancel = vi.fn()
    render(() => <BittensorWalletFlow purpose="sign-in" onCancel={onCancel} />)

    fireEvent.input(screen.getByLabelText("Coldkey address"), {
      target: { value: ALICE },
    })
    flush()
    fireEvent.click(screen.getByTestId("bittensor-open-browser"))

    await waitFor(() =>
      expect(nativeMocks.openInExternalBrowser).toHaveBeenCalledWith({
        url: `https://app.heyditto.ai/oauth/bittensor?c=${CHALLENGE_ID}&client=mobile`,
      })
    )
    expect(readPendingMobileApproval()?.challengeId).toBe(CHALLENGE_ID)

    fireEvent.click(screen.getByText("Cancel"))
    flush()
    expect(readPendingMobileApproval()).toBeNull()
    expect(onCancel).toHaveBeenCalledOnce()
    expect(await screen.findByLabelText("Coldkey address")).toBeInTheDocument()
  })

  it("keeps the copyable link visible without an alert when opening the external browser throws", async () => {
    nativeMocks.openInExternalBrowser.mockRejectedValueOnce(
      new Error("browser unavailable")
    )
    api.redeemBittensorChallenge.mockReturnValue(new Promise(() => {}))
    render(() => <BittensorWalletFlow purpose="sign-in" />)

    fireEvent.input(screen.getByLabelText("Coldkey address"), {
      target: { value: ALICE },
    })
    flush()
    fireEvent.click(screen.getByTestId("bittensor-open-browser"))

    expect(await screen.findByTestId("mobile-approval-url")).toHaveTextContent(
      `https://app.heyditto.ai/oauth/bittensor?c=${CHALLENGE_ID}&client=mobile`
    )
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("does not offer linking on native mobile", () => {
    render(() => <BittensorWalletFlow purpose="link" />)
    expect(
      screen.getByText(
        /To link a coldkey, open Ditto in a browser with your Bittensor wallet/
      )
    ).toBeInTheDocument()
    expect(screen.queryByLabelText("Coldkey address")).toBeNull()
    expect(api.createBittensorChallenge).not.toHaveBeenCalled()
  })
})
