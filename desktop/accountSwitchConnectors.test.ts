import { describe, expect, it } from "vitest"
import { teardownChatConnectorsForAccountChange } from "./accountSwitchConnectors"
import { harness, tempDir } from "./identity/testSupport"
import { MachineConnectorGrants } from "./machineConnectorGrants"

/**
 * A stand-in for the channel runtime that records sign-outs. Discord and
 * Google Messages start signed in on this computer.
 */
function fakeRuntime() {
  const signedIn = new Set(["discord", "googlemessages"])
  const calls: string[] = []
  return {
    signedIn,
    calls,
    async call(method: string, service: unknown) {
      calls.push(`${method}:${String(service)}`)
      if (method === "logout") signedIn.delete(String(service))
      return { connected: false }
    },
    async stopGoogleMessagesSidecar() {
      calls.push("stop-sidecar:googlemessages")
    },
  }
}

/** Wires a real DesktopIdentity to the same hooks desktop/main.ts installs. */
function desktop(machineMode: boolean) {
  const dir = tempDir("ditto-account-switch-")
  const runtime = fakeRuntime()
  const grants = new MachineConnectorGrants(dir.path)
  grants.setEnabled(machineMode)
  let vaultCleared = 0
  let active: string | null = null
  const h = harness({
    dir: dir.path,
    onAccountSwitch: async () => {
      await teardownChatConnectorsForAccountChange(
        {
          machineMode: grants.isEnabled(),
          isQuitting: () => false,
          runtime,
          clearGoogleMessagesVault: () => {
            vaultCleared += 1
          },
          log: () => {},
        },
        "switch"
      )
    },
    onAccountActivated: (uid) => {
      active = uid
    },
    onAccountSignedOut: () => {
      active = null
    },
    // Same as desktop/main.ts: revoked whatever the mode.
    onAccountForgotten: (uid) => {
      grants.revokeAccount(uid)
    },
  })
  return {
    ...h,
    runtime,
    grants,
    active: () => active,
    vaultCleared: () => vaultCleared,
    remove: dir.remove,
  }
}

describe("account switch and chat connectors", () => {
  it("keeps Discord and Google Messages signed in across switches in machine mode", async () => {
    const d = desktop(true)
    try {
      d.grants.grant("discord", "account-a")
      d.grants.grant("googlemessages", "account-a")
      d.grants.grant("discord", "account-b")

      await d.identity.dispatch("account.set-active", ["account-a"])
      await d.identity.dispatch("account.set-active", ["account-b"])
      await d.identity.dispatch("account.set-active", ["account-a"])
      await d.identity.dispatch("account.set-active", ["account-b"])

      expect(d.active()).toBe("account-b")
      expect([...d.runtime.signedIn].sort()).toEqual([
        "discord",
        "googlemessages",
      ])
      expect(d.runtime.calls).toEqual([])
      expect(d.vaultCleared()).toBe(0)
      // Grants, not the switch, decide what the active account may use.
      expect(d.grants.isGranted("discord", "account-b")).toBe(true)
      expect(d.grants.isGranted("googlemessages", "account-b")).toBe(false)
    } finally {
      d.remove()
    }
  })

  it("signing one account out revokes only its grants and keeps the sessions", async () => {
    const d = desktop(true)
    try {
      d.grants.grant("discord", "account-a")
      d.grants.grant("discord", "account-b")
      await d.identity.dispatch("account.set-active", ["account-a"])
      // Account B is signed out of this computer while A stays active.
      await d.identity.dispatch("account.sign-out", ["account-b"])
      expect(d.grants.isGranted("discord", "account-b")).toBe(false)
      expect(d.grants.isGranted("discord", "account-a")).toBe(true)
      // Then the active account signs out too.
      await d.identity.dispatch("account.sign-out", ["account-a"])
      expect(d.grants.isGranted("discord", "account-a")).toBe(false)
      expect([...d.runtime.signedIn].sort()).toEqual([
        "discord",
        "googlemessages",
      ])
    } finally {
      d.remove()
    }
  })

  it("sign-out completes when revoking the account's grants fails", async () => {
    const dir = tempDir("ditto-account-forget-")
    try {
      const h = harness({
        dir: dir.path,
        onAccountForgotten: async () => {
          throw new Error("grants file unwritable")
        },
      })
      await h.identity.dispatch("account.set-active", ["account-a"])
      await expect(
        h.identity.dispatch("account.sign-out", ["account-a"])
      ).resolves.toMatchObject({ account: "none" })
    } finally {
      dir.remove()
    }
  })

  it("legacy mode (flag off) still signs Google Messages out on a switch", async () => {
    // Negative control: this is the reported bug, and it must stay exactly
    // as it was while the flag is off.
    const d = desktop(false)
    try {
      await d.identity.dispatch("account.set-active", ["account-a"])
      await d.identity.dispatch("account.set-active", ["account-b"])
      expect(d.runtime.signedIn.has("googlemessages")).toBe(false)
      expect(d.runtime.calls).toContain("logout:googlemessages")
      expect(d.runtime.calls).toContain("stop-sidecar:googlemessages")
      // Legacy never touched Discord here.
      expect(d.runtime.signedIn.has("discord")).toBe(true)
    } finally {
      d.remove()
    }
  })
})
