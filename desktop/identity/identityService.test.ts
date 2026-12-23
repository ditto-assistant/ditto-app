import { afterEach, describe, expect, it } from "vitest"
import { deviceCodeBackend, harness, tempDir } from "./testSupport"

const KEY_A = "ditto_mcp_aaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const KEY_B = "ditto_mcp_bbbbbbbbbbbbbbbbbbbbbbbbbbbb"

describe("DesktopIdentity account link", () => {
  const dirs: { remove(): void }[] = []
  afterEach(() => dirs.splice(0).forEach((dir) => dir.remove()))
  const setup = (tokens: Record<string, unknown>[] = []) => {
    const dir = tempDir("ditto-identity-")
    dirs.push(dir)
    const backend = deviceCodeBackend({ tokens })
    return { ...harness({ dir: dir.path, fetch: backend.fetchImpl }), backend }
  }

  it("links the active account and never exposes the key or device code", async () => {
    const h = setup([
      { error: "authorization_pending" },
      { access_token: KEY_A },
    ])
    await h.identity.dispatch("account.set-active", ["uid-a"])
    const started = (await h.identity.dispatch("link.start", [])) as {
      link: { userCode: string }
    }
    expect(started.link.userCode).toBe("ABCD-EFG1")
    expect(h.backend.requests[0].body).toMatchObject({
      client: "ditto-desktop",
      intent: "login",
    })
    expect(await h.identity.dispatch("link.poll", [])).toEqual({
      kind: "pending",
    })
    expect(await h.identity.dispatch("link.poll", [])).toEqual({
      kind: "linked",
    })
    expect(h.vault.readKey("uid-a")).toBe(KEY_A)
    const status = await h.identity.dispatch("account.status", [])
    expect(status).toMatchObject({
      account: "signed-in",
      linked: true,
      link: null,
    })
    const everythingRendered = JSON.stringify([started, status, h.events])
    expect(everythingRendered).not.toContain("ditto_mcp_")
    expect(everythingRendered).not.toContain("device-secret")
  })

  it("opens the approval page only on request and only for the pending link", async () => {
    const h = setup()
    await h.identity.dispatch("account.set-active", ["uid-a"])
    expect(await h.identity.dispatch("link.open-browser", [])).toBe(false)
    await h.identity.dispatch("link.start", [])
    expect(h.opened).toEqual([])
    expect(await h.identity.dispatch("link.open-browser", [])).toBe(true)
    expect(h.opened).toEqual(["https://assistant.heyditto.ai/device"])
  })

  it("discards a key minted for one account if the account switched mid-poll", async () => {
    const h = setup([{ access_token: KEY_A }])
    await h.identity.dispatch("account.set-active", ["uid-a"])
    await h.identity.dispatch("link.start", [])
    const poll = h.identity.dispatch("link.poll", [])
    await h.identity.dispatch("account.set-active", ["uid-b"])
    expect(await poll).toEqual({ kind: "expired" })
    expect(h.vault.readKey("uid-a")).toBeNull()
    expect(h.vault.readKey("uid-b")).toBeNull()
  })

  it("discards a key whose link was signed out while the poll was in flight", async () => {
    const h = setup([{ access_token: KEY_A }])
    await h.identity.dispatch("account.set-active", ["uid-a"])
    await h.identity.dispatch("link.start", [])
    const poll = h.identity.dispatch("link.poll", [])
    await h.identity.dispatch("account.sign-out", ["uid-a"])
    expect(await poll).toEqual({ kind: "expired" })
    expect(h.vault.readKey("uid-a")).toBeNull()
  })

  it("handles denial, expiry and slow-down without storing anything", async () => {
    const h = setup([{ error: "slow_down" }, { error: "access_denied" }])
    await h.identity.dispatch("account.set-active", ["uid-a"])
    await h.identity.dispatch("link.start", [])
    expect(await h.identity.dispatch("link.poll", [])).toEqual({
      kind: "slow-down",
    })
    expect(
      (
        (await h.identity.dispatch("account.status", [])) as {
          link: { intervalSeconds: number }
        }
      ).link.intervalSeconds
    ).toBe(10)
    expect(await h.identity.dispatch("link.poll", [])).toEqual({
      kind: "denied",
    })
    expect(await h.identity.dispatch("link.poll", [])).toEqual({
      kind: "expired",
    })
    await h.identity.dispatch("link.start", [])
    h.clock.now += 601_000
    expect(await h.identity.dispatch("link.poll", [])).toEqual({
      kind: "expired",
    })
    expect(h.vault.hasKey("uid-a")).toBe(false)
  })

  it("rejects non-Ditto tokens and refuses to link without an account", async () => {
    const h = setup([{ access_token: "sk-live-other" }])
    await expect(h.identity.dispatch("link.start", [])).rejects.toThrow(
      /Sign in/
    )
    await h.identity.dispatch("account.set-active", ["uid-a"])
    await h.identity.dispatch("link.start", [])
    await expect(h.identity.dispatch("link.poll", [])).rejects.toThrow(
      /Linking failed/
    )
    expect(h.vault.hasKey("uid-a")).toBe(false)
  })

  it("refuses unknown operations and malformed account ids", async () => {
    const h = setup()
    await expect(h.identity.dispatch("vault.read-key", [])).rejects.toThrow(
      /Unsupported/
    )
    await expect(
      h.identity.dispatch("account.set-active", ["../x"])
    ).rejects.toThrow(/Invalid/)
    await expect(h.identity.dispatch("account.sign-out", [{}])).rejects.toThrow(
      /Invalid/
    )
  })
})

describe("DesktopIdentity account boundary for devices, remote and Teleport", () => {
  const dirs: { remove(): void }[] = []
  afterEach(() => dirs.splice(0).forEach((dir) => dir.remove()))
  const setup = () => {
    const dir = tempDir("ditto-identity-")
    dirs.push(dir)
    const h = harness({ dir: dir.path })
    h.vault.saveKey("uid-a", KEY_A, "https://api.heyditto.test")
    h.vault.saveKey("uid-b", KEY_B, "https://api.heyditto.test")
    return h
  }

  it("uses only the active account's key and per-account CLI state", async () => {
    const h = setup()
    await h.identity.dispatch("account.set-active", ["uid-a"])
    await h.identity.dispatch("teleport.list", [])
    await h.identity.dispatch("remote.start", ["claude", "my-endpoint"])
    await h.identity.dispatch("account.set-active", ["uid-b"])
    await h.identity.dispatch("teleport.push", [false])
    expect(h.cli[0]).toMatchObject({ key: KEY_A })
    expect(h.cli[1]).toMatchObject({
      key: KEY_B,
      args: ["teleport", "push", "/tmp/project", "--json"],
    })
    expect(h.cli[0].stateDir).not.toBe(h.cli[1].stateDir)
    expect(h.remotes[0].starts[0]).toMatchObject({
      key: KEY_A,
      cwd: "/tmp/project",
    })
    // Switching accounts stopped the previous account's Remote Control.
    expect(h.remotes[0].stops).toBe(1)
  })

  it("stops devices on switch and restarts them for an account that enabled them", async () => {
    const h = setup()
    await h.identity.dispatch("account.set-active", ["uid-a"])
    await h.identity.dispatch("devices.start", [])
    h.devices[0].options.saveHostId("11111111-1111-4111-8111-111111111111")
    await h.identity.dispatch("account.set-active", ["uid-b"])
    expect(h.devices[0].stopped).toBe(1)
    expect(h.devices).toHaveLength(1)
    // The old instance can no longer obtain any key.
    expect(() => h.devices[0].options.getKey()).toThrow(/Link/)
    await h.identity.dispatch("account.set-active", ["uid-a"])
    expect(h.devices).toHaveLength(2)
    expect(h.devices[1].started).toBe(1)
    expect(h.devices[1].options.getKey()).toBe(KEY_A)
    expect(h.devices[1].options.getHostId()).toBe(
      "11111111-1111-4111-8111-111111111111"
    )
    await h.identity.dispatch("account.set-active", ["uid-b"])
    expect(h.vault.readSettings("uid-b").hostId).toBeUndefined()
  })

  it("sign-out stops everything for that account and deletes its data", async () => {
    const h = setup()
    await h.identity.dispatch("account.set-active", ["uid-a"])
    await h.identity.dispatch("devices.start", [])
    await h.identity.dispatch("remote.start", ["codex"])
    const status = await h.identity.dispatch("account.sign-out", ["uid-a"])
    expect(status).toMatchObject({ account: "none", linked: false })
    expect(h.devices[0].stopped).toBe(1)
    expect(h.remotes[0].stops).toBe(1)
    expect(h.vault.readKey("uid-a")).toBeNull()
    expect(h.vault.readSettings("uid-a")).toEqual({})
    expect(h.vault.readKey("uid-b")).toBe(KEY_B)
    await expect(h.identity.dispatch("teleport.list", [])).rejects.toThrow(
      /Sign in/
    )
  })

  it("signing out an inactive account leaves the active one running", async () => {
    const h = setup()
    await h.identity.dispatch("account.set-active", ["uid-a"])
    await h.identity.dispatch("devices.start", [])
    await h.identity.dispatch("account.sign-out", ["uid-b"])
    expect(h.devices[0].stopped).toBe(0)
    expect(h.vault.readKey("uid-a")).toBe(KEY_A)
    expect(h.vault.readKey("uid-b")).toBeNull()
  })

  it("awaits async onAccountSwitch teardown before completing account switch and sign-out", async () => {
    const dir = tempDir("ditto-identity-")
    dirs.push(dir)
    const steps: string[] = []
    let notifyStarted: (() => void) | null = null
    let teardownStarted = new Promise<void>((resolve) => {
      notifyStarted = resolve
    })
    let releaseTeardown: (() => void) | null = null
    const armTeardown = () => {
      teardownStarted = new Promise<void>((resolve) => {
        notifyStarted = resolve
      })
    }
    const h = harness({
      dir: dir.path,
      onAccountSwitch: async () => {
        steps.push("teardown:start")
        notifyStarted?.()
        await new Promise<void>((resolve) => {
          releaseTeardown = resolve
        })
        steps.push("teardown:end")
      },
    })
    h.vault.saveKey("uid-a", KEY_A, "https://api.heyditto.test")
    h.vault.saveKey("uid-b", KEY_B, "https://api.heyditto.test")

    // Initial sign-in from null -> uid-a awaits onAccountSwitch.
    const initial = h.identity.dispatch("account.set-active", ["uid-a"])
    await teardownStarted
    releaseTeardown!()
    releaseTeardown = null
    await initial
    steps.length = 0

    // Switching uid-a -> uid-b must not resolve until async teardown finishes.
    armTeardown()
    let switchSettled = false
    const switching = h.identity
      .dispatch("account.set-active", ["uid-b"])
      .then((res) => {
        switchSettled = true
        steps.push("switch:done")
        return res
      })
    await teardownStarted
    expect(steps).toEqual(["teardown:start"])
    expect(switchSettled).toBe(false)
    releaseTeardown!()
    releaseTeardown = null
    await switching
    expect(steps).toEqual(["teardown:start", "teardown:end", "switch:done"])

    // Signing out active uid-b must also await async teardown.
    steps.length = 0
    armTeardown()
    let signOutSettled = false
    const signingOut = h.identity
      .dispatch("account.sign-out", ["uid-b"])
      .then((res) => {
        signOutSettled = true
        steps.push("signout:done")
        return res
      })
    await teardownStarted
    expect(steps).toEqual(["teardown:start"])
    expect(signOutSettled).toBe(false)
    releaseTeardown!()
    releaseTeardown = null
    await signingOut
    expect(steps).toEqual(["teardown:start", "teardown:end", "signout:done"])
  })

  it("validates Remote Control and Teleport arguments before running anything", async () => {
    const h = setup()
    await h.identity.dispatch("account.set-active", ["uid-a"])
    await expect(h.identity.dispatch("remote.start", ["pi"])).rejects.toThrow(
      /Choose Codex/
    )
    await expect(
      h.identity.dispatch("remote.start", ["codex", "../x"])
    ).rejects.toThrow(/endpoint/)
    await expect(h.identity.dispatch("teleport.push", ["yes"])).rejects.toThrow(
      /where/
    )
    await expect(
      h.identity.dispatch("teleport.push", [true, "bad endpoint"])
    ).rejects.toThrow(/endpoint/)
    expect(h.cli).toHaveLength(0)
    expect(h.remotes).toHaveLength(0)
  })

  it("needs a project for Teleport and Remote Control, and a link for keyed operations", async () => {
    const dir = tempDir("ditto-identity-")
    dirs.push(dir)
    const h = harness({ dir: dir.path, selectedWorkspace: () => null })
    await h.identity.dispatch("account.set-active", ["uid-c"])
    await expect(h.identity.dispatch("teleport.list", [])).rejects.toThrow(
      /Link this computer/
    )
    await expect(h.identity.dispatch("devices.start", [])).rejects.toThrow(
      /Link this computer/
    )
    h.vault.saveKey("uid-c", KEY_A, "x")
    await expect(h.identity.dispatch("teleport.plan", [])).rejects.toThrow(
      /Choose a project/
    )
    await expect(
      h.identity.dispatch("remote.start", ["codex"])
    ).rejects.toThrow(/Choose a project/)
  })
})

describe("DesktopIdentity unlink", () => {
  it("forgets the link but keeps the account active", async () => {
    const dir = tempDir("ditto-identity-")
    try {
      const h = harness({ dir: dir.path })
      h.vault.saveKey("uid-a", KEY_A, "x")
      await h.identity.dispatch("account.set-active", ["uid-a"])
      await h.identity.dispatch("devices.start", [])
      const status = await h.identity.dispatch("account.unlink", [])
      expect(status).toMatchObject({ account: "signed-in", linked: false })
      expect(h.devices[0].stopped).toBe(1)
      expect(h.vault.readKey("uid-a")).toBeNull()
    } finally {
      dir.remove()
    }
  })
})

describe("DesktopIdentity session persistence hooks", () => {
  it("skips onAccountSwitch only on cold start when shouldSkipInitialAccountSwitch returns true, and validates session-persistence.set-enabled", async () => {
    const dir = tempDir("ditto-identity-")
    try {
      const events: string[] = []
      let enabledState = false
      const h = harness({
        dir: dir.path,
        shouldSkipInitialAccountSwitch: (uid) => uid === "uid-a",
        onAccountSwitch: () => {
          events.push("switch")
        },
        onAccountActivated: (uid) => {
          events.push(`activated:${uid}`)
        },
        onAccountSignedOut: (uid) => {
          events.push(`signed-out:${uid}`)
        },
        setSessionPersistenceEnabled: (enabled, activeUid) => {
          enabledState = enabled
          events.push(`flag:${enabled}:${activeUid}`)
          return { enabled }
        },
      })

      // Cold start for uid-a skips onAccountSwitch and calls onAccountActivated.
      await h.identity.dispatch("account.set-active", ["uid-a"])
      expect(events).toEqual(["activated:uid-a"])

      // session-persistence.set-enabled rejects non-boolean and forwards boolean + activeUid.
      await expect(
        h.identity.dispatch("session-persistence.set-enabled", ["yes"])
      ).rejects.toThrow(/boolean/)
      expect(
        await h.identity.dispatch("session-persistence.set-enabled", [true])
      ).toEqual({ enabled: true })
      expect(enabledState).toBe(true)

      // In-session switch uid-a -> uid-b STILL calls onAccountSwitch.
      await h.identity.dispatch("account.set-active", ["uid-b"])
      // Deactivating active uid-b via set-active(null) clears active owner and fires onAccountSwitch + onAccountSignedOut,
      // and re-activating uid-a in the same process must NOT skip onAccountSwitch (startup-only exception).
      await h.identity.dispatch("account.set-active", [null])
      await h.identity.dispatch("account.set-active", ["uid-a"])
      // Explicit sign-out of active uid-a calls onAccountSwitch and onAccountSignedOut.
      await h.identity.dispatch("account.sign-out", ["uid-a"])

      expect(events).toEqual([
        "activated:uid-a",
        "flag:true:uid-a",
        "switch",
        "activated:uid-b",
        "switch",
        "signed-out:uid-b",
        "switch",
        "activated:uid-a",
        "switch",
        "signed-out:uid-a",
      ])
    } finally {
      dir.remove()
    }
  })

  it("completes sign-out cleanup when onAccountSignedOut rejects and leaves identity signed out if activation hook rejects", async () => {
    const dir = tempDir("ditto-identity-")
    try {
      let rejectActivation = false
      const h = harness({
        dir: dir.path,
        onAccountActivated: async () => {
          if (rejectActivation) throw new Error("activation hook failed")
        },
        onAccountSignedOut: async () => {
          throw new Error("sign-out hook failed")
        },
      })
      h.vault.saveKey("uid-a", KEY_A, "https://api.heyditto.test")
      h.vault.saveKey("uid-b", KEY_B, "https://api.heyditto.test")

      await h.identity.dispatch("account.set-active", ["uid-a"])
      await h.identity.dispatch("devices.start", [])

      // If switching to uid-b fails in onAccountActivated after stopping uid-a's services,
      // identity stays signed out instead of claiming uid-a is still active.
      rejectActivation = true
      await expect(
        h.identity.dispatch("account.set-active", ["uid-b"])
      ).rejects.toThrow(/activation hook failed/)
      expect(await h.identity.dispatch("account.status", [])).toMatchObject({
        account: "none",
      })
      expect(h.devices[0].stopped).toBe(1)

      // Retry activation succeeds once hook recovers.
      rejectActivation = false
      await h.identity.dispatch("account.set-active", ["uid-a"])
      expect(await h.identity.dispatch("account.status", [])).toMatchObject({
        account: "signed-in",
        linked: true,
      })

      // Even if onAccountSignedOut rejects, signOut still clears active account and vault key.
      const afterSignOut = await h.identity.dispatch("account.sign-out", [
        "uid-a",
      ])
      expect(afterSignOut).toMatchObject({ account: "none", linked: false })
      expect(h.vault.readKey("uid-a")).toBeNull()
    } finally {
      dir.remove()
    }
  })
})
