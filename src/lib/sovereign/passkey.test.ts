import { describe, expect, it, vi } from "vitest"
import { passkeyVaultAvailable, vaultRpId } from "./passkey"

describe("vault passkey RP ID", () => {
  it.each([
    ["app.heyditto.ai", "heyditto.ai"],
    ["pr-5524-app.heyditto.ai", "heyditto.ai"],
    ["assistant.heyditto.ai", "heyditto.ai"],
    ["heyditto.ai", "heyditto.ai"],
    ["APP.HEYDITTO.AI.", "heyditto.ai"],
    ["localhost", "localhost"],
    ["evilheyditto.ai", "evilheyditto.ai"],
  ])("%s → %s", (host, rpId) => {
    expect(vaultRpId(host)).toBe(rpId)
  })
})

it("does not offer a browser passkey from the packaged desktop origin even with WebAuthn APIs", () => {
  const previous = Object.getOwnPropertyDescriptor(navigator, "credentials")
  try {
    vi.stubGlobal("PublicKeyCredential", class {})
    Object.defineProperty(navigator, "credentials", {
      configurable: true,
      value: { create: vi.fn(), get: vi.fn() },
    })
    vi.stubGlobal("location", new URL("https://app.heyditto.ai"))
    expect(passkeyVaultAvailable()).toBe(true)
    vi.stubGlobal("location", new URL("ditto-desktop://app/settings/security"))
    expect(passkeyVaultAvailable()).toBe(false)
  } finally {
    vi.unstubAllGlobals()
    if (previous) Object.defineProperty(navigator, "credentials", previous)
    else Reflect.deleteProperty(navigator, "credentials")
  }
})
