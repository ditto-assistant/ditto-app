import { mkdtempSync, rmSync } from "node:fs"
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

import type { SecretCipher } from "./localWallet"
import { type XLocalAuthFetch, XLocalAuthManager } from "./xLocalAuth"
import { DEFAULT_X_LOCAL_POLICY, XLocalVault } from "./xLocalVault"
import { XWriteService, XWriteServiceError } from "./xWriteService"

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

  const makeSeededAuthManager = (opts?: {
    fetchImpl?: XLocalAuthFetch
    writeApprovalMode?: "always_ask" | "allow_autonomous"
    requireUserPresence?: boolean
    promptUserPresence?: (reason: string) => Promise<void>
    logError?: (msg: string) => void
  }) => {
    const dir = mkdtempSync(join(tmpdir(), "ditto-x-write-"))
    tempDirs.push(dir)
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

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("enforces always_ask by default and allows all 5 X writes only with userApproved: true strictly to x.com", async () => {
    const calls: Array<{
      url: string
      method: string
      body?: string
      cookie?: string
      csrf?: string
    }> = []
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
    const service = new XWriteService({ authManager })

    // Unapproved write is refused before any HTTP call
    await expect(
      service.execute({
        action: "create_post",
        text: "Should never run without approval",
        userApproved: false,
      })
    ).rejects.toMatchObject({ code: "approval_required" })
    expect(calls).toHaveLength(0)

    // 1. Create post
    const post = await service.execute({
      action: "create_post",
      text: "Hello from local x.com session!",
      replySettings: "following",
      userApproved: true,
    })
    expect(post.postId).toBe("999888777")
    expect(post.postUrl).toBe("https://x.com/i/web/status/999888777")

    // 2. Reply post
    const reply = await service.execute({
      action: "reply_post",
      targetPostId: "111222333",
      text: "Great point",
      userApproved: true,
    })
    expect(reply.targetPostId).toBe("111222333")
    expect(
      JSON.parse(calls[1]!.body!).variables.reply.in_reply_to_tweet_id
    ).toBe("111222333")

    // 3. Repost
    const repost = await service.execute({
      action: "repost",
      targetPostId: "222333444",
      userApproved: true,
    })
    expect(repost.reposted).toBe(true)
    expect(JSON.parse(calls[2]!.body!).variables.tweet_id).toBe("222333444")

    // 4. Quote post
    await service.execute({
      action: "quote_post",
      targetPostId: "333444555",
      text: "Adding thoughts",
      userApproved: true,
    })
    expect(JSON.parse(calls[3]!.body!).variables.attachment_url).toBe(
      "https://x.com/i/web/status/333444555"
    )

    // 5. Standard DM — omits DM text and cookies from receipt
    const dmSecret = "PRIVATE_DM_BODY_NEVER_RETURNED_9911"
    const dm = await service.execute({
      action: "send_dm",
      recipientHandle: "@alice",
      text: dmSecret,
      userApproved: true,
    })
    expect(dm.dmEventId).toBe("dm-evt-99")
    expect(dm.dmContentOmitted).toBe(true)
    const dmJson = JSON.stringify(dm)
    expect(dmJson).not.toContain(dmSecret)
    expect(dmJson).not.toContain(AUTH_TOKEN_COOKIE)
    expect(dmJson).not.toContain(CT0_COOKIE)

    // Every single HTTP request went strictly to https://x.com with local cookies attached in main process
    for (const c of calls) {
      expect(new URL(c.url).origin).toBe("https://x.com")
      expect(c.cookie).toContain(AUTH_TOKEN_COOKIE)
      expect(c.csrf).toBe(CT0_COOKIE)
    }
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

    // Runs without userApproved when allow_autonomous is opted in, while still prompting Touch ID
    const res = await service.execute({
      action: "create_post",
      text: "Autonomous agent post",
      userApproved: false,
    })
    expect(res.postId).toBe("777111")
    expect(promptSpy).toHaveBeenCalledTimes(1)
  })

  it("honors X encrypted DM PIN requirements and never silently downgrades to plaintext", async () => {
    const fetchSpy = vi.fn()
    const authManager = makeSeededAuthManager({
      fetchImpl: fetchSpy as unknown as XLocalAuthFetch,
    })
    const service = new XWriteService({ authManager })

    await expect(
      service.execute({
        action: "send_dm",
        recipientHandle: "@bob",
        text: "Encrypted message",
        encryptedDm: true,
        userApproved: true,
      })
    ).rejects.toMatchObject({ code: "x_dm_pin_required" })

    await expect(
      service.execute({
        action: "send_dm",
        recipientHandle: "@bob",
        text: "Encrypted message",
        encryptedDm: true,
        localDmPin: DM_PIN_SECRET,
        userApproved: true,
      })
    ).rejects.toMatchObject({ code: "x_dm_encrypted_protocol_required" })

    expect(fetchSpy).not.toHaveBeenCalled()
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
      logError: (msg) => logLines.push(msg),
    })

    const pending = service.execute({
      action: "create_post",
      text: "Will be aborted on disconnect",
      userApproved: true,
    })

    await started
    await authManager.disconnect()

    await expect(pending).rejects.toBeInstanceOf(XWriteServiceError)

    // Subsequent writes fail immediately with not_connected
    await expect(
      service.execute({
        action: "create_post",
        text: "After disconnect",
        userApproved: true,
      })
    ).rejects.toMatchObject({ code: "not_connected" })

    const joinedLogs = logLines.join("\n")
    expect(joinedLogs).not.toContain(AUTH_TOKEN_COOKIE)
    expect(joinedLogs).not.toContain(CT0_COOKIE)
    expect(joinedLogs).not.toContain(DM_PIN_SECRET)
  })
})
