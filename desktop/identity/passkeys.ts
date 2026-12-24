/**
 * Passkeys in the Electron shell (Electron 42).
 *
 * Chromium enforces the WebAuthn origin and rpId rules itself; the shell adds
 * two things a browser provides and Electron leaves to the app:
 *
 * 1. The account chooser. A usernameless sign-in (`navigator.credentials.get`
 *    with no allowCredentials) that finds discoverable credentials emits the
 *    session's `select-webauthn-account`. With no listener Electron cancels it,
 *    so every passkey sign-in without a username failed with NotAllowedError.
 * 2. The platform authenticator. Touch ID passkeys need
 *    `app.configureWebAuthn({ touchID })` and a keychain access group that is
 *    also in the signed app's `keychain-access-groups` entitlement. Unsigned
 *    builds cannot hold that entitlement, so this stays off until a signed
 *    release supplies the group. Those credentials are device-bound; synced
 *    iCloud Keychain passkeys are not available to the app either way.
 */

export interface WebAuthnAccountChoice {
  credentialId: string
  displayName?: string
  name?: string
}

/** Origins allowed to ask the person to pick a passkey. */
export function isPasskeyChooserOrigin(
  origin: string | null | undefined,
  desktopAppOrigin: string,
  authProviderOrigins: readonly string[]
): boolean {
  if (!origin) return false
  return origin === desktopAppOrigin || authProviderOrigins.includes(origin)
}

/**
 * Resolves the chooser for one request. Always settles exactly once with a
 * credential id from `accounts`, or undefined to cancel.
 */
export async function choosePasskeyAccount(input: {
  origin: string | null | undefined
  relyingPartyId: string
  accounts: readonly WebAuthnAccountChoice[]
  desktopAppOrigin: string
  authProviderOrigins: readonly string[]
  ask(
    relyingPartyId: string,
    accounts: readonly WebAuthnAccountChoice[]
  ): Promise<number | null>
}): Promise<string | undefined> {
  if (
    !isPasskeyChooserOrigin(
      input.origin,
      input.desktopAppOrigin,
      input.authProviderOrigins
    ) ||
    input.accounts.length === 0
  )
    return undefined
  const index = await input.ask(
    input.relyingPartyId,
    input.accounts.slice(0, 8)
  )
  if (index === null || !Number.isInteger(index)) return undefined
  return input.accounts.slice(0, 8)[index]?.credentialId
}

export function passkeyAccountLabel(account: WebAuthnAccountChoice): string {
  const label = account.displayName || account.name || "Passkey"
  return account.name &&
    account.displayName &&
    account.name !== account.displayName
    ? `${account.displayName} (${account.name})`.slice(0, 120)
    : label.slice(0, 120)
}

/** Keychain access groups look like `<TEAM_ID>.<bundle id>.webauthn`. */
export function touchIdKeychainGroup(value: string | undefined): string | null {
  return value && /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(value) ? value : null
}

/** Never accept a renderer-supplied origin or passkey request. */
export function passkeySettingsURL(channel: string) {
  if (channel === "production")
    return "https://app.heyditto.ai/settings/security-keys"
  if (channel === "staging")
    return "https://staging-app.heyditto.ai/settings/security-keys"
  return null
}
