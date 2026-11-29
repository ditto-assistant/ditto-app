/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"

const ADDRESS = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
const MESSAGE = `Sign in to Ditto (heyditto.ai) as ${ADDRESS} | purpose: sign-in | chain: bittensor:2f0555cc76fc2840 | nonce: AAAAAAAAAAAAAAAAAAAAAA | expires: 2026-11-22T20:05:00Z | no transaction, no fee`
const SIG = `0x${"7c".repeat(64)}`

const mocks = vi.hoisted(() => ({
  native: false,
  status: vi.fn(),
  createBittensorChallenge: vi.fn(),
  verifyBittensorChallenge: vi.fn(),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.native,
    getPlatform: () => (mocks.native ? "ios" : "web"),
  },
}))

vi.mock("@/api/bittensorAuth", () => ({
  fetchBittensorStatus: mocks.status,
  createBittensorChallenge: mocks.createBittensorChallenge,
  verifyBittensorChallenge: mocks.verifyBittensorChallenge,
}))

const { DesktopInstantStart } = await import("./DesktopInstantStart")
const { resetBittensorSignInStatus } =
  await import("@/hooks/useBittensorSignIn")
const { resetInstantStartAutoForTests } =
  await import("@/lib/desktopInstantStart")
const { desktopLocalWalletStatus } = await import("@/lib/bittensorSignIn")

type WalletStatus = {
  available: boolean
  hasWallet: boolean
  freshInstall: boolean
}

function desktopWallet(status: Partial<WalletStatus> = {}) {
  const wallet = {
    status: vi.fn(async () => ({
      available: true,
      hasWallet: false,
      freshInstall: false,
      ...status,
    })),
    address: vi.fn(async () => ({ ok: true, value: ADDRESS })),
    signChallenge: vi.fn(async (_message: string) => ({
      ok: true,
      value: SIG,
    })),
  }
  window.dittoDesktop = {
    platform: "electron",
    bittensor: {
      btcliAvailable: vi.fn(async () => false),
      localWallet: wallet,
    },
  } as unknown as typeof window.dittoDesktop
  return wallet
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/**
 * Resolves once the card has read both probes and decided what to offer:
 * every promise here is a resolved mock, so the decision lands within a few
 * microtasks of them.
 */
async function probesSettled(wallet?: {
  status: { mock: { results: { value: unknown }[] } }
}) {
  await waitFor(() => expect(mocks.status).toHaveBeenCalled())
  await Promise.all([
    ...mocks.status.mock.results.map((result) => result.value),
    ...(wallet?.status.mock.results.map((result) => result.value) ?? []),
  ])
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
}
const startButton = () =>
  screen.queryByRole("button", { name: "Start now, no sign-up" })

function renderInstantStart(creatingAccount = false) {
  const onSession = vi.fn(async () => {})
  render(() => (
    <DesktopInstantStart
      creatingAccount={creatingAccount}
      onSession={onSession}
    />
  ))
  return { onSession }
}

describe("DesktopInstantStart", () => {
  beforeEach(() => {
    mocks.native = false
    mocks.status.mockReset().mockResolvedValue({
      enabled: false,
      instantStart: true,
      mobileEnabled: false,
    })
    mocks.createBittensorChallenge.mockReset().mockResolvedValue({
      challengeId: "c-1",
      message: MESSAGE,
      expiresAt: "2026-11-22T20:05:00Z",
    })
    mocks.verifyBittensorChallenge.mockReset().mockResolvedValue({
      userID: "u-1",
      customToken: "custom-token",
      newAccount: true,
    })
    resetBittensorSignInStatus()
    resetInstantStartAutoForTests()
  })
  afterEach(() => {
    cleanup()
    delete window.dittoDesktop
    localStorage.clear()
    sessionStorage.clear()
  })

  it("renders nothing, and asks nothing, on the web", async () => {
    const { onSession } = renderInstantStart()
    // Without the bridge nothing is scheduled at all.
    await Promise.resolve()
    expect(screen.queryByTestId("desktop-instant-start")).toBeNull()
    expect(mocks.status).not.toHaveBeenCalled()
    expect(onSession).not.toHaveBeenCalled()
  })

  it("renders nothing in a desktop shell from before instant start", async () => {
    window.dittoDesktop = {
      platform: "electron",
      bittensor: { btcliAvailable: vi.fn(async () => true) },
    } as unknown as typeof window.dittoDesktop
    renderInstantStart()
    await Promise.resolve()
    expect(startButton()).toBeNull()
    expect(mocks.status).not.toHaveBeenCalled()
  })

  it.each([
    [
      "both flags off",
      { enabled: false, instantStart: false, mobileEnabled: false },
    ],
    [
      "only Sign in with Bittensor on",
      { enabled: true, instantStart: false, mobileEnabled: false },
    ],
  ])("renders nothing and touches no key while %s", async (_name, status) => {
    mocks.status.mockResolvedValue(status)
    const wallet = desktopWallet({ freshInstall: true })
    const { onSession } = renderInstantStart()
    await probesSettled(wallet)
    expect(startButton()).toBeNull()
    expect(wallet.address).not.toHaveBeenCalled()
    expect(onSession).not.toHaveBeenCalled()
  })

  it("renders nothing where this computer cannot seal a key", async () => {
    const wallet = desktopWallet({ available: false, freshInstall: true })
    renderInstantStart()
    await probesSettled(wallet)
    expect(startButton()).toBeNull()
    expect(wallet.address).not.toHaveBeenCalled()
  })

  it("leads with the honest one-liner and an existing-account path", async () => {
    desktopWallet()
    renderInstantStart()
    await waitFor(() => expect(startButton()).toBeInTheDocument())
    expect(
      screen.getByText(
        "Ditto creates a Bittensor wallet on this computer and signs you in with it. No email needed."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText("or sign in to an existing account")
    ).toBeInTheDocument()
  })

  it("signs in with this computer's key when pressed", async () => {
    const wallet = desktopWallet()
    const { onSession } = renderInstantStart()
    await waitFor(() => expect(startButton()).toBeInTheDocument())
    // Not by itself: this launch is not the first.
    expect(wallet.address).not.toHaveBeenCalled()

    fireEvent.click(startButton()!)
    flush()

    await waitFor(() =>
      expect(onSession).toHaveBeenCalledWith(
        { customToken: "custom-token", newAccount: true },
        expect.any(AbortSignal)
      )
    )
    // A plain sign-in challenge for the ed25519 key: no PKCE, no browser.
    expect(mocks.createBittensorChallenge).toHaveBeenCalledWith({
      address: ADDRESS,
      cryptoType: "ed25519",
      purpose: "sign-in",
    })
    expect(wallet.signChallenge).toHaveBeenCalledWith(MESSAGE)
    expect(mocks.verifyBittensorChallenge).toHaveBeenCalledWith({
      challengeId: "c-1",
      signature: SIG,
      deviceFingerprint: expect.any(String),
    })
  })

  it("starts by itself once, on a fresh install that never signed in", async () => {
    const wallet = desktopWallet({ freshInstall: true })
    const { onSession } = renderInstantStart()
    await waitFor(() => expect(onSession).toHaveBeenCalledTimes(1))
    expect(wallet.address).toHaveBeenCalledTimes(1)

    // Back on the login screen later in the same launch: not again.
    cleanup()
    resetBittensorSignInStatus()
    const again = renderInstantStart()
    // The button and the decision to start by itself land together.
    await waitFor(() => expect(startButton()).toBeInTheDocument())
    expect(again.onSession).not.toHaveBeenCalled()
  })

  it("does not try again by itself after a reload, even when the first try failed", async () => {
    mocks.verifyBittensorChallenge.mockRejectedValueOnce(new Error("offline"))
    desktopWallet({ freshInstall: true })
    renderInstantStart()
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument())
    cleanup()
    // A reload forgets memory, not the stored attempt.
    resetInstantStartAutoForTests()
    resetBittensorSignInStatus()
    const wallet = desktopWallet({ freshInstall: true })
    const { onSession } = renderInstantStart()
    // The button and the decision to start by itself land together.
    await waitFor(() => expect(startButton()).toBeInTheDocument())
    expect(wallet.address).not.toHaveBeenCalled()
    expect(onSession).not.toHaveBeenCalled()
  })

  it.each([
    ["a key already exists", { hasWallet: true }, () => {}],
    ["the app ran before", { freshInstall: false }, () => {}],
    [
      "an account signed in here before",
      {},
      () => localStorage.setItem("ditto.auth.deviceSignedIn.v1", "1"),
    ],
    [
      "the account roster is not empty",
      {},
      () =>
        localStorage.setItem(
          "ditto.auth.accounts.v1",
          JSON.stringify([{ id: "a", uid: "u", lastActiveAt: 1 }])
        ),
    ],
    [
      "the Terms were declined and storage cleared in this window",
      {},
      () => sessionStorage.setItem("ditto.auth.deviceSignedIn.v1", "1"),
    ],
    [
      "a Firebase session is stored",
      {},
      () => localStorage.setItem("firebase:authUser:key:[DEFAULT]", "{}"),
    ],
  ])(
    "waits to be pressed when %s",
    async (_name, status: Partial<WalletStatus>, arrange) => {
      arrange()
      const wallet = desktopWallet({ freshInstall: true, ...status })
      const { onSession } = renderInstantStart()
      // The button and the decision to start by itself land together.
      await waitFor(() => expect(startButton()).toBeInTheDocument())
      expect(wallet.address).not.toHaveBeenCalled()
      expect(onSession).not.toHaveBeenCalled()
    }
  )

  it("explains a refusal without the backend's text and keeps the button", async () => {
    mocks.verifyBittensorChallenge.mockRejectedValue(
      new DittoBackendError({
        status: 429,
        code: "bittensor_signup_rate_limited",
        message: "internal limiter detail",
        ref: "ref-123",
      })
    )
    desktopWallet()
    const { onSession } = renderInstantStart()
    await waitFor(() => expect(startButton()).toBeInTheDocument())
    fireEvent.click(startButton()!)
    flush()

    const alert = await screen.findByRole("alert")
    // The title is the operation; the code picks the explanation.
    expect(alert).toHaveTextContent("Couldn't start Ditto")
    expect(alert).toHaveTextContent(
      "Try again later, or sign in with a coldkey you've used before."
    )
    expect(alert).toHaveTextContent("ref-123")
    expect(alert).not.toHaveTextContent("internal limiter detail")
    expect(onSession).not.toHaveBeenCalled()
    await waitFor(() => expect(startButton()).not.toBeDisabled())
  })

  it.each([
    [
      "unavailable",
      "Ditto can't keep a wallet key safely here. Sign in or create an account instead.",
    ],
    ["failed", "Try again, or sign in or create an account instead."],
  ])("explains a desktop key that answers %s", async (code, explanation) => {
    const wallet = desktopWallet()
    wallet.address.mockResolvedValue({ ok: false, code } as never)
    renderInstantStart()
    await waitFor(() => expect(startButton()).toBeInTheDocument())
    fireEvent.click(startButton()!)
    flush()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Couldn't start Ditto")
    expect(alert).toHaveTextContent(explanation)
    expect(mocks.createBittensorChallenge).not.toHaveBeenCalled()
  })

  it("explains a challenge the desktop refused to sign", async () => {
    const wallet = desktopWallet()
    wallet.signChallenge.mockResolvedValue({
      ok: false,
      code: "refused",
    } as never)
    renderInstantStart()
    await waitFor(() => expect(startButton()).toBeInTheDocument())
    fireEvent.click(startButton()!)
    flush()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Try again, or sign in or create an account instead."
    )
    expect(mocks.verifyBittensorChallenge).not.toHaveBeenCalled()
  })

  it("stops before creating an account when the person picks an existing one", async () => {
    const challenge = deferred<{
      challengeId: string
      message: string
      expiresAt: string
    }>()
    mocks.createBittensorChallenge.mockReturnValue(challenge.promise)
    const wallet = desktopWallet({ freshInstall: true })
    const { onSession } = renderInstantStart()

    const instead = await screen.findByRole("button", {
      name: "Sign in to an existing account instead",
    })
    expect(
      screen.getByRole("button", { name: "Starting Ditto..." })
    ).toBeDisabled()
    fireEvent.click(instead)
    flush()
    challenge.resolve({
      challengeId: "c-1",
      message: MESSAGE,
      expiresAt: "2026-11-22T20:05:00Z",
    })
    await waitFor(() => expect(startButton()).not.toBeDisabled())
    expect(wallet.signChallenge).not.toHaveBeenCalled()
    expect(mocks.verifyBittensorChallenge).not.toHaveBeenCalled()
    expect(onSession).not.toHaveBeenCalled()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("words the divider for the create-account card", async () => {
    desktopWallet()
    renderInstantStart(true)
    expect(
      await screen.findByText("or create an account another way")
    ).toBeInTheDocument()
  })

  it("tells the parent it stopped when the card goes away mid-run", async () => {
    const challenge = deferred<{
      challengeId: string
      message: string
      expiresAt: string
    }>()
    mocks.createBittensorChallenge.mockReturnValue(challenge.promise)
    const wallet = desktopWallet({ freshInstall: true })
    const onRunningChange = vi.fn()
    const onSession = vi.fn(async () => {})
    const [shown, setShown] = createSignal(true)
    render(() => (
      <Show when={shown()}>
        <DesktopInstantStart
          onRunningChange={onRunningChange}
          onSession={onSession}
        />
      </Show>
    ))
    await waitFor(() => expect(onRunningChange).toHaveBeenLastCalledWith(true))

    // Password reset or the email-link screen replaces the card.
    setShown(false)
    flush()
    expect(onRunningChange).toHaveBeenLastCalledWith(false)

    challenge.resolve({
      challengeId: "c-1",
      message: MESSAGE,
      expiresAt: "2026-11-22T20:05:00Z",
    })
    for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
    expect(onRunningChange).toHaveBeenLastCalledWith(false)
    expect(wallet.signChallenge).not.toHaveBeenCalled()
    expect(onSession).not.toHaveBeenCalled()
  })

  it("hands its cancel to the session step", async () => {
    desktopWallet()
    const session = deferred<void>()
    let received: AbortSignal | undefined
    const onSession = vi.fn((_session: unknown, signal: AbortSignal) => {
      received = signal
      return session.promise
    })
    render(() => <DesktopInstantStart onSession={onSession} />)
    await waitFor(() => expect(startButton()).toBeInTheDocument())
    fireEvent.click(startButton()!)
    flush()
    await waitFor(() => expect(onSession).toHaveBeenCalledTimes(1))
    expect(received?.aborted).toBe(false)

    // Firebase is still signing in when the person changes their mind.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Sign in to an existing account instead",
      })
    )
    flush()
    expect(received?.aborted).toBe(true)
    session.resolve()
    await waitFor(() => expect(startButton()).not.toBeDisabled())
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("does not start by itself while another sign-in is under way", async () => {
    const wallet = desktopWallet({ freshInstall: true })
    const onSession = vi.fn(async () => {})
    const [busy, setBusy] = createSignal(true)
    render(() => (
      <DesktopInstantStart disabled={busy()} onSession={onSession} />
    ))
    await waitFor(() => expect(startButton()).toBeInTheDocument())
    expect(startButton()).toBeDisabled()
    expect(wallet.address).not.toHaveBeenCalled()

    // That sign-in failed and the form is free again: still the person's call.
    setBusy(false)
    flush()
    for (let tick = 0; tick < 10; tick += 1) await Promise.resolve()
    expect(startButton()).not.toBeDisabled()
    expect(wallet.address).not.toHaveBeenCalled()
    expect(onSession).not.toHaveBeenCalled()
  })

  it("refuses auto-start when Firebase has a persisted IndexedDB session and no localStorage markers", async () => {
    const originalIndexedDB = globalThis.indexedDB
    const fakeIndexedDB = {
      databases: vi.fn(async () => [{ name: "firebaseLocalStorageDb" }]),
      open: vi.fn(() => {
        const req: Record<string, unknown> = {}
        queueMicrotask(() => {
          req.result = {
            objectStoreNames: {
              contains: (name: string) => name === "firebaseLocalStorage",
            },
            close: vi.fn(),
            transaction: () => ({
              objectStore: () => ({
                getAllKeys: () => {
                  const keysReq: Record<string, unknown> = {}
                  queueMicrotask(() => {
                    keysReq.result = ["firebase:authUser:key:[DEFAULT]"]
                    ;(keysReq.onsuccess as (() => void) | undefined)?.()
                  })
                  return keysReq
                },
              }),
            }),
          }
          ;(req.onsuccess as (() => void) | undefined)?.()
        })
        return req
      }),
    }
    Object.defineProperty(globalThis, "indexedDB", {
      value: fakeIndexedDB,
      configurable: true,
    })
    try {
      const wallet = desktopWallet({ freshInstall: true })
      const { onSession } = renderInstantStart()
      await probesSettled(wallet)
      await waitFor(() => expect(startButton()).toBeInTheDocument())
      expect(wallet.address).not.toHaveBeenCalled()
      expect(onSession).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(globalThis, "indexedDB", {
        value: originalIndexedDB,
        configurable: true,
      })
    }
  })
})

describe("desktopLocalWalletStatus", () => {
  afterEach(() => {
    delete window.dittoDesktop
  })

  it("reads the shell's answer", async () => {
    desktopWallet({ freshInstall: true })
    await expect(desktopLocalWalletStatus()).resolves.toEqual({
      available: true,
      hasWallet: false,
      freshInstall: true,
    })
  })

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["an empty object", {}],
    ["a non-boolean availability", { available: "yes" }],
    ["a string", "ok"],
  ])("is null when an old shell answers %s", async (_name, answer) => {
    const wallet = desktopWallet()
    wallet.status.mockResolvedValue(answer as never)
    await expect(desktopLocalWalletStatus()).resolves.toBeNull()
  })

  it("is null when the shell throws", async () => {
    const wallet = desktopWallet()
    wallet.status.mockRejectedValue(new Error("no handler"))
    await expect(desktopLocalWalletStatus()).resolves.toBeNull()
  })
})
