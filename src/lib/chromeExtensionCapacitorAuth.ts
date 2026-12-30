// Chrome extension builds never run inside a native Capacitor shell
// (`Capacitor.isNativePlatform()` is always false). Aliasing the plugin here
// prevents Vite from bundling `@capacitor-firebase/authentication`'s web
// fallback, which pulls in popup and reCAPTCHA phone-auth helpers.
const unsupported = () =>
  Promise.reject(
    new Error(
      "Native Capacitor FirebaseAuthentication is unavailable in the Chrome extension."
    )
  )

export const FirebaseAuthentication = {
  signInWithGoogle: unsupported,
  signInWithGithub: unsupported,
  signInWithTwitter: unsupported,
  signInWithApple: unsupported,
  signInWithMicrosoft: unsupported,
  getIdToken: unsupported,
  signOut: () => Promise.resolve(),
}
