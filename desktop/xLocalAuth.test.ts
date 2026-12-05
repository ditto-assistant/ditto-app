import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({
  app: { getPath: () => tmpdir() },
  ipcMain: { handle: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: () => {
      throw new Error("not mocked")
    },
    decryptString: () => {
      throw new Error("not mocked")
    },
  },
}))

import type { SecretCipher } from "./localWallet"
import {
  assertAllowedXApiUrl,
  generatePkceChallenge,
  XLocalAuthError,
  type XLocalAuthFetch,
  XLocalAuthManager,
} from "./xLocalAuth"
import { XLocalVault } from "./xLocalVault"

function makeFakeCipher(available = true): SecretCipher {
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (plainText: string) =>
      Buffer.from(`sealed:${Buffer.from(plainText, "utf8").toString("hex")}`),
    decryptString: (encrypted: Buffer) => {
      const text = encrypted.toString("utf8")
      if (!text.startsWith("sealed:")) throw new Error("corrupt")
      return Buffer.from(text.slice("sealed:".length), "hex").toString("utf8")
    },
  }
}

interface RecordedRequest {
  url: string
  method: string
  headers: Record<string, string>
  body: string
}

const ACCESS_SECRET = "x_access_tok_SENSITIVE_441199"
const REFRESH_SECRET = "x_refresh_tok_SENSITIVE_772288"
const ROTATED_ACCESS_SECRET = "x_access_tok_ROTATED_556677"

describe("XLocalAuthManager (device-only OAuth 2.0 PKCE)", () => {
  const tempDirs: string[] = []
  const makeVault = (available = true) => {
    const dir = mkdtempSync(join(tmpdir(), "ditto-x-auth-"))
    tempDirs.push(dir)
    return new XLocalVault(dir, makeFakeCipher(available), "darwin")
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("refuses any non-X host (including Ditto backend hosts) before sending credentials", () => {
    expect(() =>
      assertAllowedXApiUrl("https://api.heyditto.ai/api/v5/x/token")
    ).toThrow(XLocalAuthError)
    expect(() =>
      assertAllowedXApiUrl("https://staging-api.heyditto.ai/oauth")
    ).toThrow(XLocalAuthError)
    expect(() =>
      assertAllowedXApiUrl("http://api.x.com/2/oauth2/token")
    ).toThrow(XLocalAuthError)
    expect(() =>
      assertAllowedXApiUrl("https://evil.example.com/2/oauth2/token")
    ).toThrow(XLocalAuthError)

    expect(
      assertAllowedXApiUrl("https://api.x.com/2/oauth2/token").hostname
    ).toBe("api.x.com")
    expect(
      assertAllowedXApiUrl("https://upload.x.com/2/media/upload").hostname
    ).toBe("upload.x.com")
  })

  it("completes local PKCE S256 flow, seals tokens in keychain, and proves zero tokens reach Ditto cloud, IPC status, or logs", async () => {
    const vault = makeVault()
    const requests: RecordedRequest[] = []
    const logLines: string[] = []
    let capturedAuthUrl = ""

    const fetchImpl: XLocalAuthFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      const headersObj = new Headers(init?.headers)
      const headers: Record<string, string> = {}
      headersObj.forEach((v, k) => {
        headers[k.toLowerCase()] = v
      })
      const body = typeof init?.body === "string" ? init.body : ""
      requests.push({ url, method: init?.method ?? "GET", headers, body })

      if (url === "https://api.x.com/2/oauth2/token") {
        const form = new URLSearchParams(body)
        // Verify PKCE public-client exchange (no client_secret!)
        expect(form.get("client_secret")).toBeNull()
        expect(form.get("grant_type")).toBe("authorization_code")
        expect(form.get("client_id")).toBe("public-x-client-id")
        expect(form.get("code")).toBe("auth-code-from-x")

        const verifier = form.get("code_verifier") ?? ""
        const authParsed = new URL(capturedAuthUrl)
        expect(generatePkceChallenge(verifier)).toBe(
          authParsed.searchParams.get("code_challenge")
        )
        expect(authParsed.searchParams.get("code_challenge_method")).toBe(
          "S256"
        )

        return new Response(
          JSON.stringify({
            access_token: ACCESS_SECRET,
            refresh_token: REFRESH_SECRET,
            token_type: "bearer",
            expires_in: 7200,
            scope:
              "tweet.read tweet.write users.read media.write offline.access",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      }

      if (url.startsWith("https://api.x.com/2/users/me")) {
        expect(headers.authorization).toBe(`Bearer ${ACCESS_SECRET}`)
        return new Response(
          JSON.stringify({
            data: {
              id: "u-9001",
              username: "localfirst",
              name: "Local First",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      }

      throw new Error(`Unexpected outbound URL: ${url}`)
    }

    const manager = new XLocalAuthManager({
      vault,
      clientId: "public-x-client-id",
      fetchImpl,
      logError: (msg, err) => logLines.push(`${msg} ${String(err ?? "")}`),
      openExternal: async (url) => {
        capturedAuthUrl = url
        const parsed = new URL(url)
        const redirectUri = parsed.searchParams.get("redirect_uri")!
        const state = parsed.searchParams.get("state")!

        // Bad state must be rejected with 403 and keep listener open.
        const badStateRes = await fetch(
          `${redirectUri}?code=wrong&state=invalid-state`
        )
        expect(badStateRes.status).toBe(403)

        // Valid callback finishes loopback exchange locally.
        const okRes = await fetch(
          `${redirectUri}?code=auth-code-from-x&state=${encodeURIComponent(state)}`
        )
        expect(okRes.status).toBe(200)
        expect(okRes.headers.get("cache-control")).toBe("no-store")
      },
    })

    const status = await manager.connect()

    // 1. Status returned across IPC is strictly sanitized — zero secrets.
    expect(status.connected).toBe(true)
    expect(status.account?.username).toBe("localfirst")
    expect(status.canRefresh).toBe(true)
    const serializedStatus = JSON.stringify(status)
    expect(serializedStatus).not.toContain(ACCESS_SECRET)
    expect(serializedStatus).not.toContain(REFRESH_SECRET)
    expect(serializedStatus).not.toContain("accessToken")
    expect(serializedStatus).not.toContain("refreshToken")

    // 2. Every outbound HTTP request went strictly to api.x.com (ZERO Ditto cloud calls).
    expect(requests.length).toBe(2)
    for (const req of requests) {
      const host = new URL(req.url).hostname
      expect(host).toBe("api.x.com")
      expect(host).not.toContain("heyditto.ai")
    }

    // 3. Vault file on disk has no plaintext tokens.
    const rawVaultFile = readFileSync(vault.file, "utf8")
    expect(rawVaultFile).not.toContain(ACCESS_SECRET)
    expect(rawVaultFile).not.toContain(REFRESH_SECRET)

    // 4. Logs contain zero tokens.
    const allLogs = logLines.join("\n")
    expect(allLogs).not.toContain(ACCESS_SECRET)
    expect(allLogs).not.toContain(REFRESH_SECRET)
  })

  it("one-tap disconnect aborts in-flight X actions immediately, revokes both tokens with X, and wipes local vault", async () => {
    const vault = makeVault()
    vault.save({
      accessToken: ACCESS_SECRET,
      refreshToken: REFRESH_SECRET,
      tokenType: "bearer",
      scopes: ["tweet.read", "tweet.write", "offline.access"],
      expiresAtMs: Date.now() + 3_600_000,
      connectedAt: new Date().toISOString(),
      account: { id: "u-9001", username: "localfirst", name: "Local First" },
    })

    const revokeBodies: string[] = []
    const outboundHosts: string[] = []
    let inFlightAborted = false
    let notifyRequestStarted: () => void = () => undefined
    const requestStarted = new Promise<void>((resolve) => {
      notifyRequestStarted = resolve
    })

    const fetchImpl: XLocalAuthFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      outboundHosts.push(new URL(url).hostname)

      if (url === "https://api.x.com/2/tweets") {
        notifyRequestStarted()
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            inFlightAborted = true
            reject(new Error("aborted"))
          })
        })
      }

      if (url === "https://api.x.com/2/oauth2/revoke") {
        revokeBodies.push(String(init?.body ?? ""))
        return new Response(JSON.stringify({ revoked: true }), { status: 200 })
      }

      throw new Error(`Unexpected URL: ${url}`)
    }

    const manager = new XLocalAuthManager({
      vault,
      clientId: "public-x-client-id",
      fetchImpl,
      openExternal: async () => undefined,
    })

    // Start an in-flight local X write action.
    const inFlight = manager.executeAuthorizedXRequest({
      url: "https://api.x.com/2/tweets",
      method: "POST",
      body: JSON.stringify({ text: "hello" }),
    })
    await requestStarted

    // One-tap disconnect must abort the in-flight request AND revoke both tokens.
    const disconnectResult = await manager.disconnect()
    await expect(inFlight).rejects.toThrow(/aborted/i)

    expect(inFlightAborted).toBe(true)
    expect(disconnectResult).toEqual({
      disconnected: true,
      revokedRemotely: true,
    })
    expect(vault.read()).toBeNull()
    expect(manager.status().connected).toBe(false)

    // Both refresh_token and access_token were revoked directly with X.
    expect(revokeBodies.length).toBe(2)
    const hints = revokeBodies.map((b) =>
      new URLSearchParams(b).get("token_type_hint")
    )
    expect(hints).toEqual(["refresh_token", "access_token"])
    expect(outboundHosts.every((h) => h === "api.x.com")).toBe(true)
  })

  it("still deletes local tokens on disconnect even if X revocation is offline, and never logs tokens on HTTP errors", async () => {
    const vault = makeVault()
    vault.save({
      accessToken: ACCESS_SECRET,
      refreshToken: REFRESH_SECRET,
      tokenType: "bearer",
      scopes: ["tweet.write", "offline.access"],
      expiresAtMs: Date.now() + 3_600_000,
      connectedAt: new Date().toISOString(),
      account: { id: "u-9001", username: "localfirst", name: "Local First" },
    })

    const logLines: string[] = []
    const fetchImpl: XLocalAuthFetch = async () =>
      new Response(
        JSON.stringify({
          error: "invalid_token",
          echo: `${ACCESS_SECRET} ${REFRESH_SECRET}`,
        }),
        { status: 500 }
      )

    const manager = new XLocalAuthManager({
      vault,
      clientId: "public-x-client-id",
      fetchImpl,
      logError: (msg, err) => logLines.push(`${msg} ${String(err ?? "")}`),
      openExternal: async () => undefined,
    })

    const res = await manager.disconnect()
    expect(res.disconnected).toBe(true)
    expect(res.revokedRemotely).toBe(false)
    expect(res.revokeErrorCode).toBe("revoke_http_failed")
    // Local vault is deleted unconditionally even when X returned 500.
    expect(vault.read()).toBeNull()

    // Logs must never echo the tokens even when upstream error body included them.
    const joinedLogs = logLines.join("\n")
    expect(joinedLogs).not.toContain(ACCESS_SECRET)
    expect(joinedLogs).not.toContain(REFRESH_SECRET)
  })

  it("refreshes an expiring token directly against api.x.com and stops immediately on shutdown()", async () => {
    const vault = makeVault()
    let nowMs = 1_700_000_000_000
    vault.save({
      accessToken: ACCESS_SECRET,
      refreshToken: REFRESH_SECRET,
      tokenType: "bearer",
      scopes: ["tweet.write", "offline.access"],
      expiresAtMs: nowMs + 10_000, // Within 60s refresh skew.
      connectedAt: new Date(nowMs - 3_600_000).toISOString(),
      account: { id: "u-9001", username: "localfirst", name: "Local First" },
    })

    const seenUrls: string[] = []
    let usedAuthHeader = ""
    const fetchImpl: XLocalAuthFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      seenUrls.push(url)
      if (url === "https://api.x.com/2/oauth2/token") {
        const form = new URLSearchParams(String(init?.body ?? ""))
        expect(form.get("grant_type")).toBe("refresh_token")
        expect(form.get("refresh_token")).toBe(REFRESH_SECRET)
        return new Response(
          JSON.stringify({
            access_token: ROTATED_ACCESS_SECRET,
            refresh_token: "x_refresh_rotated_112233",
            expires_in: 7200,
          }),
          { status: 200 }
        )
      }
      if (url === "https://api.x.com/2/tweets") {
        usedAuthHeader = new Headers(init?.headers).get("authorization") ?? ""
        return new Response(JSON.stringify({ data: { id: "t-1" } }), {
          status: 201,
        })
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    const manager = new XLocalAuthManager({
      vault,
      clientId: "public-x-client-id",
      fetchImpl,
      now: () => nowMs,
      openExternal: async () => undefined,
    })

    const response = await manager.executeAuthorizedXRequest({
      url: "https://api.x.com/2/tweets",
      method: "POST",
      body: JSON.stringify({ text: "approved tweet" }),
    })
    expect(response.status).toBe(201)
    expect(usedAuthHeader).toBe(`Bearer ${ROTATED_ACCESS_SECRET}`)
    expect(seenUrls).toEqual([
      "https://api.x.com/2/oauth2/token",
      "https://api.x.com/2/tweets",
    ])

    // Refuses non-X backend URLs even when connected.
    await expect(
      manager.executeAuthorizedXRequest({
        url: "https://api.heyditto.ai/api/v5/exfil",
        method: "POST",
      })
    ).rejects.toMatchObject({ code: "disallowed_host" })

    // Quitting immediately blocks any further local X requests.
    manager.shutdown()
    await expect(
      manager.executeAuthorizedXRequest({
        url: "https://api.x.com/2/tweets",
        method: "POST",
      })
    ).rejects.toMatchObject({ code: "stopped" })
  })

  it("handles user denial (access_denied) cleanly without saving tokens", async () => {
    const vault = makeVault()
    const fetchSpy = vi.fn()
    const manager = new XLocalAuthManager({
      vault,
      clientId: "public-x-client-id",
      fetchImpl: fetchSpy,
      openExternal: async (url) => {
        const parsed = new URL(url)
        const redirectUri = parsed.searchParams.get("redirect_uri")!
        const state = parsed.searchParams.get("state")!
        await fetch(
          `${redirectUri}?error=access_denied&state=${encodeURIComponent(state)}`
        )
      },
    })

    await expect(manager.connect()).rejects.toMatchObject({
      code: "access_denied",
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(vault.read()).toBeNull()
  })
})
