import { describe, expect, it } from "vitest"
import {
  emptyHomeLayout,
  homeLayoutKey,
  pinHomePanel,
  readHomeLayout,
  writeHomeLayout,
} from "./homeLayout"
import type { HomePanel } from "./homePanels"

const panel: HomePanel = {
  id: "p1",
  title: "Kept close",
  layout: "brief",
  sourceIds: ["conversation:c1"],
  body: "A saved brief.",
}
const storage = () => {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
  }
}
describe("Home preview persistence", () => {
  it("restores pins and hidden sections only inside the original account and graph", () => {
    const disk = storage()
    const scope = JSON.stringify(["alice", "work"])
    const layout = {
      ...pinHomePanel(emptyHomeLayout(), panel),
      hidden: ["image" as const],
    }
    expect(writeHomeLayout(disk, scope, layout)).toBe(true)
    expect(readHomeLayout(disk, scope)).toEqual(layout)
    expect(readHomeLayout(disk, JSON.stringify(["bob", "work"]))).toEqual(
      emptyHomeLayout()
    )
    expect(readHomeLayout(disk, JSON.stringify(["alice", "personal"]))).toEqual(
      emptyHomeLayout()
    )
  })
  it("rejects corrupt, executable and oversized stored definitions", () => {
    const disk = storage()
    for (const raw of [
      "{broken",
      JSON.stringify({
        version: 1,
        hidden: [],
        pins: [{ ...panel, src: "https://untrusted.example" }],
      }),
      "x".repeat(100001),
    ]) {
      disk.setItem(homeLayoutKey("scope"), raw)
      expect(readHomeLayout(disk, "scope")).toEqual(emptyHomeLayout())
    }
  })
  it("keeps source references when a source leaves the recent window and reports quota failure", () => {
    const disk = storage()
    const layout = pinHomePanel(emptyHomeLayout(), panel)
    writeHomeLayout(disk, "scope", layout)
    expect(readHomeLayout(disk, "scope").pins[0].sourceIds).toEqual([
      "conversation:c1",
    ])
    expect(
      writeHomeLayout(
        {
          setItem: () => {
            throw new Error("quota")
          },
        },
        "scope",
        layout
      )
    ).toBe(false)
  })
  it("bounds pins and ignores duplicate IDs", () => {
    const layout = pinHomePanel(emptyHomeLayout(), panel)
    expect(pinHomePanel(layout, panel)).toBe(layout)
    const full = {
      ...layout,
      pins: Array.from({ length: 12 }, (_, i) => ({ ...panel, id: String(i) })),
    }
    expect(pinHomePanel(full, panel)).toBe(full)
  })
  it("keeps version-1 and version-2 layouts saved before Links existed", () => {
    const disk = storage()
    const fiveHidden = [
      "conversation",
      "activity",
      "world",
      "image",
      "document",
    ] as const
    disk.setItem(
      homeLayoutKey("v2"),
      JSON.stringify({ version: 2, hidden: fiveHidden, pins: [] })
    )
    expect(readHomeLayout(disk, "v2").hidden).toEqual(fiveHidden)
    disk.setItem(
      homeLayoutKey("v1"),
      JSON.stringify({ version: 1, hidden: ["world"], pins: [] })
    )
    expect(readHomeLayout(disk, "v1").hidden).toEqual(["world"])
  })
  it("hides Links like any other section, up to every section at once", () => {
    const disk = storage()
    const all = [
      "conversation",
      "activity",
      "world",
      "image",
      "document",
      "link",
    ] as const
    expect(
      writeHomeLayout(disk, "all", {
        ...emptyHomeLayout(),
        hidden: [...all],
      })
    ).toBe(true)
    expect(readHomeLayout(disk, "all").hidden).toEqual(all)
  })
  it("migrates existing device pins without losing hidden sections", () => {
    const disk = storage()
    disk.setItem(
      homeLayoutKey("scope"),
      JSON.stringify({ version: 1, hidden: ["image"], pins: [panel] })
    )
    expect(readHomeLayout(disk, "scope")).toEqual({
      version: 2,
      hidden: ["image"],
      pins: [panel],
    })
  })
  it("persists a bounded refresh recipe and rejects private rows in a pin", () => {
    const disk = storage()
    const dataPin = {
      ...panel,
      body: undefined,
      layout: "calendar" as const,
      sourceIds: ["dataset:one"],
      dataBackend: "https://api.example.test",
      dataRequests: [
        {
          sourceId: "dataset:one",
          request: {
            id: "calendar",
            kind: "calendar" as const,
            from: "2026-11-01T00:00:00Z",
            to: "2026-12-01T00:00:00Z",
            timezone: "UTC",
            accountId: "owned-account",
            calendarId: "primary",
          },
        },
      ],
    }
    const layout = pinHomePanel(emptyHomeLayout(), dataPin)
    expect(writeHomeLayout(disk, "scope", layout)).toBe(true)
    expect(readHomeLayout(disk, "scope").pins[0]).toEqual(dataPin)
    disk.setItem(
      homeLayoutKey("scope"),
      JSON.stringify({
        ...layout,
        pins: [{ ...dataPin, events: [{ title: "Private appointment" }] }],
      })
    )
    expect(readHomeLayout(disk, "scope")).toEqual(emptyHomeLayout())
    expect(
      writeHomeLayout(disk, "scope", {
        ...layout,
        pins: [{ ...dataPin, sourceIds: ["different"] }],
      })
    ).toBe(false)
  })
})

it("rejects a persisted search window with reversed bounds", () => {
  const disk = storage()
  disk.setItem(
    homeLayoutKey("scope"),
    JSON.stringify({
      version: 2,
      hidden: [],
      pins: [
        {
          ...panel,
          memorySearch: {
            query: "work",
            backend: "https://api.test",
            window: {
              since: "2026-11-08T00:00:00Z",
              until: "2026-11-01T00:00:00Z",
            },
          },
        },
      ],
    })
  )
  expect(readHomeLayout(disk, "scope")).toEqual(emptyHomeLayout())
})
