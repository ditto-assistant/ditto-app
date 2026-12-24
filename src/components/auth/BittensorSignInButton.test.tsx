/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  native: false,
  platform: "web",
  enabled: vi.fn(async () => ({
    enabled: true,
    instantStart: false,
    mobileEnabled: false,
  })),
  appUrlOpenListener: undefined as
    | ((event: { url: string }) => void)
    | undefined,
  createBittensorChallenge: vi.fn(),
  verifyBittensorChallenge: vi.fn(),
  redeemBittensorChallenge: vi.fn(),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.native,
    getPlatform: () => mocks.platform,
  },
}))

vi.mock("@capacitor/app", () => ({
  App: {
    addListener: vi.fn(async (eventName: string, listener: unknown) => {
      if (eventName === "appUrlOpen") {
        mocks.appUrlOpenListener = listener as (event: { url: string }) => void
      }
      return {
        remove: vi.fn(async () => {
          if (
            eventName === "appUrlOpen" &&
            mocks.appUrlOpenListener === listener
          ) {
            mocks.appUrlOpenListener = undefined
          }
        }),
      }
    }),
  },
}))

vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: {
    openInExternalBrowser: vi.fn(async () => undefined),
  },
}))

vi.mock("@/api/bittensorAuth", () => ({
  fetchBittensorStatus: mocks.enabled,
  createBittensorChallenge: mocks.createBittensorChallenge,
  verifyBittensorChallenge: mocks.verifyBittensorChallenge,
  redeemBittensorChallenge: mocks.redeemBittensorChallenge,
}))

const { BittensorSignInButton } = await import("./BittensorSignInButton")
const { resetBittensorSignInStatus } =
  await import("@/hooks/useBittensorSignIn")
const { clearPendingMobileApproval, savePendingMobileApproval } =
  await import("@/lib/bittensorSignIn")
const { resetWalletConnections } = await import("@/lib/bittensorWallet")

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function renderButton() {
  return render(() => <BittensorSignInButton onSession={async () => {}} />)
}

describe("BittensorSignInButton", () => {
  beforeEach(() => {
    mocks.native = false
    mocks.platform = "web"
    mocks.enabled.mockReset()
    mocks.enabled.mockResolvedValue({
      enabled: true,
      instantStart: false,
      mobileEnabled: false,
    })
    mocks.appUrlOpenListener = undefined
    mocks.createBittensorChallenge.mockReset()
    mocks.verifyBittensorChallenge.mockReset()
    mocks.redeemBittensorChallenge.mockReset()
    resetBittensorSignInStatus()
    resetWalletConnections()
    clearPendingMobileApproval()
    delete window.injectedWeb3
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })
  afterEach(() => {
    cleanup()
    resetWalletConnections()
    clearPendingMobileApproval()
    delete window.injectedWeb3
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  function installExtension(name = "taostats") {
    const enable = vi.fn(async () => ({
      accounts: { get: vi.fn(async () => []) },
    }))
    window.injectedWeb3 = {
      ...(window.injectedWeb3 ?? {}),
      [name]: { enable, version: "1.0.0" },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    return enable
  }

  it("stays hidden on the web when no Substrate wallet extension is installed, without probing the backend", async () => {
    vi.useFakeTimers()
    try {
      renderButton()
      await vi.advanceTimersByTimeAsync(3000)
      expect(screen.queryByTestId("bittensor-sign-in")).toBeNull()
      expect(mocks.enabled).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(["taostats", "talisman", "subwallet-js", "polkadot-js"])(
    "shows Sign in with TAO on the web when %s is detected and backend flag is on, without calling enable()",
    async (walletKey) => {
      const enable = installExtension(walletKey)
      renderButton()
      const button = await waitFor(() => {
        const found = screen.getByTestId("bittensor-sign-in")
        expect(found).toBeInTheDocument()
        return found
      })
      expect(screen.getByText("Sign in with TAO")).toBeInTheDocument()
      expect(
        button.querySelector('[aria-label="TAO logo"] svg')
      ).toBeInTheDocument()
      expect(enable).not.toHaveBeenCalled()
    }
  )

  it("reveals Sign in with TAO when a wallet injects asynchronously after mount", async () => {
    renderButton()
    expect(screen.queryByTestId("bittensor-sign-in")).toBeNull()

    installExtension("taostats")
    window.dispatchEvent(new Event("load"))

    await waitFor(() =>
      expect(screen.getByTestId("bittensor-sign-in")).toBeInTheDocument()
    )
    expect(screen.getByText("Sign in with TAO")).toBeInTheDocument()
  })

  it("stays hidden when an extension is installed but the backend flag is off", async () => {
    installExtension("taostats")
    mocks.enabled.mockResolvedValue({
      enabled: false,
      instantStart: false,
      mobileEnabled: false,
    })
    renderButton()
    await waitFor(() => expect(mocks.enabled).toHaveBeenCalled())
    expect(screen.queryByTestId("bittensor-sign-in")).toBeNull()
  })

  it.each(["ios", "android"])(
    "stays hidden on native %s when mobileEnabled is false (even if web sign-in is on)",
    async (platform) => {
      mocks.native = true
      mocks.platform = platform
      mocks.enabled.mockResolvedValue({
        enabled: true,
        instantStart: false,
        mobileEnabled: false,
      })
      const { container } = renderButton()
      await waitFor(() => expect(mocks.enabled).toHaveBeenCalled())
      expect(screen.queryByTestId("bittensor-sign-in")).toBeNull()
      expect(container.textContent ?? "").not.toMatch(
        /bittensor|coldkey|wallet|tao/i
      )
    }
  )

  it.each(["ios", "android"])(
    "shows Sign in with TAO on native %s when both sign-in and mobile flags are on",
    async (platform) => {
      mocks.native = true
      mocks.platform = platform
      mocks.enabled.mockResolvedValue({
        enabled: true,
        instantStart: false,
        mobileEnabled: true,
      })
      renderButton()
      const button = await waitFor(() => {
        const found = screen.getByTestId("bittensor-sign-in")
        expect(found).toBeInTheDocument()
        return found
      })
      expect(button).toHaveTextContent("Sign in with TAO")
    }
  )

  it("restores an unexpired pending mobile approval on native cold start and finishes sign-in", async () => {
    const challengeId = "3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d"
    const verifier = "v".repeat(43)
    savePendingMobileApproval({
      challengeId,
      verifier,
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
      address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      url: `https://app.heyditto.ai/oauth/bittensor?c=${challengeId}&client=mobile`,
    })
    mocks.native = true
    mocks.platform = "ios"
    mocks.enabled.mockResolvedValue({
      enabled: true,
      instantStart: false,
      mobileEnabled: true,
    })
    mocks.redeemBittensorChallenge.mockResolvedValue({
      userID: "uid-mobile-tao",
      customToken: "mobile-restored-token",
      newAccount: false,
    })
    const onSession = vi.fn(async () => {})
    render(() => <BittensorSignInButton onSession={onSession} />)

    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "mobile-restored-token",
        newAccount: false,
      })
    )
    expect(mocks.redeemBittensorChallenge).toHaveBeenCalledWith({
      challengeId,
      verifier,
    })
  })

  it("shows a single accessible description and transitions from connecting to wallet approval in the dialog", async () => {
    const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
    const SIG = `0x${"7c".repeat(64)}`
    const connectGate = deferred<{
      accounts: { get: () => Promise<{ address: string; name?: string }[]> }
      signer: { signRaw: ReturnType<typeof vi.fn> }
    }>()
    const signGate = deferred<{ id: number; signature: string }>()
    const signRaw = vi.fn(() => signGate.promise)
    window.injectedWeb3 = {
      "polkadot-js": {
        enable: vi.fn(() => connectGate.promise),
        version: "0.64.0",
      },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    mocks.createBittensorChallenge.mockResolvedValue({
      challengeId: "3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d",
      message: "localhost sign-in 5Grw nonce 1",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    })
    mocks.verifyBittensorChallenge.mockResolvedValue({
      userID: "uid-tao",
      customToken: "token-from-polkadot",
      newAccount: false,
    })
    const onSession = vi.fn(async () => {})

    render(() => <BittensorSignInButton onSession={onSession} />)
    fireEvent.click(await screen.findByTestId("bittensor-sign-in"))

    const dialog = await screen.findByRole("dialog")
    const expectedDescription =
      "Sign in with your Bittensor coldkey. No email needed. Your wallet signs a one-time message; Ditto never sees your keys."
    expect(dialog).toHaveAccessibleDescription(expectedDescription)
    expect(screen.getAllByText(/Bittensor coldkey/i)).toHaveLength(1)
    expect(screen.queryByText(/No email or ID needed/i)).toBeNull()

    expect(
      await screen.findByText("Connecting to Polkadot.js…")
    ).toBeInTheDocument()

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

    signGate.resolve({ id: 1, signature: SIG })
    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith({
        customToken: "token-from-polkadot",
        newAccount: false,
      })
    )
  })

  it("shows a single description when multiple wallets are installed", async () => {
    installExtension("taostats")
    installExtension("polkadot-js")
    renderButton()

    fireEvent.click(await screen.findByTestId("bittensor-sign-in"))

    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveAccessibleDescription(
      "Sign in with your Bittensor coldkey. No email needed. Your wallet signs a one-time message; Ditto never sees your keys."
    )
    expect(screen.getAllByText(/Bittensor coldkey/i)).toHaveLength(1)
    expect(screen.getByText("Taostats")).toBeInTheDocument()
    expect(screen.getByText("Polkadot.js")).toBeInTheDocument()
  })
})
