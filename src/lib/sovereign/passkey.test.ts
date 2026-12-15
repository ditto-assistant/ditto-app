import { describe, expect, it } from "vitest"
import { vaultRpId } from "./passkey"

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
