import { FirebaseError } from "firebase/app"
import { indexedDBLocalPersistence } from "firebase/auth/web-extension"

// Re-export Firebase's official Manifest V3 web-extension Auth build.
// It uses indexedDBLocalPersistence (preserving existing signed-in Chrome
// extension sessions) and omits gapi / reCAPTCHA remote script loaders so
// zero remotely hosted JS URLs enter the Chrome Web Store package.
export * from "firebase/auth/web-extension"

function unsupportedInChromeExtension(operation: string): Promise<never> {
  return Promise.reject(
    new FirebaseError(
      "auth/operation-not-supported-in-this-environment",
      `${operation} is not supported in the HeyDitto Chrome extension.`
    )
  )
}

export const browserLocalPersistence = indexedDBLocalPersistence
export const browserPopupRedirectResolver = undefined

export const signInWithPopup = () =>
  unsupportedInChromeExtension("signInWithPopup")
export const signInWithRedirect = () =>
  unsupportedInChromeExtension("signInWithRedirect")
export const linkWithPopup = () => unsupportedInChromeExtension("linkWithPopup")
export const reauthenticateWithPopup = () =>
  unsupportedInChromeExtension("reauthenticateWithPopup")
export const getRedirectResult = () => Promise.resolve(null)
