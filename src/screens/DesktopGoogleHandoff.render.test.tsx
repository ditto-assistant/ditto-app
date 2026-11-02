/// <reference lib="dom" />
import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  hasPending: vi.fn(() => false),
  startGoogleRedirect: vi.fn(async () => undefined),
  takeCredential: vi.fn(),
}))

vi.mock("@/lib/googleAuthRedirect", () => ({
  hasPendingGoogleRedirect: mocks.hasPending,
  startGoogleRedirect: mocks.startGoogleRedirect,
  supportsGoogleRedirectHostname: () => true,
  takeGoogleRedirectCredential: mocks.takeCredential,
}))
vi.mock("firebase/app", () => ({ getApps: () => [], initializeApp: vi.fn() }))
vi.mock("firebase/auth", () => ({
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn()
  },
  getAuth: vi.fn(),
  inMemoryPersistence: {},
  setPersistence: vi.fn(),
  signInWithPopup: vi.fn(),
}))

const { default: DesktopGoogleHandoff } = await import("./DesktopGoogleHandoff")

const STATE = "a".repeat(43)

function openAt(search: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, hostname: "assistant.heyditto.ai", search },
  })
}

describe("DesktopGoogleHandoff", () => {
  beforeEach(() => {
    mocks.hasPending.mockReturnValue(false)
    mocks.startGoogleRedirect.mockClear()
    mocks.takeCredential.mockReset()
  })
  afterEach(() => cleanup())

  it("shows the pairing code and waits for a click before contacting Google", async () => {
    openAt(`?port=51234&state=${STATE}&code=042137`)
    const view = render(() => <DesktopGoogleHandoff />)

    expect(view.getByText("042137")).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 20))
    // A link opened by anyone but the desktop app must not start sign-in.
    expect(mocks.startGoogleRedirect).not.toHaveBeenCalled()

    fireEvent.click(view.getByRole("button"))
    await waitFor(() => expect(mocks.startGoogleRedirect).toHaveBeenCalled())
  })

  it("refuses a link without a valid pairing code", async () => {
    openAt(`?port=51234&state=${STATE}`)
    const view = render(() => <DesktopGoogleHandoff />)
    expect(view.queryByRole("button")).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.startGoogleRedirect).not.toHaveBeenCalled()
  })
})
