import { describe, expect, it } from "vitest"

import {
  offeredOptInScopes,
  offersChatApps,
  optInConsentFields,
} from "./oauthOptInScopes"

describe("offeredOptInScopes", () => {
  it("offers the CRM scopes a client asked for, to anyone", () => {
    expect(
      offeredOptInScopes("mcp:read partner:crm:read offline_access", false)
    ).toEqual(["partner:crm:read"])
  })

  it("offers CRM access a memory connection did not ask for only to partners", () => {
    const scope = "mcp:read mcp:write offline_access"
    expect(offeredOptInScopes(scope, false)).toEqual([])
    expect(offeredOptInScopes(scope, true)).toEqual([
      "partner:crm:read",
      "partner:crm:write",
    ])
    // A legacy connector with no scope gets memory access by default.
    expect(offeredOptInScopes(undefined, true)).toEqual([
      "partner:crm:read",
      "partner:crm:write",
    ])
    expect(offeredOptInScopes("", false)).toEqual([])
    // A sign-in is not a memory connection: nothing extra is offered.
    expect(offeredOptInScopes("openid email", true)).toEqual([])
  })
})

describe("optInConsentFields", () => {
  const everything =
    "mcp:read mcp:write partner:crm:read partner:crm:write offline_access"

  it("drops requested CRM scopes the person left unticked", () => {
    expect(optInConsentFields(everything, [])).toEqual({
      scope: "mcp:read mcp:write offline_access",
    })
  })

  it("sends ticked CRM scopes as confirmed", () => {
    expect(optInConsentFields(everything, ["partner:crm:read"])).toEqual({
      scope: "mcp:read mcp:write offline_access partner:crm:read",
      confirmed_scopes: ["partner:crm:read"],
    })
  })

  it("adds CRM access the client did not ask for when ticked", () => {
    expect(
      optInConsentFields("mcp:read mcp:write offline_access", [
        "partner:crm:write",
      ])
    ).toEqual({
      scope: "mcp:read mcp:write offline_access partner:crm:write",
      confirmed_scopes: ["partner:crm:write"],
    })
  })

  it("leaves a request without opt-in scopes untouched", () => {
    expect(optInConsentFields("mcp:read offline_access", [])).toEqual({
      scope: "mcp:read offline_access",
    })
    expect(optInConsentFields(undefined, [])).toEqual({ scope: undefined })
  })

  it("keeps the default connector scope when a scopeless connector ticks an opt-in", () => {
    expect(optInConsentFields(undefined, ["chats:read"])).toEqual({
      scope: "mcp:read mcp:write offline_access chats:read",
      confirmed_scopes: ["chats:read"],
    })
    expect(optInConsentFields("", ["partner:crm:read"])).toEqual({
      scope: "mcp:read mcp:write offline_access partner:crm:read",
      confirmed_scopes: ["partner:crm:read"],
    })
  })

  it("refuses a CRM-only request with nothing ticked", () => {
    expect(optInConsentFields("partner:crm:read offline_access", [])).toBeNull()
  })
})

describe("connected chats (DITTO-2804)", () => {
  it("never lists chats:read as a plain opt-in box", () => {
    expect(
      offeredOptInScopes("mcp:read chats:read offline_access", true)
    ).toEqual(["partner:crm:read", "partner:crm:write"])
  })

  it("offers chat apps to memory connectors only when the account may use them", () => {
    expect(offersChatApps("mcp:read mcp:write offline_access", true)).toBe(true)
    expect(offersChatApps("chats:read offline_access", true)).toBe(true)
    expect(offersChatApps(undefined, true)).toBe(true)
    expect(offersChatApps("mcp:read chats:read", false)).toBe(false)
    expect(offersChatApps("openid email", true)).toBe(false)
  })

  it("drops a requested chats:read nobody confirmed", () => {
    expect(
      optInConsentFields("mcp:read chats:read offline_access", [])
    ).toEqual({ scope: "mcp:read offline_access" })
    expect(optInConsentFields("chats:read offline_access", [])).toBeNull()
  })
})
