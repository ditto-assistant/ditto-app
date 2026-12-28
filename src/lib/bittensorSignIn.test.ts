import { createHash } from "node:crypto"
import type { User } from "firebase/auth"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toUserFacingError } from "@/lib/errors"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import { DittoBackendError } from "@/types/errors"
import { resetWalletConnections, utf8ToHex } from "./bittensorWallet"

/**
 * Sign in with Bittensor end to end against a fake backend (the fetch layer
 * is mocked, fetchDittoAPI, its schemas and error parsing are real) and a
 * fake injected wallet. No real wallet, key, chain or network is involved.
 */

const mocks = vi.hoisted(() => ({
  native: false,
  requests: [] as {
    method: string
    path: string
    body: unknown
    authed: boolean
  }[],
  routes: new Map<
    string,
    (body: Record<string, unknown>) => { status: number; body?: unknown }
  >(),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.native,
    getPlatform: () => (mocks.native ? "ios" : "web"),
  },
}))

vi.mock("@/lib/fetch", () => {
  const handle = async (
    urlOrBuilder: string | ((uid: string) => string),
    init: RequestInit = {}
  ) => {
    // A function-form URL is the one fetchDittoAPI sends with a Bearer token.
    const authed = typeof urlOrBuilder === "function"
    const url = authed
      ? `http://localhost:3400${(urlOrBuilder as (uid: string) => string)("uid-1")}`
      : (urlOrBuilder as string)
    const path = new URL(url).pathname
    const method = init.method ?? "GET"
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    mocks.requests.push({ method, path, body, authed })
    const route = mocks.routes.get(`${method} ${path}`)
    const answer = route ? route(body ?? {}) : { status: 404 }
    return new Response(
      answer.body === undefined ? "" : JSON.stringify(answer.body),
      {
        status: answer.status,
        headers: { "content-type": "application/json" },
      }
    )
  }
  return {
    fetchWithDittoHeaders: vi.fn(handle),
    fetchWithDittoHeadersForUser: vi.fn((_user: unknown, url, init) =>
      handle(url, init)
    ),
    waitForAuthReady: vi.fn(async () => null),
  }
})

const {
  accountForChallenge,
  approvalCode,
  approvalURL,
  approveDesktopChallenge,
  bittensorApprovalTarget,
  bittensorNativeCallbackURL,
  bittensorSignInSurface,
  btcliSignCommand,
  clearPendingMobileApproval,
  cmdQuote,
  createPkcePair,
  desktopLocalWallet,
  finishPastedSignatureLink,
  finishPastedSignatureSignIn,
  linkBrowserWallet,
  parseBittensorNativeCallbackURL,
  parsePastedSignature,
  pollRedeem,
  readPendingMobileApproval,
  RedeemCancelledError,
  RedeemTimeoutError,
  savePendingMobileApproval,
  signInWithBrowserWallet,
  startBrowserApproval,
  startPastedSignatureSignIn,
  subWalletApprovalURL,
  walletKeyTypeMismatch,
} = await import("./bittensorSignIn")

const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const ALICE_POLKADOT = "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5"
const BOB = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
const SIG = `0x${"5a".repeat(64)}`
const MESSAGE =
  "localhost:3400 sign-in 5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY nonce 9f2c expires 2026-11-13T20:00:00Z"
const CHALLENGE_ID = "3f2a9c41-7b1d-4e8a-9c3e-2d1f0a6b5c4d"
const BASE = "/api/v5/auth/bittensor"

/**
 * What a command typed into Command Prompt reaches a Python program as: cmd.exe
 * strips `^` escapes outside quotes and would act on an unquoted `|&<>` or
 * expand a `%`; then the C runtime splits the line into argv.
 */
function windowsArgv(line: string): string[] {
  let typed = ""
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (c === '"') quoted = !quoted
    else if (c === "%" && (quoted || line[i - 1] !== "^")) {
      throw new Error(`cmd.exe would expand the % at ${i}`)
    } else if (!quoted && c === "^") continue
    else if (!quoted && "|&<>".includes(c)) {
      throw new Error(`cmd.exe would act on the ${c} at ${i}`)
    }
    typed += c
  }
  const argv: string[] = []
  let arg: string | null = null
  let inQuote = false
  for (let i = 0; i <= typed.length; ) {
    let slashes = 0
    while (typed[i] === "\\") {
      slashes++
      i++
    }
    let literal = true
    if (typed[i] === '"') {
      if (slashes % 2 === 0) {
        // `""` inside quotes is one literal quote; otherwise a quote toggles.
        if (inQuote && typed[i + 1] === '"') i++
        else {
          literal = false
          inQuote = !inQuote
        }
      }
      slashes = Math.floor(slashes / 2)
    }
    if (slashes) arg = (arg ?? "") + "\\".repeat(slashes)
    const c = typed[i]
    if (c === undefined || (!inQuote && (c === " " || c === "\t"))) {
      if (arg !== null) argv.push(arg)
      arg = null
      if (c === undefined) break
      i++
      continue
    }
    arg = (arg ?? "") + (literal ? c : "")
    i++
  }
  return argv
}

function backendError(status: number, code: string, action?: string) {
  return {
    status,
    body: {
      status,
      code,
      action,
      message: `server text for ${code}`,
      ref: `ref-${code}`,
      retryable: false,
    },
  }
}

function installWallet(
  signRaw = vi.fn(async () => ({ id: 1, signature: SIG }))
) {
  window.injectedWeb3 = {
    talisman: {
      enable: vi.fn(async () => ({
        accounts: {
          get: async () => [
            { address: ALICE, name: "Coldkey", type: "sr25519" },
          ],
        },
        signer: { signRaw },
      })),
    },
  }
  return signRaw
}

const ACCOUNT = {
  address: ALICE,
  name: "Coldkey",
  source: "talisman",
  cryptoType: "sr25519" as const,
}

function challengeRoute() {
  mocks.routes.set(`POST ${BASE}/challenge`, () => ({
    status: 200,
    body: {
      challengeId: CHALLENGE_ID,
      message: MESSAGE,
      expiresAt: "2026-11-13T20:00:00Z",
    },
  }))
}

describe("Sign in with Bittensor flows", () => {
  beforeEach(() => {
    mocks.native = false
    mocks.requests.length = 0
    mocks.routes.clear()
    resetWalletConnections()
  })
  afterEach(() => {
    delete window.injectedWeb3
  })

  it("web: challenge → wallet signRaw → verify → custom token", async () => {
    const signRaw = installWallet()
    challengeRoute()
    mocks.routes.set(`POST ${BASE}/verify`, () => ({
      status: 200,
      body: {
        userID: "uid-wallet",
        customToken: "custom-token",
        newAccount: true,
      },
    }))

    const session = await signInWithBrowserWallet(ACCOUNT)

    expect(session).toEqual({ customToken: "custom-token", newAccount: true })
    expect(mocks.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      `POST ${BASE}/challenge`,
      `POST ${BASE}/verify`,
    ])
    expect(mocks.requests[0]!.body).toEqual({
      address: ALICE,
      cryptoType: "sr25519",
      purpose: "sign-in",
    })
    expect(signRaw).toHaveBeenCalledWith({
      address: ALICE,
      data: utf8ToHex(MESSAGE),
      type: "bytes",
    })
    expect(mocks.requests[1]!.body).toEqual({
      challengeId: CHALLENGE_ID,
      signature: SIG,
    })
  })

  it("web: a declined signature never reaches verify", async () => {
    installWallet(
      vi.fn(async () => {
        throw new Error("Rejected by user")
      })
    )
    challengeRoute()
    const error = await signInWithBrowserWallet(ACCOUNT).catch((e) => e)
    expect(error.code).toBe("bittensor_wallet_rejected")
    expect(mocks.requests.some((r) => r.path.endsWith("/verify"))).toBe(false)
    const ue = toUserFacingError(error)
    expect(ue.title).toBe("Request declined in your wallet")
  })

  it("web: a signup rate limit reads as wait, without the server's text", async () => {
    installWallet()
    challengeRoute()
    mocks.routes.set(`POST ${BASE}/verify`, () =>
      backendError(429, "bittensor_signup_rate_limited", "wait")
    )
    const error = await signInWithBrowserWallet(ACCOUNT).catch((e) => e)
    expect(error).toBeInstanceOf(DittoBackendError)
    const ue = toUserFacingError(error, undefined, {
      operation: "Couldn't sign in with your wallet",
    })
    expect(ue.code).toBe("bittensor_signup_rate_limited")
    expect(ue.action).toBe("wait")
    expect(ue.referenceId).toBe("ref-bittensor_signup_rate_limited")
    expect(`${ue.title} ${ue.message}`).not.toContain("server text")
  })

  it("link: challenge and verify carry the signed-in account's token", async () => {
    installWallet()
    challengeRoute()
    mocks.routes.set(`POST ${BASE}/verify`, () => ({
      status: 200,
      body: {
        identity: {
          id: "identity-1",
          address: ALICE,
          publicKey: "0xd435",
          cryptoType: "sr25519",
          kind: "sign-in",
          createdAt: "2026-11-13T19:00:00Z",
        },
      },
    }))

    const identity = await linkBrowserWallet(ACCOUNT)

    expect(identity?.id).toBe("identity-1")
    expect(mocks.requests[0]!.body).toMatchObject({ purpose: "link" })
    expect(mocks.requests.every((r) => r.authed)).toBe(true)
  })

  it("link with btcli: ends for the account it was started for", async () => {
    challengeRoute()
    mocks.routes.set(`POST ${BASE}/verify`, () => ({ status: 200, body: {} }))
    const user = { uid: "uid-1" } as User
    const flow = await startPastedSignatureSignIn({
      address: ALICE,
      purpose: "link",
      user,
      passkeyProof: "proof",
    })
    await finishPastedSignatureLink(flow.challengeId, SIG, "link", flow.user)
    const calls = vi.mocked(fetchWithDittoHeadersForUser).mock.calls.slice(-2)
    expect(calls.map(([as]) => as)).toEqual([user, user])
    // The proof works once, so only the request that needs it carries it.
    expect(
      calls.map(([, , init]) =>
        new Headers(init?.headers).get("X-Ditto-Passkey-Proof")
      )
    ).toEqual(["proof", null])
  })

  it("sign-in requests do not require a signed-in account", async () => {
    installWallet()
    challengeRoute()
    mocks.routes.set(`POST ${BASE}/verify`, () => ({
      status: 200,
      body: { userID: "u", customToken: "t" },
    }))
    await signInWithBrowserWallet(ACCOUNT)
    expect(mocks.requests.every((r) => !r.authed)).toBe(true)
  })

  it("desktop btcli: shows the exact command and verifies the pasted signature", async () => {
    challengeRoute()
    mocks.routes.set(`POST ${BASE}/verify`, () => ({
      status: 200,
      body: { userID: "u", customToken: "btcli-token", newAccount: false },
    }))

    const flow = await startPastedSignatureSignIn({ address: ` ${ALICE} ` })
    expect(flow.command).toBe(`btcli wallet sign --message '${MESSAGE}'`)
    expect(mocks.requests[0]!.body).toEqual({
      address: ALICE,
      cryptoType: "sr25519",
      purpose: "sign-in",
    })

    const pasted = `Signing message...\nSignature: ${SIG.slice(2).toUpperCase()}\n`
    const session = await finishPastedSignatureSignIn(flow.challengeId, pasted)

    expect(session).toEqual({ customToken: "btcli-token", newAccount: false })
    expect(mocks.requests[1]!.body).toEqual({
      challengeId: CHALLENGE_ID,
      signature: SIG,
    })
  })

  it("desktop btcli: unreadable paste fails before any request", async () => {
    const error = await finishPastedSignatureSignIn(CHALLENGE_ID, "nope").catch(
      (e) => e
    )
    expect(error.code).toBe("bittensor_signature_unreadable")
    expect(mocks.requests).toHaveLength(0)
  })

  it("quotes an apostrophe so the command stays one argument", () => {
    expect(btcliSignCommand("it's")).toBe(
      `btcli wallet sign --message 'it'\\''s'`
    )
  })

  it("writes a Command Prompt command on Windows that passes the challenge as one argument", async () => {
    // The real challenge line: spaces, `|` separators, colons, parentheses.
    const line =
      "Sign in to Ditto (heyditto.ai) as 5Grw…utQY | purpose: sign-in | chain: bittensor:2f0555cc76fc2840 | nonce: 7Hk2 | expires: 2026-11-13T18:05:00Z | no transaction, no fee"
    const command = btcliSignCommand(line, "cmd")
    expect(command).toBe(`btcli wallet sign --message "${line}"`)
    expect(windowsArgv(command)).toEqual([
      "btcli",
      "wallet",
      "sign",
      "--message",
      line,
    ])
    // Characters Command Prompt or Python would otherwise act on.
    for (const tricky of [
      'say "hi" | 100%',
      "50%\\%x%",
      "trailing \\",
      'a\\"b',
    ]) {
      expect(windowsArgv(`btcli --message ${cmdQuote(tricky)}`)).toEqual([
        "btcli",
        "--message",
        tricky,
      ])
    }

    // The flow picks the shell from the platform and says which it is.
    challengeRoute()
    const original = Object.getOwnPropertyDescriptor(navigator, "platform")
    Object.defineProperty(navigator, "platform", {
      value: "Win32",
      configurable: true,
    })
    try {
      const flow = await startPastedSignatureSignIn({ address: ALICE })
      expect(flow.shell).toBe("cmd")
      expect(flow.command).toBe(`btcli wallet sign --message "${MESSAGE}"`)
    } finally {
      if (original) Object.defineProperty(navigator, "platform", original)
      else delete (navigator as { platform?: string }).platform
    }
  })

  it("finds the signature in pasted btcli output", () => {
    const hex = "9e".repeat(64)
    expect(parsePastedSignature(hex)).toBe(`0x${hex}`)
    expect(parsePastedSignature(`  0x${hex}  `)).toBe(`0x${hex}`)
    expect(parsePastedSignature(`Message signed: 0x${hex}`)).toBe(`0x${hex}`)
    expect(parsePastedSignature("0xdeadbeef")).toBeNull()
  })

  it("PKCE: the code challenge is base64url(sha256(verifier))", async () => {
    const { verifier, codeChallenge } = await createPkcePair()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(codeChallenge).toBe(
      createHash("sha256").update(verifier).digest("base64url")
    )
  })

  it("desktop browser approval: sends the code challenge and builds the page link", async () => {
    challengeRoute()
    const flow = await startBrowserApproval({
      address: ALICE,
      origin: "https://app.heyditto.ai",
    })
    const sent = mocks.requests[0]!.body as Record<string, string>
    expect(sent.purpose).toBe("sign-in")
    expect(sent.codeChallenge).toBe(
      createHash("sha256").update(flow.verifier).digest("base64url")
    )
    expect(flow.url).toBe(
      `https://app.heyditto.ai/oauth/bittensor?c=${CHALLENGE_ID}`
    )
    // The verifier itself never leaves the app.
    expect(JSON.stringify(mocks.requests)).not.toContain(flow.verifier)
  })

  it("approval page: signs with the matching key and gets redeemRequired", async () => {
    const signRaw = installWallet()
    mocks.routes.set(`POST ${BASE}/verify`, () => ({
      status: 200,
      body: { redeemRequired: true },
    }))
    const challenge = {
      challengeId: CHALLENGE_ID,
      message: MESSAGE,
      address: ALICE_POLKADOT,
      cryptoType: "sr25519" as const,
    }
    const account = accountForChallenge(
      [{ ...ACCOUNT, address: BOB }, ACCOUNT],
      challenge
    )
    expect(account?.address).toBe(ALICE)

    await expect(approveDesktopChallenge(challenge, account!)).resolves.toEqual(
      {
        redeemRequired: true,
      }
    )
    expect(signRaw).toHaveBeenCalledOnce()

    await expect(
      approveDesktopChallenge(challenge, { ...ACCOUNT, address: BOB })
    ).rejects.toMatchObject({ code: "bittensor_signature_invalid" })
    expect(signRaw).toHaveBeenCalledOnce()
  })

  it("approval page: never signs with the coldkey held as another key type", async () => {
    const signRaw = installWallet()
    const challenge = {
      challengeId: CHALLENGE_ID,
      message: MESSAGE,
      address: ALICE,
      cryptoType: "sr25519" as const,
    }
    const ed25519 = { ...ACCOUNT, cryptoType: "ed25519" as const }
    expect(accountForChallenge([ed25519], challenge)).toBeUndefined()
    expect(walletKeyTypeMismatch([ed25519], challenge)).toBe("ed25519")
    // The right type wins over the wrong one, and then nothing is mismatched.
    expect(accountForChallenge([ed25519, ACCOUNT], challenge)).toBe(ACCOUNT)
    expect(walletKeyTypeMismatch([ed25519, ACCOUNT], challenge)).toBeUndefined()
    expect(
      walletKeyTypeMismatch([{ ...ACCOUNT, address: BOB }], challenge)
    ).toBeUndefined()

    await expect(
      approveDesktopChallenge(challenge, ed25519)
    ).rejects.toMatchObject({ code: "bittensor_signature_invalid" })
    expect(signRaw).not.toHaveBeenCalled()
  })

  it("shows the same six-digit code on both sides", () => {
    expect(approvalCode(CHALLENGE_ID)).toMatch(/^\d{6}$/)
    expect(approvalCode(CHALLENGE_ID)).toBe(approvalCode(CHALLENGE_ID))
    expect(approvalCode(CHALLENGE_ID)).not.toBe(
      approvalCode("00000001-0000-0000-0000-000000000000")
    )
  })
})

describe("redeem polling", () => {
  const notYet = () =>
    new DittoBackendError({
      status: 410,
      code: "bittensor_redeem_invalid",
      message: "x",
      action: "retry",
    })

  it("polls every 2 s until the browser's verify lands", async () => {
    const redeem = vi
      .fn()
      .mockRejectedValueOnce(notYet())
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ userID: "u", customToken: "redeemed" })
    const sleep = vi.fn(async () => {})
    let clock = 0
    const session = await pollRedeem({
      challengeId: CHALLENGE_ID,
      verifier: "v".repeat(43),
      expiresAt: new Date(60_000).toISOString(),
      redeem,
      sleep,
      now: () => (clock += 2000),
    })
    expect(session.customToken).toBe("redeemed")
    expect(redeem).toHaveBeenCalledTimes(3)
    expect(redeem).toHaveBeenCalledWith({
      challengeId: CHALLENGE_ID,
      verifier: "v".repeat(43),
    })
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith(2000, undefined)
  })

  it("gives up after the request expires", async () => {
    const redeem = vi.fn().mockRejectedValue(notYet())
    let clock = 0
    const error = await pollRedeem({
      challengeId: CHALLENGE_ID,
      verifier: "v".repeat(43),
      expiresAt: new Date(10_000).toISOString(),
      graceMs: 0,
      redeem,
      sleep: async () => {},
      now: () => (clock += 2000),
    }).catch((e) => e)
    expect(error).toBeInstanceOf(RedeemTimeoutError)
    expect(toUserFacingError(error).title).toBe("This sign-in request expired")
    expect(redeem.mock.calls.length).toBeLessThanOrEqual(5)
  })

  it("stops at once on a refusal polling cannot fix", async () => {
    const redeem = vi
      .fn()
      .mockRejectedValue(
        new DittoBackendError({ status: 404, code: "not_found", message: "x" })
      )
    await expect(
      pollRedeem({
        challengeId: CHALLENGE_ID,
        verifier: "v".repeat(43),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        redeem,
        sleep: async () => {},
      })
    ).rejects.toBeInstanceOf(DittoBackendError)
    expect(redeem).toHaveBeenCalledOnce()
  })

  it("stops when cancelled", async () => {
    const controller = new AbortController()
    const redeem = vi.fn(async () => {
      controller.abort()
      throw notYet()
    })
    await expect(
      pollRedeem({
        challengeId: CHALLENGE_ID,
        verifier: "v".repeat(43),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        redeem,
        signal: controller.signal,
      })
    ).rejects.toBeInstanceOf(RedeemCancelledError)
  })
  it("wakes early from sleep when the wake callback fires and cleans up after", async () => {
    let fireWake: (() => void) | null = null
    const cleanupWake = vi.fn()
    const firstRedeemDone = Promise.withResolvers<void>()
    let calls = 0
    const redeem = vi.fn(async () => {
      calls += 1
      if (calls === 1) {
        firstRedeemDone.resolve()
        throw notYet()
      }
      return { userID: "u", customToken: "woken-token" }
    })

    const promise = pollRedeem({
      challengeId: CHALLENGE_ID,
      verifier: "v".repeat(43),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      intervalMs: 30_000,
      redeem,
      wake: (onWake) => {
        fireWake = onWake
        return cleanupWake
      },
    })

    // Wait for the first redeem attempt to settle into sleep before waking.
    await firstRedeemDone.promise
    await Promise.resolve()
    expect(fireWake).not.toBeNull()
    fireWake!()

    const session = await promise
    expect(session.customToken).toBe("woken-token")
    expect(redeem).toHaveBeenCalledTimes(2)
    expect(cleanupWake).toHaveBeenCalledOnce()
  })
})

describe("native mobile approval helpers", () => {
  afterEach(() => {
    mocks.native = false
    clearPendingMobileApproval()
  })

  it("exposes wallet sign-in on all surfaces while keeping desktopLocalWallet off native", () => {
    mocks.native = false
    expect(bittensorSignInSurface()).toBe(true)
    mocks.native = true
    expect(bittensorSignInSurface()).toBe(true)
    expect(desktopLocalWallet()).toBeNull()
  })

  it("maps native API hosts to their hosted approval origin and never capacitor://", () => {
    mocks.native = true
    expect(bittensorApprovalTarget("https://api.heyditto.ai")).toEqual({
      origin: "https://app.heyditto.ai",
    })
    expect(bittensorApprovalTarget("https://staging-api.heyditto.ai")).toEqual({
      origin: "https://staging-app.heyditto.ai",
    })
    expect(bittensorApprovalTarget("https://pr-4550-api.heyditto.ai")).toEqual({
      origin: "https://pr-4550-app.heyditto.ai",
    })
    expect(bittensorApprovalTarget("https://be-5120-api.heyditto.ai")).toEqual({
      origin: "https://staging-app.heyditto.ai",
      apiBase: "https://be-5120-api.heyditto.ai",
    })
    expect(bittensorApprovalTarget("https://br-42-api.heyditto.ai")).toEqual({
      origin: "https://staging-app.heyditto.ai",
      apiBase: "https://br-42-api.heyditto.ai",
    })
    mocks.native = false
    expect(bittensorApprovalTarget("https://api.heyditto.ai")).toEqual({
      origin: window.location.origin,
    })
  })

  it("builds mobile approval, SubWallet Universal Link, and native callback URLs safely", () => {
    const mobileUrl = approvalURL("https://app.heyditto.ai", CHALLENGE_ID, {
      client: "mobile",
    })
    expect(mobileUrl).toBe(
      `https://app.heyditto.ai/oauth/bittensor?c=${CHALLENGE_ID}&client=mobile`
    )

    const swUrl = subWalletApprovalURL(mobileUrl)
    const parsedSw = new URL(swUrl)
    expect(parsedSw.origin + parsedSw.pathname).toBe(
      "https://mobile.subwallet.app/browser"
    )
    expect(parsedSw.searchParams.get("url")).toBe(mobileUrl)

    const callback = bittensorNativeCallbackURL(CHALLENGE_ID)
    expect(callback).toBe(
      `ai.omniaura.ditto://bittensor/callback?c=${CHALLENGE_ID}`
    )
    expect(parseBittensorNativeCallbackURL(callback)).toEqual({
      challengeId: CHALLENGE_ID,
    })
    expect(
      parseBittensorNativeCallbackURL(
        `https://app.heyditto.ai/bittensor/callback?c=${CHALLENGE_ID}`
      )
    ).toBeNull()
    expect(
      parseBittensorNativeCallbackURL(
        "ai.omniaura.ditto://bittensor/callback?c=not-a-uuid"
      )
    ).toBeNull()
    expect(
      parseBittensorNativeCallbackURL(
        `ai.omniaura.ditto://slack/callback?c=${CHALLENGE_ID}`
      )
    ).toBeNull()
  })

  it("persists, expires, and clears pending mobile PKCE approvals", () => {
    const now = 1_700_000_000_000
    const pending = {
      challengeId: CHALLENGE_ID,
      verifier: "v".repeat(43),
      expiresAt: new Date(now + 60_000).toISOString(),
      address: ALICE,
      url: `https://app.heyditto.ai/oauth/bittensor?c=${CHALLENGE_ID}&client=mobile`,
    }
    savePendingMobileApproval(pending)
    expect(readPendingMobileApproval(() => now)).toEqual(pending)
    // Clearing with another challengeId leaves the active one intact.
    clearPendingMobileApproval("00000000-0000-4000-8000-000000000001")
    expect(readPendingMobileApproval(() => now)).toEqual(pending)
    // Past expiry + grace window returns null and cleans storage.
    expect(readPendingMobileApproval(() => now + 120_000)).toBeNull()
    expect(readPendingMobileApproval(() => now)).toBeNull()
  })
})
