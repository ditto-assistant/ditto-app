import { describe, expect, it, vi } from "vitest"

vi.unmock("firebase/app")

import { FirebaseAuthentication } from "./chromeExtensionCapacitorAuth"
import { FirebaseMessaging } from "./chromeExtensionCapacitorMessaging"
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  getRedirectResult,
  indexedDBLocalPersistence,
  initializeAuth,
  linkWithPopup,
  reauthenticateWithPopup,
  sendSignInLinkToEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPopup,
  signInWithRedirect,
} from "./chromeExtensionFirebaseAuth"

describe("chromeExtensionFirebaseAuth", () => {
  it("re-exports MV3-safe Firebase web-extension auth APIs and preserves IndexedDB persistence", () => {
    expect(typeof getAuth).toBe("function")
    expect(typeof initializeAuth).toBe("function")
    expect(typeof sendSignInLinkToEmail).toBe("function")
    expect(typeof signInWithEmailLink).toBe("function")
    expect(typeof signInWithEmailAndPassword).toBe("function")
    expect(typeof signInWithCustomToken).toBe("function")
    expect(browserLocalPersistence).toBe(indexedDBLocalPersistence)
    expect(browserPopupRedirectResolver).toBeUndefined()
  })

  it("rejects popup and redirect flows with auth/operation-not-supported-in-this-environment", async () => {
    await expect(signInWithPopup()).rejects.toMatchObject({
      code: "auth/operation-not-supported-in-this-environment",
    })
    await expect(signInWithRedirect()).rejects.toMatchObject({
      code: "auth/operation-not-supported-in-this-environment",
    })
    await expect(linkWithPopup()).rejects.toMatchObject({
      code: "auth/operation-not-supported-in-this-environment",
    })
    await expect(reauthenticateWithPopup()).rejects.toMatchObject({
      code: "auth/operation-not-supported-in-this-environment",
    })
    await expect(getRedirectResult()).resolves.toBeNull()
  })

  it("provides safe no-op Capacitor auth and messaging stubs", async () => {
    await expect(FirebaseAuthentication.signOut()).resolves.toBeUndefined()
    await expect(FirebaseAuthentication.signInWithGoogle()).rejects.toThrow(
      /unavailable in the Chrome extension/
    )
    await expect(FirebaseMessaging.isSupported()).resolves.toEqual({
      isSupported: false,
    })
    await expect(FirebaseMessaging.checkPermissions()).resolves.toEqual({
      receive: "denied",
    })
  })
})
