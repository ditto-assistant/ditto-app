import { OAuthProvider } from "firebase/auth"
import { getAPIBaseURL } from "@/lib/apiBase"

export const MICROSOFT_PROVIDER_ID = "microsoft.com"

/** Older desktop browser-handoff shells cannot accept unknown providers. */
export function microsoftAvailableInCurrentShell(): boolean {
  const desktopAuth = window.dittoDesktop?.auth
  if (!desktopAuth?.browserSignIn) return true
  return desktopAuth.browserSignInProviders?.includes("microsoft") ?? false
}

/**
 * Personal (Outlook.com, Hotmail, Live) and work or school accounts, sign-in
 * scopes only. Mail access stays with the Outlook connector, so this never
 * asks for Graph mail scopes.
 */
export const MICROSOFT_SCOPES = ["openid", "email", "profile"] as const

/** `tenant=common` admits both account kinds; always show the account picker. */
export const MICROSOFT_CUSTOM_PARAMETERS = {
  tenant: "common",
  prompt: "select_account",
} as const

export function microsoftProvider(): OAuthProvider {
  const provider = new OAuthProvider(MICROSOFT_PROVIDER_ID)
  for (const scope of MICROSOFT_SCOPES) provider.addScope(scope)
  provider.setCustomParameters({ ...MICROSOFT_CUSTOM_PARAMETERS })
  return provider
}

/**
 * What the desktop sign-in page hands back for Microsoft in place of an OAuth
 * credential. Firebase does not accept Microsoft OAuth credentials through
 * `signInWithCredential`, so the page sends the Firebase ID token of the
 * sign-in it just finished instead. `providerId` stays first-class so the
 * desktop shell's provider check still applies.
 */
export type MicrosoftHandoffPayload = {
  providerId: typeof MICROSOFT_PROVIDER_ID
  firebaseIdToken: string
}

export function parseMicrosoftHandoffPayload(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as Partial<MicrosoftHandoffPayload>
    if (parsed?.providerId !== MICROSOFT_PROVIDER_ID) return null
    const token = parsed.firebaseIdToken
    return typeof token === "string" && token ? token : null
  } catch {
    return null
  }
}

/**
 * Exchanges the Firebase ID token of a Microsoft sign-in that finished
 * outside this app's Firebase instance (the default browser on desktop, the
 * native SDK on iOS and Android) for a custom token this instance can sign in
 * with. The backend only accepts a fresh `microsoft.com` sign-in.
 */
export async function exchangeMicrosoftSignIn(
  firebaseIdToken: string
): Promise<{ userID: string; customToken: string }> {
  const response = await fetch(
    `${getAPIBaseURL()}/api/v5/auth/provider-handoff`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${firebaseIdToken}`,
      },
    }
  )
  if (!response.ok) {
    const failure = (await response.json().catch(() => null)) as {
      code?: unknown
    } | null
    if (failure?.code === "account_blocked")
      throw Object.assign(new Error("account blocked"), {
        code: "account_blocked",
      })
    throw new Error(
      `Microsoft sign-in could not be completed (status ${response.status}).`
    )
  }
  const body = (await response.json()) as {
    userID?: unknown
    customToken?: unknown
  }
  if (
    typeof body.customToken !== "string" ||
    !body.customToken ||
    typeof body.userID !== "string" ||
    !body.userID
  ) {
    throw new Error("Microsoft sign-in returned no session.")
  }
  return { userID: body.userID, customToken: body.customToken }
}
