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
  discordPinnedStorageKey,
  discordServerPinKey,
  getDiscordPinnedChannelsMap,
  getServerPinnedChannelIds,
  isDiscordChannelPinned,
  moveDiscordPinnedChannel,
  normalizePinnedChannelsMap,
  pinDiscordChannel,
  readStoredDiscordPinnedEnvelope,
  reorderDiscordPinnedChannel,
  resetDiscordPinnedChannelsForTests,
  toggleDiscordChannelPin,
  unpinDiscordChannel,
  useDiscordPinnedChannels,
  writeStoredDiscordPinnedEnvelope,
} from "./discord-channel-pins"

describe("discord-channel-pins pure operations", () => {
  it("pins, deduplicates, unpins, and drops empty server entries", () => {
    let map = {}
    map = pinDiscordChannel(map, "guild-1", "ch-a", "acct-1")
    map = pinDiscordChannel(map, "guild-1", "ch-b", "acct-1")
    map = pinDiscordChannel(map, "guild-1", "ch-a", "acct-1")
    expect(getServerPinnedChannelIds(map, "guild-1", "acct-1")).toEqual([
      "ch-a",
      "ch-b",
    ])
    expect(isDiscordChannelPinned(map, "guild-1", "ch-a", "acct-1")).toBe(true)
    expect(isDiscordChannelPinned(map, "guild-1", "ch-a", "acct-2")).toBe(false)

    // Unpinning one keeps the other; unpinning the last removes the key.
    map = unpinDiscordChannel(map, "guild-1", "ch-a", "acct-1")
    expect(getServerPinnedChannelIds(map, "guild-1", "acct-1")).toEqual([
      "ch-b",
    ])
    map = unpinDiscordChannel(map, "guild-1", "ch-b", "acct-1")
    expect(map).toEqual({})
  })

  it("toggles pin state and migrates legacy unscoped single-account pins cleanly", () => {
    const legacy = { "guild-1": ["ch-1", "ch-2"] }
    expect(
      getServerPinnedChannelIds(legacy, "guild-1", "acct-1", true)
    ).toEqual(["ch-1", "ch-2"])
    expect(
      getServerPinnedChannelIds(legacy, "guild-1", "acct-1", false)
    ).toEqual([])

    const toggled = toggleDiscordChannelPin(
      legacy,
      "guild-1",
      "ch-1",
      "acct-1",
      true
    )
    expect(toggled.pinned).toBe(false)
    expect(toggled.map["guild-1"]).toBeUndefined()
    expect(toggled.map[discordServerPinKey("guild-1", "acct-1")]).toEqual([
      "ch-2",
    ])
  })

  it("reorders and moves pinned channels while preserving hidden/stale IDs", () => {
    const map = {
      "acct-1::guild-1": ["ch-1", "stale-deleted", "ch-2", "ch-3"],
    }
    // Visible list excludes stale-deleted: ["ch-1", "ch-2", "ch-3"].
    // Moving ch-3 to index 0 puts it ahead of ch-1 in the visible slots.
    const reordered = reorderDiscordPinnedChannel(map, "guild-1", "ch-3", 0, {
      accountId: "acct-1",
      visibleChannelIds: ["ch-1", "ch-2", "ch-3"],
    })
    expect(reordered["acct-1::guild-1"]).toEqual([
      "ch-3",
      "stale-deleted",
      "ch-1",
      "ch-2",
    ])

    // Moving ch-1 up (delta -1) swaps it with ch-3 in visible order.
    const movedUp = moveDiscordPinnedChannel(reordered, "guild-1", "ch-1", -1, {
      accountId: "acct-1",
      visibleChannelIds: ["ch-3", "ch-1", "ch-2"],
    })
    expect(movedUp["acct-1::guild-1"]).toEqual([
      "ch-1",
      "stale-deleted",
      "ch-3",
      "ch-2",
    ])

    // Moving first item up or last item down is a clean no-op.
    const noopUp = moveDiscordPinnedChannel(movedUp, "guild-1", "ch-1", -1, {
      accountId: "acct-1",
      visibleChannelIds: ["ch-1", "ch-3", "ch-2"],
    })
    expect(noopUp).toBe(movedUp)
  })

  it("normalizes corrupt or duplicate inputs safely", () => {
    expect(normalizePinnedChannelsMap(null)).toEqual({})
    expect(normalizePinnedChannelsMap([])).toEqual({})
    expect(
      normalizePinnedChannelsMap({
        " ": ["ch-1"],
        "acct-1::g1": [" ch-1 ", "", "ch-2", "ch-1", 42],
        "acct-1::empty": [],
      })
    ).toEqual({
      "acct-1::g1": ["ch-1", "ch-2"],
    })
  })
})

describe("useDiscordPinnedChannels persistence and per-account sync", () => {
  beforeEach(() => {
    localStorage.clear()
    setMockAuthUser(null)
    mockFetchDittoAPIOrThrow.mockReset()
    resetDiscordPinnedChannelsForTests(null)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("persists pin state across restarts in localStorage and isolates accounts", async () => {
    const userA = { uid: "uid-a" } as FirebaseUser
    const userB = { uid: "uid-b" } as FirebaseUser

    mockFetchDittoAPIOrThrow.mockImplementation(
      async (urlOrFn: string | ((uid: string) => string), _schema, opts) => {
        const url =
          typeof urlOrFn === "function" ? urlOrFn(opts.user.uid) : urlOrFn
        if (opts?.method === "PUT") {
          return {
            servers: opts.body.servers,
            updatedAt: "2026-12-02T17:00:00Z",
          }
        }
        if (url.includes("uid-b")) {
          return {
            servers: { "acct-b::g9": ["ch-remote-b"] },
            updatedAt: "2026-12-02T16:59:00Z",
          }
        }
        return { servers: {}, updatedAt: null }
      }
    )

    setMockAuthUser(userA)
    let controller!: ReturnType<typeof useDiscordPinnedChannels>
    function Harness() {
      controller = useDiscordPinnedChannels()
      return null
    }
    const mounted = render(Harness)

    await waitFor(() => {
      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    })

    controller.pinChannel("g1", "ch-2", "acct-a")
    controller.pinChannel("g1", "ch-1", "acct-a")
    controller.movePinnedChannel("g1", "ch-1", -1, { accountId: "acct-a" })

    // Synchronous localStorage persistence survives reload/restart.
    const storedA = readStoredDiscordPinnedEnvelope("uid-a")
    expect(storedA.servers).toEqual({ "acct-a::g1": ["ch-1", "ch-2"] })

    // Debounced PUT syncs to account A on backend.
    await waitFor(
      () => {
        expect(
          mockFetchDittoAPIOrThrow.mock.calls.some(
            (call) =>
              call[2]?.method === "PUT" &&
              call[2]?.user?.uid === "uid-a" &&
              JSON.stringify(call[2]?.body?.servers) ===
                JSON.stringify({ "acct-a::g1": ["ch-1", "ch-2"] })
          )
        ).toBe(true)
      },
      { timeout: 2000 }
    )

    // Switching to Ditto account B loads account B's synced pins without leaking A's.
    setMockAuthUser(userB)
    await waitFor(() => {
      expect(controller.getServerPinnedIds("g9", "acct-b")).toEqual([
        "ch-remote-b",
      ])
      expect(controller.getServerPinnedIds("g1", "acct-a")).toEqual([])
    })

    // Simulate app restart for account A: clear in-memory state, re-mount.
    mounted.unmount()
    setMockAuthUser(null)
    resetDiscordPinnedChannelsForTests("uid-a")
    expect(getDiscordPinnedChannelsMap()).toEqual({
      "acct-a::g1": ["ch-1", "ch-2"],
    })
  })

  it("syncs across windows via storage events and degrades gracefully when backend returns 404", async () => {
    const userA = { uid: "uid-404" } as FirebaseUser
    mockFetchDittoAPIOrThrow.mockRejectedValue(
      new DittoHTTPError(404, "Not Found")
    )
    setMockAuthUser(userA)

    let controller!: ReturnType<typeof useDiscordPinnedChannels>
    function Harness() {
      controller = useDiscordPinnedChannels()
      return null
    }
    render(Harness)

    await waitFor(() => {
      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    })

    // Pinning still persists locally even after 404 from an older backend.
    controller.pinChannel("g1", "ch-1", "acct-1")
    expect(controller.getServerPinnedIds("g1", "acct-1")).toEqual(["ch-1"])
    expect(readStoredDiscordPinnedEnvelope("uid-404").servers).toEqual({
      "acct-1::g1": ["ch-1"],
    })

    // Another window writes updated pins to localStorage.
    writeStoredDiscordPinnedEnvelope("uid-404", {
      version: 1,
      servers: { "acct-1::g1": ["ch-2", "ch-1"] },
      updatedAtMs: Date.now() + 1000,
      pendingSync: false,
    })
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: discordPinnedStorageKey("uid-404"),
      })
    )
    expect(controller.getServerPinnedIds("g1", "acct-1")).toEqual([
      "ch-2",
      "ch-1",
    ])
  })

  it("retries failed PUT on focus, handles empty 204 PUT bodies, keeps newer local pins over older server timestamps, and reports false at pin limit", async () => {
    // Pin limit: toggleDiscordChannelPin reports pinned=false when 200 channels are already pinned.
    const fullIds = Array.from({ length: 200 }, (_, i) => `ch-${i}`)
    const limitResult = toggleDiscordChannelPin(
      { "acct-1::g1": fullIds },
      "g1",
      "ch-overflow",
      "acct-1"
    )
    expect(limitResult.pinned).toBe(false)
    expect(limitResult.map["acct-1::g1"]).toHaveLength(200)

    const user = { uid: "uid-retry" } as FirebaseUser
    const newerLocalMs = Date.parse("2026-12-02T18:00:00Z")
    writeStoredDiscordPinnedEnvelope("uid-retry", {
      version: 1,
      servers: { "acct-1::g1": ["ch-local"] },
      updatedAtMs: newerLocalMs,
      pendingSync: false,
    })

    let putAttempts = 0
    mockFetchDittoAPIOrThrow.mockImplementation(
      async (_path: unknown, _schema: unknown, opts?: { method?: string }) => {
        if (opts?.method === "GET") {
          // Server returns an older timestamp than local: must not clobber local pins.
          return {
            servers: { "acct-1::g1": ["ch-stale-remote"] },
            updatedAt: "2026-12-02T17:00:00Z",
          }
        }
        putAttempts += 1
        if (putAttempts === 1) {
          throw new Error("transient network error")
        }
        // Second PUT succeeds with empty 204 body (`undefined`).
        return undefined
      }
    )

    setMockAuthUser(user)
    let controller!: ReturnType<typeof useDiscordPinnedChannels>
    function Harness() {
      controller = useDiscordPinnedChannels()
      return null
    }
    render(Harness)

    await waitFor(() => {
      expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    })
    // Local pins survived the older server response.
    expect(controller.getServerPinnedIds("g1", "acct-1")).toEqual(["ch-local"])

    // Edit triggers PUT #1 which fails and keeps pendingSync=true.
    controller.pinChannel("g1", "ch-next", "acct-1")
    await waitFor(
      () => {
        expect(putAttempts).toBe(1)
      },
      { timeout: 2000 }
    )
    await waitFor(() => {
      expect(readStoredDiscordPinnedEnvelope("uid-retry").pendingSync).toBe(
        true
      )
    })

    // Regaining window focus retries PUT #2, which returns undefined (204) and clears pendingSync.
    window.dispatchEvent(new Event("focus"))
    await waitFor(
      () => {
        expect(putAttempts).toBe(2)
      },
      { timeout: 2000 }
    )
    await waitFor(() => {
      const env = readStoredDiscordPinnedEnvelope("uid-retry")
      expect(env.pendingSync).toBe(false)
      expect(env.servers).toEqual({ "acct-1::g1": ["ch-local", "ch-next"] })
    })
  })

  it("reconciles pending local server edits with remote pins for untouched servers instead of overwriting them", async () => {
    const user = { uid: "uid-merge" } as FirebaseUser
    writeStoredDiscordPinnedEnvelope("uid-merge", {
      version: 1,
      servers: { "acct-1::g1": ["ch-local-1"] },
      updatedAtMs: Date.parse("2026-12-02T17:00:00Z"),
      pendingSync: true,
      dirtyKeys: ["acct-1::g1", "acct-1::g-deleted"],
    })

    let lastPutBody: Record<string, string[]> | undefined
    mockFetchDittoAPIOrThrow.mockImplementation(
      async (
        _path: unknown,
        _schema: unknown,
        opts?: {
          method?: string
          body?: { servers?: Record<string, string[]> }
        }
      ) => {
        if (opts?.method === "GET") {
          return {
            servers: {
              "acct-1::g1": ["ch-old-1"],
              "acct-1::g-deleted": ["ch-removed"],
              "acct-1::g-remote": ["ch-other-device"],
            },
            updatedAt: "2026-12-02T17:30:00Z",
          }
        }
        lastPutBody = opts?.body?.servers
        return {
          servers: opts?.body?.servers ?? {},
          updatedAt: "2026-12-02T17:35:00Z",
        }
      }
    )

    setMockAuthUser(user)
    let controller!: ReturnType<typeof useDiscordPinnedChannels>
    function Harness() {
      controller = useDiscordPinnedChannels()
      return null
    }
    render(Harness)

    await waitFor(
      () => {
        expect(lastPutBody).toEqual({
          "acct-1::g1": ["ch-local-1"],
          "acct-1::g-remote": ["ch-other-device"],
        })
      },
      { timeout: 2000 }
    )
    expect(controller.getServerPinnedIds("g-remote", "acct-1")).toEqual([
      "ch-other-device",
    ])
    expect(controller.getServerPinnedIds("g-deleted", "acct-1")).toEqual([])
  })
})
