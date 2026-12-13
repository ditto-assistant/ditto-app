import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { BUNDLED_APP_ORIGIN, BUNDLED_APP_URL } from "./bundledRenderer"
import {
  CustomFrontendManager,
  type CustomFrontendManifest,
  type CustomFrontendSessionAdapter,
  resolveForkBundleFilePath,
} from "./customFrontend"

const tempDirs: string[] = []

function makeTempBundleDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ditto-fork-test-"))
  tempDirs.push(dir)
  writeFileSync(join(dir, "index.html"), "<!doctype html><html></html>")
  return dir
}

function makeAdapter() {
  return {
    clearStorageData: vi.fn<(partition: string) => Promise<void> | void>(),
    destroyView: vi.fn<(forkId: string) => Promise<void> | void>(),
    fallbackToOfficialApp:
      vi.fn<(officialUrl: string) => Promise<void> | void>(),
  } satisfies CustomFrontendSessionAdapter
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { force: true, recursive: true })
    }
  }
})

describe("CustomFrontendManager", () => {
  describe("fork load", () => {
    it("refuses to load any fork when the feature flag is off", async () => {
      const bundleDir = makeTempBundleDir()
      const manager = new CustomFrontendManager({
        apiBaseUrl: "https://api.heyditto.ai",
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => "secret-token",
        isFeatureEnabled: () => false,
        sessionAdapter: makeAdapter(),
      })

      await expect(
        manager.loadFork({
          bundleDir,
          commitSha: "abcdef1",
          id: "community-minimal",
          mode: "bundle",
          name: "Minimal",
          repo: "example/ditto-minimal",
        })
      ).rejects.toThrow("Custom frontends feature flag is disabled")
      expect(manager.getActiveFork()).toBeNull()
    })

    it("loads a valid local bundle on an isolated origin, partition, and hardened webPreferences", async () => {
      const bundleDir = makeTempBundleDir()
      const manager = new CustomFrontendManager({
        apiBaseUrl: "https://api.heyditto.ai",
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => "secret-token",
        isFeatureEnabled: () => true,
        sessionAdapter: makeAdapter(),
      })

      const loaded = await manager.loadFork({
        bundleDir,
        commitSha: "1234567890abcdef",
        id: "community-minimal",
        mode: "bundle",
        name: "Minimal",
        repo: "example/ditto-minimal",
      })

      expect(loaded.origin).toBe("ditto-fork://community-minimal")
      expect(loaded.origin).not.toBe(BUNDLED_APP_ORIGIN)
      expect(loaded.entryUrl).toBe("ditto-fork://community-minimal/")
      expect(loaded.partition).toBe("custom-frontend:community-minimal")
      expect(loaded.webPreferences).toEqual({
        allowRunningInsecureContent: false,
        contextIsolation: true,
        nodeIntegration: false,
        partition: "custom-frontend:community-minimal",
        preload: "/app/dist-electron/preload/forkPreload.cjs",
        sandbox: true,
        webviewTag: false,
      })
    })

    it("blocks path traversal and symlink escapes when resolving fork bundle files", () => {
      const bundleDir = makeTempBundleDir()
      const outsideDir = mkdtempSync(join(tmpdir(), "ditto-outside-"))
      tempDirs.push(outsideDir)
      const secretFile = join(outsideDir, "secret.txt")
      writeFileSync(secretFile, "top-secret")
      symlinkSync(secretFile, join(bundleDir, "escape.txt"))

      expect(resolveForkBundleFilePath(bundleDir, "/index.html").kind).toBe(
        "file"
      )
      expect(resolveForkBundleFilePath(bundleDir, "/../secret.txt")).toEqual({
        kind: "invalid",
      })
      expect(resolveForkBundleFilePath(bundleDir, "/escape.txt")).toEqual({
        kind: "invalid",
      })
    })

    it("allows loopback Vite HMR only when allowViteDev is enabled and rejects remote URLs", async () => {
      const manifest: CustomFrontendManifest = {
        commitSha: "abcdef1",
        devUrl: "http://127.0.0.1:5173",
        id: "local-dev-fork",
        mode: "vite-dev",
        name: "Local Dev",
        repo: "example/ditto-dev",
      }

      const disabledDevManager = new CustomFrontendManager({
        allowViteDev: false,
        apiBaseUrl: "https://api.heyditto.ai",
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => "secret-token",
        isFeatureEnabled: () => true,
        sessionAdapter: makeAdapter(),
      })
      await expect(disabledDevManager.loadFork(manifest)).rejects.toThrow(
        "Vite dev mode is disabled"
      )

      const enabledDevManager = new CustomFrontendManager({
        allowViteDev: true,
        apiBaseUrl: "https://api.heyditto.ai",
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => "secret-token",
        isFeatureEnabled: () => true,
        sessionAdapter: makeAdapter(),
      })
      const loaded = await enabledDevManager.loadFork(manifest)
      expect(loaded.origin).toBe("http://127.0.0.1:5173")

      await expect(
        enabledDevManager.loadFork({
          ...manifest,
          devUrl: "https://evil.example.com",
        })
      ).rejects.toThrow("Vite dev URL must be a loopback http:// URL")
    })

    it("destroys the previous view without clearing its storage when switching forks", async () => {
      const bundleDir = makeTempBundleDir()
      const adapter = makeAdapter()
      const manager = new CustomFrontendManager({
        apiBaseUrl: "https://api.heyditto.ai",
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => "secret-token",
        isFeatureEnabled: () => true,
        sessionAdapter: adapter,
      })

      await manager.loadFork({
        bundleDir,
        commitSha: "abcdef1",
        id: "fork-one",
        mode: "bundle",
        name: "Fork One",
        repo: "example/fork-one",
      })
      await manager.loadFork({
        bundleDir,
        commitSha: "abcdef2",
        id: "fork-two",
        mode: "bundle",
        name: "Fork Two",
        repo: "example/fork-two",
      })

      expect(adapter.destroyView).toHaveBeenCalledWith("fork-one")
      expect(adapter.clearStorageData).not.toHaveBeenCalled()
      expect(manager.getActiveFork()?.manifest.id).toBe("fork-two")
    })
  })

  describe("token isolation", () => {
    it("injects the bearer token only in main process and strips sensitive request and response headers", async () => {
      const bundleDir = makeTempBundleDir()
      const seenRequests: Array<{
        url: string
        headers: Record<string, string>
      }> = []

      const fetchMock = vi.fn(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          seenRequests.push({
            headers: (init?.headers as Record<string, string>) ?? {},
            url: String(input),
          })
          return new Response(JSON.stringify({ ok: true }), {
            headers: {
              "content-type": "application/json",
              "set-cookie": "session=secret-cookie; HttpOnly",
              "x-api-key": "leaked-key",
              "x-ditto-internal-trace": "internal",
              "x-ditto-user-id": "user-123",
            },
            status: 200,
          })
        }
      ) as unknown as typeof fetch

      const manager = new CustomFrontendManager({
        apiBaseUrl: "https://api.heyditto.ai",
        fetchImpl: fetchMock,
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => "firebase-id-token-do-not-expose",
        isFeatureEnabled: () => true,
        sessionAdapter: makeAdapter(),
      })

      await manager.loadFork({
        bundleDir,
        commitSha: "abcdef1",
        id: "community-minimal",
        mode: "bundle",
        name: "Minimal",
        repo: "example/ditto-minimal",
      })

      const res = await manager.proxyApiRequest("community-minimal", {
        headers: {
          authorization: "Bearer forged",
          cookie: "stolen=1",
          "content-type": "application/json",
          "x-api-key": "forged-key",
          "x-ditto-admin": "true",
        },
        method: "GET",
        path: "/api/v5/conversations",
      })

      expect(seenRequests).toHaveLength(1)
      expect(seenRequests[0]?.url).toBe(
        "https://api.heyditto.ai/api/v5/conversations"
      )
      expect(seenRequests[0]?.headers.authorization).toBe(
        "Bearer firebase-id-token-do-not-expose"
      )
      expect(seenRequests[0]?.headers.cookie).toBeUndefined()
      expect(seenRequests[0]?.headers["x-api-key"]).toBeUndefined()
      expect(seenRequests[0]?.headers["x-ditto-admin"]).toBeUndefined()

      expect(res.status).toBe(200)
      expect(res.headers["set-cookie"]).toBeUndefined()
      expect(res.headers["x-api-key"]).toBeUndefined()
      expect(res.headers["x-ditto-internal-trace"]).toBeUndefined()
      expect(res.headers["x-ditto-user-id"]).toBeUndefined()
      expect(res.body).not.toContain("firebase-id-token-do-not-expose")

      const percentRes = await manager.proxyApiRequest("community-minimal", {
        method: "GET",
        path: "/api/v5/files/100%25.png",
      })
      expect(percentRes.status).toBe(200)
      expect(seenRequests[1]?.url).toBe(
        "https://api.heyditto.ai/api/v5/files/100%25.png"
      )
    })

    it("blocks disallowed sensitive endpoints and never leaks tokens in fetch errors", async () => {
      const bundleDir = makeTempBundleDir()
      const secretToken = "firebase-id-token-super-secret"
      const fetchMock = vi.fn(async () => {
        throw new Error(`network error with ${secretToken}`)
      }) as unknown as typeof fetch

      const manager = new CustomFrontendManager({
        apiBaseUrl: "https://api.heyditto.ai",
        fetchImpl: fetchMock,
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => secretToken,
        isFeatureEnabled: () => true,
        sessionAdapter: makeAdapter(),
      })

      await manager.loadFork({
        bundleDir,
        commitSha: "abcdef1",
        id: "community-minimal",
        mode: "bundle",
        name: "Minimal",
        repo: "example/ditto-minimal",
      })

      await expect(
        manager.proxyApiRequest("community-minimal", {
          path: "/api/v5/auth/session",
        })
      ).rejects.toThrow(
        "Requested API path is not allowed for custom frontends"
      )

      await expect(
        manager.proxyApiRequest("community-minimal", {
          path: "/api/v5/%61uth/session",
        })
      ).rejects.toThrow(
        "Requested API path is not allowed for custom frontends"
      )

      await expect(
        manager.proxyApiRequest("community-minimal", {
          path: "/api/v5/account/delete",
        })
      ).rejects.toThrow(
        "Requested API path is not allowed for custom frontends"
      )

      await expect(
        manager.proxyApiRequest("community-minimal", {
          path: "//evil.example.com/api/v5/conversations",
        })
      ).rejects.toThrow(
        "Requested API path is not allowed for custom frontends"
      )

      try {
        await manager.proxyApiRequest("community-minimal", {
          path: "/api/v5/conversations",
        })
        expect.unreachable("Expected proxyApiRequest to throw")
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        expect(message).toBe("HeyDitto API request failed")
        expect(message).not.toContain(secretToken)
      }
    })
  })

  describe("revoke", () => {
    it("destroys the active fork, clears its partition, falls back to official UI, and blocks reload or API calls", async () => {
      const bundleDir = makeTempBundleDir()
      const adapter = makeAdapter()
      const manager = new CustomFrontendManager({
        apiBaseUrl: "https://api.heyditto.ai",
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => "secret-token",
        isFeatureEnabled: () => true,
        sessionAdapter: adapter,
      })

      const manifest: CustomFrontendManifest = {
        bundleDir,
        commitSha: "abcdef1",
        id: "community-minimal",
        mode: "bundle",
        name: "Minimal",
        repo: "example/ditto-minimal",
      }

      await manager.loadFork(manifest)
      expect(manager.getActiveFork()?.manifest.id).toBe("community-minimal")

      await manager.revokeFork("community-minimal")

      expect(manager.isRevoked("community-minimal")).toBe(true)
      expect(manager.getActiveFork()).toBeNull()
      expect(adapter.destroyView).toHaveBeenCalledWith("community-minimal")
      expect(adapter.clearStorageData).toHaveBeenCalledWith(
        "custom-frontend:community-minimal"
      )
      expect(adapter.fallbackToOfficialApp).toHaveBeenCalledWith(
        BUNDLED_APP_URL
      )

      await expect(
        manager.proxyApiRequest("community-minimal", {
          path: "/api/v5/conversations",
        })
      ).rejects.toThrow('Custom frontend "community-minimal" has been revoked')

      await expect(manager.loadFork(manifest)).rejects.toThrow(
        'Custom frontend "community-minimal" has been revoked'
      )
    })

    it("rejects an in-flight API proxy request if the fork is revoked before the response returns", async () => {
      const bundleDir = makeTempBundleDir()
      let resolveFetch: ((response: Response) => void) | undefined
      const fetchMock = vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve
          })
      ) as unknown as typeof fetch

      const manager = new CustomFrontendManager({
        apiBaseUrl: "https://api.heyditto.ai",
        fetchImpl: fetchMock,
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => "secret-token",
        isFeatureEnabled: () => true,
        sessionAdapter: makeAdapter(),
      })

      await manager.loadFork({
        bundleDir,
        commitSha: "abcdef1",
        id: "community-minimal",
        mode: "bundle",
        name: "Minimal",
        repo: "example/ditto-minimal",
      })

      const pendingRequest = manager.proxyApiRequest("community-minimal", {
        path: "/api/v5/conversations",
      })

      await manager.revokeFork("community-minimal")
      resolveFetch?.(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      )

      await expect(pendingRequest).rejects.toThrow(
        'Custom frontend "community-minimal" has been revoked'
      )
    })

    it("still clears storage and falls back to official UI if destroyView rejects during revoke", async () => {
      const bundleDir = makeTempBundleDir()
      const adapter = makeAdapter()
      adapter.destroyView.mockRejectedValueOnce(new Error("view gone"))

      const manager = new CustomFrontendManager({
        apiBaseUrl: "https://api.heyditto.ai",
        forkPreloadPath: "/app/dist-electron/preload/forkPreload.cjs",
        getAuthToken: () => "secret-token",
        isFeatureEnabled: () => true,
        sessionAdapter: adapter,
      })

      await manager.loadFork({
        bundleDir,
        commitSha: "abcdef1",
        id: "community-minimal",
        mode: "bundle",
        name: "Minimal",
        repo: "example/ditto-minimal",
      })

      await expect(manager.revokeFork("community-minimal")).rejects.toThrow(
        "view gone"
      )
      expect(manager.isRevoked("community-minimal")).toBe(true)
      expect(manager.getActiveFork()).toBeNull()
      expect(adapter.clearStorageData).toHaveBeenCalledWith(
        "custom-frontend:community-minimal"
      )
      expect(adapter.fallbackToOfficialApp).toHaveBeenCalledWith(
        BUNDLED_APP_URL
      )
    })
  })
})
