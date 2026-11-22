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
  })
  afterEach(() => cleanup())

  it("shows the wallet option on the web when the backend has it on", async () => {
    renderButton()
    await waitFor(() =>
      expect(screen.getByTestId("bittensor-sign-in")).toBeInTheDocument()
    )
    expect(screen.getByText("Bittensor wallet")).toBeInTheDocument()
  })

  it("stays hidden while the backend flag is off", async () => {
    mocks.enabled.mockResolvedValue({ enabled: false, instantStart: false })
    renderButton()
    await waitFor(() => expect(mocks.enabled).toHaveBeenCalled())
    expect(screen.queryByTestId("bittensor-sign-in")).toBeNull()
  })

  it.each(["ios", "android"])(
    "is absent on native %s, without even asking the backend",
    async (platform) => {
      mocks.native = true
      mocks.platform = platform
      const { container } = renderButton()
      await new Promise((r) => setTimeout(r, 20))
      expect(screen.queryByTestId("bittensor-sign-in")).toBeNull()
      expect(container.textContent ?? "").not.toMatch(
        /bittensor|coldkey|wallet/i
      )
      expect(mocks.enabled).not.toHaveBeenCalled()
    }
  )
})
