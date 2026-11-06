/// <reference lib="dom" />
import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const credential = (providerId: string, extra: object = {}) => ({
    providerId,
    idToken: "id-token",
    accessToken: "access-token",
    ...extra,
    toJSON: () => ({ providerId, signInMethod: providerId, ...extra }),
  })
  return {
    credential,
    signInWithPopup: vi.fn(),
    providerIds: [] as string[],
  }
})

vi.mock("firebase/app", () => ({ getApps: () => [], initializeApp: vi.fn() }))
vi.mock("firebase/auth", () => {
  class Base {
    constructor(readonly providerId: string) {
      mocks.providerIds.push(providerId)
    }
    setCustomParameters = vi.fn()
    addScope = vi.fn()
  }
  const fromResult = (id: string) => () => mocks.credential(id)
  return {
    getAuth: vi.fn(() => ({ signOut: vi.fn(async () => undefined) })),
    initializeAuth: vi.fn(() => ({ signOut: vi.fn(async () => undefined) })),
    browserPopupRedirectResolver: {},
    inMemoryPersistence: {},
    signInWithPopup: mocks.signInWithPopup,
    GoogleAuthProvider: Object.assign(
      class extends Base {
        constructor() {
          super("google.com")
        }
      },
      { credentialFromResult: fromResult("google.com") }
    ),
    GithubAuthProvider: Object.assign(
      class extends Base {
        constructor() {
          super("github.com")
        }
      },
      { credentialFromResult: fromResult("github.com") }
    ),
    TwitterAuthProvider: Object.assign(
      class extends Base {
        constructor() {
          super("twitter.com")
        }
      },
      { credentialFromResult: fromResult("twitter.com") }
    ),
    OAuthProvider: Object.assign(class extends Base {}, {
      credentialFromResult: fromResult("apple.com"),
    }),
  }
})

const { default: DesktopSignInHandoff } = await import("./DesktopSignInHandoff")

const STATE = "a".repeat(43)

function openAt(search: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, hostname: "assistant.heyditto.ai", search },
  })
}

describe("DesktopSignInHandoff", () => {
  let submit: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    mocks.signInWithPopup.mockReset().mockResolvedValue({})
    mocks.providerIds.length = 0
    submit = vi
      .spyOn(HTMLFormElement.prototype, "submit")
      .mockImplementation(() => undefined)
  })
  afterEach(() => {
    cleanup()
    submit.mockRestore()
  })

  const sentForm = () => {
    const form = submit.mock.contexts[0] as HTMLFormElement
    return { action: form.action, data: new FormData(form) }
  }

  it("shows the pairing code and waits for a click before contacting the provider", async () => {
    openAt(`?provider=github&port=51234&state=${STATE}&code=042137`)
    const view = render(() => <DesktopSignInHandoff />)

    expect(view.getByText("042137")).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 20))
    // A link opened by anyone but the desktop app must not start sign-in.
    expect(mocks.signInWithPopup).not.toHaveBeenCalled()

    fireEvent.click(view.getByRole("button"))
    // Called inside the click itself, so Safari keeps the user gesture.
    expect(mocks.signInWithPopup).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(submit).toHaveBeenCalled())
    expect(mocks.providerIds).toEqual(["github.com"])
    const { action, data } = sentForm()
    expect(action).toBe("http://127.0.0.1:51234/callback")
    expect(data.get("state")).toBe(STATE)
    expect(JSON.parse(String(data.get("credential")))).toMatchObject({
      providerId: "github.com",
    })
    // Only Google carries the legacy fields desktop 3.5.3 reads.
    expect(data.get("idToken")).toBeNull()
  })

  it.each([
    ["apple", "apple.com"],
    ["twitter", "twitter.com"],
  ])("signs in with %s through a popup", async (provider, providerId) => {
    openAt(`?provider=${provider}&port=51234&state=${STATE}&code=042137`)
    const view = render(() => <DesktopSignInHandoff />)
    fireEvent.click(view.getByRole("button"))
    await waitFor(() => expect(submit).toHaveBeenCalled())
    expect(mocks.providerIds).toEqual([providerId])
    expect(
      JSON.parse(String(sentForm().data.get("credential"))).providerId
    ).toBe(providerId)
  })

  it("keeps desktop 3.5.3's Google link working with its legacy fields", async () => {
    openAt(`?port=51234&state=${STATE}&code=042137`)
    const view = render(() => <DesktopSignInHandoff />)
    fireEvent.click(view.getByRole("button"))
    await waitFor(() => expect(submit).toHaveBeenCalled())
    const { data } = sentForm()
    expect(data.get("idToken")).toBe("id-token")
    expect(data.get("accessToken")).toBe("access-token")
    expect(JSON.parse(String(data.get("credential"))).providerId).toBe(
      "google.com"
    )
  })

  it("returns to the confirmation when the person closes the popup", async () => {
    mocks.signInWithPopup.mockRejectedValue({
      code: "auth/popup-closed-by-user",
    })
    openAt(`?provider=google&port=51234&state=${STATE}&code=042137`)
    const view = render(() => <DesktopSignInHandoff />)
    fireEvent.click(view.getByRole("button"))
    await waitFor(() => expect(mocks.signInWithPopup).toHaveBeenCalled())
    await waitFor(() => expect(view.getByText("042137")).toBeTruthy())
    expect(submit).not.toHaveBeenCalled()
  })

  it("refuses a Microsoft link while Microsoft sign-in is off", () => {
    openAt(`?provider=microsoft&port=51234&state=${STATE}&code=042137`)
    const view = render(() => <DesktopSignInHandoff />)
    expect(view.queryByRole("button")).toBeNull()
  })

  it("hands Microsoft back as the sign-in's Firebase ID token", async () => {
    vi.stubEnv("VITE_MICROSOFT_SIGN_IN", "true")
    try {
      mocks.signInWithPopup.mockResolvedValue({
        user: { getIdToken: async () => "firebase-ms-id" },
      })
      openAt(`?provider=microsoft&port=51234&state=${STATE}&code=042137`)
      const view = render(() => <DesktopSignInHandoff />)
      fireEvent.click(view.getByRole("button"))
      await waitFor(() => expect(submit).toHaveBeenCalled())
      expect(mocks.providerIds).toEqual(["microsoft.com"])
      const { data } = sentForm()
      expect(JSON.parse(String(data.get("credential")))).toEqual({
        providerId: "microsoft.com",
        firebaseIdToken: "firebase-ms-id",
      })
      expect(data.get("idToken")).toBeNull()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("refuses a link without a valid pairing code", async () => {
    openAt(`?provider=google&port=51234&state=${STATE}`)
    const view = render(() => <DesktopSignInHandoff />)
    expect(view.queryByRole("button")).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.signInWithPopup).not.toHaveBeenCalled()
  })
})
