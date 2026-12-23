import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SecretCipher } from "./localWallet"
import {
  assertAllowedPlaidApiUrl,
  type PlaidFetchLike,
  PlaidLocalService,
  redactPlaidLogText,
} from "./plaidLocalService"

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp" },
  ipcMain: { handle: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString("utf8"),
  },
}))

function makeFakeCipher(): SecretCipher {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (plaintext: string) =>
      Buffer.from(Buffer.from(plaintext, "utf8").map((b) => b ^ 0x5a)),
    decryptString: (ciphertext: Buffer) =>
      Buffer.from(ciphertext.map((b) => b ^ 0x5a)).toString("utf8"),
  }
}

describe("PlaidLocalService", () => {
  let dir: string
  const services = new Set<PlaidLocalService>()
  function createService(
    options: ConstructorParameters<typeof PlaidLocalService>[0]
  ) {
    const service = new PlaidLocalService(options)
    services.add(service)
    return service
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ditto-plaid-service-"))
  })

  afterEach(() => {
    for (const service of services) service.shutdown()
    services.clear()
    rmSync(dir, { recursive: true, force: true })
  })

  it("enforces strict HTTPS allowlist and redacts Plaid tokens and account numbers from logs", () => {
    expect(
      assertAllowedPlaidApiUrl("https://sandbox.plaid.com/transactions/sync")
        .hostname
    ).toBe("sandbox.plaid.com")
    expect(
      assertAllowedPlaidApiUrl("https://production.plaid.com/item/remove")
        .hostname
    ).toBe("production.plaid.com")

    expect(() =>
      assertAllowedPlaidApiUrl("https://api.heyditto.ai/v5/plaid")
    ).toThrow()
    expect(() =>
      assertAllowedPlaidApiUrl("http://sandbox.plaid.com/transactions/sync")
    ).toThrow()
    expect(() =>
      assertAllowedPlaidApiUrl("https://evil.example.com/item/remove")
    ).toThrow()

    const redacted = redactPlaidLogText(
      new Error(
        "failed with access-sandbox-abcdef123456 and account 123456789012"
      )
    )
    expect(redacted).not.toContain("access-sandbox-abcdef123456")
    expect(redacted).not.toContain("123456789012")
    expect(redacted).toContain("[REDACTED_PLAID_TOKEN]")
    expect(redacted).toContain("[REDACTED_NUMBER]")
  })

  it("flag-off path does nothing (zero network, zero vault/db writes, tool refuses)", async () => {
    const fetchSpy = vi.fn<PlaidFetchLike>()
    const logSpy = vi.fn()
    const service = createService({
      dir,
      cipher: makeFakeCipher(),
      platform: "darwin",
      fetchImpl: fetchSpy,
      logError: logSpy,
    })

    expect(service.getStatus(false)).toEqual({
      ok: false,
      code: "flag_disabled",
    })
    expect(
      service.configureByoCredentials(false, {
        clientId: "cid",
        secret: "sec",
      })
    ).toEqual({ ok: false, code: "flag_disabled" })
    expect(await service.connect(false)).toEqual({
      ok: false,
      code: "flag_disabled",
    })
    expect(await service.sync(false)).toMatchObject({
      ok: false,
      code: "flag_disabled",
      cachePreserved: true,
    })
    expect(service.queryAccountsAndRecentTransactions(false)).toEqual({
      ok: false,
      code: "flag_disabled",
    })
    // Teardown ignores the flag; when no local data exists it is a zero-side-effect no-op.
    expect(await service.disconnect(false)).toEqual({
      ok: true,
      value: {
        disconnected: true,
        revokedRemotely: false,
        localSecretsDeleted: true,
        localCacheDeleted: true,
      },
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(service.vault.exists()).toBe(false)
    expect(service.store.exists()).toBe(false)
  })

  it("connects, syncs locally, preserves cache on sync failure, and revokes + wipes on disconnect", async () => {
    const accessToken = "access-sandbox-secret-token-7788"
    const itemId = "item-fixture-secret-id-9900"
    const calls: Array<{ url: string; body: string }> = []
    const logs: string[] = []
    let failSync = false

    const fetchMock: PlaidFetchLike = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      const body = typeof init?.body === "string" ? init.body : ""
      calls.push({ url, body })

      if (url.endsWith("/link/token/create")) {
        const parsed = JSON.parse(body) as { products?: string[] }
        // Must request read-only transactions product ONLY (never auth/transfer/payment).
        expect(parsed.products).toEqual(["transactions"])
        return new Response(
          JSON.stringify({
            link_token: "link-sandbox-fixture-1",
            hosted_link_url: "https://hosted.plaid.com/link/fixture",
          }),
          { status: 200 }
        )
      }

      if (url.endsWith("/item/public_token/exchange")) {
        return new Response(
          JSON.stringify({
            access_token: accessToken,
            item_id: itemId,
          }),
          { status: 200 }
        )
      }

      if (url.endsWith("/transactions/sync")) {
        if (failSync) {
          return new Response(
            JSON.stringify({
              error_code: "INSTITUTION_DOWN",
              error_message: `Temporary failure for ${accessToken}`,
            }),
            { status: 500 }
          )
        }
        return new Response(
          JSON.stringify({
            accounts: [],
            added: [
              {
                transaction_id: "tx-fixture-1",
                account_id: "acct-fixture-1",
                date: "2026-12-05",
                amount: 14.5,
                iso_currency_code: "USD",
                name: "Bakery Fixture",
                merchant_name: "Bakery Fixture",
                personal_finance_category: {
                  primary: "FOOD_AND_DRINK",
                  detailed: "FOOD_AND_DRINK_BAKERY",
                },
                pending: false,
              },
            ],
            modified: [],
            removed: [],
            next_cursor: "cursor-1",
            has_more: false,
          }),
          { status: 200 }
        )
      }

      if (url.endsWith("/accounts/get")) {
        return new Response(
          JSON.stringify({
            accounts: [
              {
                account_id: "acct-fixture-1",
                name: "Checking Fixture",
                official_name: null,
                mask: "0000",
                type: "depository",
                subtype: "checking",
                balances: {
                  available: 250.0,
                  current: 265.0,
                  limit: null,
                  iso_currency_code: "USD",
                },
              },
            ],
          }),
          { status: 200 }
        )
      }

      if (url.endsWith("/item/remove")) {
        return new Response(JSON.stringify({ request_id: "req-1" }), {
          status: 200,
        })
      }

      return new Response("Not found", { status: 404 })
    }

    const service = createService({
      dir,
      cipher: makeFakeCipher(),
      platform: "darwin",
      fetchImpl: fetchMock,
      linkLauncher: async () => ({
        publicToken: "public-sandbox-fixture-1",
        institutionLabel: "Fixture Institution",
      }),
      logError: (msg, detail) => logs.push(`${msg} ${detail ?? ""}`),
      now: () => Date.parse("2026-12-05T19:00:00.000Z"),
    })

    // Connect using device-local BYO credentials (zero Ditto cloud requests).
    const connectRes = await service.connect(true, {
      environment: "sandbox",
      byoCredentials: {
        clientId: "plaid-client-fixture",
        secret: "plaid-secret-fixture",
      },
    })
    expect(connectRes.ok).toBe(true)
    if (!connectRes.ok) return

    // Status IPC DTO must never expose tokens, item_id, or bank label.
    const statusJson = JSON.stringify(connectRes.value)
    expect(statusJson).not.toContain(accessToken)
    expect(statusJson).not.toContain(itemId)
    expect(statusJson).not.toContain("Fixture Institution")
    expect(connectRes.value.connected).toBe(true)
    expect(connectRes.value.cachedAccountCount).toBe(1)
    expect(connectRes.value.cachedTransactionCount).toBe(1)

    // Verify ZERO requests went to any Ditto cloud host.
    for (const call of calls) {
      expect(new URL(call.url).hostname).toBe("sandbox.plaid.com")
    }

    // Read-only on-device agent tool returns accounts & transactions without secrets.
    const toolRes = service.queryAccountsAndRecentTransactions(true, {
      days: 30,
      limit: 10,
    })
    expect(toolRes.ok).toBe(true)
    if (toolRes.ok) {
      expect(toolRes.value.dataLocality).toBe("device_only")
      expect(toolRes.value.readOnly).toBe(true)
      expect(toolRes.value.zdrRequired).toBe(true)
      expect(toolRes.value.accounts).toHaveLength(1)
      expect(toolRes.value.transactions).toHaveLength(1)
      expect(JSON.stringify(toolRes.value)).not.toContain(accessToken)
      expect(JSON.stringify(toolRes.value)).not.toContain(itemId)
    }

    // Subsequent sync failure must preserve the existing cache and say so.
    failSync = true
    const failedSync = await service.sync(true)
    expect(failedSync.ok).toBe(false)
    if (!failedSync.ok) {
      expect(failedSync.code).toBe("sync_failed")
      expect(failedSync.cachePreserved).toBe(true)
      expect(failedSync.cachedAccountCount).toBe(1)
      expect(failedSync.cachedTransactionCount).toBe(1)
    }
    const afterFailedSync = service.queryAccountsAndRecentTransactions(true)
    expect(afterFailedSync.ok).toBe(true)
    if (afterFailedSync.ok) {
      expect(afterFailedSync.value.accounts).toHaveLength(1)
      expect(afterFailedSync.value.transactions).toHaveLength(1)
      expect(afterFailedSync.value.lastSyncErrorCode).toBe("sync_failed")
    }

    // Verify no logs ever printed accessToken or itemId.
    const joinedLogs = logs.join("\n")
    expect(joinedLogs).not.toContain(accessToken)
    expect(joinedLogs).not.toContain(itemId)

    // Disconnect must call /item/remove and delete ALL local secrets and SQLite cache.
    const disconnectRes = await service.disconnect(true)
    expect(disconnectRes).toEqual({
      ok: true,
      value: {
        disconnected: true,
        revokedRemotely: true,
        localSecretsDeleted: true,
        localCacheDeleted: true,
      },
    })
    const removeCall = calls.find((c) => c.url.endsWith("/item/remove"))
    expect(removeCall).toBeDefined()
    expect(JSON.parse(removeCall!.body)).toEqual({ access_token: accessToken })
    expect(existsSync(service.vault.file)).toBe(false)
    expect(existsSync(service.store.dbPath)).toBe(false)

    const postStatus = service.getStatus(true)
    expect(postStatus.ok).toBe(true)
    if (postStatus.ok) {
      expect(postStatus.value.connected).toBe(false)
      expect(postStatus.value.cachedAccountCount).toBe(0)
      expect(postStatus.value.cachedTransactionCount).toBe(0)
    }
  })

  it("still wipes all local secrets and cache if remote /item/remove fails", async () => {
    const fetchMock: PlaidFetchLike = async (input) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.endsWith("/item/remove")) {
        throw new Error("network offline")
      }
      return new Response("{}", { status: 200 })
    }

    const service = createService({
      dir,
      cipher: makeFakeCipher(),
      platform: "darwin",
      fetchImpl: fetchMock,
    })

    service.vault.saveByoCredentials({ clientId: "cid", secret: "sec" })
    const saved = service.vault.saveConnection({
      itemId: "item-offline-1",
      accessToken: "access-sandbox-offline-1",
      environment: "sandbox",
      institutionLabel: "Offline Fixture",
    })
    service.store.applySyncBatch({
      connectionId: saved.connectionId,
      accounts: [],
      added: [],
      modified: [],
      removedTransactionIds: [],
      nextCursor: "c1",
      syncedAt: "2026-12-05T19:00:00.000Z",
    })

    const res = await service.disconnect(true)
    expect(res).toEqual({
      ok: true,
      value: {
        disconnected: true,
        revokedRemotely: false,
        localSecretsDeleted: true,
        localCacheDeleted: true,
      },
    })
    expect(existsSync(service.vault.file)).toBe(false)
    expect(existsSync(service.store.dbPath)).toBe(false)
  })

  it("classifies Plaid HTTP errors by endpoint and catches malformed vault errors in getStatus", async () => {
    const linkFailService = createService({
      dir,
      cipher: makeFakeCipher(),
      platform: "darwin",
      fetchImpl: async () =>
        new Response(JSON.stringify({ error_code: "INVALID_FIELD" }), {
          status: 400,
        }),
      linkLauncher: async () => ({ publicToken: "public-sandbox-1" }),
    })
    expect(
      await linkFailService.connect(true, {
        byoCredentials: { clientId: "cid", secret: "sec" },
      })
    ).toEqual({ ok: false, code: "link_failed" })

    const exchangeFailService = createService({
      dir,
      cipher: makeFakeCipher(),
      platform: "darwin",
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.toString()
        if (url.endsWith("/link/token/create")) {
          return new Response(
            JSON.stringify({ link_token: "link-sandbox-ok" }),
            { status: 200 }
          )
        }
        return new Response(
          JSON.stringify({ error_code: "INVALID_PUBLIC_TOKEN" }),
          { status: 400 }
        )
      },
      linkLauncher: async () => ({ publicToken: "public-sandbox-bad" }),
    })
    expect(
      await exchangeFailService.connect(true, {
        byoCredentials: { clientId: "cid", secret: "sec" },
      })
    ).toEqual({ ok: false, code: "exchange_failed" })

    // Corrupt vault file must return coded { ok: false, code: "unavailable" }, never throw.
    writeFileSync(linkFailService.vault.file, "{corrupt json", "utf8")
    expect(linkFailService.getStatus(true)).toEqual({
      ok: false,
      code: "unavailable",
    })
  })

  it("ignores invalid loopback callback probes and retrieves public_token via /link/token/get on token-less Hosted Link redirect", async () => {
    let capturedRedirect = ""
    let linkTokenGetCalled = false
    const service = createService({
      dir,
      cipher: makeFakeCipher(),
      platform: "darwin",
      openExternal: async () => {
        // Send an invalid probe (bad state) first — must return 400 and NOT abort connect.
        const url = new URL(capturedRedirect)
        const badUrl = new URL(url.toString())
        badUrl.searchParams.set("state", "wrong-state")
        const badRes = await fetch(badUrl.toString())
        expect(badRes.status).toBe(400)

        // Real Plaid Hosted Link completion redirect carries NO public_token — only state.
        const goodRes = await fetch(url.toString())
        expect(goodRes.status).toBe(200)
      },
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input.toString()
        const body = typeof init?.body === "string" ? init.body : "{}"
        if (url.endsWith("/link/token/create")) {
          const parsed = JSON.parse(body) as {
            hosted_link?: { completion_redirect_uri?: string }
          }
          capturedRedirect = parsed.hosted_link?.completion_redirect_uri ?? ""
          return new Response(
            JSON.stringify({
              link_token: "link-sandbox-loopback",
              hosted_link_url: "https://hosted.plaid.com/link/loopback-fixture",
            }),
            { status: 200 }
          )
        }
        if (url.endsWith("/link/token/get")) {
          linkTokenGetCalled = true
          const parsed = JSON.parse(body) as { link_token?: string }
          expect(parsed.link_token).toBe("link-sandbox-loopback")
          return new Response(
            JSON.stringify({
              link_token: "link-sandbox-loopback",
              link_sessions: [
                {
                  finished_at: "2026-12-05T19:00:00.000Z",
                  results: {
                    item_add_results: [
                      {
                        public_token: "public-sandbox-from-token-get",
                        institution: { name: "Hosted Link Fixture" },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 }
          )
        }
        if (url.endsWith("/item/public_token/exchange")) {
          const parsed = JSON.parse(body) as { public_token?: string }
          expect(parsed.public_token).toBe("public-sandbox-from-token-get")
          return new Response(
            JSON.stringify({
              access_token: "access-sandbox-loopback-ok",
              item_id: "item-loopback-ok",
            }),
            { status: 200 }
          )
        }
        if (url.endsWith("/transactions/sync")) {
          return new Response(
            JSON.stringify({
              accounts: [],
              added: [],
              modified: [],
              removed: [],
              next_cursor: "c1",
              has_more: false,
            }),
            { status: 200 }
          )
        }
        if (url.endsWith("/accounts/get")) {
          return new Response(JSON.stringify({ accounts: [] }), { status: 200 })
        }
        return new Response("{}", { status: 200 })
      },
    })

    const res = await service.connect(true, {
      byoCredentials: { clientId: "cid", secret: "sec" },
    })
    expect(linkTokenGetCalled).toBe(true)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value.connected).toBe(true)
    }

    service.shutdown()
    services.delete(service)
    // Disconnecting with flag OFF must still revoke and wipe pre-existing local data.
    let removedOnFlagOff = false
    const revokeSpy: PlaidFetchLike = async (input) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.endsWith("/item/remove")) removedOnFlagOff = true
      return new Response(JSON.stringify({ request_id: "req-off" }), {
        status: 200,
      })
    }
    const teardownService = createService({
      dir,
      cipher: makeFakeCipher(),
      platform: "darwin",
      fetchImpl: revokeSpy,
    })
    expect(teardownService.hasLocalData()).toBe(true)
    const teardownRes = await teardownService.disconnect(false)
    expect(teardownRes).toEqual({
      ok: true,
      value: {
        disconnected: true,
        revokedRemotely: true,
        localSecretsDeleted: true,
        localCacheDeleted: true,
      },
    })
    expect(removedOnFlagOff).toBe(true)
    expect(teardownService.hasLocalData()).toBe(false)
  })

  it("clearForSignOut attempts bounded best-effort /item/remove and still wipes locally on timeout", async () => {
    let removeAttempted = false
    const service = createService({
      dir,
      cipher: makeFakeCipher(),
      platform: "darwin",
      signOutRevokeTimeoutMs: 40,
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input.toString()
        if (url.endsWith("/item/remove")) {
          removeAttempted = true
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new Error("aborted"))
            })
          })
        }
        return new Response("{}", { status: 200 })
      },
    })

    service.vault.saveByoCredentials({ clientId: "cid", secret: "sec" })
    const saved = service.vault.saveConnection({
      itemId: "item-signout-1",
      accessToken: "access-sandbox-signout-1",
      environment: "sandbox",
      institutionLabel: "Signout Fixture",
    })
    service.store.applySyncBatch({
      connectionId: saved.connectionId,
      accounts: [],
      added: [],
      modified: [],
      removedTransactionIds: [],
      nextCursor: "c1",
      syncedAt: "2026-12-05T19:00:00.000Z",
    })

    await service.clearForSignOut()
    expect(removeAttempted).toBe(true)
    expect(existsSync(service.vault.file)).toBe(false)
    expect(existsSync(service.store.dbPath)).toBe(false)
  })

  it("syncs all saved connections across environments when connectionId is omitted", async () => {
    const syncedHosts: string[] = []
    const service = createService({
      dir,
      cipher: makeFakeCipher(),
      platform: "darwin",
      fetchImpl: async (input) => {
        const url = new URL(
          typeof input === "string" ? input : input.toString()
        )
        if (url.pathname === "/transactions/sync") {
          syncedHosts.push(url.hostname)
          const envTag = url.hostname.startsWith("sandbox") ? "sb" : "prod"
          return new Response(
            JSON.stringify({
              accounts: [],
              added: [
                {
                  transaction_id: `tx-${envTag}-1`,
                  account_id: `acct-${envTag}-1`,
                  date: "2026-12-05",
                  amount: 12.5,
                  iso_currency_code: "USD",
                  name: `Merchant ${envTag}`,
                  merchant_name: `Merchant ${envTag}`,
                  pending: false,
                },
              ],
              modified: [],
              removed: [],
              next_cursor: `cursor-${envTag}`,
              has_more: false,
            }),
            { status: 200 }
          )
        }
        if (url.pathname === "/accounts/get") {
          const envTag = url.hostname.startsWith("sandbox") ? "sb" : "prod"
          return new Response(
            JSON.stringify({
              accounts: [
                {
                  account_id: `acct-${envTag}-1`,
                  name: `Checking ${envTag}`,
                  mask: "1234",
                  type: "depository",
                  subtype: "checking",
                  balances: {
                    available: 100,
                    current: 100,
                    limit: null,
                    iso_currency_code: "USD",
                  },
                },
              ],
            }),
            { status: 200 }
          )
        }
        return new Response("{}", { status: 200 })
      },
      now: () => Date.parse("2026-12-05T19:30:00.000Z"),
    })

    service.vault.saveByoCredentials({ clientId: "cid", secret: "sec" })
    service.vault.saveConnection({
      itemId: "item-shared-1",
      accessToken: "access-sandbox-multi-1",
      environment: "sandbox",
      institutionLabel: "Sandbox Fixture",
    })
    service.vault.saveConnection({
      itemId: "item-shared-1",
      accessToken: "access-production-multi-1",
      environment: "production",
      institutionLabel: "Production Fixture",
    })

    const syncRes = await service.sync(true)
    expect(syncRes.ok).toBe(true)
    if (syncRes.ok) {
      expect(syncRes.value.addedCount).toBe(2)
      expect(syncRes.value.accountCount).toBe(2)
      expect(syncRes.value.transactionCount).toBe(2)
    }
    expect(syncedHosts).toEqual(["sandbox.plaid.com", "production.plaid.com"])

    const queried = service.queryAccountsAndRecentTransactions(true)
    expect(queried.ok).toBe(true)
    if (queried.ok) {
      expect(queried.value.accounts).toHaveLength(2)
      expect(queried.value.transactions).toHaveLength(2)
    }
  })
})
