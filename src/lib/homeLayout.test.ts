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
})
