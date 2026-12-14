import { createPublicKey, verify } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DEV_PHRASE } from "@polkadot/keyring"
import {
  cryptoWaitReady,
  ed25519PairFromSeed,
  keyExtractPath,
  keyFromPath,
  mnemonicToMiniSecret,
  sr25519PairFromSeed,
  sr25519Verify,
} from "@polkadot/util-crypto"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  userData: "/nonexistent",
}))

vi.mock("electron", () => ({
  app: { getPath: () => electron.userData },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
  dialog: {
    showOpenDialog: () => {
      throw new Error("not in tests")
    },
    showMessageBox: () => {
      throw new Error("not in tests")
    },
  },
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
  btcliNames,
  GAMMA_WALLET_CHANNEL,
  GammaClient,
  GammaPaymentKey,
  GammaWalletError,
  isAllowedGammaRequest,
  isTrustedDittoUrl,
  loadSr25519,
  parseBtcliHotkey,
  resetSr25519Loader,
  parseGammaBalance,
  parseGammaServices,
  registerGammaWallet,
} = await import("./gammaWallet")
const { btauthPayload } = await import("./btauth")
const { LOCAL_WALLET_FILE, ss58Encode } = await import("./localWallet")

// Public development keys only (//Alice, //Bob, the dev phrase).
const PUBLISHER = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
const API = "https://api.heyditto.ai"
const ROUTER = "https://router.heyditto.ai"
const SERVICES_URL = `${API}/api/v5/chain-gamma/public/services.json`
const OPENAPI_URL = `${ROUTER}/v1/gamma/openapi.json`
const PRICING_URL = `${ROUTER}/v1/gamma/pricing.json`
const BALANCE_URL = `${API}/api/v5/chain-gamma/public/balance`

const servicesDoc = (overrides: Record<string, unknown> = {}) => ({
  name: "Ditto",
  description: "Ditto Router",
  publishers: [{ netuid: 118, hotkey: PUBLISHER }],
  services: [{ type: "openapi", endpoint: OPENAPI_URL }],
  payments: [{ type: "gamma", signature: "btauth/1", balance: BALANCE_URL }],
  pricing: PRICING_URL,
  ...overrides,
})
const openapiDoc = (server = ROUTER) => ({
  openapi: "3.1.0",
  servers: [{ url: server }],
  paths: {
    "/v1/chat/completions": { post: {} },
    "/v1/messages": { post: {} },
    "/v1/models": { get: {} },
  },
})
const pricingDoc = { default_model: "ditto-auto", models: [] }

function fakeCipher(available = true) {
  const flip = (buffer: Buffer) => Buffer.from(buffer.map((b) => b ^ 0x5a))
  return {
    isEncryptionAvailable: () => available,
    encryptString: vi.fn((plain: string) => flip(Buffer.from(plain, "utf8"))),
    decryptString: vi.fn((sealed: Buffer) => flip(sealed).toString("utf8")),
    getSelectedStorageBackend: () => "gnome_libsecret",
  }
}

type FetchCall = { url: string; init?: RequestInit }
function fakeFetch(
  routes: Record<string, () => Response> = {},
  calls: FetchCall[] = []
) {
  const table: Record<string, () => Response> = {
    [SERVICES_URL]: () => Response.json(servicesDoc()),
    [OPENAPI_URL]: () => Response.json(openapiDoc()),
    [PRICING_URL]: () => Response.json(pricingDoc),
    ...routes,
  }
  return {
    calls,
    fetch: vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const key = url.split("?")[0]
      const route = table[url] ?? table[key]
      if (!route) return new Response("not found", { status: 404 })
      return route()
    }),
  }
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")

function edVerify(
  publicKey: Uint8Array,
  payload: Uint8Array,
  signature: string
) {
  const spki = Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    Buffer.from(publicKey),
  ])
  return verify(
    null,
    payload,
    createPublicKey({ key: spki, format: "der", type: "spki" }),
    Buffer.from(signature.slice(2), "hex")
  )
}

let mini: Uint8Array
let aliceEd: { seed: Uint8Array; publicKey: Uint8Array }
let aliceSr: { publicKey: Uint8Array; secretKey: Uint8Array }
let devSr: { publicKey: Uint8Array; secretKey: Uint8Array }

beforeAll(async () => {
  await cryptoWaitReady()
  mini = mnemonicToMiniSecret(DEV_PHRASE)
  const { path } = keyExtractPath("//Alice")
  const ed = keyFromPath(ed25519PairFromSeed(mini), path, "ed25519")
  aliceEd = { seed: ed.secretKey.slice(0, 32), publicKey: ed.publicKey }
  aliceSr = keyFromPath(sr25519PairFromSeed(mini), path, "sr25519")
  devSr = sr25519PairFromSeed(mini)
})

describe("trusted Ditto URLs", () => {
  it("accept only Ditto's HTTPS hosts", () => {
    for (const url of [
      API,
      ROUTER,
      "https://heyditto.ai/x",
      "https://pr-12-api.heyditto.ai",
    ])
      expect(isTrustedDittoUrl(url)).toBe(true)
    for (const url of [
      "http://router.heyditto.ai",
      "https://router.heyditto.ai.evil.com",
      "https://evilheyditto.ai",
      "https://user:pw@router.heyditto.ai",
      "https://router.heyditto.ai:8443",
      "http://127.0.0.1:8080",
      "javascript:alert(1)",
      "",
    ])
      expect(isTrustedDittoUrl(url)).toBe(false)
    expect(isTrustedDittoUrl("http://127.0.0.1:8080", true)).toBe(true)
  })
})

describe("services discovery", () => {
  it("reads the publisher, inference base and balance URL", () => {
    expect(parseGammaServices(servicesDoc(), openapiDoc(), pricingDoc)).toEqual(
      {
        netuid: 118,
        publisher: PUBLISHER,
        publishers: [PUBLISHER],
        inferenceBase: ROUTER,
        balanceUrl: BALANCE_URL,
        openapiUrl: OPENAPI_URL,
        pricingUrl: PRICING_URL,
        defaultModel: "ditto-auto",
      }
    )
  })

  it("refuses documents that are not the V1.3 shape or point off Ditto", () => {
    const bad: Array<[unknown, unknown]> = [
      [
        servicesDoc({ payments: [{ type: "gamma", balance: BALANCE_URL }] }),
        openapiDoc(),
      ],
      [
        servicesDoc({
          payments: [
            {
              type: "gamma",
              signature: "btauth/1",
              balance: "https://evil.com/b",
            },
          ],
        }),
        openapiDoc(),
      ],
      [
        servicesDoc({ publishers: [{ netuid: 1, hotkey: PUBLISHER }] }),
        openapiDoc(),
      ],
      [
        servicesDoc({ publishers: [{ netuid: 118, hotkey: "nope" }] }),
        openapiDoc(),
      ],
      [
        servicesDoc({
          services: [{ type: "openapi", endpoint: "https://evil.com/o" }],
        }),
        openapiDoc(),
      ],
      [servicesDoc(), openapiDoc("https://evil.com")],
      [servicesDoc(), { servers: [{ url: ROUTER }], paths: {} }],
      ["# markdown", openapiDoc()],
    ]
    for (const [doc, spec] of bad)
      expect(() => parseGammaServices(doc, spec, null)).toThrow(
        GammaWalletError
      )
  })
})

describe("btauth allowlist", () => {
  const services = { inferenceBase: ROUTER }
  it("allows only the three paid routes on the discovered base", () => {
    expect(
      isAllowedGammaRequest(services, "POST", `${ROUTER}/v1/chat/completions`)
    ).toBe(true)
    expect(
      isAllowedGammaRequest(services, "post", `${ROUTER}/v1/messages`)
    ).toBe(true)
    expect(isAllowedGammaRequest(services, "GET", `${ROUTER}/v1/models`)).toBe(
      true
    )
  })

  it("refuses other hosts, routes, methods, queries and credentials", () => {
    for (const [method, url] of [
      ["POST", "https://evil.com/v1/chat/completions"],
      ["POST", "https://api.heyditto.ai/v1/chat/completions"],
      ["POST", "https://router.heyditto.ai.evil.com/v1/chat/completions"],
      ["POST", "http://router.heyditto.ai/v1/chat/completions"],
      ["POST", "https://user@router.heyditto.ai/v1/chat/completions"],
      ["GET", `${ROUTER}/v1/chat/completions`],
      ["POST", `${ROUTER}/v1/models`],
      ["POST", `${ROUTER}/api/v5/auth/bittensor/challenge`],
      ["POST", `${ROUTER}/v1/chat/completions?x=1`],
      ["POST", `${ROUTER}/v1/chat/completions/../../api/v5/auth`],
      ["DELETE", `${ROUTER}/v1/models`],
      ["POST", "not a url"],
    ])
      expect(isAllowedGammaRequest(services, method, url)).toBe(false)
    expect(isAllowedGammaRequest(services, 1, `${ROUTER}/v1/models`)).toBe(
      false
    )
  })

  it("respects a path prefix on the OpenAPI server", () => {
    const prefixed = { inferenceBase: "https://api.heyditto.ai/router" }
    expect(
      isAllowedGammaRequest(
        prefixed,
        "POST",
        "https://api.heyditto.ai/router/v1/chat/completions"
      )
    ).toBe(true)
    expect(
      isAllowedGammaRequest(
        prefixed,
        "POST",
        "https://api.heyditto.ai/v1/chat/completions"
      )
    ).toBe(false)
  })
})

describe("btcli hotkey files", () => {
  it("reads an ed25519 keyfile from its seed", async () => {
    const parsed = await parseBtcliHotkey(
      JSON.stringify({
        publicKey: `0x${hex(aliceEd.publicKey)}`,
        secretSeed: `0x${hex(aliceEd.seed)}`,
        ss58Address: ss58Encode(aliceEd.publicKey),
      })
    )
    expect(parsed.cryptoType).toBe("ed25519")
    expect(parsed.address).toBe(
      "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
    )
    expect(hex(parsed.secret)).toBe(hex(aliceEd.seed))
  })

  it("reads an sr25519 keyfile from its mini-secret seed", async () => {
    const parsed = await parseBtcliHotkey(
      JSON.stringify({
        accountId: `0x${hex(devSr.publicKey)}`,
        publicKey: `0x${hex(devSr.publicKey)}`,
        secretPhrase: DEV_PHRASE,
        secretSeed: `0x${hex(mini)}`,
        ss58Address: ss58Encode(devSr.publicKey),
      })
    )
    expect(parsed.cryptoType).toBe("sr25519")
    expect(parsed.secret.length).toBe(64)
  })

  it("reads a derived sr25519 keyfile from its private key", async () => {
    const parsed = await parseBtcliHotkey(
      JSON.stringify({
        publicKey: `0x${hex(aliceSr.publicKey)}`,
        privateKey: `0x${hex(aliceSr.secretKey)}`,
        secretSeed: null,
        ss58Address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      })
    )
    expect(parsed.cryptoType).toBe("sr25519")
  })

  it("refuses encrypted, mismatched or foreign files", async () => {
    for (const text of [
      "$NACL\u0000\u0001encrypted",
      "$BT\u0000encrypted",
      "{}",
      JSON.stringify({
        publicKey: `0x${hex(aliceEd.publicKey)}`,
        secretSeed: `0x${hex(aliceEd.seed)}`,
        ss58Address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      }),
      JSON.stringify({
        publicKey: `0x${hex(aliceSr.publicKey)}`,
        privateKey: `0x${"11".repeat(64)}`,
      }),
      JSON.stringify({
        publicKey: `0x${hex(aliceEd.publicKey)}`,
        secretSeed: `0x${"22".repeat(32)}`,
      }),
    ])
      await expect(parseBtcliHotkey(text)).rejects.toMatchObject({
        code: "unsupported",
      })
  })

  it("names the btcli wallet and hotkey from the path", () => {
    expect(
      btcliNames(join("/home/x/.bittensor/wallets/main/hotkeys/ditto_pay"))
    ).toEqual({
      wallet: "main",
      hotkey: "ditto_pay",
    })
    expect(btcliNames("/tmp/some-file.json")).toBeNull()
  })
})

describe("GammaPaymentKey", () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ditto-gamma-key-"))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it("creates one dedicated ed25519 key, sealed, beside but apart from the instant-start key", async () => {
    const cipher = fakeCipher()
    const key = new GammaPaymentKey(root, cipher, "darwin")
    expect(key.status()).toMatchObject({ hasKey: false, address: null })
    expect(existsSync(root) && readdirSync(root)).toEqual([])
    const address = key.address()
    expect(key.address()).toBe(address)
    expect(new GammaPaymentKey(root, cipher, "darwin").address()).toBe(address)
    expect(readdirSync(root)).toEqual(["gamma-payment-hotkey.json"])
    expect(readdirSync(root)).not.toContain(LOCAL_WALLET_FILE)
    const file = join(root, "gamma-payment-hotkey.json")
    // POSIX mode bits are not implemented on Windows.
    if (process.platform !== "win32") {
      expect(statSync(file).mode & 0o777).toBe(0o600)
    }
    const stored = JSON.parse(readFileSync(file, "utf8"))
    expect(stored).toMatchObject({
      role: "gamma-payment",
      cryptoType: "ed25519",
      source: "desktop",
      address,
    })
    // No plaintext seed anywhere in the file.
    expect(JSON.stringify(stored)).not.toMatch(/"(seed|secret|privateKey)"/)
    const signer = key.signer()
    const message = new TextEncoder().encode("btauth/1\nx")
    const signature = await signer.sign(message)
    expect(
      edVerify(Buffer.from(stored.publicKey, "hex"), message, signature)
    ).toBe(true)
  })

  it("never creates a key this computer cannot seal", () => {
    const key = new GammaPaymentKey(root, fakeCipher(false), "darwin")
    expect(() => key.address()).toThrow(GammaWalletError)
    expect(readdirSync(root)).toEqual([])
  })

  it("adopting a btcli key keeps the previous key on disk", async () => {
    const key = new GammaPaymentKey(root, fakeCipher(), "darwin")
    const previous = key.address()
    const parsed = await parseBtcliHotkey(
      JSON.stringify({
        publicKey: `0x${hex(aliceSr.publicKey)}`,
        privateKey: `0x${hex(aliceSr.secretKey)}`,
      })
    )
    key.adopt(parsed, { wallet: "default", hotkey: "ditto_pay" })
    expect(key.status()).toMatchObject({
      address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      cryptoType: "sr25519",
      source: "btcli",
      btcli: { wallet: "default", hotkey: "ditto_pay" },
    })
    const archived = readdirSync(root).filter(
      (f) => f !== "gamma-payment-hotkey.json"
    )
    expect(archived).toHaveLength(1)
    expect(
      JSON.parse(readFileSync(join(root, archived[0]), "utf8")).address
    ).toBe(previous)
    const signature = await key.signer().sign(new Uint8Array([1, 2, 3]))
    expect(
      sr25519Verify(
        new Uint8Array([1, 2, 3]),
        Buffer.from(signature.slice(2), "hex"),
        aliceSr.publicKey
      )
    ).toBe(true)
  })

  it("refuses a tampered key file instead of replacing it", () => {
    const key = new GammaPaymentKey(root, fakeCipher(), "darwin")
    key.address()
    const file = join(root, "gamma-payment-hotkey.json")
    const stored = JSON.parse(readFileSync(file, "utf8"))
    writeFileSync(
      file,
      JSON.stringify({ ...stored, publicKey: "00".repeat(32) })
    )
    expect(() => key.address()).toThrow(GammaWalletError)
  })
})

describe("GammaClient", () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ditto-gamma-client-"))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const client = (fetchImpl: ReturnType<typeof fakeFetch>["fetch"]) => {
    const key = new GammaPaymentKey(root, fakeCipher(), "darwin")
    return new GammaClient({ key, apiBase: API, fetchImpl })
  }

  it("signs an allowlisted request with btauth/1 bound to the publisher", async () => {
    const calls: FetchCall[] = []
    const { fetch } = fakeFetch(
      {
        [`${ROUTER}/v1/chat/completions`]: () => Response.json({ choices: [] }),
      },
      calls
    )
    const gamma = client(fetch)
    const address = gamma.key.address()
    const body = '{"messages":[{"role":"user","content":"hi"}],"stream":true}'
    await gamma.signedFetch(`${ROUTER}/v1/chat/completions`, {
      method: "POST",
      body,
      headers: {
        Authorization: "Bearer ditto_inf_should_not_pass",
        "X-Bittensor-Hotkey": "forged",
        "X-Ditto-Session-Id": "ditto-desktop-abc",
      },
    })
    const sent = calls.at(-1)!
    expect(sent.url).toBe(`${ROUTER}/v1/chat/completions`)
    const headers = sent.init!.headers as Record<string, string>
    expect(headers.Authorization).toBeUndefined()
    expect(headers["X-Ditto-Session-Id"]).toBe("ditto-desktop-abc")
    expect(headers["X-Bittensor-Hotkey"]).toBe(address)
    expect(headers["X-Bittensor-Receiver"]).toBe(PUBLISHER)
    expect(headers["X-Bittensor-Crypto"]).toBe("ed25519")
    expect(headers["X-Bittensor-Version"]).toBe("1")
    expect(sent.init!.redirect).toBe("error")
    expect(Buffer.from(sent.init!.body as Buffer).toString("utf8")).toBe(body)
    const payload = btauthPayload({
      scheme: "ed25519",
      method: "POST",
      target: "/v1/chat/completions",
      body: new TextEncoder().encode(body),
      nonce: headers["X-Bittensor-Nonce"],
      sender: address,
      receiver: PUBLISHER,
    })
    const stored = JSON.parse(
      readFileSync(join(root, "gamma-payment-hotkey.json"), "utf8")
    )
    expect(
      edVerify(
        Buffer.from(stored.publicKey, "hex"),
        payload,
        headers["X-Bittensor-Signature"]
      )
    ).toBe(true)
  })

  it("refuses to sign for a host or route outside the allowlist, without fetching it", async () => {
    const calls: FetchCall[] = []
    const { fetch } = fakeFetch({}, calls)
    const gamma = client(fetch)
    gamma.key.address()
    for (const url of [
      "https://evil.com/v1/chat/completions",
      `${API}/api/v5/auth/bittensor/verify`,
      `${ROUTER}/v1/gamma/openapi.json`,
    ])
      await expect(
        gamma.signedFetch(url, { method: "POST", body: "{}" })
      ).rejects.toMatchObject({ code: "refused" })
    expect(
      calls.every(
        (c) => !c.url.includes("evil.com") && !c.url.includes("/auth/")
      )
    ).toBe(true)
    expect(calls.some((c) => c.init?.method === "POST")).toBe(false)
  })

  it("reads the public balance for the hotkey and caches discovery", async () => {
    const calls: FetchCall[] = []
    let balanceUrl = ""
    const { fetch } = fakeFetch(
      {
        [BALANCE_URL]: () => {
          const hotkey = new URL(balanceUrl).searchParams.get("hotkey")
          return Response.json({
            hotkey,
            credited_usd: "5.00",
            used_usd: "1.25",
            remaining_usd: "3.75",
          })
        },
      },
      calls
    )
    const tracking = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith(BALANCE_URL)) balanceUrl = url
      return fetch(url, init)
    })
    const gamma = client(tracking)
    await expect(gamma.balance()).rejects.toMatchObject({ code: "missing" })
    const address = gamma.key.address()
    await expect(gamma.balance()).resolves.toEqual({
      hotkey: address,
      credited_usd: "5.00",
      used_usd: "1.25",
      remaining_usd: "3.75",
    })
    await gamma.balance()
    expect(calls.filter((c) => c.url === SERVICES_URL)).toHaveLength(1)
    // The balance read is public: no signature, no auth route.
    const read = calls.find((c) => c.url.startsWith(BALANCE_URL))!
    expect(JSON.stringify(read.init?.headers ?? {})).not.toMatch(/Bittensor/)
    expect(calls.some((c) => c.url.includes("/api/v5/auth/"))).toBe(false)
  })

  it("validates the balance shape", () => {
    expect(() =>
      parseGammaBalance({ hotkey: "x", remaining_usd: 3 }, "x")
    ).toThrow()
    expect(() =>
      parseGammaBalance(
        { hotkey: "y", credited_usd: "0", used_usd: "0", remaining_usd: "0" },
        "x"
      )
    ).toThrow()
  })
})

describe("review fixes", () => {
  it("does not keep a failed sr25519 load, so a later attempt retries", async () => {
    resetSr25519Loader()
    const failing = vi.fn(async () => {
      throw new Error("wasm init failed")
    })
    await expect(loadSr25519(failing as never)).rejects.toThrow(
      "wasm init failed"
    )
    const real = vi.fn(() => import("@polkadot/util-crypto"))
    const sr = await loadSr25519(real)
    expect(real).toHaveBeenCalledOnce()
    const message = new Uint8Array([7, 7, 7])
    expect(
      sr.verify(
        message,
        sr.sign(message, devSr.publicKey, devSr.secretKey),
        devSr.publicKey
      )
    ).toBe(true)
    // A good load is cached: no third import.
    await loadSr25519(real)
    expect(real).toHaveBeenCalledOnce()
  })

  it("refuses gamma chat when pricing gives no usable default model", async () => {
    const root = mkdtempSync(join(tmpdir(), "ditto-gamma-unpriced-"))
    try {
      for (const pricing of [
        () => new Response("down", { status: 503 }),
        () => Response.json({ default_model: "" }),
        () => Response.json({ default_model: "bad model; rm" }),
      ]) {
        const { fetch } = fakeFetch({ [PRICING_URL]: pricing })
        const gamma = new GammaClient({
          key: new GammaPaymentKey(root, fakeCipher(), "darwin"),
          apiBase: API,
          fetchImpl: fetch,
        })
        await expect(gamma.chatTarget()).rejects.toMatchObject({
          code: "unpriced",
        })
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it("does not cache an unpriced discovery, so a recovered pricing document is used", async () => {
    const root = mkdtempSync(join(tmpdir(), "ditto-gamma-recover-"))
    try {
      let up = false
      const { fetch } = fakeFetch({
        [PRICING_URL]: () =>
          up
            ? Response.json(pricingDoc)
            : new Response("down", { status: 503 }),
      })
      const gamma = new GammaClient({
        key: new GammaPaymentKey(root, fakeCipher(), "darwin"),
        apiBase: API,
        fetchImpl: fetch,
      })
      await expect(gamma.chatTarget()).rejects.toMatchObject({
        code: "unpriced",
      })
      up = true
      await expect(gamma.chatTarget()).resolves.toMatchObject({
        model: "ditto-auto",
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("registerGammaWallet IPC", () => {
  let root: string
  const trusted = { trusted: true }
  const call = (event: unknown, ...args: unknown[]) =>
    electron.handlers.get(GAMMA_WALLET_CHANNEL)!(event, ...args) as Promise<{
      ok: boolean
      value?: unknown
      code?: string
    }>

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ditto-gamma-ipc-"))
    electron.userData = root
    electron.handlers.clear()
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function register(
    options: {
      routes?: Record<string, () => Response>
      choose?: () => Promise<string | null>
      confirm?: () => Promise<boolean>
      quitting?: boolean
    } = {}
  ) {
    const calls: FetchCall[] = []
    const { fetch } = fakeFetch(options.routes, calls)
    const logError = vi.fn()
    const transport = registerGammaWallet({
      trustedSender: (event) => event === (trusted as unknown),
      isQuitting: () => options.quitting === true,
      logError,
      apiBase: API,
      cipher: fakeCipher(),
      fetchImpl: fetch,
      chooseHotkeyFile: options.choose ?? (async () => null),
      confirmHotkey: options.confirm ?? (async () => true),
    })
    return { calls, logError, transport }
  }

  it("answers only the desktop app's own page, and creates nothing on status", async () => {
    register()
    expect(await call({ trusted: false }, "address")).toEqual({
      ok: false,
      code: "unauthorized",
    })
    expect(await call(trusted, "status")).toMatchObject({
      ok: true,
      value: { hasKey: false, address: null },
    })
    expect(existsSync(join(root, "bittensor"))).toBe(false)
  })

  it("exposes no way to read or export the key, sign arbitrary bytes, or sign in", async () => {
    register()
    await call(trusted, "address")
    for (const method of [
      "export",
      "seed",
      "private-key",
      "sign",
      "sign-challenge",
      "sign-transaction",
      "spend",
      "link",
      undefined,
    ])
      expect(await call(trusted, method)).toEqual({
        ok: false,
        code: "unauthorized",
      })
  })

  it("signs only allowlisted Ditto Router requests for the renderer", async () => {
    const { calls } = register({
      routes: {
        [`${ROUTER}/v1/models`]: () => Response.json({ data: [{ id: "m" }] }),
        [`${ROUTER}/v1/chat/completions`]: () =>
          Response.json(
            { error: "insufficient_balance", message: "no balance" },
            { status: 402 }
          ),
      },
    })
    await call(trusted, "address")
    expect(
      await call(trusted, "request", {
        method: "GET",
        url: `${ROUTER}/v1/models`,
      })
    ).toMatchObject({ ok: true, value: { status: 200 } })
    expect(
      await call(trusted, "request", {
        method: "POST",
        url: `${ROUTER}/v1/chat/completions`,
        body: "{}",
      })
    ).toMatchObject({
      ok: true,
      value: {
        status: 402,
        body: expect.stringContaining("insufficient_balance"),
      },
    })
    for (const request of [
      {
        method: "POST",
        url: "https://evil.com/v1/chat/completions",
        body: "{}",
      },
      {
        method: "POST",
        url: `${API}/api/v5/auth/bittensor/verify`,
        body: "{}",
      },
      { method: "GET", url: "https://heyditto.ai.evil.com/v1/models" },
      {
        method: "POST",
        url: `${ROUTER}/v1/chat/completions`,
        body: { not: "a string" },
      },
      null,
    ])
      expect(await call(trusted, "request", request)).toEqual({
        ok: false,
        code: "refused",
      })
    expect(calls.some((c) => c.url.includes("evil.com"))).toBe(false)
    expect(calls.some((c) => c.url.includes("/api/v5/auth/"))).toBe(false)
  })

  it("imports a btcli hotkey only through the chooser and the person's confirmation", async () => {
    const walletDir = join(root, "wallets", "main", "hotkeys")
    mkdirSync(walletDir, { recursive: true })
    const file = join(walletDir, "ditto_pay")
    writeFileSync(
      file,
      JSON.stringify({
        publicKey: `0x${hex(aliceEd.publicKey)}`,
        secretSeed: `0x${hex(aliceEd.seed)}`,
        ss58Address: ss58Encode(aliceEd.publicKey),
      })
    )
    const confirm = vi.fn(async () => false)
    register({ choose: async () => file, confirm })
    expect(
      await call(trusted, "import-btcli", "/ignored/renderer/path")
    ).toEqual({
      ok: false,
      code: "cancelled",
    })
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu",
        names: { wallet: "main", hotkey: "ditto_pay" },
      })
    )
    expect((await call(trusted, "status")).value).toMatchObject({
      hasKey: false,
    })
    confirm.mockResolvedValueOnce(true)
    expect(await call(trusted, "import-btcli")).toMatchObject({
      ok: true,
      value: {
        address: "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu",
        source: "btcli",
        btcli: { wallet: "main", hotkey: "ditto_pay" },
      },
    })
    // The btcli file is read, never written.
    expect(JSON.parse(readFileSync(file, "utf8")).secretSeed).toBe(
      `0x${hex(aliceEd.seed)}`
    )
  })

  it("reports an encrypted btcli file as unsupported", async () => {
    const file = join(root, "encrypted")
    writeFileSync(file, "$NACLsecretbox")
    register({ choose: async () => file })
    expect(await call(trusted, "import-btcli")).toEqual({
      ok: false,
      code: "unsupported",
    })
  })

  it("gives local chat the same signer through the transport", async () => {
    const { transport, calls } = register({
      routes: {
        [`${ROUTER}/v1/chat/completions`]: () =>
          new Response("data: [DONE]\n\n"),
      },
    })
    await call(trusted, "address")
    expect(await transport.chatTarget()).toEqual({
      baseUrl: `${ROUTER}/v1`,
      model: "ditto-auto",
    })
    await transport.signedFetch(`${ROUTER}/v1/chat/completions`, {
      method: "POST",
      body: "{}",
    })
    const headers = calls.at(-1)!.init!.headers as Record<string, string>
    expect(headers["X-Bittensor-Signature"]).toMatch(/^0x[0-9a-f]{128}$/)
    await expect(
      transport.signedFetch("https://evil.com/v1/chat/completions", {
        method: "POST",
        body: "{}",
      })
    ).rejects.toMatchObject({ code: "refused" })
  })
})
