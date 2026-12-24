import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  handleMachineConnectorGrantsCall,
  MACHINE_CONNECTOR_GRANTS_FILE,
  MachineConnectorGrants,
} from "./machineConnectorGrants"

const ACCOUNT_A = "account-a"
const ACCOUNT_B = "account-b"

describe("MachineConnectorGrants", () => {
  const dirs: string[] = []
  const dir = () => {
    const path = mkdtempSync(join(tmpdir(), "ditto-machine-grants-"))
    dirs.push(path)
    return path
  }
  afterEach(() => {
    for (const path of dirs.splice(0))
      rmSync(path, { recursive: true, force: true })
  })

  it("is off with no grants until the renderer reports the flag", () => {
    const store = new MachineConnectorGrants(dir())
    expect(store.isEnabled()).toBe(false)
    expect(store.grantedServices(ACCOUNT_A)).toEqual([])
    expect(store.setEnabled(true)).toEqual({ enabled: true })
    expect(store.isEnabled()).toBe(true)
  })

  it("limits a connector to the accounts it was granted to", () => {
    const store = new MachineConnectorGrants(dir())
    expect(store.grant("discord", ACCOUNT_A)).toBe(true)
    expect(store.isGranted("discord", ACCOUNT_A)).toBe(true)
    expect(store.isGranted("discord", ACCOUNT_B)).toBe(false)
    expect(store.isGranted("googlemessages", ACCOUNT_A)).toBe(false)
    expect(store.isGranted("linkedin", ACCOUNT_A)).toBe(false)
    expect(store.grant("linkedin", ACCOUNT_A)).toBe(true)
    expect(store.isGranted("linkedin", ACCOUNT_A)).toBe(true)
    expect(store.isGranted("linkedin", ACCOUNT_B)).toBe(false)
    // One connector, several accounts.
    expect(store.grant("discord", ACCOUNT_B)).toBe(true)
    expect(store.isGranted("discord", ACCOUNT_B)).toBe(true)
    // Unknown services and malformed ids are never granted.
    expect(store.grant("imessage", ACCOUNT_A)).toBe(false)
    expect(store.grant("discord", "bad id/with:path")).toBe(false)
  })

  it("applies a revoke to the very next check", () => {
    const store = new MachineConnectorGrants(dir())
    store.grant("googlemessages", ACCOUNT_A)
    store.grant("googlemessages", ACCOUNT_B)
    expect(store.revoke("googlemessages", ACCOUNT_A)).toBe(true)
    expect(store.isGranted("googlemessages", ACCOUNT_A)).toBe(false)
    expect(store.isGranted("googlemessages", ACCOUNT_B)).toBe(true)
    expect(store.revokeAccount(ACCOUNT_B)).toEqual(["googlemessages"])
    expect(store.isGranted("googlemessages", ACCOUNT_B)).toBe(false)
  })

  it("enforces a revoke in memory even when persisting it fails", () => {
    const path = dir()
    const log = vi.fn()
    const store = new MachineConnectorGrants(path, undefined, log)
    store.grant("discord", ACCOUNT_A)
    // Replace the state file with a symlink: every later write refuses.
    const file = join(path, MACHINE_CONNECTOR_GRANTS_FILE)
    unlinkSync(file)
    writeFileSync(join(path, "elsewhere.json"), "{}")
    symlinkSync(join(path, "elsewhere.json"), file)
    expect(store.revoke("discord", ACCOUNT_A)).toBe(true)
    expect(store.isGranted("discord", ACCOUNT_A)).toBe(false)
    expect(log).toHaveBeenCalled()
    // A grant must persist, so it fails loudly and is not left in effect.
    expect(() => store.grant("discord", ACCOUNT_B)).toThrow(/symlink/)
    expect(store.isGranted("discord", ACCOUNT_B)).toBe(false)
    expect(() => store.setEnabled(true)).toThrow(/symlink/)
    expect(store.isEnabled()).toBe(false)
  })

  it("reports an unsaved revoke once, and not after a later save succeeds", () => {
    const path = dir()
    const store = new MachineConnectorGrants(path)
    store.grant("discord", ACCOUNT_A)
    store.grant("discord", ACCOUNT_B)
    const file = join(path, MACHINE_CONNECTOR_GRANTS_FILE)
    unlinkSync(file)
    writeFileSync(join(path, "elsewhere.json"), "{}")
    symlinkSync(join(path, "elsewhere.json"), file)
    store.revoke("discord", ACCOUNT_A)
    // The disk recovers; the next write saves the whole state.
    unlinkSync(file)
    store.revoke("discord", ACCOUNT_B)
    expect(store.takeUnsavedRevoke()).toBe(false)
    const relaunched = new MachineConnectorGrants(path)
    expect(relaunched.isGranted("discord", ACCOUNT_A)).toBe(false)
    expect(relaunched.isGranted("discord", ACCOUNT_B)).toBe(false)
  })

  it("a no-op revoke does not write or report a failure", () => {
    const path = dir()
    const store = new MachineConnectorGrants(path)
    expect(store.revoke("discord", ACCOUNT_A)).toBe(false)
    expect(() =>
      readFileSync(join(path, MACHINE_CONNECTOR_GRANTS_FILE))
    ).toThrow()
    expect(store.takeUnsavedRevoke()).toBe(false)
  })

  it("a no-op revoke does not block first-use claiming", () => {
    const store = new MachineConnectorGrants(dir())
    expect(store.revoke("telegram", ACCOUNT_A)).toBe(false)
    expect(store.isClaimed("telegram")).toBe(false)
    expect(store.claim("telegram", ACCOUNT_A)).toBe(true)
  })

  it("claims a pre-existing session once, and never after a revoke", () => {
    const store = new MachineConnectorGrants(dir())
    expect(store.isClaimed("discord")).toBe(false)
    expect(store.claim("discord", ACCOUNT_A)).toBe(true)
    expect(store.claim("discord", ACCOUNT_B)).toBe(false)
    store.revoke("discord", ACCOUNT_A)
    expect(store.claim("discord", ACCOUNT_A)).toBe(false)
    expect(store.claim("discord", ACCOUNT_B)).toBe(false)
  })

  it("survives a restart or update and stores no raw account id", () => {
    const path = dir()
    const first = new MachineConnectorGrants(path)
    first.setEnabled(true)
    first.grant("discord", ACCOUNT_A)
    first.grant("googlemessages", ACCOUNT_B)
    const file = join(path, MACHINE_CONNECTOR_GRANTS_FILE)
    const raw = readFileSync(file, "utf8")
    expect(raw).not.toContain(ACCOUNT_A)
    expect(raw).not.toContain(ACCOUNT_B)
    if (process.platform !== "win32")
      expect(statSync(file).mode & 0o777).toBe(0o600)

    const relaunched = new MachineConnectorGrants(path)
    expect(relaunched.isEnabled()).toBe(true)
    expect(relaunched.grantedServices(ACCOUNT_A)).toEqual(["discord"])
    expect(relaunched.grantedServices(ACCOUNT_B)).toEqual(["googlemessages"])
  })

  it("treats a corrupt or symlinked state file as off with no grants", () => {
    const path = dir()
    writeFileSync(join(path, MACHINE_CONNECTOR_GRANTS_FILE), "{not json")
    expect(new MachineConnectorGrants(path).isEnabled()).toBe(false)

    const other = dir()
    const target = join(other, "target.json")
    writeFileSync(
      target,
      JSON.stringify({ v: 1, enabled: true, grants: {}, claimed: {} })
    )
    symlinkSync(target, join(other, MACHINE_CONNECTOR_GRANTS_FILE))
    expect(new MachineConnectorGrants(other).isEnabled()).toBe(false)
  })
})

describe("handleMachineConnectorGrantsCall", () => {
  it("grants, lists, and revokes with an access-change notification each time", () => {
    const path = mkdtempSync(join(tmpdir(), "ditto-machine-grants-ipc-"))
    try {
      const store = new MachineConnectorGrants(path)
      const changes: (string | null)[] = []
      const onChange = (uid: string | null) => changes.push(uid)

      expect(
        handleMachineConnectorGrantsCall(store, "set-enabled", [true], onChange)
      ).toEqual({ enabled: true })
      handleMachineConnectorGrantsCall(
        store,
        "grant",
        ["discord", ACCOUNT_A],
        onChange
      )
      expect(
        handleMachineConnectorGrantsCall(
          store,
          "list",
          [[ACCOUNT_A, ACCOUNT_B]],
          onChange
        )
      ).toEqual({
        enabled: true,
        grants: { [ACCOUNT_A]: ["discord"], [ACCOUNT_B]: [] },
      })
      expect(
        handleMachineConnectorGrantsCall(
          store,
          "revoke",
          ["discord", ACCOUNT_A],
          onChange
        )
      ).toEqual({ service: "discord", granted: false })
      expect(store.isGranted("discord", ACCOUNT_A)).toBe(false)
      expect(changes).toEqual([null, ACCOUNT_A, ACCOUNT_A])

      // A no-op revoke changes nothing and notifies nobody.
      handleMachineConnectorGrantsCall(
        store,
        "revoke",
        ["telegram", ACCOUNT_B],
        onChange
      )
      expect(changes).toEqual([null, ACCOUNT_A, ACCOUNT_A])

      // A revoke that cannot be saved still applies now but is reported.
      handleMachineConnectorGrantsCall(
        store,
        "grant",
        ["telegram", ACCOUNT_B],
        onChange
      )
      const file = join(path, MACHINE_CONNECTOR_GRANTS_FILE)
      unlinkSync(file)
      writeFileSync(join(path, "elsewhere.json"), "{}")
      symlinkSync(join(path, "elsewhere.json"), file)
      expect(() =>
        handleMachineConnectorGrantsCall(
          store,
          "revoke",
          ["telegram", ACCOUNT_B],
          onChange
        )
      ).toThrow(/couldn't save/)
      expect(store.isGranted("telegram", ACCOUNT_B)).toBe(false)
      // A retry while the disk still refuses keeps reporting it.
      expect(() =>
        handleMachineConnectorGrantsCall(
          store,
          "revoke",
          ["telegram", ACCOUNT_B],
          onChange
        )
      ).toThrow(/couldn't save/)
      // Once the disk recovers, the retry saves and succeeds.
      unlinkSync(file)
      expect(
        handleMachineConnectorGrantsCall(
          store,
          "revoke",
          ["telegram", ACCOUNT_B],
          onChange
        )
      ).toEqual({ service: "telegram", granted: false })
      expect(
        new MachineConnectorGrants(path).isGranted("telegram", ACCOUNT_B)
      ).toBe(false)

      expect(() =>
        handleMachineConnectorGrantsCall(
          store,
          "grant",
          ["slack", ACCOUNT_A],
          onChange
        )
      ).toThrow(/chat app/)
      expect(() =>
        handleMachineConnectorGrantsCall(
          store,
          "set-enabled",
          ["yes"],
          onChange
        )
      ).toThrow(/boolean/)
      expect(() =>
        handleMachineConnectorGrantsCall(store, "exec", [], onChange)
      ).toThrow(/Unsupported/)
    } finally {
      rmSync(path, { recursive: true, force: true })
    }
  })
})
