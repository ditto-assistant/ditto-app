import { describe, expect, it, vi } from "vitest"
import {
  choosePasskeyAccount,
  isPasskeyChooserOrigin,
  passkeyAccountLabel,
  passkeySettingsURL,
  touchIdKeychainGroup,
} from "./passkeys"

const APP = "https://assistant.heyditto.ai"
const PROVIDERS = ["https://accounts.google.com"]
const accounts = [
  { credentialId: "cred-a", displayName: "Omar", name: "omar@example.test" },
  { credentialId: "cred-b", name: "work@example.test" },
]

describe("passkey account chooser", () => {
  it("only offers the chooser to the app and its sign-in providers", () => {
    expect(isPasskeyChooserOrigin(APP, APP, PROVIDERS)).toBe(true)
    expect(
      isPasskeyChooserOrigin("https://accounts.google.com", APP, PROVIDERS)
    ).toBe(true)
    expect(isPasskeyChooserOrigin("https://evil.example", APP, PROVIDERS)).toBe(
      false
    )
    expect(isPasskeyChooserOrigin(null, APP, PROVIDERS)).toBe(false)
  })

  it("returns the chosen account's credential id", async () => {
    const ask = vi.fn(async () => 1)
    await expect(
      choosePasskeyAccount({
        origin: APP,
        relyingPartyId: "heyditto.ai",
        accounts,
        desktopAppOrigin: APP,
        authProviderOrigins: PROVIDERS,
        ask,
      })
    ).resolves.toBe("cred-b")
    expect(ask).toHaveBeenCalledWith("heyditto.ai", accounts)
  })

  it("cancels for untrusted frames, empty lists, dismissals and bad indexes without asking twice", async () => {
    const ask = vi.fn(async () => null as number | null)
    const base = {
      relyingPartyId: "heyditto.ai",
      accounts,
      desktopAppOrigin: APP,
      authProviderOrigins: PROVIDERS,
      ask,
    }
    await expect(
      choosePasskeyAccount({ ...base, origin: "https://evil.example" })
    ).resolves.toBeUndefined()
    await expect(
      choosePasskeyAccount({ ...base, origin: APP, accounts: [] })
    ).resolves.toBeUndefined()
    expect(ask).not.toHaveBeenCalled()
    await expect(
      choosePasskeyAccount({ ...base, origin: APP })
    ).resolves.toBeUndefined()
    ask.mockResolvedValueOnce(7)
    await expect(
      choosePasskeyAccount({ ...base, origin: APP })
    ).resolves.toBeUndefined()
    ask.mockResolvedValueOnce(0.5)
    await expect(
      choosePasskeyAccount({ ...base, origin: APP })
    ).resolves.toBeUndefined()
  })

  it("labels accounts and validates the Touch ID keychain group", () => {
    expect(passkeyAccountLabel(accounts[0])).toBe("Omar (omar@example.test)")
    expect(passkeyAccountLabel(accounts[1])).toBe("work@example.test")
    expect(passkeyAccountLabel({ credentialId: "x" })).toBe("Passkey")
    expect(
      touchIdKeychainGroup("ABCDE12345.ai.omniaura.ditto.desktop.webauthn")
    ).toBe("ABCDE12345.ai.omniaura.ditto.desktop.webauthn")
    expect(touchIdKeychainGroup("")).toBeNull()
    expect(touchIdKeychainGroup("not a group")).toBeNull()
    expect(touchIdKeychainGroup(undefined)).toBeNull()
  })
})

describe("desktop passkey window", () => {
  it("uses only the build's fixed web origin", () => {
    expect(passkeySettingsURL("production")).toBe(
      "https://app.heyditto.ai/settings/security-keys"
    )
    expect(passkeySettingsURL("staging")).toBe(
      "https://staging-app.heyditto.ai/settings/security-keys"
    )
    expect(passkeySettingsURL("https://app.heyditto.ai.example.org")).toBeNull()
    expect(passkeySettingsURL("dev")).toBeNull()
  })
})
