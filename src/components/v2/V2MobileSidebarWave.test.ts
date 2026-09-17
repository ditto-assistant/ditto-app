import { describe, expect, it, vi } from "vitest"
import brandThemes from "@/lib/brand-kit-themes.json"
import {
  getWaveGridTheme,
  V2_MOBILE_SIDEBAR_WAVE_LOOP_MS,
} from "./V2MobileSidebarWave"
import { createRenderer, paletteFromTokens } from "./brand-wavegrid-engine.js"

const drawFrame = (time: number): Array<unknown> => {
  const operations: Array<unknown> = []
  const context = {
    fillStyle: "",
    setTransform: (...values: number[]) =>
      operations.push(["transform", ...values]),
    clearRect: (...values: number[]) => operations.push(["clear", ...values]),
    fillRect(...values: number[]) {
      operations.push([this.fillStyle, ...values])
    },
  }
  const canvas = { width: 1920, height: 640, getContext: () => context }
  const palette = paletteFromTokens(brandThemes.themes.tide.modes.dark, "dark")
  createRenderer(canvas, palette)(time)
  return operations
}

describe("brand-kit wavegrid", () => {
  it("resolves palettes without Object.hasOwn", () => {
    let palette = "tide"
    const root = {
      getAttribute: (key: string) =>
        key === "data-ditto-theme" ? palette : "light",
      hasAttribute: () => true,
    } as unknown as HTMLElement
    let known: ReturnType<typeof getWaveGridTheme>
    let inherited: ReturnType<typeof getWaveGridTheme>
    const unavailable = vi.spyOn(Object, "hasOwn").mockImplementation(() => {
      throw new Error("Object.hasOwn unavailable")
    })
    try {
      known = getWaveGridTheme(root)
      palette = "toString"
      inherited = getWaveGridTheme(root)
    } finally {
      unavailable.mockRestore()
    }
    expect(known!).toEqual({ palette: "tide", mode: "light" })
    expect(inherited!).toEqual({ palette: "carbon", mode: "light" })
  })

  it("uses every palette and its explicit light/dark mode", () => {
    for (const palette of Object.keys(brandThemes.themes)) {
      for (const mode of ["light", "dark"]) {
        const root = document.createElement("html")
        root.setAttribute("data-ditto-theme", palette)
        root.setAttribute("data-ditto-mode", mode)
        expect(getWaveGridTheme(root)).toEqual({ palette, mode })
      }
    }
  })

  it("falls back to Carbon and the resolved app mode", () => {
    const root = document.createElement("html")
    root.classList.add("dark")
    root.setAttribute("data-ditto-theme", "retired-palette")
    expect(getWaveGridTheme(root)).toEqual({ palette: "carbon", mode: "dark" })
    root.setAttribute("data-ditto-mode", "light")
    expect(getWaveGridTheme(root)).toEqual({ palette: "carbon", mode: "light" })
  })

  it("renders dimensional tiles and changes geometry during the loop", () => {
    const initial = drawFrame(0)
    expect(initial.length).toBeGreaterThan(1000)
    expect(drawFrame(2000)).not.toEqual(initial)
  })

  it("returns to precisely the same geometry after eight seconds", () => {
    expect(V2_MOBILE_SIDEBAR_WAVE_LOOP_MS).toBe(8000)
    expect(drawFrame(V2_MOBILE_SIDEBAR_WAVE_LOOP_MS)).toEqual(drawFrame(0))
  })
})
