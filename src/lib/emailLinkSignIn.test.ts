import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Auth } from "firebase/auth"

const mocks = vi.hoisted(() => ({
  state: {
    isNativePlatform: false,
    isPWA: false,
    isIOS: false,
    isSafari: false,
  },
  remintActiveSession: vi.fn(async () => true),
  sendSignInLinkToEmail: vi.fn(
    async (_auth: unknown, _email: string, _settings: unknown) => {}
  ),
  signInWithEmailLink: vi.fn(
    async (_auth: unknown, _email: string, _href?: string) =>
      ({ user: { uid: "new-uid", emailVerified: true } }) as unknown
  ),
  getAdditionalUserInfo: vi.fn(
    (_result: unknown): { isNewUser: boolean } | null => ({ isNewUser: true })
  ),
  isSignInWithEmailLink: vi.fn((_auth: unknown, href: string) =>
    href.includes("mode=signIn")
  ),
  linkWithCredential: vi.fn(async () => ({})),
  reauthenticateWithCredential: vi.fn(async () => ({})),
  credentialWithLink: vi.fn((email: string, link: string) => ({
    kind: "emailLink",
    email,
    link,
  })),
}))

vi.mock("@/lib/sharedSession", () => ({
  remintActiveSession: mocks.remintActiveSession,
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => mocks.state.isNativePlatform },
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => ({
    isPWA: mocks.state.isPWA,
    isIOS: mocks.state.isIOS,
    isSafari: mocks.state.isSafari,
  }),
}))

vi.mock("firebase/auth", () => ({
  EmailAuthProvider: { credentialWithLink: mocks.credentialWithLink },
  getAdditionalUserInfo: mocks.getAdditionalUserInfo,
  isSignInWithEmailLink: mocks.isSignInWithEmailLink,
  linkWithCredential: mocks.linkWithCredential,
  reauthenticateWithCredential: mocks.reauthenticateWithCredential,
  sendSignInLinkToEmail: mocks.sendSignInLinkToEmail,
  signInWithEmailLink: mocks.signInWithEmailLink,
}))

import {
  clearPendingEmailLink,
  completeEmailLinkSignIn,
  EMAIL_LINK_DOMAIN,
  emailLinkActionCodeSettings,
  emailLinkSignInAvailable,
  isNonProductionAuthHost,
  mapEmailLinkError,
  mapEmailLinkSendError,
  passwordSignInAvailable,
  readPendingEmailLink,
  sendEmailSignInLink,
  stripEmailLinkParams,
} from "./emailLinkSignIn"

const LINK =
  "https://app.heyditto.ai/login?redirect=%2Fhome&apiKey=key&oobCode=code&mode=signIn&lang=en"

const originalLocation = window.location

function setOrigin(origin: string) {
  const url = new URL(origin)
  Object.defineProperty(window, "location", {
    value: { hostname: url.hostname, origin: url.origin, href: url.href },
    writable: true,
    configurable: true,
  })
}

function signedInAuth(user: Record<string, unknown> | null): Auth {
  return { currentUser: user } as unknown as Auth
}

function fakeUser(email: string, providerIds: string[]) {
  return {
    uid: "existing-uid",
    email,
    providerData: providerIds.map((providerId) => ({ providerId })),
    reload: vi.fn(async () => {}),
    getIdToken: vi.fn(async () => "token"),
  }
}

beforeEach(() => {
  mocks.state.isNativePlatform = false
  mocks.state.isPWA = false
  mocks.state.isIOS = false
  mocks.state.isSafari = false
  vi.clearAllMocks()
  localStorage.clear()
  setOrigin("https://app.heyditto.ai")
})

afterEach(() => {
  // Restores spies even when an assertion failed before the test got there.
  vi.restoreAllMocks()
  Object.defineProperty(window, "location", {
    value: originalLocation,
    writable: true,
    configurable: true,
  })
  delete (window as { dittoDesktop?: unknown }).dittoDesktop
})

describe("emailLinkSignInAvailable", () => {
  it("is offered on the web", () => {
    expect(emailLinkSignInAvailable()).toBe(true)
  })

  it("is offered in a Safari browser tab", () => {
    mocks.state.isSafari = true
    expect(emailLinkSignInAvailable()).toBe(true)
  })

  it("is offered in desktop and Android Chromium installed web apps, which share browser storage", () => {
    mocks.state.isPWA = true
    expect(emailLinkSignInAvailable()).toBe(true)
  })

  it("is not offered in native shells, where the system browser would take the session", () => {
    mocks.state.isNativePlatform = true
    expect(emailLinkSignInAvailable()).toBe(false)
  })

  it("is not offered in an iOS home-screen web app, whose storage Mail's links never reach", () => {
    mocks.state.isPWA = true
    mocks.state.isIOS = true
    expect(emailLinkSignInAvailable()).toBe(false)
  })

  it("is not offered in a macOS Safari installed web app, whose storage is isolated from Safari", () => {
    mocks.state.isPWA = true
    mocks.state.isSafari = true
    expect(emailLinkSignInAvailable()).toBe(false)
  })

  it("is offered in iOS Safari browser tabs", () => {
    mocks.state.isPWA = false
    mocks.state.isIOS = true
    expect(emailLinkSignInAvailable()).toBe(true)
  })

  it("is not offered in the desktop app", () => {
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {}
    expect(emailLinkSignInAvailable()).toBe(false)
  })
})

describe("passwordSignInAvailable", () => {
  it("is disabled on production web and Android/desktop PWA origins", () => {
    for (const host of [
      "app.heyditto.ai",
      "assistant.heyditto.ai",
      "v2.heyditto.ai",
      "ditto-app-dev.firebaseapp.com",
      "ditto-app-dev.web.app",
    ]) {
      setOrigin(`https://${host}`)
      mocks.state.isPWA = false
      mocks.state.isIOS = false
      expect(isNonProductionAuthHost(host)).toBe(false)
      expect(passwordSignInAvailable()).toBe(false)

      mocks.state.isPWA = true
      expect(passwordSignInAvailable()).toBe(false)
    }
  })

  it("stays enabled in iOS home-screen and macOS Safari PWAs where email links open in Safari's separate storage", () => {
    setOrigin("https://app.heyditto.ai")
    mocks.state.isPWA = true
    mocks.state.isIOS = true
    expect(passwordSignInAvailable()).toBe(true)

    mocks.state.isIOS = false
    mocks.state.isSafari = true
    expect(passwordSignInAvailable()).toBe(true)
  })

  it("stays enabled on preview, staging, and local hosts for minted QA accounts", () => {
    for (const host of [
      "pr-4104-app.heyditto.ai",
      "staging-app.heyditto.ai",
      "ditto-app-dev--pr4104-abc.web.app",
      "localhost",
      "127.0.0.1",
    ]) {
      expect(isNonProductionAuthHost(host)).toBe(true)
      expect(passwordSignInAvailable(host)).toBe(true)
    }
  })

  it("stays enabled in native shells and the desktop shell", () => {
    setOrigin("https://app.heyditto.ai")
    mocks.state.isNativePlatform = true
    expect(passwordSignInAvailable()).toBe(true)

    mocks.state.isNativePlatform = false
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {}
    expect(passwordSignInAvailable()).toBe(true)
  })
})

describe("emailLinkActionCodeSettings", () => {
  it("carries the link on the production domain, never the project's firebaseapp.com default (DITTO-1762)", () => {
    expect(EMAIL_LINK_DOMAIN).toBe("app.heyditto.ai")
    expect(emailLinkActionCodeSettings()).toEqual({
      url: "https://app.heyditto.ai/login",
      handleCodeInApp: true,
      linkDomain: "app.heyditto.ai",
    })
  })

  it("returns a preview to the preview while keeping the production link domain", () => {
    setOrigin("https://ditto-app-dev--pr4000-feat-abc12345.web.app")
    expect(emailLinkActionCodeSettings("/companies/join/abc")).toEqual({
      url: "https://ditto-app-dev--pr4000-feat-abc12345.web.app/login?redirect=%2Fcompanies%2Fjoin%2Fabc",
      handleCodeInApp: true,
      linkDomain: "app.heyditto.ai",
    })
  })

  it.each([
    "//evil.example",
    "/\\evil.example",
    "/\\/evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "https://evil.example/x",
    "home",
  ])("drops a destination that is not an app path (%s)", (returnTo) => {
    expect(emailLinkActionCodeSettings(returnTo).url).toBe(
      "https://app.heyditto.ai/login"
    )
  })
})

describe("sendEmailSignInLink", () => {
  it("sends the link and remembers the address and names on this device", async () => {
    await expect(
      sendEmailSignInLink(signedInAuth(null), "  Jane@Example.com ", {
        firstName: " Jane ",
        lastName: "Doe",
      })
    ).resolves.toEqual({ email: "Jane@Example.com" })

    expect(mocks.sendSignInLinkToEmail).toHaveBeenCalledTimes(1)
    expect(mocks.sendSignInLinkToEmail).toHaveBeenCalledWith(
      expect.anything(),
      "Jane@Example.com",
      expect.objectContaining({
        handleCodeInApp: true,
        linkDomain: "app.heyditto.ai",
      })
    )
    expect(readPendingEmailLink()).toMatchObject({
      email: "Jane@Example.com",
      firstName: "Jane",
      lastName: "Doe",
    })
  })

  it("retries on the default domain only when the project has no such Hosting domain", async () => {
    mocks.sendSignInLinkToEmail.mockRejectedValueOnce(
      Object.assign(new Error("bad domain"), {
        code: "auth/invalid-hosting-link-domain",
      })
    )
    vi.spyOn(console, "warn").mockImplementation(() => {})

    await sendEmailSignInLink(signedInAuth(null), "jane@example.com")

    expect(mocks.sendSignInLinkToEmail).toHaveBeenCalledTimes(2)
    const retrySettings = mocks.sendSignInLinkToEmail.mock.calls[1][2]
    expect(retrySettings).toEqual({
      url: "https://app.heyditto.ai/login",
      handleCodeInApp: true,
    })
  })

  it("does not remember the address when the send fails", async () => {
    mocks.sendSignInLinkToEmail.mockRejectedValueOnce(
      Object.assign(new Error("nope"), { code: "auth/operation-not-allowed" })
    )

    await expect(
      sendEmailSignInLink(signedInAuth(null), "jane@example.com")
    ).rejects.toMatchObject({ code: "auth/operation-not-allowed" })
    expect(mocks.sendSignInLinkToEmail).toHaveBeenCalledTimes(1)
    expect(readPendingEmailLink()).toBeNull()
  })
})

describe("readPendingEmailLink", () => {
  it("expires after a day", async () => {
    await sendEmailSignInLink(signedInAuth(null), "jane@example.com")
    const now = Date.now()
    vi.spyOn(Date, "now").mockReturnValue(now + 25 * 60 * 60_000)
    expect(readPendingEmailLink()).toBeNull()
  })

  it("ignores malformed storage", () => {
    localStorage.setItem("ditto.emailLinkSignIn.v1", "{not json")
    expect(readPendingEmailLink()).toBeNull()
    // Removed, so the next read does not parse it again.
    expect(localStorage.getItem("ditto.emailLinkSignIn.v1")).toBeNull()
    localStorage.setItem("ditto.emailLinkSignIn.v1", JSON.stringify({ at: 1 }))
    expect(readPendingEmailLink()).toBeNull()
  })
})

describe("stripEmailLinkParams", () => {
  it("removes the one-time code and Firebase's parameters but keeps the destination", () => {
    expect(stripEmailLinkParams(LINK)).toBe("/login?redirect=%2Fhome")
    expect(
      stripEmailLinkParams(
        "https://app.heyditto.ai/login?oobCode=c&mode=signIn&apiKey=k#top"
      )
    ).toBe("/login#top")
  })
})

describe("completeEmailLinkSignIn", () => {
  it("signs a signed-out device in and reports a new account with the names typed at sign-up", async () => {
    await sendEmailSignInLink(signedInAuth(null), "jane@example.com", {
      firstName: "Jane",
      lastName: "Doe",
    })
    const auth = signedInAuth(null)

    const result = await completeEmailLinkSignIn(auth, "JANE@example.com", LINK)

    expect(mocks.signInWithEmailLink).toHaveBeenCalledWith(
      auth,
      "JANE@example.com",
      LINK
    )
    expect(result).toMatchObject({
      isNewUser: true,
      outcome: "signed-in",
      firstName: "Jane",
      lastName: "Doe",
    })
    expect(readPendingEmailLink()).toBeNull()
  })

  it("does not attach names or link intent typed for a different address", async () => {
    await sendEmailSignInLink(signedInAuth(null), "someone@example.com", {
      firstName: "Someone",
      linkMethod: "microsoft",
    })
    mocks.getAdditionalUserInfo.mockReturnValueOnce({ isNewUser: false })

    const result = await completeEmailLinkSignIn(
      signedInAuth(null),
      "jane@example.com",
      LINK
    )

    expect(result.firstName).toBeUndefined()
    expect(result.linkMethod).toBeUndefined()
    expect(result.isNewUser).toBe(false)
  })

  it("persists and returns non-secret provider link intent for the matching email and clears it after completion", async () => {
    await sendEmailSignInLink(signedInAuth(null), "jane@example.com", {
      linkMethod: "microsoft",
    })
    expect(readPendingEmailLink()).toMatchObject({
      email: "jane@example.com",
      linkMethod: "microsoft",
    })

    const result = await completeEmailLinkSignIn(
      signedInAuth(null),
      "JANE@example.com",
      LINK
    )

    expect(result.linkMethod).toBe("microsoft")
    expect(readPendingEmailLink()).toBeNull()
  })

  it("re-authenticates an existing password account instead of replacing its session", async () => {
    const user = fakeUser("jane@example.com", ["password"])

    const result = await completeEmailLinkSignIn(
      signedInAuth(user),
      "jane@example.com",
      LINK
    )

    expect(mocks.credentialWithLink).toHaveBeenCalledWith(
      "jane@example.com",
      LINK
    )
    expect(mocks.reauthenticateWithCredential).toHaveBeenCalledWith(user, {
      kind: "emailLink",
      email: "jane@example.com",
      link: LINK,
    })
    expect(mocks.linkWithCredential).not.toHaveBeenCalled()
    expect(mocks.signInWithEmailLink).not.toHaveBeenCalled()
    // The refreshed token is what carries email_verified to the backend.
    expect(user.reload).toHaveBeenCalled()
    expect(user.getIdToken).toHaveBeenCalledWith(true)
    expect(mocks.remintActiveSession).toHaveBeenCalledWith(user, {
      forceRefresh: false,
    })
    expect(result).toMatchObject({
      outcome: "reauthenticated",
      isNewUser: false,
    })
  })

  it("still completes and clears pending state when refresh fails after re-authenticating", async () => {
    await sendEmailSignInLink(signedInAuth(null), "jane@example.com")
    const user = fakeUser("jane@example.com", ["password"])
    user.reload.mockRejectedValueOnce(new Error("transient network error"))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

    const result = await completeEmailLinkSignIn(
      signedInAuth(user),
      "jane@example.com",
      LINK
    )

    expect(result.outcome).toBe("reauthenticated")
    expect(readPendingEmailLink()).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("reloads and refreshes the ID token if signInWithEmailLink returns an unrefreshed user", async () => {
    const reload = vi.fn(async () => {})
    const getIdToken = vi.fn(async () => "fresh-token")
    mocks.signInWithEmailLink.mockResolvedValueOnce({
      user: { uid: "new-uid", emailVerified: false, reload, getIdToken },
    })

    await completeEmailLinkSignIn(signedInAuth(null), "jane@example.com", LINK)

    expect(reload).toHaveBeenCalledOnce()
    expect(getIdToken).toHaveBeenCalledWith(true)
  })

  it("still completes and clears pending state when the post-sign-in refresh fails", async () => {
    await sendEmailSignInLink(signedInAuth(null), "jane@example.com")
    const reload = vi.fn(async () => {
      throw new Error("transient network error")
    })
    const getIdToken = vi.fn(async () => "fresh-token")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.signInWithEmailLink.mockResolvedValueOnce({
      user: { uid: "new-uid", emailVerified: false, reload, getIdToken },
    })

    const result = await completeEmailLinkSignIn(
      signedInAuth(null),
      "jane@example.com",
      LINK
    )

    expect(result.outcome).toBe("signed-in")
    expect(readPendingEmailLink()).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("links email sign-in to a signed-in account that only has a social provider", async () => {
    const user = fakeUser("jane@example.com", ["google.com"])

    const result = await completeEmailLinkSignIn(
      signedInAuth(user),
      "jane@example.com",
      LINK
    )

    expect(mocks.linkWithCredential).toHaveBeenCalledWith(user, {
      kind: "emailLink",
      email: "jane@example.com",
      link: LINK,
    })
    expect(mocks.reauthenticateWithCredential).not.toHaveBeenCalled()
    expect(result.outcome).toBe("linked")
  })

  it("leaves the pending address in place when the link is rejected", async () => {
    await sendEmailSignInLink(signedInAuth(null), "jane@example.com")
    mocks.signInWithEmailLink.mockRejectedValueOnce(
      Object.assign(new Error("used"), { code: "auth/invalid-action-code" })
    )

    await expect(
      completeEmailLinkSignIn(signedInAuth(null), "jane@example.com", LINK)
    ).rejects.toMatchObject({ code: "auth/invalid-action-code" })
    expect(readPendingEmailLink()?.email).toBe("jane@example.com")
    clearPendingEmailLink()
  })
})

describe("mapEmailLinkSendError", () => {
  it("asks for a valid address instead of the completion copy", () => {
    expect(
      mapEmailLinkSendError(
        Object.assign(new Error(), { code: "auth/invalid-email" })
      )
    ).toBe("Please enter a valid email address.")
  })

  it("falls back to the shared copy, then to the send message", () => {
    expect(
      mapEmailLinkSendError(
        Object.assign(new Error(), { code: "auth/too-many-requests" })
      )
    ).toContain("Too many attempts")
    expect(mapEmailLinkSendError(new Error("raw detail"))).toBe(
      "We couldn't send the sign-in link. Please try again."
    )
  })
})

describe("mapEmailLinkError", () => {
  it.each([
    ["auth/invalid-action-code", "expired or was already used"],
    ["auth/invalid-email", "where you received"],
    ["auth/operation-not-allowed", "aren't available"],
    ["auth/too-many-requests", "Too many attempts"],
  ])("maps %s", (code, text) => {
    expect(mapEmailLinkError(Object.assign(new Error(), { code }))).toContain(
      text
    )
  })

  it("never shows raw error text", () => {
    expect(mapEmailLinkError(new Error("INTERNAL secret detail"))).toBe(
      "Something went wrong. Please try again."
    )
  })
})
