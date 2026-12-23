import { createHash, createPublicKey, verify } from "node:crypto"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  userData: "/nonexistent",
}))

vi.mock("electron", () => ({
  app: { getPath: () => electron.userData },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
      electron.handlers.set(channel, fn),
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: () => {
      throw new Error("not in tests")
    },
    decryptString: () => {
      throw new Error("not in tests")
    },
  },
}))

const {
  base58Encode,
  blake2b512,
  ed25519PublicKey,
  ed25519Sign,
  isFreshInstall,
  isSignInChallenge,
  LOCAL_WALLET_CHANNEL,
  LocalWallet,
  LocalWalletError,
  registerLocalWallet,
  ss58Encode,
} = await import("./localWallet")

// backend pkg/services/walletsig/walletsig_test.go
const ALICE_SR25519_PUB =
  "d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d"
const ALICE_SR25519_ADDRESS = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const ALICE_ED25519_PUB =
  "88dc3417d5058ec4b4503e0c12ea1a0a89be200fe98922423d4334014fa6b0ee"
const ALICE_ED25519_ADDRESS = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
const BACKEND_VECTOR_MESSAGE =
  "Sign in to Ditto (heyditto.ai) as 5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY | purpose: sign-in | chain: bittensor:2f0555cc76fc2840 | nonce: AAAAAAAAAAAAAAAAAAAAAA | expires: 2026-11-13T18:05:00Z | no transaction, no fee"
const ALICE_ED25519_RAW_SIGNATURE =
  "322d0c7fac36c1295c718c5b39488b41acd91cbc5df355d38a4b3cb200452e45a5e9d1aaf8a6b1b5f4979ca7e13f4f609173e9190e60265fb0d5d77389bfb90f"

const hex = (value: string) => new Uint8Array(Buffer.from(value, "hex"))
const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")

// SubjectPublicKeyInfo for a raw Ed25519 key (RFC 8410), to verify with Node.
const spki = (publicKey: Uint8Array) =>
  createPublicKey({
    key: Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(publicKey),
    ]),
    format: "der",
    type: "spki",
  })

const challengeFor = (address: string, purpose = "sign-in") =>
  `Sign in to Ditto (heyditto.ai) as ${address} | purpose: ${purpose} | chain: bittensor:2f0555cc76fc2840 | nonce: AAAAAAAAAAAAAAAAAAAAAA | expires: 2026-11-13T18:05:00Z | no transaction, no fee`

/** A keychain stand-in: reversible, and never the plaintext on disk. */
function fakeCipher(
  options: { available?: boolean; backend?: string | null } = {}
) {
  const flip = (buffer: Buffer) => Buffer.from(buffer.map((b) => b ^ 0x5a))
  const backend =
    options.backend === undefined ? "gnome_libsecret" : options.backend
  return {
    available: options.available ?? true,
    isEncryptionAvailable() {
      return this.available
    },
    encryptString: vi.fn((plain: string) => flip(Buffer.from(plain, "utf8"))),
    decryptString: vi.fn((sealed: Buffer) => flip(sealed).toString("utf8")),
    getSelectedStorageBackend: backend ? () => backend : undefined,
  }
}

describe("BLAKE2b-512", () => {
  it("matches RFC 7693's abc vector", () => {
    expect(toHex(blake2b512(new TextEncoder().encode("abc")))).toBe(
      "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923"
    )
  })

  it.each([0, 1, 3, 40, 127, 128, 129, 255, 256, 300])(
    "matches OpenSSL's blake2b512 for %i bytes",
    (length) => {
      const input = new Uint8Array(length).map((_, i) => (i * 31 + 7) & 0xff)
      expect(toHex(blake2b512(input))).toBe(
        createHash("blake2b512").update(input).digest("hex")
      )
    }
  )
})

describe("SS58", () => {
  it("encodes the backend's Bittensor test keys", () => {
    expect(ss58Encode(hex(ALICE_ED25519_PUB))).toBe(ALICE_ED25519_ADDRESS)
    expect(ss58Encode(hex(ALICE_SR25519_PUB))).toBe(ALICE_SR25519_ADDRESS)
  })

  it("encodes Polkadot's own prefix too", () => {
    expect(ss58Encode(hex(ALICE_SR25519_PUB), 0)).toBe(
      "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5"
    )
  })

  it("keeps leading zero bytes as 1s", () => {
    expect(base58Encode(new Uint8Array([0, 0, 1]))).toBe("112")
  })

  it("refuses a key that is not 32 bytes", () => {
    expect(() => ss58Encode(new Uint8Array(31))).toThrow()
  })
})

describe("ed25519", () => {
  it("matches RFC 8032 test 1 from a raw seed", () => {
    const seed = hex(
      "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60"
    )
    expect(toHex(ed25519PublicKey(seed))).toBe(
      "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"
    )
    expect(toHex(ed25519Sign(seed, new Uint8Array()))).toBe(
      "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
    )
  })

  it("signs what the backend verifies: the challenge's raw UTF-8 bytes", () => {
    // The backend's fixed ed25519 vector is over the raw message, unwrapped.
    expect(
      verify(
        null,
        Buffer.from(BACKEND_VECTOR_MESSAGE, "utf8"),
        spki(hex(ALICE_ED25519_PUB)),
        Buffer.from(ALICE_ED25519_RAW_SIGNATURE, "hex")
      )
    ).toBe(true)
  })
})

describe("isSignInChallenge", () => {
  it("accepts the backend's sign-in message for its own address", () => {
    expect(
      isSignInChallenge(BACKEND_VECTOR_MESSAGE, ALICE_SR25519_ADDRESS)
    ).toBe(true)
  })

  it.each([
    ["another key's challenge", challengeFor(ALICE_SR25519_ADDRESS)],
    ["a link challenge", challengeFor(ALICE_ED25519_ADDRESS, "link")],
    [
      "a link message",
      `Link ${ALICE_ED25519_ADDRESS} to Ditto account uid 1 on heyditto.ai | purpose: link | chain: bittensor:2f0555cc76fc2840 | nonce: A | expires: 2026-11-13T18:05:00Z | no transaction, no fee`,
    ],
    [
      "no fee tail",
      challengeFor(ALICE_ED25519_ADDRESS).replace(", no fee", ""),
    ],
    ["a second line", `${challengeFor(ALICE_ED25519_ADDRESS)}\n0x0400ff`],
    [
      "a smuggled second purpose",
      challengeFor(ALICE_ED25519_ADDRESS).replace(
        " | chain:",
        " | purpose: transfer | chain:"
      ),
    ],
    ["a transfer payload", "0x0503008eaf04151687736326c9fea17e25fc5287"],
    ["an empty message", ""],
    ["too long", `${challengeFor(ALICE_ED25519_ADDRESS)}${" ".repeat(600)}`],
  ])("refuses %s", (_name, message) => {
    expect(isSignInChallenge(message, ALICE_ED25519_ADDRESS)).toBe(false)
  })

  it("refuses anything that is not a string", () => {
    expect(isSignInChallenge(new Uint8Array(4), ALICE_ED25519_ADDRESS)).toBe(
      false
    )
    expect(isSignInChallenge(undefined, ALICE_ED25519_ADDRESS)).toBe(false)
  })
})

describe("LocalWallet", () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ditto-local-wallet-"))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const walletDir = () => join(root, "bittensor")

  it("creates one key on first use, sealed and private", () => {
    const cipher = fakeCipher()
    const wallet = new LocalWallet(walletDir(), cipher, "darwin")
    expect(wallet.exists()).toBe(false)

    const address = wallet.address()
    expect(address).toMatch(/^5[1-9A-HJ-NP-Za-km-z]{47}$/)
    expect(wallet.exists()).toBe(true)
    // The same key on every later call and in every later launch.
    expect(wallet.address()).toBe(address)
    expect(new LocalWallet(walletDir(), cipher, "darwin").address()).toBe(
      address
    )
    expect(cipher.encryptString).toHaveBeenCalledTimes(1)

    // POSIX mode bits are not implemented on Windows.
    if (process.platform !== "win32") {
      expect(statSync(walletDir()).mode & 0o777).toBe(0o700)
      expect(statSync(wallet.file).mode & 0o777).toBe(0o600)
    }
    const stored = JSON.parse(readFileSync(wallet.file, "utf8"))
    const seedHex = Buffer.from(stored.sealed, "base64")
      .map((b) => b ^ 0x5a)
      .toString()
    expect(seedHex).toMatch(/^[0-9a-f]{64}$/)
    expect(readFileSync(wallet.file, "utf8")).not.toContain(seedHex)
    expect(stored).toMatchObject({
      v: 1,
      cryptoType: "ed25519",
      ss58Prefix: 42,
      address,
    })
    expect(ss58Encode(hex(stored.publicKey))).toBe(address)
  })

  it("signs a sign-in challenge for its own key that verifies over the raw bytes", () => {
    const wallet = new LocalWallet(walletDir(), fakeCipher(), "darwin")
    const address = wallet.address()
    const message = challengeFor(address)
    const signature = wallet.signChallenge(message)
    expect(signature).toMatch(/^0x[0-9a-f]{128}$/)

    const stored = JSON.parse(readFileSync(wallet.file, "utf8"))
    const publicKey = spki(hex(stored.publicKey))
    const bytes = Buffer.from(signature.slice(2), "hex")
    expect(verify(null, Buffer.from(message, "utf8"), publicKey, bytes)).toBe(
      true
    )
    // Not the <Bytes>-wrapped form: the backend accepts either, this signs raw.
    expect(
      verify(
        null,
        Buffer.from(`<Bytes>${message}</Bytes>`, "utf8"),
        publicKey,
        bytes
      )
    ).toBe(false)
  })

  it("refuses to sign anything else, and before a key exists", () => {
    const wallet = new LocalWallet(walletDir(), fakeCipher(), "darwin")
    expect(() =>
      wallet.signChallenge(challengeFor(wallet.address()))
    ).not.toThrow()
    const refused = (message: unknown) => {
      try {
        wallet.signChallenge(message)
      } catch (error) {
        return (error as InstanceType<typeof LocalWalletError>).code
      }
      return "signed"
    }
    expect(refused("0x0503008eaf04151687736326c9fea17e25fc5287")).toBe(
      "refused"
    )
    expect(refused(challengeFor(ALICE_ED25519_ADDRESS))).toBe("refused")
    expect(refused(42)).toBe("refused")

    const empty = new LocalWallet(join(root, "other"), fakeCipher(), "darwin")
    expect(() => empty.signChallenge(BACKEND_VECTOR_MESSAGE)).toThrow(
      expect.objectContaining({ code: "missing" })
    )
    expect(empty.exists()).toBe(false)
  })

  it("writes nothing when the keychain is unavailable", () => {
    const wallet = new LocalWallet(
      walletDir(),
      fakeCipher({ available: false }),
      "darwin"
    )
    expect(wallet.available()).toBe(false)
    expect(() => wallet.address()).toThrow(
      expect.objectContaining({ code: "unavailable" })
    )
    expect(wallet.exists()).toBe(false)
    expect(() => statSync(walletDir())).toThrow()
  })

  it("treats Linux without a keyring as unavailable", () => {
    const linux = new LocalWallet(
      walletDir(),
      fakeCipher({ backend: "basic_text" }),
      "linux"
    )
    expect(linux.available()).toBe(false)
    expect(() => linux.address()).toThrow(
      expect.objectContaining({ code: "unavailable" })
    )
    expect(
      new LocalWallet(
        walletDir(),
        fakeCipher({ backend: null }),
        "linux"
      ).available()
    ).toBe(false)
    expect(
      new LocalWallet(
        walletDir(),
        fakeCipher({ backend: "unknown" }),
        "linux"
      ).available()
    ).toBe(false)
    expect(
      new LocalWallet(
        walletDir(),
        fakeCipher({ backend: "gnome_libsecret" }),
        "linux"
      ).available()
    ).toBe(true)
  })

  it("never replaces a key it cannot read", () => {
    mkdirSync(walletDir(), { recursive: true })
    const wallet = new LocalWallet(walletDir(), fakeCipher(), "darwin")
    writeFileSync(wallet.file, "{not json")
    expect(() => wallet.address()).toThrow(
      expect.objectContaining({ code: "failed" })
    )
    expect(readFileSync(wallet.file, "utf8")).toBe("{not json")
  })

  it("refuses a key whose stored address does not match its seed", () => {
    const cipher = fakeCipher()
    const wallet = new LocalWallet(walletDir(), cipher, "darwin")
    const address = wallet.address()
    const stored = JSON.parse(readFileSync(wallet.file, "utf8"))
    writeFileSync(
      wallet.file,
      JSON.stringify({
        ...stored,
        address: ALICE_ED25519_ADDRESS,
        publicKey: ALICE_ED25519_PUB,
      })
    )
    expect(() =>
      wallet.signChallenge(challengeFor(ALICE_ED25519_ADDRESS))
    ).toThrow(expect.objectContaining({ code: "failed" }))
    expect(address).not.toBe(ALICE_ED25519_ADDRESS)
  })

  it("refuses a symlinked wallet directory", () => {
    const elsewhere = join(root, "elsewhere")
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, walletDir())
    const wallet = new LocalWallet(walletDir(), fakeCipher(), "darwin")
    expect(() => wallet.address()).toThrow(
      expect.objectContaining({ code: "failed" })
    )
  })
})

describe("isFreshInstall", () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ditto-user-data-"))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it("is fresh until a page has stored anything", () => {
    expect(isFreshInstall(root)).toBe(true)
    mkdirSync(join(root, "Local Storage"))
    expect(isFreshInstall(root)).toBe(false)
  })

  it("an earlier launch's window state also counts", () => {
    writeFileSync(join(root, "window-state.json"), "{}")
    expect(isFreshInstall(root)).toBe(false)
  })
})

describe("registerLocalWallet IPC", () => {
  let root: string
  const trusted = { trusted: true }
  const call = (event: unknown, ...args: unknown[]) =>
    electron.handlers.get(LOCAL_WALLET_CHANNEL)!(event, ...args) as {
      ok: boolean
      value?: unknown
      code?: string
    }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ditto-wallet-ipc-"))
    electron.userData = root
    electron.handlers.clear()
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function register(options: { available?: boolean; quitting?: boolean } = {}) {
    const logError = vi.fn()
    registerLocalWallet({
      trustedSender: (event) => event === (trusted as unknown),
      isQuitting: () => options.quitting === true,
      logError,
      cipher: fakeCipher({ available: options.available ?? true }),
      freshInstall: true,
    })
    return { logError }
  }

  it("answers only the desktop app's own page", () => {
    register()
    expect(call({ trusted: false }, "address")).toEqual({
      ok: false,
      code: "unauthorized",
    })
    expect(call({}, "status")).toEqual({ ok: false, code: "unauthorized" })
    expect(() => statSync(join(root, "bittensor"))).toThrow()
  })

  it("reports status without creating a key", () => {
    register()
    expect(call(trusted, "status")).toEqual({
      ok: true,
      value: { available: true, hasWallet: false, freshInstall: true },
    })
    expect(() => statSync(join(root, "bittensor"))).toThrow()
  })

  it("creates the key on address and signs only its own challenge", () => {
    const { logError } = register()
    const address = call(trusted, "address")
    expect(address.ok).toBe(true)
    expect(call(trusted, "status").value).toMatchObject({ hasWallet: true })
    const signed = call(
      trusted,
      "sign-challenge",
      challengeFor(address.value as string)
    )
    expect(signed).toMatchObject({ ok: true })
    expect(signed.value).toMatch(/^0x[0-9a-f]{128}$/)
    expect(call(trusted, "sign-challenge", "transfer everything")).toEqual({
      ok: false,
      code: "refused",
    })
    // There is no method that hands out the key.
    for (const method of ["export", "seed", "private-key", "sign"])
      expect(call(trusted, method)).toEqual({ ok: false, code: "unauthorized" })
    // A refusal is the renderer's mistake, not a desktop error.
    expect(logError).not.toHaveBeenCalled()
  })

  it("says unavailable, and writes nothing, without a keychain", () => {
    register({ available: false })
    expect(call(trusted, "status").value).toMatchObject({ available: false })
    expect(call(trusted, "address")).toEqual({ ok: false, code: "unavailable" })
    expect(call(trusted, "sign-challenge", BACKEND_VECTOR_MESSAGE)).toEqual({
      ok: false,
      code: "unavailable",
    })
    expect(() => statSync(join(root, "bittensor"))).toThrow()
  })

  it("refuses everything while quitting", () => {
    register({ quitting: true })
    expect(call(trusted, "status")).toEqual({ ok: false, code: "unauthorized" })
  })

  it("refuses a stored wallet whose address does not match its publicKey", () => {
    const dir = mkdtempSync(join(tmpdir(), "ditto-wallet-mismatch-"))
    try {
      const cipher = fakeCipher()
      const store = new LocalWallet(dir, cipher, "darwin")
      const created = store.address()
      expect(created).toBeTruthy()
      const file = join(dir, "local-wallet.json")
      const parsed = JSON.parse(readFileSync(file, "utf8"))
      parsed.address = ALICE_ED25519_ADDRESS
      writeFileSync(file, JSON.stringify(parsed))
      expect(() => store.address()).toThrow(LocalWalletError)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
