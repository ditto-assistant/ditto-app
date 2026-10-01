import { beforeEach, describe, expect, it } from "vitest"
import {
  compareV2Chats,
  loadDeviceOverride,
  loadManualOrder,
  loadSyncedCache,
  mergeVisibleManualOrder,
  moveManualId,
  parseV2ChatsSidebarPrefs,
  persistDeviceOverride,
  persistManualOrder,
  persistSyncedCache,
  resolveV2ChatsSidebarPrefs,
  V2_CHATS_SIDEBAR_DEVICE_KEY,
  V2_CHATS_SIDEBAR_SYNCED_KEY,
  v2ChatsOrganizeLabel,
  type V2ChatSortable,
} from "./v2ChatsSidebarPrefs"

const row = (
  id: string,
  updatedAt: string,
  pinned = false
): V2ChatSortable => ({ id, updatedAt, pinned })

const at = (hour: number): string =>
  `2026-09-08T${String(hour).padStart(2, "0")}:00:00.000Z`

beforeEach(() => localStorage.clear())

describe("mergeVisibleManualOrder", () => {
  it("retains hidden and unloaded ranks while moving visible rows", () => {
    const saved = ["a", "hidden", "b", "unloaded"]
    expect(mergeVisibleManualOrder(saved, ["b", "a"])).toEqual([
      "b",
      "hidden",
      "a",
      "unloaded",
    ])
    expect(saved).toEqual(["a", "hidden", "b", "unloaded"])
  })

  it("adds newly loaded rows without discarding saved identities or duplicates", () => {
    expect(
      mergeVisibleManualOrder(["a", "hidden", "a"], ["new", "a", "new"])
    ).toEqual(["new", "hidden", "a"])
  })
})

describe("parseV2ChatsSidebarPrefs", () => {
  it("keeps known values and drops everything else", () => {
    expect(
      parseV2ChatsSidebarPrefs({ organize: "one-list", sort: "priority" })
    ).toEqual({ organize: "one-list", sort: "priority" })
    expect(parseV2ChatsSidebarPrefs({ organize: "by-app" })).toEqual({
      organize: "by-app",
    })
    // A value from a newer build must degrade, not poison the whole record.
    expect(
      parseV2ChatsSidebarPrefs({ organize: "by-project", sort: "manual" })
    ).toEqual({ sort: "manual" })
    expect(parseV2ChatsSidebarPrefs(null)).toEqual({})
    expect(parseV2ChatsSidebarPrefs("by-agent")).toEqual({})
  })
})

describe("v2ChatsOrganizeLabel", () => {
  it("names each explicit directory view", () => {
    expect(v2ChatsOrganizeLabel("by-agent")).toBe("Dittos")
    expect(v2ChatsOrganizeLabel("by-app")).toBe("Apps")
    expect(v2ChatsOrganizeLabel("one-list")).toBe("Recents")
  })
})

describe("resolveV2ChatsSidebarPrefs", () => {
  it("falls back to the defaults with nothing stored anywhere", () => {
    expect(
      resolveV2ChatsSidebarPrefs({
        server: undefined,
        cached: {},
        device: null,
      })
    ).toEqual({ organize: "by-agent", sort: "updated" })
  })

  it("prefers the account over the local cache once it settles", () => {
    expect(
      resolveV2ChatsSidebarPrefs({
        server: { sort: "priority" },
        cached: { sort: "manual" },
        device: null,
      }).sort
    ).toBe("priority")
  })

  it("uses the cache while the account query has not settled", () => {
    expect(
      resolveV2ChatsSidebarPrefs({
        server: undefined,
        cached: { organize: "one-list" },
        device: null,
      }).organize
    ).toBe("one-list")
  })

  it("lets a device override win per field, leaving the other axis synced", () => {
    expect(
      resolveV2ChatsSidebarPrefs({
        server: { organize: "one-list", sort: "priority" },
        cached: {},
        device: { sort: "manual" },
      })
    ).toEqual({ organize: "one-list", sort: "manual" })
  })

  it("treats a backend that never sends the field as no opinion", () => {
    expect(
      resolveV2ChatsSidebarPrefs({
        server: {},
        cached: { sort: "priority" },
        device: null,
      }).sort
    ).toBe("priority")
  })
})

describe("preference storage", () => {
  it("round-trips the synced cache", () => {
    persistSyncedCache({ organize: "one-list", sort: "manual" })
    expect(loadSyncedCache()).toEqual({
      organize: "one-list",
      sort: "manual",
    })
  })

  it("distinguishes an absent device override from an empty one", () => {
    expect(loadDeviceOverride()).toBeNull()
    persistDeviceOverride({ sort: "priority" })
    expect(loadDeviceOverride()).toEqual({ sort: "priority" })
    persistDeviceOverride(null)
    expect(loadDeviceOverride()).toBeNull()
  })

  it("returns the defaults for corrupt JSON instead of throwing", () => {
    localStorage.setItem(V2_CHATS_SIDEBAR_SYNCED_KEY, "{not json")
    localStorage.setItem(V2_CHATS_SIDEBAR_DEVICE_KEY, "{nope")
    expect(loadSyncedCache()).toEqual({})
    expect(loadDeviceOverride()).toBeNull()
  })

  it("scopes manual order per account and graph", () => {
    persistManualOrder("user-a", "", { root: ["b", "a"] })
    persistManualOrder("user-a", "app_1_user-a", { root: ["a", "b"] })
    expect(loadManualOrder("user-a", "")).toEqual({ root: ["b", "a"] })
    expect(loadManualOrder("user-a", "app_1_user-a")).toEqual({
      root: ["a", "b"],
    })
    expect(loadManualOrder("user-b", "")).toEqual({})
  })

  it("drops a manual-order list that is not an array of ids", () => {
    persistManualOrder("user-a", "", {
      root: ["a"],
      bad: [1, 2] as unknown as string[],
    })
    expect(loadManualOrder("user-a", "")).toEqual({ root: ["a"] })
  })
})

describe("moveManualId", () => {
  it("moves a row and clamps out-of-range targets", () => {
    expect(moveManualId(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"])
    expect(moveManualId(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"])
    expect(moveManualId(["a", "b", "c"], "a", -5)).toEqual(["a", "b", "c"])
    expect(moveManualId(["a", "b", "c"], "c", 99)).toEqual(["a", "b", "c"])
  })

  it("is a no-op for an id it does not hold", () => {
    expect(moveManualId(["a", "b"], "z", 0)).toEqual(["a", "b"])
  })
})

describe("compareV2Chats", () => {
  const options = {
    isUnread: (id: string | null) => id === "unread",
    manualOrder: ["c", "a"],
  }

  it("sorts by recency for last updated", () => {
    const rows = [row("a", at(1)), row("b", at(3)), row("c", at(2))]
    expect(
      [...rows].sort(compareV2Chats("updated", options)).map((r) => r.id)
    ).toEqual(["b", "c", "a"])
  })

  it("ignores pins and unread for last updated", () => {
    const rows = [row("a", at(1), true), row("unread", at(2))]
    expect(
      [...rows].sort(compareV2Chats("updated", options)).map((r) => r.id)
    ).toEqual(["unread", "a"])
  })

  it("tiers pinned above unread above recent for priority", () => {
    const rows = [
      row("recent", at(9)),
      row("unread", at(2)),
      row("pinned", at(1), true),
    ]
    expect(
      [...rows].sort(compareV2Chats("priority", options)).map((r) => r.id)
    ).toEqual(["pinned", "unread", "recent"])
  })

  it("follows the stored order for manual and sorts unknown ids last", () => {
    const rows = [row("a", at(1)), row("b", at(9)), row("c", at(2))]
    expect(
      [...rows].sort(compareV2Chats("manual", options)).map((r) => r.id)
    ).toEqual(["c", "a", "b"])
  })

  it("does not re-tier pinned rows in manual order", () => {
    const rows = [row("a", at(1), false), row("c", at(2), true)]
    expect(
      [...rows]
        .sort(compareV2Chats("manual", { ...options, manualOrder: ["a", "c"] }))
        .map((r) => r.id)
    ).toEqual(["a", "c"])
  })

  it("breaks manual ties among unknown ids by recency", () => {
    const rows = [row("x", at(1)), row("y", at(5))]
    expect(
      [...rows]
        .sort(compareV2Chats("manual", { ...options, manualOrder: [] }))
        .map((r) => r.id)
    ).toEqual(["y", "x"])
  })
})
