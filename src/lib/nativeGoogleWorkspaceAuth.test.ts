import { beforeEach, describe, expect, it, vi } from "vitest"
import { signInWithNativeGoogleWorkspace } from "./nativeGoogleWorkspaceAuth"

const mocks = vi.hoisted(() => {
  const state = {
    isNativePlatform: true,
    platform: "ios",
  }
  const iosSignIn = vi.fn(
    async (): Promise<{ serverAuthCode?: string | null }> => ({
      serverAuthCode: " ios-code ",
    })
  )

  return {
    state,
    firebaseSignInWithGoogle: vi.fn(
      async (): Promise<{
        credential?: { serverAuthCode?: string | null }
      }> => ({
        credential: { serverAuthCode: " android-code " },
      })
    ),
    iosSignIn,
    registerPlugin: vi.fn(() => ({
      signIn: iosSignIn,
    })),
  }
})

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.state.isNativePlatform,
    getPlatform: () => mocks.state.platform,
  },
  registerPlugin: mocks.registerPlugin,
}))

vi.mock("@capacitor-firebase/authentication", () => ({
  FirebaseAuthentication: {
    signInWithGoogle: mocks.firebaseSignInWithGoogle,
  },
}))

describe("signInWithNativeGoogleWorkspace", () => {
  beforeEach(() => {
    mocks.state.isNativePlatform = true
    mocks.state.platform = "ios"
    mocks.firebaseSignInWithGoogle.mockClear()
    mocks.iosSignIn.mockClear()
  })

  it("uses the iOS bridge with the backend OAuth client as serverClientID", async () => {
    const code = await signInWithNativeGoogleWorkspace("server-client-1", [
      "scope-1",
    ])

    expect(code).toBe("ios-code")
    expect(mocks.iosSignIn).toHaveBeenCalledWith({
      serverClientId: "server-client-1",
      scopes: ["scope-1"],
    })
    expect(mocks.firebaseSignInWithGoogle).not.toHaveBeenCalled()
  })

  it("uses the Firebase plugin on Android and disables Credential Manager", async () => {
    mocks.state.platform = "android"

    const code = await signInWithNativeGoogleWorkspace("server-client-1", [
      "scope-1",
    ])

    expect(code).toBe("android-code")
    expect(mocks.firebaseSignInWithGoogle).toHaveBeenCalledWith({
      skipNativeAuth: true,
      scopes: ["scope-1"],
      useCredentialManager: false,
    })
    expect(mocks.iosSignIn).not.toHaveBeenCalled()
  })
})
