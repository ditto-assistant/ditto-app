import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({
  app: { getPath: () => tmpdir() },
  dialog: {
    showMessageBox: vi.fn(async () => ({ response: 0 })),
  },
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
  systemPreferences: {
    canPromptTouchID: () => false,
    promptTouchID: async () => {
      throw new Error("not mocked")
    },
  },
}))

import type { SecretCipher } from "./localWallet"
import {
  assertAllowedXWebUrl,
  parseXProfileLookup,
  twidFallbackAccount,
  X_PROFILE_LOOKUP_URLS,
  X_VIEWER_QUERY_URL,
  XLocalAuthError,
  type XLocalAuthFetch,
  XLocalAuthManager,
} from "./xLocalAuth"
import { DEFAULT_X_LOCAL_POLICY, XLocalVault } from "./xLocalVault"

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

const AUTH_TOKEN_SECRET = "x_auth_token_SENSITIVE_441199"
const CT0_SECRET = "x_ct0_csrf_SENSITIVE_772288"

describe("XLocalAuthManager (device-only local x.com browser session)", () => {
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

  it("refuses any non-X host (including Ditto backend hosts) before sending session cookies", () => {
    expect(() =>
      assertAllowedXWebUrl("https://api.heyditto.ai/api/v5/x/session")
    ).toThrow(XLocalAuthError)
    expect(() =>
      assertAllowedXWebUrl("https://staging-api.heyditto.ai/x")
    ).toThrow(XLocalAuthError)
    expect(() => assertAllowedXWebUrl("http://x.com/i/api/graphql")).toThrow(
      XLocalAuthError
    )
    expect(() =>
      assertAllowedXWebUrl("https://evil.example.com/i/api/1.1/account")
    ).toThrow(XLocalAuthError)

    expect(
      assertAllowedXWebUrl("https://x.com/i/api/graphql/CreateTweet").hostname
    ).toBe("x.com")
    expect(
      assertAllowedXWebUrl("https://upload.x.com/i/media/upload.json").hostname
    ).toBe("upload.x.com")
  })

  it("captures x.com session locally, seals in keychain, and proves zero cookies reach Ditto cloud, IPC status, or logs", async () => {
    const vault = makeVault()
    const outboundUrls: string[] = []
    const logLines: string[] = []

    const fetchImpl: XLocalAuthFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      outboundUrls.push(url)
      const headers = new Headers(init?.headers)

      if (url === X_VIEWER_QUERY_URL) {
        expect(headers.get("cookie")).toContain(
          `auth_token=${AUTH_TOKEN_SECRET}`
        )
        expect(headers.get("cookie")).toContain(`ct0=${CT0_SECRET}`)
        expect(headers.get("x-csrf-token")).toBe(CT0_SECRET)
        return new Response(
          JSON.stringify({
            data: {
              viewer_v2: {
                user_results: {
                  result: {
                    rest_id: "9001",
                    core: { screen_name: "localfirst", name: "Local First" },
                  },
                },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    const manager = new XLocalAuthManager({
      vault,
      runSignIn: async () => ({
        ok: true,
        cookies: {
          auth_token: AUTH_TOKEN_SECRET,
          ct0: CT0_SECRET,
          twid: "u%3D9001",
        },
      }),
      fetchImpl,
      logError: (msg, err) => logLines.push(`${msg} ${String(err ?? "")}`),
    })

    const status = await manager.connect()

    // 1. IPC status is strictly sanitized — zero cookies.
    expect(status.connected).toBe(true)
    expect(status.account?.username).toBe("localfirst")
    expect(status.policy).toEqual(DEFAULT_X_LOCAL_POLICY)
    const serialized = JSON.stringify(status)
    expect(serialized).not.toContain(AUTH_TOKEN_SECRET)
    expect(serialized).not.toContain(CT0_SECRET)
    expect(serialized).not.toContain("auth_token")
    expect(serialized).not.toContain("cookies")

    // 2. Outbound HTTP requests went strictly to x.com (ZERO Ditto cloud calls).
    expect(outboundUrls.length).toBe(1)
    expect(new URL(outboundUrls[0]!).hostname).toBe("x.com")

    // 3. Vault file on disk has no plaintext cookies.
    const rawVaultFile = readFileSync(vault.file, "utf8")
    expect(rawVaultFile).not.toContain(AUTH_TOKEN_SECRET)
    expect(rawVaultFile).not.toContain(CT0_SECRET)

    // 4. Logs contain zero cookies.
    const allLogs = logLines.join("\n")
    expect(allLogs).not.toContain(AUTH_TOKEN_SECRET)
    expect(allLogs).not.toContain(CT0_SECRET)
  })

  it("enforces always_ask by default (even if mutating:false on POST), requires out-of-renderer confirmation to weaken policy, and gates writes on optional Touch ID", async () => {
    const vault = makeVault()
    vault.save({
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
      connectedAt: "2026-12-08T04:00:00.000Z",
      account: { id: "9001", username: "bot_acct", name: "Bot Acct" },
      policy: {
        requireUserPresence: false,
        writeApprovalMode: "always_ask",
      },
    })

    const promptSpy = vi.fn(async () => undefined)
    const fetchImpl: XLocalAuthFetch = async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })

    const manager = new XLocalAuthManager({
      vault,
      fetchImpl,
      canPromptUserPresence: () => true,
      promptUserPresence: promptSpy,
    })

    // Default always_ask blocks unapproved mutating writes even when Touch ID is off,
    // and mutating:false on POST cannot bypass write approval.
    await expect(
      manager.executeAuthorizedXRequest({
        url: "https://x.com/i/api/graphql/CreateTweet",
        method: "POST",
        mutating: true,
        body: JSON.stringify({ variables: { tweet_text: "unapproved post" } }),
      })
    ).rejects.toMatchObject({ code: "approval_required" })

    await expect(
      manager.executeAuthorizedXRequest({
        url: "https://x.com/i/api/graphql/CreateTweet",
        method: "POST",
        mutating: false,
        body: JSON.stringify({ variables: { tweet_text: "bypass attempt" } }),
      })
    ).rejects.toMatchObject({ code: "approval_required" })

    // Explicitly approved writes succeed under always_ask without Touch ID when requireUserPresence is false.
    const approvedRes = await manager.executeAuthorizedXRequest({
      url: "https://x.com/i/api/graphql/CreateTweet",
      method: "POST",
      mutating: true,
      userApproved: true,
      body: JSON.stringify({ variables: { tweet_text: "approved post" } }),
    })
    expect(approvedRes.status).toBe(200)
    expect(promptSpy).not.toHaveBeenCalled()

    // Weakening writeApprovalMode from always_ask -> allow_autonomous requires
    // out-of-renderer confirmation even while requireUserPresence is false.
    promptSpy.mockRejectedValueOnce(new Error("user cancelled"))
    await expect(
      manager.updatePolicy({ writeApprovalMode: "allow_autonomous" })
    ).rejects.toMatchObject({ code: "user_presence_denied" })
    expect(manager.getSessionPolicy().writeApprovalMode).toBe("always_ask")

    // Confirming via Touch ID allows opting into autonomous mode.
    const updated = await manager.updatePolicy({
      writeApprovalMode: "allow_autonomous",
      requireUserPresence: false,
    })
    expect(updated.policy).toEqual({
      writeApprovalMode: "allow_autonomous",
      requireUserPresence: false,
    })
    expect(promptSpy).toHaveBeenCalledTimes(2)
    expect(manager.getSessionPolicy().writeApprovalMode).toBe(
      "allow_autonomous"
    )

    // Mutating write runs unattended without userApproved or Touch ID prompt.
    const res1 = await manager.executeAuthorizedXRequest({
      url: "https://x.com/i/api/graphql/CreateTweet",
      method: "POST",
      mutating: true,
      body: JSON.stringify({ variables: { tweet_text: "autonomous post" } }),
    })
    expect(res1.status).toBe(200)
    expect(promptSpy).toHaveBeenCalledTimes(2)

    // Now user opts INTO optional hardware-backed user presence (strengthening needs no downgrade prompt).
    await manager.updatePolicy({ requireUserPresence: true })
    const res2 = await manager.executeAuthorizedXRequest({
      url: "https://x.com/i/api/graphql/CreateTweet",
      method: "POST",
      mutating: true,
      presenceReason: "publish a post on X",
      body: JSON.stringify({ variables: { tweet_text: "touch id post" } }),
    })
    expect(res2.status).toBe(200)
    expect(promptSpy).toHaveBeenCalledTimes(3)

    // Denied Touch ID blocks the write immediately (even with mutating:false on POST).
    promptSpy.mockRejectedValueOnce(new Error("user cancelled"))
    await expect(
      manager.executeAuthorizedXRequest({
        url: "https://x.com/i/api/graphql/CreateTweet",
        method: "POST",
        mutating: false,
      })
    ).rejects.toMatchObject({ code: "user_presence_denied" })

    // Weakening active presence protection requires confirmation.
    promptSpy.mockRejectedValueOnce(new Error("user cancelled"))
    await expect(
      manager.updatePolicy({ requireUserPresence: false })
    ).rejects.toMatchObject({ code: "user_presence_denied" })
    expect(manager.getSessionPolicy().requireUserPresence).toBe(true)

    // Confirming Touch ID allows disabling presence.
    const relaxed = await manager.updatePolicy({ requireUserPresence: false })
    expect(relaxed.policy.requireUserPresence).toBe(false)

    // Non-biometric machines fall back to main-process native dialog confirmation.
    const dialogConfirm = vi.fn(async () => undefined)
    await manager.updatePolicy({ writeApprovalMode: "always_ask" })
    const nonBiometricManager = new XLocalAuthManager({
      vault,
      fetchImpl,
      canPromptUserPresence: () => false,
      confirmPolicyDowngrade: dialogConfirm,
    })
    dialogConfirm.mockRejectedValueOnce(
      new XLocalAuthError("user_presence_denied")
    )
    await expect(
      nonBiometricManager.updatePolicy({
        writeApprovalMode: "allow_autonomous",
      })
    ).rejects.toMatchObject({ code: "user_presence_denied" })
    expect(nonBiometricManager.getSessionPolicy().writeApprovalMode).toBe(
      "always_ask"
    )
    const dialogApproved = await nonBiometricManager.updatePolicy({
      writeApprovalMode: "allow_autonomous",
    })
    expect(dialogApproved.policy.writeApprovalMode).toBe("allow_autonomous")
    expect(dialogConfirm).toHaveBeenCalledTimes(2)
  })

  it("connects when the old x.com verify_credentials route 404s, falling back across profile lookups (regression: 2026-12-09)", async () => {
    // What X answered on 2026-12-09 for a freshly signed-in session: the
    // x.com/i/api verify_credentials route is gone (HTTP 404). The lookup must
    // fall through to a route that still serves the account.
    for (const [servedRoute, body] of [
      [
        "https://x.com/i/api/1.1/account/multi/list.json",
        {
          users: [
            { user_id: "777", screen_name: "someoneelse", name: "Other" },
            {
              user_id: "9001",
              screen_name: "localfirst",
              name: "Local First",
              avatar_image_url: "https://pbs.twimg.com/a.jpg",
            },
          ],
        },
      ],
      [
        "https://x.com/i/api/1.1/account/settings.json",
        { screen_name: "localfirst" },
      ],
    ] as const) {
      const vault = makeVault()
      const requested: string[] = []
      const logLines: string[] = []
      const manager = new XLocalAuthManager({
        vault,
        userAgent: "Mozilla/5.0 Chrome/150.0.0.0 Safari/537.36",
        runSignIn: async () => ({
          ok: true,
          cookies: {
            auth_token: AUTH_TOKEN_SECRET,
            ct0: CT0_SECRET,
            twid: "u%3D9001",
          },
        }),
        fetchImpl: async (input, init) => {
          const url = typeof input === "string" ? input : input.toString()
          requested.push(url)
          const headers = new Headers(init?.headers)
          expect(headers.get("user-agent")).toContain("Chrome/150")
          expect(headers.get("origin")).toBe("https://x.com")
          if (url.startsWith(servedRoute)) {
            return new Response(JSON.stringify(body), { status: 200 })
          }
          return new Response('{"errors":[{"code":34}]}', { status: 404 })
        },
        logError: (msg) => logLines.push(msg),
      })

      const status = await manager.connect()
      expect(status.connected).toBe(true)
      expect(status.account).toMatchObject({
        id: "9001",
        username: "localfirst",
      })
      expect(requested[0]).toBe(X_PROFILE_LOOKUP_URLS[0])
      expect(requested.at(-1)!.startsWith(servedRoute)).toBe(true)
      expect(vault.read()?.account.username).toBe("localfirst")
      expect(logLines.join("\n")).toContain("HTTP 404 (api.x.com/")
      expect(logLines.join("\n")).not.toContain(CT0_SECRET)
    }
  })

  function connectWith(
    cookies: Record<string, string>,
    respond: (url: string) => Response
  ) {
    const vault = makeVault()
    const requested: string[] = []
    const logLines: string[] = []
    const manager = new XLocalAuthManager({
      vault,
      runSignIn: async () => ({ ok: true, cookies }),
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.toString()
        requested.push(url)
        return respond(url)
      },
      logError: (msg) => logLines.push(msg),
    })
    return { vault, requested, logLines, manager }
  }

  const VIEWER_BODY = {
    data: {
      viewer_v2: {
        user_results: {
          result: {
            __typename: "User",
            rest_id: "9001",
            core: { screen_name: "localfirst", name: "Local First" },
            avatar: { image_url: "https://pbs.twimg.com/v.jpg" },
          },
        },
      },
    },
  }
  const ROUTE_GONE = () =>
    new Response('{"errors":[{"code":34}]}', { status: 404 })

  it("reads the account from the x.com GraphQL viewerQuery first", async () => {
    const { vault, requested, manager } = connectWith(
      { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET, twid: "u%3D9001" },
      (url) =>
        url.startsWith("https://x.com/i/api/graphql/")
          ? new Response(JSON.stringify(VIEWER_BODY), { status: 200 })
          : ROUTE_GONE()
    )
    const status = await manager.connect()
    expect(requested).toEqual([X_VIEWER_QUERY_URL])
    expect(X_PROFILE_LOOKUP_URLS[0]).toBe(X_VIEWER_QUERY_URL)
    const variables = JSON.parse(
      new URL(X_VIEWER_QUERY_URL).searchParams.get("variables")!
    )
    expect(Object.keys(variables).sort()).toEqual([
      "__relay_internal__pv__groktabeducationenabledrelayprovider",
      "__relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider",
    ])
    expect(status.account).toEqual({
      id: "9001",
      username: "localfirst",
      name: "Local First",
      profileImageUrl: "https://pbs.twimg.com/v.jpg",
    })
    expect(vault.read()?.account.username).toBe("localfirst")
  })

  it("connects under the twid id when every lookup route 404s (regression: 3.306.0, 2026-12-10)", async () => {
    // What Ditto 3.306.0 logged for a real sign-in: all REST 1.1 routes 404.
    const { vault, requested, logLines, manager } = connectWith(
      { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET, twid: "u%3D9001" },
      ROUTE_GONE
    )
    const status = await manager.connect()
    expect(requested).toEqual([...X_PROFILE_LOOKUP_URLS])
    expect(status.connected).toBe(true)
    // The handle is unknown: store an explicit placeholder, never "9001",
    // so nothing renders it as @9001 or links x.com/9001.
    expect(status.account).toEqual({
      id: "9001",
      username: "id:9001",
      name: "X account",
    })
    expect(vault.read()?.cookies.auth_token).toBe(AUTH_TOKEN_SECRET)
    const log = logLines.join("\n")
    expect(log).toContain("connected with the twid account id")
    expect(log).not.toContain(AUTH_TOKEN_SECRET)
    expect(log).not.toContain(CT0_SECRET)
  })

  it("never uses the twid fallback without twid, after an auth rejection, offline, or against a contradicting account", async () => {
    const cases: Array<{
      cookies: Record<string, string>
      respond: (url: string) => Response
    }> = [
      // No twid: nothing identifies the account.
      {
        cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
        respond: ROUTE_GONE,
      },
      // X rejected the session on one route.
      {
        cookies: {
          auth_token: AUTH_TOKEN_SECRET,
          ct0: CT0_SECRET,
          twid: "u%3D9001",
        },
        respond: (url) =>
          url.includes("settings.json")
            ? new Response("{}", { status: 401 })
            : ROUTE_GONE(),
      },
      // X answered with a different signed-in user than twid.
      {
        cookies: {
          auth_token: AUTH_TOKEN_SECRET,
          ct0: CT0_SECRET,
          twid: "u%3D42",
        },
        respond: (url) =>
          url.startsWith("https://x.com/i/api/graphql/")
            ? new Response(JSON.stringify(VIEWER_BODY), { status: 200 })
            : ROUTE_GONE(),
      },
    ]
    const twid9001 = {
      auth_token: AUTH_TOKEN_SECRET,
      ct0: CT0_SECRET,
      twid: "u%3D9001",
    }
    cases.push(
      // Rate limited / server errors: the routes may well still exist.
      {
        cookies: twid9001,
        respond: (url) =>
          url.includes("multi/list")
            ? new Response("{}", { status: 429 })
            : ROUTE_GONE(),
      },
      {
        cookies: twid9001,
        respond: (url) =>
          url.includes("settings.json")
            ? new Response("{}", { status: 503 })
            : ROUTE_GONE(),
      },
      // HTTP 200 carrying an explicit GraphQL authentication error.
      {
        cookies: twid9001,
        respond: (url) =>
          url.startsWith("https://x.com/i/api/graphql/")
            ? new Response(
                JSON.stringify({
                  errors: [{ code: 32, message: "Could not authenticate" }],
                }),
                { status: 200 }
              )
            : ROUTE_GONE(),
      },
      // A viewer naming another account by id only, with no handle.
      {
        cookies: twid9001,
        respond: (url) =>
          url.startsWith("https://x.com/i/api/graphql/")
            ? new Response(
                JSON.stringify({
                  data: {
                    viewer_v2: { user_results: { result: { rest_id: "42" } } },
                  },
                }),
                { status: 200 }
              )
            : ROUTE_GONE(),
      }
    )
    for (const { cookies, respond } of cases) {
      const { vault, manager } = connectWith(cookies, respond)
      await expect(manager.connect()).rejects.toMatchObject({ code: "failed" })
      expect(vault.read()).toBeNull()
    }

    // Network down for every route: X never answered.
    const vault = makeVault()
    const offline = new XLocalAuthManager({
      vault,
      runSignIn: async () => ({
        ok: true,
        cookies: {
          auth_token: AUTH_TOKEN_SECRET,
          ct0: CT0_SECRET,
          twid: "u%3D9001",
        },
      }),
      fetchImpl: async () => {
        throw new TypeError("fetch failed")
      },
      logError: () => undefined,
    })
    await expect(offline.connect()).rejects.toMatchObject({ code: "failed" })
    expect(vault.read()).toBeNull()
  })

  it("parses the viewerQuery shape and binds it to twid", () => {
    expect(parseXProfileLookup(VIEWER_BODY, "9001")).toMatchObject({
      id: "9001",
      username: "localfirst",
    })
    expect(parseXProfileLookup(VIEWER_BODY, "42")).toBeNull()
    expect(
      parseXProfileLookup({ data: { viewer_v2: { user_results: {} } } }, "9001")
    ).toBeNull()
    expect(twidFallbackAccount(null)).toBeNull()
    // An empty viewer_v2 does not hide a usable legacy viewer.
    expect(
      parseXProfileLookup(
        {
          data: {
            viewer_v2: {},
            viewer: {
              user_results: {
                result: {
                  rest_id: "9001",
                  legacy: { screen_name: "localfirst", name: "Local First" },
                },
              },
            },
          },
        },
        "9001"
      )
    ).toMatchObject({ id: "9001", username: "localfirst" })
  })

  it("stops profile lookups and keeps nothing when disconnect lands mid-lookup", async () => {
    const vault = makeVault()
    const requested: string[] = []
    let manager: XLocalAuthManager | null = null
    manager = new XLocalAuthManager({
      vault,
      runSignIn: async () => ({
        ok: true,
        cookies: {
          auth_token: AUTH_TOKEN_SECRET,
          ct0: CT0_SECRET,
          twid: "u%3D9001",
        },
      }),
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input.toString()
        requested.push(url)
        if (url.includes("/logout.json")) {
          return new Response("{}", { status: 200 })
        }
        // Disconnect while the first lookup is in flight; the fetch then
        // rejects on the aborted signal it was given.
        const signal = init?.signal
        const aborted = new Promise<never>((_, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")))
        })
        void manager!.disconnect()
        return aborted
      },
      logError: () => undefined,
    })

    await expect(manager.connect()).rejects.toMatchObject({ code: "cancelled" })
    const lookups = requested.filter((u) => !u.includes("/logout.json"))
    expect(lookups).toEqual([X_PROFILE_LOOKUP_URLS[0]])
    expect(vault.read()).toBeNull()
  })

  it("parses every profile lookup shape and refuses an account that contradicts twid", () => {
    expect(
      parseXProfileLookup({ id_str: "42", screen_name: "a", name: "A" }, null)
    ).toEqual({ id: "42", username: "a", name: "A" })
    expect(parseXProfileLookup({ screen_name: "a" }, "42")).toEqual({
      id: "42",
      username: "a",
      name: "a",
    })
    // settings.json without a twid cookie has no id to bind to.
    expect(parseXProfileLookup({ screen_name: "a" }, null)).toBeNull()
    expect(
      parseXProfileLookup({ id_str: "41", screen_name: "a" }, "42")
    ).toBeNull()
    expect(
      parseXProfileLookup(
        { users: [{ user_id: "41", screen_name: "b" }] },
        "42"
      )
    ).toBeNull()
    expect(
      parseXProfileLookup(
        {
          users: [
            { user_id: "41", screen_name: "b" },
            { user_id: "42", screen_name: "a" },
          ],
        },
        null
      )
    ).toBeNull()
    expect(
      parseXProfileLookup(
        { users: [{ user_id: "42", screen_name: "a" }] },
        null
      )
    ).toMatchObject({ id: "42", username: "a" })
    expect(parseXProfileLookup([], "42")).toBeNull()
    expect(parseXProfileLookup({ screen_name: "" }, "42")).toBeNull()
  })

  it("rejects failed/unusable verify_credentials responses without saving cookies and preserves mid-reconnect policy updates", async () => {
    const vault = makeVault()
    for (const badResponse of [
      () => new Response("unauthorized", { status: 401 }),
      () => new Response("server error", { status: 500 }),
      () =>
        new Response(JSON.stringify({ id_str: "", screen_name: "" }), {
          status: 200,
        }),
    ]) {
      const rejectedManager = new XLocalAuthManager({
        vault,
        runSignIn: async () => ({
          ok: true,
          cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
        }),
        fetchImpl: async () => badResponse(),
        logError: () => undefined,
      })

      await expect(rejectedManager.connect()).rejects.toMatchObject({
        code: "failed",
      })
      expect(vault.read()).toBeNull()
    }

    // Pre-existing session whose policy is updated while a reconnect is pending.
    vault.save({
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
      connectedAt: "2026-12-08T04:00:00.000Z",
      account: { id: "9001", username: "localfirst", name: "Local First" },
      policy: { ...DEFAULT_X_LOCAL_POLICY },
    })

    let releaseSignIn: () => void = () => undefined
    const signInGate = new Promise<void>((resolve) => {
      releaseSignIn = resolve
    })
    const reconnectManager = new XLocalAuthManager({
      vault,
      confirmPolicyDowngrade: async () => undefined,
      runSignIn: async () => {
        await signInGate
        return {
          ok: true,
          cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
        }
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            id_str: "9001",
            screen_name: "localfirst",
            name: "Local First",
          }),
          { status: 200 }
        ),
    })

    const reconnectPromise = reconnectManager.connect()
    await reconnectManager.updatePolicy({
      writeApprovalMode: "allow_autonomous",
    })
    releaseSignIn()

    const reconnected = await reconnectPromise
    expect(reconnected.policy.writeApprovalMode).toBe("allow_autonomous")
  })

  it("one-tap disconnect aborts in-flight X actions immediately, logs out session on x.com, and wipes local vault", async () => {
    const vault = makeVault()
    vault.save({
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
      connectedAt: "2026-12-08T04:00:00.000Z",
      account: { id: "9001", username: "localfirst", name: "Local First" },
      policy: { ...DEFAULT_X_LOCAL_POLICY },
    })

    const outboundHosts: string[] = []
    let logoutCalled = false
    let inFlightAborted = false
    let notifyRequestStarted: () => void = () => undefined
    const requestStarted = new Promise<void>((resolve) => {
      notifyRequestStarted = resolve
    })

    const fetchImpl: XLocalAuthFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      outboundHosts.push(new URL(url).hostname)

      if (url === "https://x.com/i/api/graphql/CreateTweet") {
        notifyRequestStarted()
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            inFlightAborted = true
            reject(new Error("aborted"))
          })
        })
      }

      if (url === "https://x.com/i/api/1.1/account/logout.json") {
        logoutCalled = true
        const headers = new Headers(init?.headers)
        expect(headers.get("cookie")).toContain(
          `auth_token=${AUTH_TOKEN_SECRET}`
        )
        expect(headers.get("x-csrf-token")).toBe(CT0_SECRET)
        return new Response(JSON.stringify({ status: "ok" }), { status: 200 })
      }

      throw new Error(`Unexpected URL: ${url}`)
    }

    const manager = new XLocalAuthManager({ vault, fetchImpl })

    const inFlight = manager.executeAuthorizedXRequest({
      url: "https://x.com/i/api/graphql/CreateTweet",
      method: "POST",
      mutating: true,
      userApproved: true,
      body: JSON.stringify({ text: "hello" }),
    })
    await requestStarted

    const disconnectResult = await manager.disconnect()
    await expect(inFlight).rejects.toThrow(/aborted/i)

    expect(inFlightAborted).toBe(true)
    expect(logoutCalled).toBe(true)
    expect(disconnectResult).toEqual({
      disconnected: true,
      revokedRemotely: true,
    })
    expect(vault.read()).toBeNull()
    expect(manager.status().connected).toBe(false)
    expect(outboundHosts.every((h) => h === "x.com")).toBe(true)

    // Disconnecting an already-empty vault does not send a logout request or report remote revocation.
    const emptyDisconnect = await manager.disconnect()
    expect(emptyDisconnect).toEqual({
      disconnected: true,
      revokedRemotely: false,
    })
  })

  it("still deletes local cookies on disconnect even if x.com logout fails, never logs cookies, and stops on shutdown()", async () => {
    const vault = makeVault()
    vault.save({
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
      connectedAt: "2026-12-08T04:00:00.000Z",
      account: { id: "9001", username: "localfirst", name: "Local First" },
      policy: { ...DEFAULT_X_LOCAL_POLICY },
    })

    const logLines: string[] = []
    const fetchImpl: XLocalAuthFetch = async () =>
      new Response(
        JSON.stringify({
          error: "failed",
          echo: `${AUTH_TOKEN_SECRET} ${CT0_SECRET}`,
        }),
        { status: 500 }
      )

    const manager = new XLocalAuthManager({
      vault,
      fetchImpl,
      logError: (msg, err) => logLines.push(`${msg} ${String(err ?? "")}`),
    })

    const res = await manager.disconnect()
    expect(res.disconnected).toBe(true)
    expect(res.revokedRemotely).toBe(false)
    expect(res.revokeErrorCode).toBe("logout_http_failed")
    expect(vault.read()).toBeNull()

    const joinedLogs = logLines.join("\n")
    expect(joinedLogs).not.toContain(AUTH_TOKEN_SECRET)
    expect(joinedLogs).not.toContain(CT0_SECRET)

    // Shutdown blocks any further local X requests.
    manager.shutdown()
    await expect(
      manager.executeAuthorizedXRequest({
        url: "https://x.com/i/api/graphql/CreateTweet",
        method: "POST",
      })
    ).rejects.toMatchObject({ code: "stopped" })
  })

  it("clearForSignOut wipes local vault immediately without blocking on remote x.com logout", async () => {
    const vault = makeVault()
    vault.save({
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
      connectedAt: "2026-12-08T04:00:00.000Z",
      account: { id: "9001", username: "localfirst", name: "Local First" },
      policy: { ...DEFAULT_X_LOCAL_POLICY },
    })

    let logoutStarted = false
    let releaseLogout: () => void = () => undefined
    const fetchImpl: XLocalAuthFetch = async () => {
      logoutStarted = true
      return new Promise<Response>((resolve) => {
        releaseLogout = () =>
          resolve(
            new Response(JSON.stringify({ status: "ok" }), { status: 200 })
          )
      })
    }

    const manager = new XLocalAuthManager({ vault, fetchImpl })

    // Must resolve immediately even though remote logout has not completed.
    await manager.clearForSignOut()

    expect(vault.read()).toBeNull()
    expect(manager.status().connected).toBe(false)
    expect(logoutStarted).toBe(true)

    // Release pending background fetch cleanly so no dangling timers remain.
    releaseLogout()
  })

  it("scopes media upload presence grants to upload.x.com /i/media/*, prompts once per session, and invalidates on release or disconnect", async () => {
    const vault = makeVault()
    vault.save({
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
      connectedAt: "2026-12-08T04:00:00.000Z",
      account: { id: "9001", username: "localfirst", name: "Local First" },
      policy: {
        writeApprovalMode: "always_ask",
        requireUserPresence: true,
      },
    })

    const presencePrompts: string[] = []
    const fetchedUrls: string[] = []
    const manager = new XLocalAuthManager({
      vault,
      canPromptUserPresence: () => true,
      promptUserPresence: async (reason) => {
        presencePrompts.push(reason)
      },
      fetchImpl: async (input) => {
        fetchedUrls.push(String(input))
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      },
    })

    // 1. Mint one presence grant for a multi-chunk media upload session.
    const grant = await manager.beginMediaUploadPresenceSession({
      userApproved: true,
      presenceReason: "upload launch-demo.mp4 to X",
    })
    expect(presencePrompts).toEqual(["upload launch-demo.mp4 to X"])

    // 2. INIT, multiple APPEND chunks, FINALIZE, and subtitles all reuse the single grant.
    for (const url of [
      "https://upload.x.com/i/media/upload.json?command=INIT",
      "https://upload.x.com/i/media/upload.json?command=APPEND&segment_index=0",
      "https://upload.x.com/i/media/upload.json?command=APPEND&segment_index=1",
      "https://upload.x.com/i/media/upload.json?command=FINALIZE",
      "https://upload.x.com/i/media/subtitles/create.json",
    ]) {
      const res = await manager.executeAuthorizedXRequest({
        url,
        method: "POST",
        mutating: true,
        userApproved: true,
        presenceGrant: grant,
      })
      expect(res.ok).toBe(true)
    }
    expect(presencePrompts).toHaveLength(1)

    // 3. The media grant MUST NOT bypass Touch ID for unrelated x.com write endpoints.
    await manager.executeAuthorizedXRequest({
      url: "https://x.com/i/api/graphql/CreateTweet",
      method: "POST",
      mutating: true,
      userApproved: true,
      presenceGrant: grant,
      presenceReason: "post tweet",
    })
    expect(presencePrompts).toEqual([
      "upload launch-demo.mp4 to X",
      "post tweet",
    ])

    // 4. After release, media upload requests prompt again.
    grant.release()
    await manager.executeAuthorizedXRequest({
      url: "https://upload.x.com/i/media/upload.json?command=INIT",
      method: "POST",
      mutating: true,
      userApproved: true,
      presenceGrant: grant,
      presenceReason: "second upload",
    })
    expect(presencePrompts).toHaveLength(3)
    expect(fetchedUrls).toHaveLength(7)
  })

  it("does not allow a grant minted while requireUserPresence is false to bypass a later-enabled presence policy", async () => {
    const vault = makeVault()
    vault.save({
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
      connectedAt: "2026-12-08T04:00:00.000Z",
      account: { id: "9001", username: "localfirst", name: "Local First" },
      policy: {
        writeApprovalMode: "always_ask",
        requireUserPresence: false,
      },
    })

    let promptCount = 0
    const manager = new XLocalAuthManager({
      vault,
      canPromptUserPresence: () => true,
      promptUserPresence: async () => {
        promptCount++
      },
      fetchImpl: async () =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    })

    const unpromptedGrant = await manager.beginMediaUploadPresenceSession({
      userApproved: true,
    })
    expect(promptCount).toBe(0)

    // User enables requireUserPresence after the grant was obtained.
    await manager.updatePolicy({ requireUserPresence: true })

    await manager.executeAuthorizedXRequest({
      url: "https://upload.x.com/i/media/upload.json?command=INIT",
      method: "POST",
      mutating: true,
      userApproved: true,
      presenceGrant: unpromptedGrant,
    })
    expect(promptCount).toBe(1)
  })

  it("keeps distinct logins, policies and the selected account across restarts and removes only the selected login", async () => {
    const vault = makeVault()
    let id = "111"
    const manager = new XLocalAuthManager({
      vault,
      runSignIn: async () => ({
        ok: true,
        cookies: {
          auth_token: "secret-" + id,
          ct0: CT0_SECRET,
          twid: "u%3D" + id,
        },
      }),
      confirmPolicyDowngrade: async () => {},
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            id_str: id,
            screen_name: "user" + id,
            name: "Test",
          }),
          { status: 200 }
        ),
    })
    await manager.connect()
    await manager.updatePolicy({ writeApprovalMode: "allow_autonomous" })
    id = "222"
    await manager.connect()
    const status = await manager.connect()
    expect(status.accounts?.map((item) => item.id)).toEqual(["222", "111"])
    expect(JSON.stringify(status)).not.toContain("secret-")
    expect(status.policy.writeApprovalMode).toBe("always_ask")
    expect(manager.selectAccount("111").policy.writeApprovalMode).toBe(
      "allow_autonomous"
    )
    await expect(manager.disconnect("222")).rejects.toMatchObject({
      code: "not_connected",
    })
    await expect(
      manager.updatePolicy({ accountId: "222", requireUserPresence: true })
    ).rejects.toMatchObject({ code: "not_connected" })
    const reopened = new XLocalVault(vault.dir, makeFakeCipher(), "darwin")
    expect(reopened.read()?.account.id).toBe("111")
    await manager.disconnect()
    expect(reopened.readAll().map((item) => item.account.id)).toEqual(["222"])
    expect(() => manager.selectAccount("111")).toThrow()
    await manager.clearForSignOut()
    expect(reopened.readAll()).toEqual([])
  })

  it("keeps an explicit sender across default changes and cancels only the removed sender", async () => {
    const vault = makeVault()
    for (const id of ["111", "222"])
      vault.save({
        account: { id, username: "user" + id, name: "Test" },
        cookies: { auth_token: id, ct0: CT0_SECRET },
        connectedAt: new Date().toISOString(),
        policy: DEFAULT_X_LOCAL_POLICY,
      })
    const signals: AbortSignal[] = []
    const manager = new XLocalAuthManager({
      vault,
      runSignIn: async () => ({ ok: false, code: "closed" }),
      fetchImpl: async (url, init) => {
        if (String(url).endsWith("/test")) signals.push(init!.signal!)
        return new Response("ok")
      },
    })
    const request = () =>
      manager.executeAuthorizedXRequest({ url: "https://api.x.com/test" })
    await manager.withSender("222", async () => {
      await request()
      manager.selectAccount("111")
      await manager.withSender("111", async () => {
        await request()
        const original = vault.read()!
        await manager.disconnect("111")
        vault.save(original)
        await expect(manager.withSender("111", request)).rejects.toMatchObject({
          code: "cancelled",
        })
        expect(signals[1]?.aborted).toBe(true)
        await expect(request()).rejects.toMatchObject({ code: "cancelled" })
      })
      expect(signals[0]?.aborted).toBe(false)
      await request()
      await manager.clearForSignOut()
      expect(signals[2]?.aborted).toBe(true)
    })
  })
  it("uses a public page for HTTP 200, coalesces readers, and independently verifies the selected sender on approval", async () => {
    const vault = makeVault()
    const id = "1243254318637223936"
    vault.save({
      account: twidFallbackAccount(id)!,
      connectedAt: new Date().toISOString(),
      policy: DEFAULT_X_LOCAL_POLICY,
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
    })
    const lookupProfile = vi.fn(
      async (): Promise<string | undefined> => "Selected"
    )
    const manager = new XLocalAuthManager({
      vault,
      fetchImpl: async () => new Response(null, { status: 200 }),
      lookupProfile,
    })
    const [a, b] = await Promise.all([
      manager.statusWithHandles(),
      manager.statusWithHandles(),
    ])
    expect(a.account?.username).toBe("Selected")
    expect(b.accounts?.[0].username).toBe("Selected")
    expect(lookupProfile).toHaveBeenCalledTimes(1)
    expect(lookupProfile).toHaveBeenCalledWith(id, expect.any(AbortSignal))
    const verified = await manager.withSender(id, () =>
      manager.authorizeBrowserReply(true, "selected", "approve")
    )
    expect(verified.handle).toBe("Selected")
    expect(lookupProfile).toHaveBeenCalledTimes(2)
    lookupProfile.mockResolvedValueOnce(undefined)
    expect(
      (await manager.statusWithHandles({ forReply: true })).account?.username
    ).toBe("Selected")
    await expect(
      manager.withSender(id, () =>
        manager.authorizeBrowserReply(true, "selected", "approve")
      )
    ).rejects.toThrow("Nothing was sent")
    expect(manager.status().account?.username).toBe("Selected")
    lookupProfile.mockResolvedValueOnce("other")
    await expect(
      manager.withSender(id, () =>
        manager.authorizeBrowserReply(true, "selected", "approve")
      )
    ).rejects.toThrow("label changed")
    expect(manager.status().account?.username).toBe("id:" + id)
    await manager.clearForSignOut()
    expect(verified.signal.aborted).toBe(true)
    expect(verified.check).toThrow()
  })
  it("lets an explicit reply retry a temporarily unresolved account before the display cooldown expires", async () => {
    const vault = makeVault()
    vault.save({
      account: twidFallbackAccount("111")!,
      connectedAt: new Date().toISOString(),
      policy: DEFAULT_X_LOCAL_POLICY,
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
    })
    const lookupProfile = vi
      .fn(async (): Promise<string | undefined> => "resolved")
      .mockResolvedValueOnce(undefined)
    const manager = new XLocalAuthManager({
      vault,
      fetchImpl: async () => new Response(null, { status: 200 }),
      lookupProfile,
    })
    expect((await manager.statusWithHandles()).account?.username).toBe("id:111")
    expect(
      (await manager.statusWithHandles({ forReply: true })).account?.username
    ).toBe("resolved")
  })
  it("resolves existing fallback accounts once across simultaneous readers without sending credentials or switching accounts", async () => {
    const vault = makeVault()
    for (const id of ["111", "222"])
      vault.save({
        account: twidFallbackAccount(id)!,
        connectedAt: new Date().toISOString(),
        policy: DEFAULT_X_LOCAL_POLICY,
        cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
      })
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(init?.method).toBe("HEAD")
      expect(init?.credentials).toBe("omit")
      expect(init?.redirect).toBe("manual")
      expect(init?.headers).toBeUndefined()
      return new Response(null, {
        status: 307,
        headers: {
          location: String(url).endsWith("/111")
            ? "/first_user"
            : "https://x.com/SecondUser",
        },
      })
    })
    const manager = new XLocalAuthManager({ vault, fetchImpl })
    const [first, second] = await Promise.all([
      manager.statusWithHandles(),
      manager.statusWithHandles(),
    ])
    expect(first).toEqual(second)
    expect(first.account?.username).toBe("SecondUser")
    expect(first.accounts?.map((account) => account.username)).toEqual([
      "SecondUser",
      "first_user",
    ])
    expect(manager.status({ stored: true }).account?.username).toBe("id:222")
    expect(vault.read()?.account.username).toBe("id:222")
    expect(manager.selectAccount("111").account?.username).toBe("first_user")
    expect((await manager.statusWithHandles()).account?.id).toBe("111")
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "https://x.com/i/user/222",
      "https://x.com/i/user/111",
    ])
  })

  it.each([
    "/login",
    "/i/flow/login",
    "/home",
    "https://example.org/fake",
    "//x.com/fake",
    "/invalid-name",
    "/123",
    "/fake?next=/login",
    "/too_long_handle_123",
  ])(
    "ignores non-profile redirects to %s and retries after a cooldown",
    async (location) => {
      const vault = makeVault()
      vault.save({
        account: twidFallbackAccount("111")!,
        connectedAt: new Date().toISOString(),
        policy: DEFAULT_X_LOCAL_POLICY,
        cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
      })
      let now = 0
      const fetchImpl = vi.fn(
        async () =>
          new Response(null, {
            status: 307,
            headers: { location: now ? "/verified_user" : location },
          })
      )
      const manager = new XLocalAuthManager({
        vault,
        fetchImpl,
        now: () => now,
      })
      expect((await manager.statusWithHandles()).account?.username).toBe(
        "id:111"
      )
      await manager.statusWithHandles()
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      now = 31_000
      expect((await manager.statusWithHandles()).account?.username).toBe(
        "verified_user"
      )
    }
  )

  it("does not resurrect accounts disconnected during lookup", async () => {
    const vault = makeVault()
    vault.save({
      account: twidFallbackAccount("111")!,
      connectedAt: new Date().toISOString(),
      policy: DEFAULT_X_LOCAL_POLICY,
      cookies: { auth_token: AUTH_TOKEN_SECRET, ct0: CT0_SECRET },
    })
    const manager = new XLocalAuthManager({
      vault,
      fetchImpl: async () =>
        new Response(null, { status: 307, headers: { location: "/former" } }),
    })
    const pending = manager.statusWithHandles()
    await manager.clearForSignOut()
    expect((await pending).account).toBeNull()
    expect(manager.status().accounts).toEqual([])
  })
})
