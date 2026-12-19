import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({
  app: { getPath: () => tmpdir() },
  dialog: {
    showMessageBox: vi.fn(async () => ({ response: 1 })),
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

import { ipcMain } from "electron"
import type { SecretCipher } from "./localWallet"
import { type XLocalAuthFetch, XLocalAuthManager } from "./xLocalAuth"
import { DEFAULT_X_LOCAL_POLICY, XLocalVault } from "./xLocalVault"
import {
  PINNED_X_GRAPHQL_OPERATION_IDS,
  X_RESOLUTION_REUSE_MS,
  XGraphqlOperationIds,
} from "./xGraphqlOperations"
import {
  FileXWriteProposalLedger,
  MemoryXWriteProposalLedger,
  registerXWriteService,
  X_CREATE_NOTE_TWEET_QUERY_ID,
  X_CREATE_RETWEET_QUERY_ID,
  X_CREATE_TWEET_QUERY_ID,
  X_TWEET_MUTATION_PROVIDED_VARIABLES,
  X_WEB_CREATE_NOTE_TWEET_URL,
  X_WEB_CREATE_RETWEET_URL,
  X_WEB_CREATE_TWEET_URL,
  type XWriteConfirmationSummary,
  XWriteService,
  XWriteServiceError,
} from "./xWriteService"

function makeFakeCipher(): SecretCipher {
  return {
    isEncryptionAvailable: () => true,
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

const AUTH_TOKEN_COOKIE = "x_auth_token_MAIN_PROCESS_ONLY_881122"
const CT0_COOKIE = "x_ct0_csrf_MAIN_PROCESS_ONLY_334455"
const DM_PIN_SECRET = "4829"

describe("XWriteService (Electron main process + XLocalAuthManager)", () => {
  const tempDirs: string[] = []

  const makeTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "ditto-x-write-"))
    tempDirs.push(dir)
    return dir
  }

  const makeSeededAuthManager = (opts?: {
    fetchImpl?: XLocalAuthFetch
    writeApprovalMode?: "always_ask" | "allow_autonomous"
    requireUserPresence?: boolean
    promptUserPresence?: (reason: string) => Promise<void>
    logError?: (msg: string) => void
  }) => {
    const dir = makeTempDir()
    const vault = new XLocalVault(dir, makeFakeCipher(), "darwin")
    vault.save({
      connectedAt: new Date().toISOString(),
      account: {
        id: "100200300",
        username: "localfounder",
        name: "Local Founder",
      },
      cookies: {
        auth_token: AUTH_TOKEN_COOKIE,
        ct0: CT0_COOKIE,
      },
      policy: {
        ...DEFAULT_X_LOCAL_POLICY,
        writeApprovalMode: opts?.writeApprovalMode ?? "always_ask",
        requireUserPresence: opts?.requireUserPresence ?? false,
      },
    })
    return new XLocalAuthManager({
      vault,
      fetchImpl: opts?.fetchImpl,
      canPromptUserPresence: () => true,
      promptUserPresence: opts?.promptUserPresence ?? (async () => {}),
      logError: opts?.logError ?? (() => {}),
    })
  }

  it.each(["ok", "lost", "mismatch", "denied"])(
    "routes approved text replies through browser with account and ledger checks (%s)",
    async (mode) => {
      const fetchImpl = vi.fn(
        async () =>
          new Response(null, {
            status: 307,
            headers: {
              location: mode === "mismatch" ? "/other" : "/localfounder",
            },
          })
      )
      const promptUserPresence = vi.fn(async () => {})
      const authManager = makeSeededAuthManager({
        fetchImpl,
        requireUserPresence: true,
        promptUserPresence,
      })
      const ledger = new FileXWriteProposalLedger(
        join(makeTempDir(), "browser-ledger.json")
      )
      const send = vi.fn(
        async (input: import("./xBrowserReply").BrowserReply) => {
          expect(input.handle).toBe("localfounder")
          expect(input.text).toBe("hello")
          expect(input.targetPostId).toBe("2133977087069344236")
          input.beforeClick()
          if (mode === "lost") throw new Error("lost receipt")
          return "2222"
        }
      )
      const service = new XWriteService({
        authManager,
        ledger,
        browserReply: { send },
        confirmWriteAction: async () => mode !== "denied",
      })
      const request = {
        proposalId: "browser-test-123",
        action: "reply_post" as const,
        senderAccountId: "100200300",
        text: "hello",
        targetPostId: "2133977087069344236",
      }
      if (mode === "ok") {
        expect((await service.execute(request)).postUrl).toBe(
          "https://x.com/localfounder/status/2222"
        )
        expect(ledger.get(request.proposalId)?.outcome).toBe("confirmed")
      } else {
        await expect(service.execute(request)).rejects.toBeDefined()
        if (mode === "lost")
          await expect(service.execute(request)).rejects.toMatchObject({
            code: "outcome_uncertain",
          })
        else expect(ledger.get(request.proposalId)).toBeNull()
      }
      expect(send).toHaveBeenCalledTimes(
        mode === "ok" || mode === "lost" ? 1 : 0
      )
      expect(promptUserPresence).toHaveBeenCalledTimes(send.mock.calls.length)
      expect(fetchImpl).toHaveBeenCalledTimes(mode === "denied" ? 0 : 1)
      if (mode !== "denied")
        expect(fetchImpl).toHaveBeenCalledWith(
          "https://x.com/i/user/100200300",
          expect.objectContaining({ method: "HEAD", credentials: "omit" })
        )
    }
  )

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
    vi.mocked(ipcMain.handle).mockReset()
  })

  it("sends posts the way x.com's web client does: live persisted mutation ids, { queryId, variables }, provided variables, no stale variables", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    const fetchImpl: XLocalAuthFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      calls.push({ url, body: JSON.parse(String(init?.body)) })
      const key = url.includes("createTweetNoteTweetMutation")
        ? "notetweet_create"
        : "create_tweet"
      return new Response(
        JSON.stringify({
          data: { [key]: { tweet_results: { result: { rest_id: "4242" } } } },
        }),
        { status: 200 }
      )
    }
    const service = new XWriteService({
      authManager: makeSeededAuthManager({
        fetchImpl,
        writeApprovalMode: "allow_autonomous",
      }),
    })

    expect(X_WEB_CREATE_TWEET_URL).toBe(
      `https://api.x.com/graphql/${X_CREATE_TWEET_QUERY_ID}/CreateTweet`
    )
    expect(X_WEB_CREATE_RETWEET_URL).toBe(
      `https://api.x.com/graphql/${X_CREATE_RETWEET_QUERY_ID}/CreateRetweet`
    )
    // The placeholder ids x.com never served must not come back.
    expect(X_WEB_CREATE_TWEET_URL).not.toContain("/CreateTweet/CreateTweet")

    const post = await service.execute({
      action: "create_post",
      text: "Short post",
      replySettings: "following",
    })
    expect(post.postId).toBe("4242")
    expect(calls[0]!.url).toBe(X_WEB_CREATE_TWEET_URL)
    expect(calls[0]!.body).toEqual({
      queryId: X_CREATE_TWEET_QUERY_ID,
      variables: {
        tweet_text: "Short post",
        media: { media_entities: [], possibly_sensitive: false },
        semantic_annotation_ids: [],
        conversation_control: { mode: "following" },
        ...X_TWEET_MUTATION_PROVIDED_VARIABLES,
      },
    })
    expect(Object.keys(X_TWEET_MUTATION_PROVIDED_VARIABLES)).toHaveLength(12)

    // Above the standard limit, posts go through the long-post mutation and
    // its `notetweet_create` response still yields the post id.
    const longText = "a".repeat(281)
    const long = await service.execute({
      action: "create_post",
      text: longText,
    })
    expect(long.postId).toBe("4242")
    expect(calls[1]!.url).toBe(X_WEB_CREATE_NOTE_TWEET_URL)
    expect(calls[1]!.body.queryId).toBe(X_CREATE_NOTE_TWEET_QUERY_ID)
    expect(
      (calls[1]!.body.variables as Record<string, unknown>).tweet_text
    ).toBe(longText)

    for (const call of calls) {
      expect(JSON.stringify(call.body)).not.toContain("dark_request")
      expect(call.body).not.toHaveProperty("features")
    }
  })

  it("re-reads rotated mutation ids from x.com once when X answers 404, and posts with the new id", async () => {
    const urls: string[] = []
    const bodies: Array<Record<string, unknown>> = []
    const fetchImpl: XLocalAuthFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      urls.push(url)
      bodies.push(JSON.parse(String(init?.body)))
      if (
        url !== "https://api.x.com/graphql/NewRotatedCreateTweetId1/CreateTweet"
      ) {
        return new Response("", { status: 404 })
      }
      return new Response(
        JSON.stringify({
          data: {
            create_tweet: { tweet_results: { result: { rest_id: "77" } } },
          },
        }),
        { status: 200 }
      )
    }
    const resolve = vi.fn(async () => ({
      ...PINNED_X_GRAPHQL_OPERATION_IDS,
      CreateTweet: "NewRotatedCreateTweetId1",
    }))
    const ledger = new FileXWriteProposalLedger(
      join(makeTempDir(), "ledger.json")
    )
    const service = new XWriteService({
      authManager: makeSeededAuthManager({
        fetchImpl,
        writeApprovalMode: "allow_autonomous",
      }),
      ledger,
      operationIds: new XGraphqlOperationIds({ resolve }),
    })
    const receipt = await service.execute({
      proposalId: "prop-rotated-1",
      action: "reply_post",
      targetPostId: "2130000000000000001",
      text: "after an x.com deploy",
    })
    expect(receipt.postId).toBe("77")
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(urls).toEqual([
      X_WEB_CREATE_TWEET_URL,
      "https://api.x.com/graphql/NewRotatedCreateTweetId1/CreateTweet",
    ])
    expect(bodies[1]!.variables).toMatchObject({
      reply: { in_reply_to_tweet_id: "2130000000000000001" },
    })
    expect(bodies[1]!.queryId).toBe("NewRotatedCreateTweetId1")
    expect(ledger.get("prop-rotated-1")?.outcome).toBe("confirmed")

    // Later posts reuse the resolved id without another resolution.
    await service.execute({ action: "create_post", text: "second" })
    expect(urls.at(-1)).toContain("/NewRotatedCreateTweetId1/CreateTweet")
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it("retries with an id another write already rotated, without walking the bundle again", async () => {
    const urls: string[] = []
    const resolve = vi.fn(async () => ({
      ...PINNED_X_GRAPHQL_OPERATION_IDS,
      CreateTweet: "RotatedByOtherWrite0001",
    }))
    const operationIds = new XGraphqlOperationIds({ resolve })
    const fetchImpl: XLocalAuthFetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString()
      urls.push(url)
      if (url.includes(`/${X_CREATE_TWEET_QUERY_ID}/`)) {
        // Another write handled its own 404 and rotated the id while this
        // request (sent with the old id) was in flight.
        await operationIds.refresh("CreateTweet")
        return new Response("", { status: 404 })
      }
      return new Response(
        JSON.stringify({
          data: {
            create_tweet: { tweet_results: { result: { rest_id: "88" } } },
          },
        }),
        { status: 200 }
      )
    }
    const service = new XWriteService({
      authManager: makeSeededAuthManager({
        fetchImpl,
        writeApprovalMode: "allow_autonomous",
      }),
      operationIds,
    })
    const receipt = await service.execute({
      action: "create_post",
      text: "raced",
    })
    expect(receipt.postId).toBe("88")
    expect(urls).toEqual([
      X_WEB_CREATE_TWEET_URL,
      "https://api.x.com/graphql/RotatedByOtherWrite0001/CreateTweet",
    ])
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it("surfaces a failed id re-read as an explicit rejection: one request, nothing posted, proposal released", async () => {
    const urls: string[] = []
    const fetchImpl: XLocalAuthFetch = async (input) => {
      urls.push(typeof input === "string" ? input : input.toString())
      return new Response("", { status: 404 })
    }
    for (const resolve of [
      async () => {
        throw new Error("x.com unreachable")
      },
      // x.com still defines the same id: the 404 is X's own answer.
      async () => ({ ...PINNED_X_GRAPHQL_OPERATION_IDS }),
    ]) {
      urls.length = 0
      const ledger = new FileXWriteProposalLedger(
        join(makeTempDir(), "ledger.json")
      )
      const service = new XWriteService({
        authManager: makeSeededAuthManager({
          fetchImpl,
          writeApprovalMode: "allow_autonomous",
        }),
        ledger,
        operationIds: new XGraphqlOperationIds({ resolve }),
      })
      const failure = service.execute({
        proposalId: "prop-unresolved-1",
        action: "repost",
        targetPostId: "222333444",
      })
      await expect(failure).rejects.toMatchObject({
        code: "x_api_error",
        explicitRejection: true,
      })
      expect(urls).toEqual([X_WEB_CREATE_RETWEET_URL])
      expect(ledger.get("prop-unresolved-1")).toBeNull()
    }
  })

  it("stops after a second reply 404 and preserves the target and Relay variables", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    const logs: string[] = []
    const rotatedCreateTweetId = "NwgCWZ8TWUGzqDDvW7Mutg"
    const rotatedNoteTweetId = "qJ36swe5I4QXu2dKB5PBpA"
    const targetPostId = "2130000000000000001"
    let now = 1_797_022_000_000

    const fetchImpl: XLocalAuthFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      calls.push({ url, body: JSON.parse(String(init?.body)) })
      return new Response("", { status: 404 })
    }
    const resolve = vi.fn(async () => ({
      ...PINNED_X_GRAPHQL_OPERATION_IDS,
      CreateTweet: rotatedCreateTweetId,
      createTweetNoteTweetMutation: rotatedNoteTweetId,
    }))
    const ledger = new FileXWriteProposalLedger(
      join(makeTempDir(), "reply-404-ledger.json")
    )
    const service = new XWriteService({
      authManager: makeSeededAuthManager({
        fetchImpl,
        writeApprovalMode: "always_ask",
      }),
      confirmWriteAction: async () => true,
      ledger,
      operationIds: new XGraphqlOperationIds({ resolve, now: () => now }),
      logError: (msg) => logs.push(msg),
      now: () => now,
    })

    await expect(
      service.execute({
        proposalId: "prop-reply-404-repro",
        action: "reply_post",
        targetPostId,
        text: "Great recap, thanks for having us on!",
      })
    ).rejects.toMatchObject({
      code: "x_api_error",
      message:
        "X rejected the request: HTTP 404 [POST api.x.com/graphql CreateTweet, attempt 2, empty]",
      explicitRejection: true,
      httpStatus: 404,
    })

    // First attempt hits the stale pinned id, then refreshes and retries once
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(calls.map((c) => c.url)).toEqual([
      X_WEB_CREATE_TWEET_URL,
      `https://api.x.com/graphql/${rotatedCreateTweetId}/CreateTweet`,
    ])

    // Both attempts preserve the 19-digit target post ID as a string, omit
    // conversation_control, and include the current Relay flags.
    const retryVariables = calls[1]!.body.variables as Record<string, unknown>
    expect(calls[1]!.body.queryId).toBe(rotatedCreateTweetId)
    expect(retryVariables.reply).toEqual({
      in_reply_to_tweet_id: targetPostId,
      exclude_reply_user_ids: [],
    })
    expect(retryVariables.media).toEqual({
      media_entities: [],
      possibly_sensitive: false,
    })
    expect(retryVariables).not.toHaveProperty("conversation_control")
    expect(retryVariables).toMatchObject({
      __relay_internal__pv__composerv2enabledrelayprovider: false,
      __relay_internal__pv__brandpartnerlabelenabledrelayprovider: false,
      __relay_internal__pv__brandpartnerreviewenabledrelayprovider: false,
      __relay_internal__pv__xclientsfeaturestweetcomponentsmediavideochaptersfetchenabledrelayprovider: false,
    })
    expect(calls[0]!.body.variables).toEqual(retryVariables)

    // Explicit 404 releases the proposal ledger entry so nothing is locked as sent.
    expect(ledger.get("prop-reply-404-repro")).toBeNull()
    expect(logs).toEqual([
      "X local write returned HTTP 404 [POST api.x.com/graphql CreateTweet, attempt 1, empty]",
      "X CreateTweet id rotated; retrying with x.com's current id",
      "X local write returned HTTP 404 [POST api.x.com/graphql CreateTweet, attempt 2, empty]",
    ])

    // A second approval click within the 60s reuse window reuses the cached
    // rotated id without another bundle walk and surfaces the same HTTP 404.
    now += Math.floor(X_RESOLUTION_REUSE_MS / 2)
    await expect(
      service.execute({
        proposalId: "prop-reply-404-repro",
        action: "reply_post",
        targetPostId,
        text: "Great recap, thanks for having us on!",
      })
    ).rejects.toMatchObject({
      code: "x_api_error",
      message:
        "X rejected the request: HTTP 404 [POST api.x.com/graphql CreateTweet, attempt 1, empty]",
      explicitRejection: true,
      httpStatus: 404,
    })
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(3)
    expect(calls[2]!.url).toBe(
      `https://api.x.com/graphql/${rotatedCreateTweetId}/CreateTweet`
    )
    expect(ledger.get("prop-reply-404-repro")).toBeNull()
  })

  it("enforces main-process confirmation under always_ask and routes GraphQL and REST writes to their respective X hosts", async () => {
    const calls: Array<{
      url: string
      method: string
      body?: string
      cookie?: string
      csrf?: string
    }> = []
    const confirmations: XWriteConfirmationSummary[] = []
    const fetchImpl: XLocalAuthFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      const headers = new Headers(init?.headers)
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
        cookie: headers.get("cookie") ?? undefined,
        csrf: headers.get("x-csrf-token") ?? undefined,
      })
      if (url.includes("/users/show.json")) {
        return new Response(JSON.stringify({ id_str: "555666777" }), {
          status: 200,
        })
      }
      if (url.includes("/CreateRetweet")) {
        return new Response(JSON.stringify({ data: { create_retweet: {} } }), {
          status: 200,
        })
      }
      if (url.includes("/dm/new2.json")) {
        return new Response(
          JSON.stringify({
            entries: [
              {
                message: {
                  id: "dm-evt-99",
                  conversation_id: "100200300-555666777",
                },
              },
            ],
          }),
          { status: 200 }
        )
      }
      return new Response(
        JSON.stringify({
          data: {
            create_tweet: {
              tweet_results: { result: { rest_id: "999888777" } },
            },
          },
        }),
        { status: 200 }
      )
    }

    const authManager = makeSeededAuthManager({
      fetchImpl,
      writeApprovalMode: "always_ask",
    })

    // Without main-process confirmWriteAction, always_ask fails closed
    const serviceNoConfirm = new XWriteService({ authManager })
    await expect(
      serviceNoConfirm.execute({
        action: "create_post",
        text: "Should never run without main-process confirmation",
      })
    ).rejects.toMatchObject({ code: "approval_required" })
    expect(calls).toHaveLength(0)

    // Declining native dialog refuses before any HTTP call
    const serviceDeclined = new XWriteService({
      authManager,
      confirmWriteAction: async () => false,
    })
    await expect(
      serviceDeclined.execute({
        action: "create_post",
        text: "Declined in native dialog",
      })
    ).rejects.toMatchObject({ code: "approval_required" })
    expect(calls).toHaveLength(0)

    const service = new XWriteService({
      authManager,
      confirmWriteAction: async (summary) => {
        confirmations.push(summary)
        return true
      },
    })

    // 1. Create post
    const post = await service.execute({
      proposalId: "prop-post-1",
      action: "create_post",
      text: "Hello from local x.com session!",
      replySettings: "following",
    })
    expect(post.postId).toBe("999888777")
    expect(post.postUrl).toBe("https://x.com/i/web/status/999888777")

    // 2. Reply post
    const reply = await service.execute({
      proposalId: "prop-reply-1",
      action: "reply_post",
      targetPostId: "111222333",
      text: "Great point",
    })
    expect(reply.targetPostId).toBe("111222333")
    expect(confirmations[1]?.targetLabel).toBe("Post #111222333")
    expect(
      JSON.parse(calls[1]!.body!).variables.reply.in_reply_to_tweet_id
    ).toBe("111222333")

    // 3. Repost
    const repost = await service.execute({
      proposalId: "prop-repost-1",
      action: "repost",
      targetPostId: "222333444",
    })
    expect(repost.reposted).toBe(true)
    expect(JSON.parse(calls[2]!.body!)).toEqual({
      queryId: X_CREATE_RETWEET_QUERY_ID,
      variables: { tweetId: "222333444" },
    })

    // 4. Quote post
    await service.execute({
      proposalId: "prop-quote-1",
      action: "quote_post",
      targetPostId: "333444555",
      text: "Adding thoughts",
    })
    expect(JSON.parse(calls[3]!.body!).variables.attachment_url).toBe(
      "https://x.com/i/web/status/333444555"
    )

    // 5. Standard DM — resolves handle BEFORE confirmation dialog and omits DM text from receipt
    const dmSecret = "PRIVATE_DM_BODY_NEVER_RETURNED_9911"
    const dm = await service.execute({
      proposalId: "prop-dm-1",
      action: "send_dm",
      recipientHandle: "@alice",
      text: dmSecret,
    })
    expect(dm.dmEventId).toBe("dm-evt-99")
    expect(dm.dmContentOmitted).toBe(true)
    expect(confirmations[4]?.targetLabel).toBe("@alice (User ID 555666777)")
    expect(confirmations[4]?.text).toBe(dmSecret)
    const dmJson = JSON.stringify(dm)
    expect(dmJson).not.toContain(dmSecret)
    expect(dmJson).not.toContain(AUTH_TOKEN_COOKIE)
    expect(dmJson).not.toContain(CT0_COOKIE)

    // Only persisted mutations use the API origin.
    for (const c of calls) {
      expect(new URL(c.url).origin).toBe(
        c.url.includes("/graphql/") ? "https://api.x.com" : "https://x.com"
      )
      expect(c.cookie).toContain(AUTH_TOKEN_COOKIE)
      expect(c.csrf).toBe(CT0_COOKIE)
    }
  })

  it("ignores renderer-supplied userApproved: true over IPC under always_ask", async () => {
    const fetchSpy = vi.fn()
    const authManager = makeSeededAuthManager({
      fetchImpl: fetchSpy as unknown as XLocalAuthFetch,
      writeApprovalMode: "always_ask",
    })
    const confirmSpy = vi.fn(async () => false)

    registerXWriteService({
      authManager,
      trustedSender: () => true,
      isQuitting: () => false,
      logError: () => {},
      confirmWriteAction: confirmSpy,
    })

    const handler = vi.mocked(ipcMain.handle).mock.calls[0]?.[1]
    expect(handler).toBeTypeOf("function")

    const res = await handler!({} as never, "execute", {
      action: "create_post",
      text: "Spoofed renderer write",
      userApproved: true,
    } as never)

    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(res).toMatchObject({ ok: false, code: "approval_required" })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("treats HTTP 200 GraphQL error bodies as failed writes and only classifies PIN errors for DMs", async () => {
    let mode:
      | "graphql_200_error"
      | "non_dm_encrypted_media_400"
      | "dm_pin_403" = "graphql_200_error"

    const fetchImpl: XLocalAuthFetch = async () => {
      if (mode === "graphql_200_error") {
        return new Response(
          JSON.stringify({
            errors: [{ message: "Status is a duplicate.", code: 187 }],
          }),
          { status: 200 }
        )
      }
      if (mode === "non_dm_encrypted_media_400") {
        return new Response(
          JSON.stringify({
            errors: [{ message: "Unsupported encrypted media payload" }],
          }),
          { status: 400 }
        )
      }
      return new Response(
        JSON.stringify({
          errors: [{ message: "DM PIN required for encrypted session" }],
        }),
        { status: 403 }
      )
    }

    const authManager = makeSeededAuthManager({ fetchImpl })
    const service = new XWriteService({
      authManager,
      confirmWriteAction: async () => true,
    })

    await expect(
      service.execute({
        action: "create_post",
        text: "Duplicate post test",
      })
    ).rejects.toMatchObject({ code: "x_api_error" })

    await expect(
      service.execute({
        action: "repost",
        targetPostId: "123456789",
      })
    ).rejects.toMatchObject({ code: "x_api_error" })

    // Non-DM 400 mentioning "encrypted" must stay x_api_error, never x_dm_pin_required
    mode = "non_dm_encrypted_media_400"
    await expect(
      service.execute({
        action: "create_post",
        text: "Post with media error",
      })
    ).rejects.toMatchObject({ code: "x_api_error" })

    // DM 403 mentioning "PIN" maps to x_dm_pin_required
    mode = "dm_pin_403"
    await expect(
      service.execute({
        action: "send_dm",
        dmConversationId: "100-200",
        text: "Hello",
      })
    ).rejects.toMatchObject({ code: "x_dm_pin_required" })
  })

  it("rejects DMs with multiple recipient identifiers and persists durable proposalId dedupe without DM text", async () => {
    const ledgerDir = makeTempDir()
    const ledgerPath = join(ledgerDir, "ledger.json")
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            entries: [{ message: { id: "dm-77", conversation_id: "conv-1" } }],
          }),
          { status: 200 }
        )
    )
    const authManager = makeSeededAuthManager({
      fetchImpl: fetchSpy as unknown as XLocalAuthFetch,
    })
    const service1 = new XWriteService({
      authManager,
      confirmWriteAction: async () => true,
      ledger: new FileXWriteProposalLedger(ledgerPath),
    })

    // Conflicting multiple recipient fields rejected before any network call
    await expect(
      service1.execute({
        proposalId: "prop-ambig-1",
        action: "send_dm",
        recipientHandle: "@alice",
        dmConversationId: "attacker-conv",
        text: "Secret",
      })
    ).rejects.toMatchObject({ code: "invalid_request" })
    expect(fetchSpy).not.toHaveBeenCalled()

    // Execute once and record in durable ledger
    const dmBody = "NEVER_WRITE_DM_BODY_TO_LEDGER_FILE"
    const receipt = await service1.execute({
      proposalId: "prop-dedupe-1",
      action: "send_dm",
      dmConversationId: "conv-1",
      text: dmBody,
    })
    expect(receipt.dmEventId).toBe("dm-77")
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // Ledger file on disk must not contain DM plaintext
    const diskJson = readFileSync(ledgerPath, "utf8")
    expect(diskJson).toContain("prop-dedupe-1")
    expect(diskJson).not.toContain(dmBody)

    // New service instance (simulating app restart) rejects duplicate execution
    const service2 = new XWriteService({
      authManager,
      confirmWriteAction: async () => true,
      ledger: new FileXWriteProposalLedger(ledgerPath),
    })
    expect(service2.getProposalStatus("prop-dedupe-1").executed).toBe(true)
    await expect(
      service2.execute({
        proposalId: "prop-dedupe-1",
        action: "send_dm",
        dmConversationId: "conv-1",
        text: dmBody,
      })
    ).rejects.toMatchObject({ code: "already_executed" })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("supports opt-in allow_autonomous mode and enforces optional Touch ID presence", async () => {
    const promptSpy = vi.fn(async () => {})
    const fetchImpl: XLocalAuthFetch = async () =>
      new Response(
        JSON.stringify({
          data: {
            create_tweet: { tweet_results: { result: { rest_id: "777111" } } },
          },
        }),
        { status: 200 }
      )

    const authManager = makeSeededAuthManager({
      fetchImpl,
      writeApprovalMode: "allow_autonomous",
      requireUserPresence: true,
      promptUserPresence: promptSpy,
    })
    const service = new XWriteService({ authManager })

    // Runs without per-write confirmation dialog under allow_autonomous, while still prompting Touch ID
    const res = await service.execute({
      action: "create_post",
      text: "Autonomous agent post",
    })
    expect(res.postId).toBe("777111")
    expect(promptSpy).toHaveBeenCalledTimes(1)
  })

  it("honors X encrypted DM PIN requirements and never silently downgrades to plaintext", async () => {
    const fetchSpy = vi.fn()
    const authManager = makeSeededAuthManager({
      fetchImpl: fetchSpy as unknown as XLocalAuthFetch,
    })
    const service = new XWriteService({
      authManager,
      confirmWriteAction: async () => true,
    })

    // Without encryptedDmExecutor, fails immediately with x_dm_encrypted_protocol_required
    expect(service.getCapabilities().encryptedDmSupported).toBe(false)
    await expect(
      service.execute({
        action: "send_dm",
        recipientHandle: "@bob",
        text: "Encrypted message",
        encryptedDm: true,
      })
    ).rejects.toMatchObject({ code: "x_dm_encrypted_protocol_required" })

    // With encryptedDmExecutor configured, requires valid PIN first and routes
    // network calls through authManager (enforcing Touch ID + disconnect abort, never raw cookies)
    const promptSpy = vi.fn(async () => {})
    const encFetchSpy = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
    )
    const encAuthManager = makeSeededAuthManager({
      fetchImpl: encFetchSpy as unknown as XLocalAuthFetch,
      writeApprovalMode: "allow_autonomous",
      requireUserPresence: true,
      promptUserPresence: promptSpy,
    })
    const sendEncryptedDMSpy = vi.fn(async (input) => {
      expect("cookies" in input).toBe(false)
      await input.executeAuthorizedRequest({
        url: "https://x.com/i/api/1.1/dm/new2.json",
        method: "POST",
        body: "{}",
      })
      return { dmEventId: "enc-1" }
    })
    const serviceWithEnc = new XWriteService({
      authManager: encAuthManager,
      confirmWriteAction: async () => true,
      encryptedDmExecutor: {
        sendEncryptedDM: sendEncryptedDMSpy,
      },
    })
    expect(serviceWithEnc.getCapabilities().encryptedDmSupported).toBe(true)
    await expect(
      serviceWithEnc.execute({
        action: "send_dm",
        recipientHandle: "@bob",
        text: "Encrypted message",
        encryptedDm: true,
      })
    ).rejects.toMatchObject({ code: "x_dm_pin_required" })

    const encReceipt = await serviceWithEnc.execute({
      proposalId: "prop-enc-1",
      action: "send_dm",
      recipientHandle: "@bob",
      text: "Encrypted message",
      encryptedDm: true,
      localDmPin: DM_PIN_SECRET,
    })
    expect(encReceipt.dmEventId).toBe("enc-1")
    expect(promptSpy).toHaveBeenCalledTimes(1)
    expect(encFetchSpy).toHaveBeenCalledTimes(1)

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("blocks proposal replay on uncertain 200 responses, rejects >4 media IDs, and logs ledger persistence failures", async () => {
    const fetchSpy = vi.fn(
      async () => new Response(JSON.stringify({ data: {} }), { status: 200 })
    )
    const authManager = makeSeededAuthManager({
      fetchImpl: fetchSpy as unknown as XLocalAuthFetch,
    })
    const service = new XWriteService({
      authManager,
      confirmWriteAction: async () => true,
    })

    // Reject >4 media IDs instead of silently dropping the 5th attachment
    await expect(
      service.execute({
        proposalId: "prop-media-cap",
        action: "create_post",
        text: "Too many attachments",
        mediaIds: ["1", "2", "3", "4", "5"],
      })
    ).rejects.toMatchObject({ code: "invalid_request" })
    expect(fetchSpy).not.toHaveBeenCalled()

    // HTTP 200 without postId throws x_api_error AND keeps proposalId marked as
    // `uncertain` (NOT `executed: true`) so retrying never risks a duplicate post
    await expect(
      service.execute({
        proposalId: "prop-uncertain-1",
        action: "create_post",
        text: "Ambiguous outcome",
      })
    ).rejects.toMatchObject({ code: "x_api_error" })
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    expect(service.getProposalStatus("prop-uncertain-1")).toMatchObject({
      proposalId: "prop-uncertain-1",
      executed: false,
      outcome: "uncertain",
    })

    await expect(
      service.execute({
        proposalId: "prop-uncertain-1",
        action: "create_post",
        text: "Ambiguous outcome",
      })
    ).rejects.toMatchObject({ code: "outcome_uncertain" })
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // Standard DM with >1 media ID rejected instead of silently dropping attachments
    await expect(
      service.execute({
        proposalId: "prop-dm-media-cap",
        action: "send_dm",
        dmConversationId: "conv-1",
        text: "Hello",
        mediaIds: ["1", "2"],
      })
    ).rejects.toMatchObject({ code: "invalid_request" })

    // Ledger persistence failure is logged instead of silently swallowed
    const logSpy = vi.fn()
    const badPath = join(makeTempDir(), "not-a-dir")
    // Create a file at badPath so treating badPath/ledger.json as a nested file fails
    const fs = await import("node:fs")
    fs.writeFileSync(badPath, "blocker", "utf8")
    const failingLedger = new FileXWriteProposalLedger(
      join(badPath, "ledger.json"),
      logSpy
    )
    failingLedger.record({
      proposalId: "prop-fail-disk",
      outcome: "confirmed",
      receipt: { action: "create_post", postId: "1" },
      executedAt: new Date().toISOString(),
    })
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining("Failed to persist X write proposal ledger"),
      expect.anything()
    )
  })

  it("aborts in-flight X writes immediately on disconnect and redacts cookies, PIN, and DM text from errors/logs", async () => {
    const logLines: string[] = []
    let fetchStarted!: () => void
    const started = new Promise<void>((resolve) => {
      fetchStarted = resolve
    })

    const fetchImpl: XLocalAuthFetch = (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.includes("logout.json")) {
        return Promise.resolve(new Response("{}", { status: 200 }))
      }
      return new Promise<Response>((_resolve, reject) => {
        fetchStarted()
        if (init?.signal?.aborted) {
          reject(new DOMException("Aborted", "AbortError"))
          return
        }
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"))
        })
      })
    }

    const authManager = makeSeededAuthManager({
      fetchImpl,
      logError: (msg) => logLines.push(msg),
    })
    const service = new XWriteService({
      authManager,
      confirmWriteAction: async () => true,
      logError: (msg) => logLines.push(msg),
    })

    const pending = service.execute({
      action: "create_post",
      text: "Will be aborted on disconnect",
    })

    await started
    await authManager.disconnect()

    await expect(pending).rejects.toBeInstanceOf(XWriteServiceError)

    // Subsequent writes fail immediately with not_connected
    await expect(
      service.execute({
        action: "create_post",
        text: "After disconnect",
      })
    ).rejects.toMatchObject({ code: "not_connected" })

    const joinedLogs = logLines.join("\n")
    expect(joinedLogs).not.toContain(AUTH_TOKEN_COOKIE)
    expect(joinedLogs).not.toContain(CT0_COOKIE)
    expect(joinedLogs).not.toContain(DM_PIN_SECRET)
  })

  it("suppresses a second x_reply_post card with the same idempotencyKey while executing, after timeout/unknown, and after confirmed publish", async () => {
    let fetchStarted!: () => void
    let releaseFirst!: () => void
    const started = new Promise<void>((resolve) => {
      fetchStarted = resolve
    })
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    const fetchSpy = vi.fn(async () => {
      fetchStarted()
      await gate
      return new Response(
        JSON.stringify({
          data: {
            create_tweet: {
              tweet_results: {
                result: { rest_id: "1900123456789012345" },
              },
            },
          },
        }),
        { status: 200 }
      )
    })

    const ledgerPath = join(makeTempDir(), "x-idem-ledger.json")
    const authManager = makeSeededAuthManager({ fetchImpl: fetchSpy })
    const service = new XWriteService({
      authManager,
      confirmWriteAction: async () => true,
      ledger: new FileXWriteProposalLedger(ledgerPath),
    })

    const key = "x:aaaa1111bbbb2222cccc3333dddd4444"
    const firstPromise = service.execute({
      proposalId: "x-reply-card-1",
      idempotencyKey: key,
      action: "reply_post",
      targetPostId: "189900112233",
      text: "Thanks for sharing!",
    })
    await started

    // Second card with different proposalId but same idempotencyKey is rejected while first executes.
    await expect(
      service.execute({
        proposalId: "x-reply-card-2",
        idempotencyKey: key,
        action: "reply_post",
        targetPostId: "189900112233",
        text: "Thanks for sharing!",
      })
    ).rejects.toMatchObject({ code: "duplicate_in_flight" })
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    releaseFirst()
    const receipt = await firstPromise
    expect(receipt.postUrl).toBe(
      "https://x.com/i/web/status/1900123456789012345"
    )

    // After reload, a third card with same idempotencyKey is rejected as already_executed.
    const reloaded = new XWriteService({
      authManager,
      confirmWriteAction: async () => true,
      ledger: new FileXWriteProposalLedger(ledgerPath),
    })
    await expect(
      reloaded.execute({
        proposalId: "x-reply-card-3",
        idempotencyKey: key,
        action: "reply_post",
        targetPostId: "189900112233",
        text: "Thanks for sharing!",
      })
    ).rejects.toMatchObject({ code: "already_executed" })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(reloaded.getProposalStatus("x-reply-card-3")).toMatchObject({
      executed: true,
      outcome: "confirmed",
      receipt: {
        postId: "1900123456789012345",
        postUrl: "https://x.com/i/web/status/1900123456789012345",
      },
    })

    // Timeout / network drop after dispatch marks uncertain and blocks retries on a second card.
    const timeoutFetch = vi.fn(async () => {
      throw new Error("socket timed out")
    })
    const timeoutKey = "x:99998888777766665555444433332222"
    const timeoutSvc = new XWriteService({
      authManager: makeSeededAuthManager({ fetchImpl: timeoutFetch }),
      confirmWriteAction: async () => true,
      ledger: new MemoryXWriteProposalLedger(),
    })
    await expect(
      timeoutSvc.execute({
        proposalId: "x-reply-timeout-1",
        idempotencyKey: timeoutKey,
        action: "reply_post",
        targetPostId: "189900112233",
        text: "Timeout reply",
      })
    ).rejects.toMatchObject({ code: "x_api_error" })
    expect(timeoutSvc.getProposalStatus("x-reply-timeout-1").outcome).toBe(
      "uncertain"
    )
    expect(timeoutFetch).toHaveBeenCalledTimes(1)

    await expect(
      timeoutSvc.execute({
        proposalId: "x-reply-timeout-2",
        idempotencyKey: timeoutKey,
        action: "reply_post",
        targetPostId: "189900112233",
        text: "Timeout reply",
      })
    ).rejects.toMatchObject({ code: "outcome_uncertain" })
    expect(timeoutFetch).toHaveBeenCalledTimes(1)
  })

  it("allows sequential intentional identical writes without explicit keys and never evicts uncertain ledger entries", async () => {
    let callCount = 0
    const fetchSpy = vi.fn(async () => {
      callCount += 1
      return new Response(
        JSON.stringify({
          data: {
            create_tweet: {
              tweet_results: {
                result: { rest_id: `190012345678900000${callCount}` },
              },
            },
          },
        }),
        { status: 200 }
      )
    })
    const svc = new XWriteService({
      authManager: makeSeededAuthManager({ fetchImpl: fetchSpy }),
      confirmWriteAction: async () => true,
      ledger: new MemoryXWriteProposalLedger(),
    })

    // Two intentional identical replies with neither proposalId nor idempotencyKey succeed sequentially.
    const r1 = await svc.execute({
      action: "reply_post",
      targetPostId: "189900112233",
      text: "Thank you!",
    })
    const r2 = await svc.execute({
      action: "reply_post",
      targetPostId: "189900112233",
      text: "Thank you!",
    })
    expect(r1.postId).toBe("1900123456789000001")
    expect(r2.postId).toBe("1900123456789000002")
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    // Keyless write that times out after dispatch stays uncertain in the ledger and blocks identical retries.
    const keylessTimeoutFetch = vi.fn(async () => {
      throw new Error("socket timed out")
    })
    const keylessTimeoutSvc = new XWriteService({
      authManager: makeSeededAuthManager({ fetchImpl: keylessTimeoutFetch }),
      confirmWriteAction: async () => true,
      ledger: new MemoryXWriteProposalLedger(),
    })
    await expect(
      keylessTimeoutSvc.execute({
        action: "reply_post",
        targetPostId: "189900112233",
        text: "Keyless timeout reply",
      })
    ).rejects.toMatchObject({ code: "x_api_error" })
    expect(keylessTimeoutFetch).toHaveBeenCalledTimes(1)

    await expect(
      keylessTimeoutSvc.execute({
        action: "reply_post",
        targetPostId: "189900112233",
        text: "Keyless timeout reply",
      })
    ).rejects.toMatchObject({ code: "outcome_uncertain" })
    expect(keylessTimeoutFetch).toHaveBeenCalledTimes(1)

    // Both Memory and File X ledgers preserve uncertain entries past the eviction cap.
    const dir = makeTempDir()
    const memLedger = new MemoryXWriteProposalLedger()
    const uncertainKey = "x:deadbeefdeadbeefdeadbeefdeadbeef"
    const evictionPath = join(dir, "x-evict-ledger.json")
    const evictionEntries = Array.from(
      { length: 510 },
      (_, i) =>
        ({
          proposalId: `x-confirmed-${i}`,
          idempotencyKey: `x:${i.toString(16).padStart(32, "0")}`,
          outcome: "confirmed",
          executedAt: "2026-12-13T16:01:00.000Z",
          receipt: { action: "reply_post", postId: `${1000 + i}` },
        }) as const
    )
    // Seed the file at capacity, then exercise the real eviction path.
    const evictionSeed = [
      {
        proposalId: "x-uncertain-sticky",
        idempotencyKey: uncertainKey,
        outcome: "uncertain",
        executedAt: "2026-12-13T16:00:00.000Z",
        receipt: { action: "reply_post", targetPostId: "189900112233" },
      } as const,
      ...evictionEntries.slice(0, 499),
    ]
    for (const entry of evictionSeed) memLedger.record(entry)
    writeFileSync(evictionPath, JSON.stringify(evictionSeed))
    const fileLedger = new FileXWriteProposalLedger(evictionPath)
    for (const ledger of [memLedger, fileLedger]) {
      expect(ledger.get(evictionSeed[499]!.proposalId)).toBeDefined()
      for (const entry of evictionEntries.slice(499)) ledger.record(entry)
      expect(ledger.get(evictionEntries[0]!.proposalId)).toBeFalsy()
      expect(ledger.findByIdempotencyKey(uncertainKey)).toMatchObject({
        proposalId: "x-uncertain-sticky",
        outcome: "uncertain",
      })
    }

    // Recording a confirmed entry when the ledger is full of uncertain entries retains the new entry.
    const fullUncertainMem = new MemoryXWriteProposalLedger()
    const uncertainPath = join(dir, "x-full-uncertain-ledger.json")
    const uncertainEntries = Array.from(
      { length: 500 },
      (_, i) =>
        ({
          proposalId: `x-uncertain-fill-${i}`,
          idempotencyKey: `x:${(10000 + i).toString(16).padStart(32, "0")}`,
          outcome: "uncertain",
          executedAt: "2026-12-13T16:00:00.000Z",
          receipt: { action: "reply_post", targetPostId: "189900112233" },
        }) as const
    )
    // Seed the file at capacity, then exercise the real eviction path.
    for (const entry of uncertainEntries) fullUncertainMem.record(entry)
    writeFileSync(uncertainPath, JSON.stringify(uncertainEntries))
    const fullUncertainFile = new FileXWriteProposalLedger(uncertainPath)
    for (const ledger of [fullUncertainMem, fullUncertainFile]) {
      expect(ledger.get(uncertainEntries[499]!.proposalId)).toBeDefined()
      const confirmedKey = "x:cafebabecafebabecafebabecafebabe"
      ledger.record({
        proposalId: "x-confirmed-after-full-uncertain",
        idempotencyKey: confirmedKey,
        outcome: "confirmed",
        executedAt: "2026-12-13T16:02:00.000Z",
        receipt: { action: "reply_post", postId: "1900999999999999999" },
      })
      expect(ledger.get("x-confirmed-after-full-uncertain")).toMatchObject({
        outcome: "confirmed",
        receipt: { postId: "1900999999999999999" },
      })
      expect(ledger.findByIdempotencyKey(confirmedKey)).toMatchObject({
        proposalId: "x-confirmed-after-full-uncertain",
        outcome: "confirmed",
      })
    }
  })

  it("isolates concurrent replies and never falls back to a different sender", async () => {
    const vault = new XLocalVault(makeTempDir(), makeFakeCipher(), "darwin")
    for (const id of ["111", "222"])
      vault.save({
        connectedAt: new Date().toISOString(),
        account: { id, username: "user" + id, name: "Test" },
        cookies: { auth_token: "secret-" + id, ct0: CT0_COOKIE },
        policy: {
          ...DEFAULT_X_LOCAL_POLICY,
          writeApprovalMode: id === "111" ? "always_ask" : "allow_autonomous",
        },
      })
    const sent: string[] = []
    const authManager = new XLocalAuthManager({
      vault,
      runSignIn: async () => ({ ok: false, code: "closed" }),
      fetchImpl: async (_, init) => {
        const body = JSON.parse(String(init?.body))
        const cookie = new Headers(init?.headers).get("cookie")
        sent.push(
          body.variables.tweet_text +
            "-" +
            cookie?.includes("secret-" + body.variables.tweet_text)
        )
        return Response.json({
          data: {
            create_tweet: { tweet_results: { result: { rest_id: "777" } } },
          },
        })
      },
    })
    const confirmWriteAction = vi.fn(async () => true)
    const service = new XWriteService({ authManager, confirmWriteAction })
    const reply = (id: string) =>
      service.execute({
        senderAccountId: id,
        action: "reply_post",
        targetPostId: "123456",
        text: id,
      })
    await Promise.all([reply("111"), reply("222")])
    expect(confirmWriteAction).toHaveBeenCalledTimes(1)
    expect(confirmWriteAction).toHaveBeenCalledWith(
      expect.objectContaining({ accountHandle: "user111" })
    )
    expect(authManager.status().account?.id).toBe("222")
    await expect(reply("333")).rejects.toMatchObject({ code: "not_connected" })
    expect(sent.sort()).toEqual(["111-true", "222-true"])
  })
})
