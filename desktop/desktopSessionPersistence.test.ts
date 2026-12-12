import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  DESKTOP_SESSION_PERSISTENCE_FILE,
  DesktopSessionPersistence,
  hashDesktopAccountUid,
} from "./desktopSessionPersistence"
import { GoogleMessagesVault } from "./googleMessagesVault"
import { AccountVault } from "./identity/accountVault"
import { DesktopIdentity } from "./identity/identityService"
import type { SecretCipher } from "./localWallet"

function createMockCipher(overrides: Partial<SecretCipher> = {}): SecretCipher {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (plaintext: string) =>
      Buffer.from(`SEALED:${Buffer.from(plaintext, "utf8").toString("hex")}`),
    decryptString: (ciphertext: Buffer) => {
      const text = ciphertext.toString("utf8")
      if (!text.startsWith("SEALED:")) {
        throw new Error("invalid ciphertext")
      }
      return Buffer.from(text.slice("SEALED:".length), "hex").toString("utf8")
    },
    ...overrides,
  }
}

const tempDirs: string[] = []
function makeDir(prefix = "ditto-session-persist-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function createIdentityForAppVersion(options: {
  userDataDir: string
  version: string
  cipher: SecretCipher
  persistence: DesktopSessionPersistence
  onVaultCleared?: () => void
}) {
  const localChannelsDir = join(options.userDataDir, "local-channels")
  const gmVault = new GoogleMessagesVault(
    localChannelsDir,
    options.cipher,
    "darwin"
  )
  const accountVault = new AccountVault(
    join(options.userDataDir, "desktop-identity"),
    options.cipher
  )
  let accountSwitchCount = 0

  const identity = new DesktopIdentity({
    vault: accountVault,
    apiBase: "https://api.heyditto.test",
    version: options.version,
    emit: () => {},
    createDevices: () => ({
      hostId: null,
      status: () => ({ enabled: false, online: false }),
      start: () => ({ enabled: true, online: true }),
      stop: () => ({ enabled: false, online: false }),
      list: async () => [],
      pairCode: async () => ({}),
      claim: async () => ({}),
      unpair: async () => ({}),
      request: async () => ({}),
    }),
    createRemote: () => ({
      status: () => ({ running: false }),
      start: () => ({ running: true }),
      stop: () => ({ running: false }),
    }),
    runCli: async () => "",
    cliAvailable: () => false,
    maintenance: { status: () => ({}), update: () => ({}) },
    binaryFor: () => null,
    selectedWorkspace: () => null,
    homeDir: options.userDataDir,
    openExternal: async () => true,
    tailscale: {
      status: async () => ({
        magicDnsName: null,
        tailnetIpv4Addresses: [],
        httpsServeEnabled: null,
      }),
      serve: async () => {},
      serveOff: async () => {},
    },
    ws: {} as never,
    shouldSkipInitialAccountSwitch: (incomingUid) =>
      options.persistence.shouldPreserveOnInitialActivation(incomingUid),
    onAccountActivated: (uid) => {
      if (!options.persistence.isEnabled() || !uid) return
      options.persistence.recordActiveAccount(uid, options.version)
      gmVault.migrate({
        ownerAccountHash: hashDesktopAccountUid(uid),
        appVersion: options.version,
      })
    },
    onAccountSignedOut: () => {
      options.persistence.clearActiveAccount()
    },
    setSessionPersistenceEnabled: (enabled, activeUid) => {
      const next = options.persistence.setEnabled(
        enabled,
        activeUid,
        options.version
      )
      if (next.enabled && activeUid) {
        gmVault.migrate({
          ownerAccountHash: hashDesktopAccountUid(activeUid),
          appVersion: options.version,
        })
      }
      return { enabled: next.enabled }
    },
    onAccountSwitch: () => {
      accountSwitchCount += 1
      gmVault.clear()
      options.onVaultCleared?.()
    },
  })

  return {
    identity,
    gmVault,
    getAccountSwitchCount: () => accountSwitchCount,
  }
}

describe("DesktopSessionPersistence", () => {
  it("defaults OFF (fail-closed) when state file is missing, corrupt, or symlinked, and never writes raw UIDs", () => {
    const dir = makeDir()
    const persistence = new DesktopSessionPersistence(dir)

    expect(persistence.isEnabled()).toBe(false)
    expect(persistence.shouldPreserveOnInitialActivation("uid-alpha")).toBe(
      false
    )

    // Write corrupt JSON -> fails closed.
    writeFileSync(join(dir, DESKTOP_SESSION_PERSISTENCE_FILE), "{not json")
    expect(persistence.isEnabled()).toBe(false)
    expect(persistence.shouldPreserveOnInitialActivation("uid-alpha")).toBe(
      false
    )

    // Valid enable stores only one-way hash, never raw UID.
    rmSync(join(dir, DESKTOP_SESSION_PERSISTENCE_FILE))
    const next = persistence.setEnabled(true, "uid-alpha-secret-id", "3.297.0")
    expect(next.enabled).toBe(true)
    expect(next.lastActiveAccountHash).toBe(
      hashDesktopAccountUid("uid-alpha-secret-id")
    )
    const raw = readFileSync(
      join(dir, DESKTOP_SESSION_PERSISTENCE_FILE),
      "utf8"
    )
    expect(raw).not.toContain("uid-alpha-secret-id")
    if (process.platform !== "win32") {
      expect(
        statSync(join(dir, DESKTOP_SESSION_PERSISTENCE_FILE)).mode & 0o777
      ).toBe(0o600)
    }

    // Symlink target is refused on read and write.
    const symlinkDir = makeDir()
    const target = join(symlinkDir, "outside.json")
    writeFileSync(target, "{}")
    symlinkSync(target, join(symlinkDir, DESKTOP_SESSION_PERSISTENCE_FILE))
    const symlinkPersistence = new DesktopSessionPersistence(symlinkDir)
    expect(symlinkPersistence.isEnabled()).toBe(false)
    expect(() =>
      symlinkPersistence.setEnabled(true, "uid-alpha", "3.297.0")
    ).toThrow(/refusing symlink/i)
  })

  it("preserves legacy behavior (clears on cold start) when feature flag is OFF", async () => {
    const userDataDir = makeDir()
    const cipher = createMockCipher()
    const persistenceV1 = new DesktopSessionPersistence(userDataDir)

    const v1 = createIdentityForAppVersion({
      userDataDir,
      version: "3.297.0",
      cipher,
      persistence: persistenceV1,
    })
    await v1.identity.dispatch("account.set-active", ["uid-a"])
    v1.gmVault.save({
      accountId: "gm-pixel-1",
      displayName: "Pixel 9",
      session: "sealed-session-v1",
    })
    expect(v1.gmVault.read()?.session).toBe("sealed-session-v1")

    // Simulate desktop update to 3.298.0 with flag still OFF (default).
    const persistenceV2 = new DesktopSessionPersistence(userDataDir)
    const v2 = createIdentityForAppVersion({
      userDataDir,
      version: "3.298.0",
      cipher,
      persistence: persistenceV2,
    })
    await v2.identity.dispatch("account.set-active", ["uid-a"])
    expect(v2.getAccountSwitchCount()).toBe(1)
    expect(v2.gmVault.read()).toBeNull()
  })

  it("preserves Google Messages and other local chat sessions across a simulated version upgrade when flag is ON, while still isolating different accounts and explicit sign-out", async () => {
    const userDataDir = makeDir()
    const cipher = createMockCipher()
    const localChannelsDir = join(userDataDir, "local-channels")

    // Pre-existing sibling local chat files (Discord encrypted vault) alongside Google Messages v1 vault.
    const persistenceV1 = new DesktopSessionPersistence(userDataDir)
    const v1 = createIdentityForAppVersion({
      userDataDir,
      version: "3.297.0",
      cipher,
      persistence: persistenceV1,
    })
    await v1.identity.dispatch("account.set-active", ["uid-a"])
    v1.gmVault.save({
      accountId: "gm-pixel-1",
      displayName: "Pixel 9",
      session: "gm-bridge-session-secret",
    })
    writeFileSync(
      join(localChannelsDir, "discord-sessions.enc"),
      "encrypted-discord-blob",
      { mode: 0o600 }
    )

    // Enable the feature flag during v1 session -> immediately records owner hash & migrates v1 -> v2.
    await v1.identity.dispatch("session-persistence.set-enabled", [true])
    const inspectedAfterEnable = v1.gmVault.inspect({
      expectedOwnerAccountHash: hashDesktopAccountUid("uid-a"),
    })
    expect(inspectedAfterEnable.state).toBe("valid")
    if (inspectedAfterEnable.state === "valid") {
      expect(inspectedAfterEnable.version).toBe(2)
      expect(inspectedAfterEnable.ownerAccountHash).toBe(
        hashDesktopAccountUid("uid-a")
      )
    }

    // Simulate desktop update: 3.297.0 -> 3.298.0 (brand new process / DesktopIdentity instance).
    const persistenceV2 = new DesktopSessionPersistence(userDataDir)
    const v2 = createIdentityForAppVersion({
      userDataDir,
      version: "3.298.0",
      cipher,
      persistence: persistenceV2,
    })
    await v2.identity.dispatch("account.set-active", ["uid-a"])

    // Same account on update MUST NOT run onAccountSwitch wipe!
    expect(v2.getAccountSwitchCount()).toBe(0)
    expect(v2.gmVault.read()).toEqual({
      accountId: "gm-pixel-1",
      displayName: "Pixel 9",
      session: "gm-bridge-session-secret",
    })
    expect(
      readFileSync(join(localChannelsDir, "discord-sessions.enc"), "utf8")
    ).toBe("encrypted-discord-blob")
    expect(persistenceV2.lastAppVersion()).toBe("3.298.0")

    // Simulate a second update (3.298.0 -> 3.299.0) where a DIFFERENT Ditto account signs in.
    const persistenceV3 = new DesktopSessionPersistence(userDataDir)
    const v3 = createIdentityForAppVersion({
      userDataDir,
      version: "3.299.0",
      cipher,
      persistence: persistenceV3,
    })
    await v3.identity.dispatch("account.set-active", ["uid-b"])

    // Cross-account cold start MUST wipe Google Messages vault!
    expect(v3.getAccountSwitchCount()).toBe(1)
    expect(v3.gmVault.read()).toBeNull()

    // Save a session for uid-b, then explicitly sign out uid-b -> MUST wipe vault and clear active owner.
    v3.gmVault.save(
      {
        accountId: "gm-pixel-b",
        displayName: "Pixel B",
        session: "gm-session-b",
      },
      {
        ownerAccountHash: hashDesktopAccountUid("uid-b"),
        appVersion: "3.299.0",
      }
    )
    await v3.identity.dispatch("account.sign-out", ["uid-b"])
    expect(v3.getAccountSwitchCount()).toBe(2)
    expect(v3.gmVault.read()).toBeNull()
    expect(persistenceV3.lastActiveAccountHash()).toBeNull()
    expect(
      lstatSync(join(userDataDir, DESKTOP_SESSION_PERSISTENCE_FILE)).isFile()
    ).toBe(true)
  })
})
