import { cleanup, render, waitFor } from "@solidjs/testing-library"
import type { User as FirebaseUser } from "firebase/auth"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const { mockFetchDittoAPIOrThrow } = vi.hoisted(() => ({
  mockFetchDittoAPIOrThrow: vi.fn(),
}))

const [mockAuthUser, setMockAuthUser] = createSignal<FirebaseUser | null>(null)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mockAuthUser() }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mockFetchDittoAPIOrThrow,
}))

import {
  discordServerOrderKey,
  discordServerOrderStorageKey,
  getDiscordServerOrder,
  getDiscordServerOrderIndex,
  moveDiscordServerInOrder,
  normalizeDiscordServerOrder,
  readStoredDiscordServerOrderEnvelope,
  reorderDiscordServerOrder,
  resetDiscordServerOrderForTests,
  useDiscordServerOrder,
  writeStoredDiscordServerOrderEnvelope,
} from "./discord-server-order"

describe("discord-server-order pure operations", () => {
  it("normalizes corrupt, blank, oversized, or duplicate entries while preserving order", () => {
    expect(normalizeDiscordServerOrder(null)).toEqual([])
    expect(normalizeDiscordServerOrder({})).toEqual([])
    expect(
      normalizeDiscordServerOrder([
        " acct-1::g2 ",
        "",
        "   ",
        "acct-1::g1",
        "acct-1::g2",
        42,
        "x".repeat(200),
        "acct-1::g3",
      ])
    ).toEqual(["acct-1::g2", "acct-1::g1", "acct-1::g3"])
  })

  it("reorders visible servers while preserving hidden or disappeared server IDs", () => {
    const saved = [
      "acct-1::g1",
      "acct-1::g-removed",
      "acct-1::g2",
      "acct-1::g3",
    ]
    // Visible list omits g-removed and includes a brand-new server g-new at the end.
    const visible = ["acct-1::g1", "acct-1::g2", "acct-1::g3", "acct-1::g-new"]

    // Drag g-new to the top (index 0): g-removed stays preserved in its slot.
    const movedNew = reorderDiscordServerOrder(
      saved,
      visible,
      "acct-1::g-new",
      0
    )
    expect(movedNew).toEqual([
      "acct-1::g-new",
      "acct-1::g-removed",
      "acct-1::g1",
      "acct-1::g2",
      "acct-1::g3",
    ])

    // Move g2 up via delta -1 swaps it ahead of g1 in visible order.
    const movedUp = moveDiscordServerInOrder(
      movedNew,
      ["acct-1::g-new", "acct-1::g1", "acct-1::g2", "acct-1::g3"],
      "acct-1::g2",
      -1
    )
    expect(movedUp).toEqual([
      "acct-1::g-new",
      "acct-1::g-removed",
      "acct-1::g2",
      "acct-1::g1",
      "acct-1::g3",
    ])

    // Moving first server up or last server down is a clean no-op.
    expect(
      moveDiscordServerInOrder(
        movedUp,
        ["acct-1::g-new", "acct-1::g2", "acct-1::g1", "acct-1::g3"],
        "acct-1::g-new",
        -1
      )
    ).toEqual(movedUp)
  })

  it("supports legacy unscoped fallback and migrates unscoped keys on reorder", () => {
    const legacy = ["g2", "g1"]
    expect(getDiscordServerOrderIndex(legacy, "g2", "acct-1", true)).toBe(0)
    expect(getDiscordServerOrderIndex(legacy, "g2", "acct-1", false)).toBe(-1)

    const migrated = reorderDiscordServerOrder(
      legacy,
      [
        discordServerOrderKey("g2", "acct-1"),
        discordServerOrderKey("g1", "acct-1"),
      ],
      discordServerOrderKey("g1", "acct-1"),
      0,
      { allowUnscopedFallback: true }
    )
    expect(migrated).toEqual(["acct-1::g1", "acct-1::g2"])
  })
})

describe("useDiscordServerOrder persistence and cloud sync round-trip", () => {
  beforeEach(() => {
    localStorage.clear()
    setMockAuthUser(null)
    mockFetchDittoAPIOrThrow.mockReset()
    resetDiscordServerOrderForTests(null)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("persists locally, syncs via cloud round-trip to another device, and isolates accounts", async () => {
    const userA = { uid: "uid-a" } as FirebaseUser
    const userB = { uid: "uid-b" } as FirebaseUser

    // Simulated cloud store shared across devices.
    const cloudStore = new Map<
      string,
      { serverOrder: string[]; updatedAt: string | null }
    >([
      [
        "uid-b",
        {
          serverOrder: ["acct-b::g9", "acct-b::g8"],
          updatedAt: "2026-12-02T16:59:00Z",
        },
      ],
    ])

    mockFetchDittoAPIOrThrow.mockImplementation(
      async (urlOrFn: string | ((uid: string) => string), _schema, opts) => {
        const uid = opts?.user?.uid ?? ""
        const url = typeof urlOrFn === "function" ? urlOrFn(uid) : urlOrFn
        expect(url).toContain("/app-preferences/discord-server-order")
        if (opts?.method === "PUT") {
          const saved = {
            serverOrder: [...(opts.body?.serverOrder ?? [])],
            updatedAt: "2026-12-02T17:00:00Z",
          }
          cloudStore.set(uid, saved)
          return saved
        }
        return cloudStore.get(uid) ?? { serverOrder: [], updatedAt: null }
      }
    )

    // Device 1: User A signs in, reorders servers, persists locally + syncs to cloud.
    setMockAuthUser(userA)
    let controller!: ReturnType<typeof useDiscordServerOrder>
    function Harness() {
      controller = useDiscordServerOrder()
      return null
    }
    const device1 = render(Harness)

    await waitFor(() => {
      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    })

    controller.reorderServer(
      ["acct-a::g1", "acct-a::g2", "acct-a::g3"],
      "acct-a::g3",
      0
    )

    // Immediate synchronous localStorage persistence on Device 1.
    expect(readStoredDiscordServerOrderEnvelope("uid-a").serverOrder).toEqual([
      "acct-a::g3",
      "acct-a::g1",
      "acct-a::g2",
    ])

    // Debounced PUT writes order to cloud.
    await waitFor(
      () => {
        expect(cloudStore.get("uid-a")?.serverOrder).toEqual([
          "acct-a::g3",
          "acct-a::g1",
          "acct-a::g2",
        ])
      },
      { timeout: 2000 }
    )

    // Switching to User B loads User B's order without leaking User A's.
    setMockAuthUser(userB)
    await waitFor(() => {
      expect(controller.serverOrder()).toEqual(["acct-b::g9", "acct-b::g8"])
    })

    // Device 2: Clean localStorage + fresh mount for User A hydrates from cloud.
    device1.unmount()
    localStorage.clear()
    setMockAuthUser(null)
    resetDiscordServerOrderForTests(null)
    expect(getDiscordServerOrder()).toEqual([])

    setMockAuthUser(userA)
    const device2 = render(Harness)
    await waitFor(() => {
      expect(controller.serverOrder()).toEqual([
        "acct-a::g3",
        "acct-a::g1",
        "acct-a::g2",
      ])
    })
    // Hydrated order is mirrored to Device 2's localStorage for offline restarts.
    expect(readStoredDiscordServerOrderEnvelope("uid-a").serverOrder).toEqual([
      "acct-a::g3",
      "acct-a::g1",
      "acct-a::g2",
    ])
    device2.unmount()
  })

  it("syncs across windows via storage events and degrades gracefully on 404", async () => {
    const userA = { uid: "uid-404" } as FirebaseUser
    mockFetchDittoAPIOrThrow.mockRejectedValue(
      new DittoHTTPError(404, "Not Found")
    )
    setMockAuthUser(userA)

    let controller!: ReturnType<typeof useDiscordServerOrder>
    function Harness() {
      controller = useDiscordServerOrder()
      return null
    }
    render(Harness)

    await waitFor(() => {
      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    })

    // Local reorder still persists cleanly when backend lacks the endpoint.
    controller.reorderServer(["acct-1::g1", "acct-1::g2"], "acct-1::g2", 0)
    expect(controller.serverOrder()).toEqual(["acct-1::g2", "acct-1::g1"])
    expect(readStoredDiscordServerOrderEnvelope("uid-404").serverOrder).toEqual(
      ["acct-1::g2", "acct-1::g1"]
    )

    // Another window writes a newer order to localStorage.
    writeStoredDiscordServerOrderEnvelope("uid-404", {
      version: 1,
      serverOrder: ["acct-1::g3", "acct-1::g2", "acct-1::g1"],
      updatedAtMs: Date.now() + 1000,
      pendingSync: false,
    })
    const uid404Key = discordServerOrderStorageKey("uid-404")
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: uid404Key,
        newValue: localStorage.getItem(uid404Key),
      })
    )
    expect(controller.serverOrder()).toEqual([
      "acct-1::g3",
      "acct-1::g2",
      "acct-1::g1",
    ])
  })

  it("retries failed PUT on focus and keeps newer local order over stale remote timestamps", async () => {
    const user = { uid: "uid-retry" } as FirebaseUser
    const newerLocalMs = Date.parse("2026-12-02T18:00:00Z")
    writeStoredDiscordServerOrderEnvelope("uid-retry", {
      version: 1,
      serverOrder: ["acct-1::g-local", "acct-1::g-other"],
      updatedAtMs: newerLocalMs,
      pendingSync: false,
    })

    let putAttempts = 0
    mockFetchDittoAPIOrThrow.mockImplementation(
      async (_path: unknown, _schema: unknown, opts?: { method?: string }) => {
        if (opts?.method === "GET") {
          return {
            serverOrder: ["acct-1::g-stale-remote"],
            updatedAt: "2026-12-02T17:00:00Z",
          }
        }
        putAttempts += 1
        if (putAttempts === 1) {
          throw new Error("transient network error")
        }
        return {
          serverOrder: ["acct-1::g-other", "acct-1::g-local"],
          updatedAt: "2026-12-02T18:05:00Z",
        }
      }
    )

    setMockAuthUser(user)
    let controller!: ReturnType<typeof useDiscordServerOrder>
    function Harness() {
      controller = useDiscordServerOrder()
      return null
    }
    render(Harness)

    await waitFor(() => {
      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    })
    // Local order survived the older remote response.
    expect(controller.serverOrder()).toEqual([
      "acct-1::g-local",
      "acct-1::g-other",
    ])

    // Reorder triggers PUT #1 which fails and marks pendingSync=true.
    controller.reorderServer(
      ["acct-1::g-local", "acct-1::g-other"],
      "acct-1::g-other",
      0
    )
    await waitFor(
      () => {
        expect(putAttempts).toBe(1)
      },
      { timeout: 2000 }
    )
    await waitFor(() => {
      expect(
        readStoredDiscordServerOrderEnvelope("uid-retry").pendingSync
      ).toBe(true)
    })

    // Regaining focus retries PUT #2 and clears pendingSync.
    window.dispatchEvent(new Event("focus"))
    await waitFor(
      () => {
        expect(putAttempts).toBe(2)
      },
      { timeout: 2000 }
    )
    await waitFor(() => {
      const env = readStoredDiscordServerOrderEnvelope("uid-retry")
      expect(env.pendingSync).toBe(false)
      expect(env.serverOrder).toEqual(["acct-1::g-other", "acct-1::g-local"])
    })
  })

  it("adopts a newer non-empty remote order even when a stale local pending sync exists", async () => {
    const user = { uid: "uid-pending-conflict" } as FirebaseUser
    writeStoredDiscordServerOrderEnvelope("uid-pending-conflict", {
      version: 1,
      serverOrder: ["acct-1::g-stale-local", "acct-1::g-b"],
      updatedAtMs: Date.parse("2026-12-02T17:00:00Z"),
      serverUpdatedAtMs: Date.parse("2026-12-02T16:55:00Z"),
      pendingSync: true,
    })

    let putCalls = 0
    mockFetchDittoAPIOrThrow.mockImplementation(
      async (_path: unknown, _schema: unknown, opts?: { method?: string }) => {
        if (opts?.method === "PUT") {
          putCalls += 1
          return {
            serverOrder: [],
            updatedAt: "2026-12-02T18:05:00Z",
          }
        }
        return {
          serverOrder: ["acct-1::g-newer-remote", "acct-1::g-b"],
          updatedAt: "2026-12-02T18:00:00Z",
        }
      }
    )

    setMockAuthUser(user)
    let controller!: ReturnType<typeof useDiscordServerOrder>
    function Harness() {
      controller = useDiscordServerOrder()
      return null
    }
    render(Harness)

    await waitFor(() => {
      expect(controller.serverOrder()).toEqual([
        "acct-1::g-newer-remote",
        "acct-1::g-b",
      ])
    })
    const env = readStoredDiscordServerOrderEnvelope("uid-pending-conflict")
    expect(env.pendingSync).toBe(false)
    expect(env.serverUpdatedAtMs).toBe(Date.parse("2026-12-02T18:00:00Z"))
    expect(putCalls).toBe(0)
  })

  it("uses server updatedAt watermark after PUT so a fast client clock still adopts newer server orders", async () => {
    const user = { uid: "uid-clock-skew" } as FirebaseUser
    const serverTime1 = "2026-12-02T17:00:00Z"
    const serverTime2 = "2026-12-02T17:00:05Z"
    let getCount = 0

    // Simulate client clock 10 minutes ahead of server.
    const nowSpy = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-12-02T17:10:00Z"))

    mockFetchDittoAPIOrThrow.mockImplementation(
      async (_path: unknown, _schema: unknown, opts?: { method?: string }) => {
        if (opts?.method === "PUT") {
          return {
            serverOrder: ["acct-1::g2", "acct-1::g1"],
            updatedAt: serverTime1,
          }
        }
        getCount += 1
        if (getCount === 1) {
          return { serverOrder: [], updatedAt: null }
        }
        return {
          serverOrder: ["acct-1::g3", "acct-1::g2", "acct-1::g1"],
          updatedAt: serverTime2,
        }
      }
    )

    try {
      setMockAuthUser(user)
      let controller!: ReturnType<typeof useDiscordServerOrder>
      function Harness() {
        controller = useDiscordServerOrder()
        return null
      }
      render(Harness)

      await waitFor(() => {
        expect(getCount).toBe(1)
      })

      controller.reorderServer(["acct-1::g1", "acct-1::g2"], "acct-1::g2", 0)
      await waitFor(
        () => {
          const env = readStoredDiscordServerOrderEnvelope("uid-clock-skew")
          expect(env.pendingSync).toBe(false)
          expect(env.updatedAtMs).toBe(Date.parse(serverTime1))
          expect(env.serverUpdatedAtMs).toBe(Date.parse(serverTime1))
        },
        { timeout: 2000 }
      )

      // Focus hydrate fetches another device's order saved at serverTime2
      // (earlier than client Date.now(), but newer than serverTime1).
      window.dispatchEvent(new Event("focus"))
      await waitFor(() => {
        expect(getCount).toBe(2)
        expect(controller.serverOrder()).toEqual([
          "acct-1::g3",
          "acct-1::g2",
          "acct-1::g1",
        ])
      })
    } finally {
      nowSpy.mockRestore()
    }
  })

  it("keeps timestamp monotonic on legacy bare-array storage events so older cloud responses cannot clobber it", async () => {
    const user = { uid: "uid-legacy-storage" } as FirebaseUser
    writeStoredDiscordServerOrderEnvelope("uid-legacy-storage", {
      version: 1,
      serverOrder: ["acct-1::g1", "acct-1::g2"],
      updatedAtMs: Date.parse("2026-12-02T18:00:00Z"),
      serverUpdatedAtMs: Date.parse("2026-12-02T18:00:00Z"),
      pendingSync: false,
    })

    let getCount = 0
    mockFetchDittoAPIOrThrow.mockImplementation(async () => {
      getCount += 1
      return {
        serverOrder: ["acct-1::g-old-cloud"],
        updatedAt: "2026-12-02T17:00:00Z",
      }
    })

    setMockAuthUser(user)
    let controller!: ReturnType<typeof useDiscordServerOrder>
    function Harness() {
      controller = useDiscordServerOrder()
      return null
    }
    render(Harness)

    await waitFor(() => {
      expect(getCount).toBe(1)
    })

    // Simulate another window writing a legacy bare-array value (parsed with updatedAtMs: 0).
    const legacyStorageKey = discordServerOrderStorageKey("uid-legacy-storage")
    const legacyPayload = JSON.stringify(["acct-1::g2", "acct-1::g1"])
    localStorage.setItem(legacyStorageKey, legacyPayload)
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: legacyStorageKey,
        newValue: legacyPayload,
      })
    )
    expect(controller.serverOrder()).toEqual(["acct-1::g2", "acct-1::g1"])

    // Next focus hydration returns an older cloud timestamp; it must not overwrite the local order.
    window.dispatchEvent(new Event("focus"))
    await waitFor(() => {
      expect(getCount).toBe(2)
    })
    expect(controller.serverOrder()).toEqual(["acct-1::g2", "acct-1::g1"])
  })

  it("preserves submitted order when a PUT response omits serverOrder", async () => {
    const user = { uid: "uid-put-omit" } as FirebaseUser
    let putCalls = 0
    mockFetchDittoAPIOrThrow.mockImplementation(
      async (
        _path: unknown,
        schema: { parse?: (v: unknown) => unknown },
        opts?: { method?: string }
      ) => {
        if (opts?.method === "PUT") {
          putCalls += 1
          const raw = { updatedAt: "2026-12-02T19:00:00Z" }
          return schema?.parse ? schema.parse(raw) : raw
        }
        return { serverOrder: [], updatedAt: null }
      }
    )

    setMockAuthUser(user)
    let controller!: ReturnType<typeof useDiscordServerOrder>
    function Harness() {
      controller = useDiscordServerOrder()
      return null
    }
    render(Harness)

    await waitFor(() => {
      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    })

    controller.reorderServer(["acct-1::g1", "acct-1::g2"], "acct-1::g2", 0)
    await waitFor(
      () => {
        expect(putCalls).toBe(1)
        const env = readStoredDiscordServerOrderEnvelope("uid-put-omit")
        expect(env.pendingSync).toBe(false)
        expect(env.serverOrder).toEqual(["acct-1::g2", "acct-1::g1"])
      },
      { timeout: 2000 }
    )
    expect(controller.serverOrder()).toEqual(["acct-1::g2", "acct-1::g1"])
  })

  it("migrates an anonymous pre-login reorder into the signed-in account scope when empty", async () => {
    const user = { uid: "uid-migrate-anon" } as FirebaseUser
    let lastPutOrder: string[] | undefined
    mockFetchDittoAPIOrThrow.mockImplementation(
      async (
        _path: unknown,
        _schema: unknown,
        opts?: { method?: string; body?: { serverOrder?: string[] } }
      ) => {
        if (opts?.method === "PUT") {
          lastPutOrder = opts.body?.serverOrder
          return {
            serverOrder: opts.body?.serverOrder ?? [],
            updatedAt: "2026-12-02T19:05:00Z",
          }
        }
        return { serverOrder: [], updatedAt: null }
      }
    )

    let controller!: ReturnType<typeof useDiscordServerOrder>
    function Harness() {
      controller = useDiscordServerOrder()
      return null
    }
    render(Harness)

    // User reorders before Firebase auth resolves.
    controller.reorderServer(["acct-1::g1", "acct-1::g2"], "acct-1::g2", 0)
    expect(controller.serverOrder()).toEqual(["acct-1::g2", "acct-1::g1"])

    // Auth resolves for uid-migrate-anon (empty local & cloud state).
    setMockAuthUser(user)

    await waitFor(
      () => {
        expect(lastPutOrder).toEqual(["acct-1::g2", "acct-1::g1"])
      },
      { timeout: 2000 }
    )
    expect(controller.serverOrder()).toEqual(["acct-1::g2", "acct-1::g1"])
    expect(
      readStoredDiscordServerOrderEnvelope("uid-migrate-anon").serverOrder
    ).toEqual(["acct-1::g2", "acct-1::g1"])
  })

  it("ignores storage removal events so anonymous windows keep their in-memory order", () => {
    let controller!: ReturnType<typeof useDiscordServerOrder>
    function Harness() {
      controller = useDiscordServerOrder()
      return null
    }
    render(Harness)

    controller.reorderServer(["acct-1::g1", "acct-1::g2"], "acct-1::g2", 0)
    expect(controller.serverOrder()).toEqual(["acct-1::g2", "acct-1::g1"])

    const anonKey = discordServerOrderStorageKey(null)
    localStorage.removeItem(anonKey)
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: anonKey,
        newValue: null,
        oldValue: JSON.stringify({
          version: 1,
          serverOrder: ["acct-1::g2", "acct-1::g1"],
          updatedAtMs: Date.now(),
          pendingSync: false,
        }),
      })
    )

    expect(controller.serverOrder()).toEqual(["acct-1::g2", "acct-1::g1"])
  })
})
