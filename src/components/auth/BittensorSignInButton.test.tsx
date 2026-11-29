/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  native: false,
  platform: "web",
  enabled: vi.fn(async () => ({ enabled: true, instantStart: false })),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.native,
    getPlatform: () => mocks.platform,
  },
}))

vi.mock("@/api/bittensorAuth", () => ({
  fetchBittensorStatus: mocks.enabled,
}))

const { BittensorSignInButton } = await import("./BittensorSignInButton")
const { resetBittensorSignInStatus } =
  await import("@/hooks/useBittensorSignIn")

function renderButton() {
  return render(() => <BittensorSignInButton onSession={async () => {}} />)
}

describe("BittensorSignInButton", () => {
  beforeEach(() => {
    mocks.native = false
    mocks.platform = "web"
    mocks.enabled.mockReset()
    mocks.enabled.mockResolvedValue({ enabled: true, instantStart: false })
    resetBittensorSignInStatus()
    delete window.injectedWeb3
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })
  afterEach(() => {
    cleanup()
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
    mocks.enabled.mockResolvedValue({ enabled: false, instantStart: false })
    renderButton()
    await waitFor(() => expect(mocks.enabled).toHaveBeenCalled())
    expect(screen.queryByTestId("bittensor-sign-in")).toBeNull()
  })

  it.each(["ios", "android"])(
    "is absent on native %s, without even asking the backend",
    async (platform) => {
      vi.useFakeTimers()
      try {
        installExtension("taostats")
        mocks.native = true
        mocks.platform = platform
        const { container } = renderButton()
        await vi.advanceTimersByTimeAsync(3000)
        expect(screen.queryByTestId("bittensor-sign-in")).toBeNull()
        expect(container.textContent ?? "").not.toMatch(
          /bittensor|coldkey|wallet|tao/i
        )
        expect(mocks.enabled).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    }
  )
})
