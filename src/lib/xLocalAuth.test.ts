import { afterEach, describe, expect, it, vi } from "vitest"
import {
  assertXApiEndpoint,
  buildXAuthorizeUrl,
  describeXCapabilities,
  generatePkcePair,
  parseXCallbackUrl,
  xLocalAuthClient,
} from "./xLocalAuth"

describe("xLocalAuth shared module", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it("generates an RFC 7636 S256 PKCE verifier and matching challenge", async () => {
    const pair = await generatePkcePair()
    expect(pair.codeChallengeMethod).toBe("S256")
    expect(pair.codeVerifier.length).toBeGreaterThanOrEqual(43)
    expect(pair.codeVerifier.length).toBeLessThanOrEqual(128)
    expect(pair.codeChallenge).not.toBe(pair.codeVerifier)

    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(pair.codeVerifier)
    )
    const expected = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "")
    expect(pair.codeChallenge).toBe(expected)
  })

  it("builds the X OAuth 2.0 PKCE authorize URL without any client_secret", () => {
    const url = new URL(
      buildXAuthorizeUrl({
        clientId: "pub-client-123",
        redirectUri: "ai.omniaura.ditto://x/callback",
        state: "state-abc",
        codeChallenge: "challenge-xyz",
      })
    )
    expect(url.origin + url.pathname).toBe("https://x.com/i/oauth2/authorize")
    expect(url.searchParams.get("response_type")).toBe("code")
    expect(url.searchParams.get("client_id")).toBe("pub-client-123")
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    expect(url.searchParams.get("client_secret")).toBeNull()
  })

  it("parses native and loopback callback URLs and ignores unrelated deep links", () => {
    expect(
      parseXCallbackUrl("ai.omniaura.ditto://x/callback?code=c1&state=s1")
    ).toEqual({ ok: true, code: "c1", state: "s1" })
    expect(
      parseXCallbackUrl("http://127.0.0.1:41234/callback?code=c2&state=s2")
    ).toEqual({ ok: true, code: "c2", state: "s2" })
    expect(
      parseXCallbackUrl(
        "ai.omniaura.ditto://x/callback?error=access_denied&state=s3"
      )
    ).toEqual({ ok: false, error: "access_denied", state: "s3" })
    expect(
      parseXCallbackUrl("ai.omniaura.ditto://github/callback?code=c1&state=s1")
    ).toBeNull()
    expect(
      parseXCallbackUrl("https://api.heyditto.ai/x/callback?code=c1&state=s1")
    ).toBeNull()
  })

  it("strictly rejects non-X hosts including Ditto backend URLs", () => {
    expect(() =>
      assertXApiEndpoint("https://api.heyditto.ai/api/v5/oauth")
    ).toThrow(/disallowed host/i)
    expect(() =>
      assertXApiEndpoint("https://assistant.heyditto.ai/api/x")
    ).toThrow(/disallowed host/i)
    expect(() => assertXApiEndpoint("http://api.x.com/2/oauth2/token")).toThrow(
      /disallowed host/i
    )
    expect(assertXApiEndpoint("https://api.x.com/2/oauth2/token").host).toBe(
      "api.x.com"
    )
  })

  it("describes approval-gated write capabilities clearly", () => {
    const caps = describeXCapabilities()
    const writeCaps = caps.filter((c) => c.approvalGated)
    expect(writeCaps.map((c) => c.id)).toEqual([
      "publish_posts",
      "upload_media",
      "direct_messages",
    ])
    expect(
      caps.some((c) => c.detail.toLowerCase().includes("never auto-posts"))
    ).toBe(true)
  })

  it("refuses hosted web browser token storage and makes zero backend network calls", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")

    const status = await xLocalAuthClient.status({ clientId: "pub-123" })
    expect(status.ok).toBe(true)
    if (status.ok) {
      expect(status.value.supported).toBe(false)
      expect(status.value.storageBackend).toBe("unsupported_web")
    }

    const connect = await xLocalAuthClient.connect({ clientId: "pub-123" })
    expect(connect).toEqual({ ok: false, code: "unsupported_web" })

    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
