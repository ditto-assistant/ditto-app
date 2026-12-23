import { FirebaseAuthentication } from "@capacitor-firebase/authentication"
import { Capacitor, registerPlugin } from "@capacitor/core"

type GoogleWorkspaceAuthResult = {
  serverAuthCode?: string | null
}

type DittoGoogleWorkspaceAuthPlugin = {
  signIn(options: {
    serverClientId: string
    scopes: string[]
  }): Promise<GoogleWorkspaceAuthResult>
}

const DittoGoogleWorkspaceAuth = registerPlugin<DittoGoogleWorkspaceAuthPlugin>(
  "DittoGoogleWorkspaceAuth"
)

function isNativeAndroid() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android"
}

export async function signInWithNativeGoogleWorkspace(
  serverClientId: string,
  scopes: string[]
): Promise<string | null> {
  if (Capacitor.getPlatform() === "ios") {
    const result = await DittoGoogleWorkspaceAuth.signIn({
      serverClientId,
      scopes,
    })
    return result.serverAuthCode?.trim() || null
  }

  const result = await FirebaseAuthentication.signInWithGoogle({
    skipNativeAuth: true,
    scopes,
    useCredentialManager: isNativeAndroid() ? false : undefined,
  })
  return result.credential?.serverAuthCode?.trim() || null
}
