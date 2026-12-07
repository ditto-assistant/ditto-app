import {
  createPublicKey,
  verify as cryptoVerify,
  generateKeyPairSync,
} from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { AccountVault, type SecretCipher } from "./accountVault"
import {
  computeKeyFingerprint,
  DeviceKeyStore,
  isValidHostAuthChallenge,
  type SecureEnclaveHelper,
} from "./deviceKey"

const fakeCipher: SecretCipher = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(`enc:${text}`, "utf8"),
  decryptString: (buf) => {
    const str = buf.toString("utf8")
    if (!str.startsWith("enc:")) throw new Error("corrupt")
    return str.slice(4)
  },
}

const dirs: string[] = []
afterEach(() => {
  while (dirs.length) {
    rmSync(dirs.pop()!, { recursive: true, force: true })
  }
})

function makeVault(): AccountVault {
  const dir = mkdtempSync(join(tmpdir(), "ditto-device-key-test-"))
  dirs.push(dir)
  return new AccountVault(dir, fakeCipher)
}

const VALID_CHALLENGE =
  "ditto-host-auth-v1\nhost:11111111-2222-3333-4444-555555555555\nnonce:abcDEF0123456789_-xyz\npurpose:hostbridge\nts:1700000000"

describe("DeviceKeyStore", () => {
  it("validates Ditto host auth challenge format strictly", () => {
    expect(isValidHostAuthChallenge(VALID_CHALLENGE)).toBe(true)
    expect(
      isValidHostAuthChallenge(
        VALID_CHALLENGE.replace("purpose:hostbridge", "purpose:desktop_egress")
      )
    ).toBe(true)
    expect(
      isValidHostAuthChallenge(
        VALID_CHALLENGE.replace(
          "purpose:hostbridge",
          "purpose:desktop_computer"
        )
      )
    ).toBe(true)
    expect(isValidHostAuthChallenge("arbitrary text to sign")).toBe(false)
    expect(
      isValidHostAuthChallenge(
        VALID_CHALLENGE.replace("purpose:hostbridge", "purpose:other")
      )
    ).toBe(false)
    expect(isValidHostAuthChallenge(`${VALID_CHALLENGE}\nextra:1`)).toBe(false)
  })

  it("generates an Ed25519 keypair in AccountVault, signs valid challenges, and wipes cleanly", () => {
    const vault = makeVault()
    const store = new DeviceKeyStore(vault, null)

    expect(store.getKeyInfo("user-1")).toBeNull()

    const info = store.ensureKey("user-1")
    expect(info.keyAlg).toBe("ed25519")
    expect(info.storage).toBe("keychain")
    expect(Buffer.from(info.publicKey, "base64").length).toBe(32)
    expect(info.fingerprint).toBe(
      computeKeyFingerprint("ed25519", info.publicKey)
    )
    expect(info.fingerprint.startsWith("sha256:")).toBe(true)

    // Subsequent ensureKey returns the exact same keypair.
    expect(store.ensureKey("user-1")).toEqual(info)

    // Signs valid challenge and verifies with standard Ed25519 SPKI key.
    const sigB64 = store.signChallenge("user-1", VALID_CHALLENGE)
    const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex")
    const pubKey = createPublicKey({
      key: Buffer.concat([spkiPrefix, Buffer.from(info.publicKey, "base64")]),
      format: "der",
      type: "spki",
    })
    expect(
      cryptoVerify(
        null,
        Buffer.from(VALID_CHALLENGE, "utf8"),
        pubKey,
        Buffer.from(sigB64, "base64")
      )
    ).toBe(true)

    // Refuses non-challenge strings.
    expect(() => store.signChallenge("user-1", "sign my wallet tx")).toThrow(
      /unrecognized host challenge/i
    )

    // Accounts are isolated.
    expect(store.getKeyInfo("user-2")).toBeNull()

    // Wiping removes the key so signing fails and a future ensureKey mints a new key.
    store.wipeKey("user-1")
    expect(store.getKeyInfo("user-1")).toBeNull()
    expect(() => store.signChallenge("user-1", VALID_CHALLENGE)).toThrow()
    const fresh = store.ensureKey("user-1")
    expect(fresh.publicKey).not.toBe(info.publicKey)
  })

  it("prefers Secure Enclave P-256 helper when available and falls back when helper declines", async () => {
    const vault = makeVault()
    const { publicKey: ecPub } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    })
    const spki = ecPub.export({ format: "der", type: "spki" })
    const fakePub = spki.subarray(spki.length - 65)
    const removed: string[] = []
    const seHelper: SecureEnclaveHelper = {
      ensure: () => ({ keyAlg: "p256", publicKey: fakePub.toString("base64") }),
      ensureAsync: async () => ({
        keyAlg: "p256",
        publicKey: fakePub.toString("base64"),
      }),
      sign: (_tag, challenge) =>
        Buffer.from(`se-sig:${challenge.slice(0, 10)}`).toString("base64"),
      remove: (tag) => {
        removed.push(tag)
      },
      removeAsync: async (tag) => {
        removed.push(tag)
      },
    }

    const store = new DeviceKeyStore(vault, seHelper)
    const info = await store.ensureKeyAsync("user-se")
    expect(info.keyAlg).toBe("p256")
    expect(info.storage).toBe("secure_enclave")
    expect(store.signChallenge("user-se", VALID_CHALLENGE)).toBeTruthy()
    await store.wipeKeyAsync("user-se")
    expect(removed.length).toBe(1)
    expect(store.getKeyInfo("user-se")).toBeNull()

    // Failing SE helper falls back transparently to Ed25519 in Keychain.
    const failingHelper: SecureEnclaveHelper = {
      ensure: () => null,
      sign: () => null,
      remove: () => {},
    }
    const fallbackStore = new DeviceKeyStore(vault, failingHelper)
    const fallbackInfo = fallbackStore.ensureKey("user-fb")
    expect(fallbackInfo.keyAlg).toBe("ed25519")
    expect(fallbackInfo.storage).toBe("keychain")

    // Transient SE helper error preserves the stored SE record instead of overwriting it.
    const original = store.ensureKey("user-migrated")
    const transientErrorStore = new DeviceKeyStore(vault, failingHelper)
    expect(() => transientErrorStore.ensureKey("user-migrated")).toThrow(
      /could not verify/i
    )
    expect(transientErrorStore.getKeyInfo("user-migrated")?.publicKey).toBe(
      original.publicKey
    )

    // Restored SE record on a machine without SE helper reconciles cleanly to Keychain Ed25519.
    const noSeStore = new DeviceKeyStore(vault, null)
    const reconciled = noSeStore.ensureKey("user-migrated")
    expect(reconciled.storage).toBe("keychain")
    expect(reconciled.keyAlg).toBe("ed25519")
    expect(
      noSeStore.signChallenge("user-migrated", VALID_CHALLENGE)
    ).toBeTruthy()

    // Malformed keychain record (missing privateKeyDer) is rejected rather than returned.
    vault.writeSecret(
      "user-corrupt",
      "device-key-v1",
      JSON.stringify({
        v: 1,
        storage: "keychain",
        keyAlg: "ed25519",
        publicKey: Buffer.alloc(32, 3).toString("base64"),
      })
    )
    expect(noSeStore.getKeyInfo("user-corrupt")).toBeNull()
    const repaired = noSeStore.ensureKey("user-corrupt")
    expect(repaired.keyAlg).toBe("ed25519")
    expect(
      noSeStore.signChallenge("user-corrupt", VALID_CHALLENGE)
    ).toBeTruthy()
  })

  it("serializes wipeKeyAsync vault read/clear after an in-flight ensureKeyAsync", async () => {
    const vault = makeVault()
    const { publicKey: ecPub } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    })
    const spki = ecPub.export({ format: "der", type: "spki" })
    const fakePub = spki.subarray(spki.length - 65).toString("base64")
    const events: string[] = []
    let releaseEnsure!: () => void
    const ensureGate = new Promise<void>((resolve) => {
      releaseEnsure = resolve
    })
    const seHelper: SecureEnclaveHelper = {
      ensure: () => ({ keyAlg: "p256", publicKey: fakePub }),
      ensureAsync: async () => {
        events.push("ensure:start")
        await ensureGate
        events.push("ensure:end")
        return { keyAlg: "p256", publicKey: fakePub }
      },
      sign: () => null,
      remove: () => {
        events.push("remove")
      },
      removeAsync: async () => {
        events.push("remove:async")
      },
    }

    const store = new DeviceKeyStore(vault, seHelper)
    const ensurePromise = store.ensureKeyAsync("user-race")
    // Queue wipe while ensureKeyAsync is still awaiting the SE helper.
    const wipePromise = store.wipeKeyAsync("user-race")
    releaseEnsure()

    await ensurePromise
    await wipePromise

    // Because readRecord + writeSecret(null) run inside serialize(), wipe saw
    // the newly persisted SE record, cleared the vault, and removed the SE key.
    expect(events).toEqual(["ensure:start", "ensure:end", "remove:async"])
    expect(store.getKeyInfo("user-race")).toBeNull()
  })
})
