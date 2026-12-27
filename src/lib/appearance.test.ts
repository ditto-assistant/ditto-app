import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"
import {
  APPEARANCE_PAINTED_STORAGE_KEY,
  appearanceMetaColor,
  applyAppearance,
  CUSTOM_PALETTE_KEYS,
  DEFAULT_APPEARANCE,
  manifestHrefFor,
  normalizeAppearance,
  normalizePaletteColor,
  PALETTE_DEFAULTS,
  paletteContrast,
  paletteHexValue,
  readablePalette,
  readStoredAppearance,
  resolveBase,
  type Theme,
  THEMES,
  writeStoredAppearance,
} from "./appearance"

describe("appearanceMetaColor", () => {
  it("uses a custom palette's actual background for native chrome", () => {
    expect(
      appearanceMetaColor(
        {
          ...DEFAULT_APPEARANCE,
          theme: "custom",
          customPalette: { "--background": "#102030" },
        },
        false
      )
    ).toBe("#102030")
  })

  it("falls back when a custom palette has no background override", () => {
    expect(
      appearanceMetaColor(
        { ...DEFAULT_APPEARANCE, theme: "custom", customPalette: null },
        false
      )
    ).toBe(THEMES.custom.metaColor)
  })
})

const applyTheme = (theme: Theme, prefersDark = false) => {
  const root = document.createElement("html")
  applyAppearance(root, { ...DEFAULT_APPEARANCE, theme }, prefersDark)
  return root
}

describe("sepia theme", () => {
  it("survives normalization", () => {
    expect(normalizeAppearance({ theme: "sepia" }).theme).toBe("sepia")
  })

  it("renders as a named palette on the light base", () => {
    const root = applyTheme("sepia")
    expect(root.classList.contains("light")).toBe(true)
    expect(root.classList.contains("dark")).toBe(false)
    expect(root.getAttribute("data-theme")).toBe("sepia")
  })

  it("stays on the light base even when the OS prefers dark", () => {
    // Sepia is an explicit choice, not a light/dark-following one.
    const root = applyTheme("sepia", true)
    expect(root.classList.contains("light")).toBe(true)
    expect(root.getAttribute("data-theme")).toBe("sepia")
  })

  it("has a warm token block for both the shared and V2 layers", () => {
    const variables = readFileSync(resolve("src/styles/variables.css"), "utf8")
    const tokens = readFileSync(
      resolve("src/components/shell/tokens.css"),
      "utf8"
    )
    expect(variables).toMatch(/\[data-theme="sepia"\]\s*\{/)
    expect(tokens).toMatch(
      /html\[data-theme="sepia"\] :where\(\.product-shell, \.portal-scope\)\s*\{/
    )
    // The V2 sepia block only wins by source order, so it has to come after
    // the light block it overrides.
    expect(tokens.indexOf('html[data-theme="sepia"]')).toBeGreaterThan(
      tokens.indexOf("html:not(.dark) :where(.product-shell")
    )
  })
})

describe("pre-hydration bootstrap", () => {
  // index.html mirrors the THEMES table to avoid a flash of default styling.
  // A theme added in only one of the two places is the failure this catches.
  it("lists exactly the themes the appearance model knows", () => {
    const html = readFileSync(resolve("index.html"), "utf8")
    const themesBlock = html.slice(
      html.indexOf("var THEMES = {"),
      html.indexOf("var FONTS = {")
    )
    for (const [name, meta] of Object.entries(THEMES)) {
      const key = name.includes("-") ? `"${name}"` : name
      expect(themesBlock).toContain(`${key}: {`)
      expect(themesBlock).toContain(`meta: "${meta.metaColor}"`)
      if (meta.dataTheme) {
        expect(themesBlock).toContain(`data: "${meta.dataTheme}"`)
      }
    }
  })
})

describe("color-scheme sync", () => {
  it("sets color-scheme to the resolved base for named themes", () => {
    expect(applyTheme("dark").style.colorScheme).toBe("dark")
    expect(applyTheme("midnight", false).style.colorScheme).toBe("dark")
    expect(applyTheme("light", true).style.colorScheme).toBe("light")
    expect(applyTheme("sepia", true).style.colorScheme).toBe("light")
  })

  it("follows prefers-color-scheme for the system theme", () => {
    expect(applyTheme("system", true).style.colorScheme).toBe("dark")
    expect(applyTheme("system", false).style.colorScheme).toBe("light")
  })
})

describe("manifest twin selection", () => {
  const ensureManifestLink = () => {
    let link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
    if (!link) {
      link = document.createElement("link")
      link.rel = "manifest"
      document.head.appendChild(link)
    }
    return link
  }

  it("maps the base scheme to its manifest file", () => {
    expect(manifestHrefFor("dark")).toBe("/manifest-dark.webmanifest")
    expect(manifestHrefFor("light")).toBe("/manifest.webmanifest")
  })

  it("points the manifest link at the twin matching the resolved base", () => {
    const link = ensureManifestLink()
    applyAppearance(
      document.documentElement,
      { ...DEFAULT_APPEARANCE, theme: "dark" },
      false
    )
    expect(link.getAttribute("href")).toBe("/manifest-dark.webmanifest")
    applyAppearance(document.documentElement, DEFAULT_APPEARANCE, false)
    expect(link.getAttribute("href")).toBe("/manifest.webmanifest")
    applyAppearance(
      document.documentElement,
      { ...DEFAULT_APPEARANCE, theme: "midnight" },
      false
    )
    expect(link.getAttribute("href")).toBe("/manifest-dark.webmanifest")
  })

  it("is mirrored by the pre-hydration bootstrap", () => {
    const html = readFileSync(resolve("index.html"), "utf8")
    const link = html.indexOf(
      '<link rel="manifest" href="/manifest.webmanifest" />'
    )
    const swap = html.indexOf('"/manifest-dark.webmanifest"')
    expect(link).toBeGreaterThan(-1)
    // The link must precede the bootstrap so the script can retarget it.
    expect(swap).toBeGreaterThan(link)
  })
})

describe("brand-kit theme persistence", () => {
  const themes: Theme[] = [
    "carbon-light",
    "carbon-dark",
    "parchment-light",
    "parchment-dark",
    "signal-light",
    "signal-dark",
    "vermilion-light",
    "vermilion-dark",
    "tide-light",
    "tide-dark",
  ]

  it.each(themes)("retains %s and applies its exact palette/mode", (theme) => {
    expect(normalizeAppearance({ theme }).theme).toBe(theme)
    const root = applyTheme(theme, !theme.endsWith("dark"))
    const [palette, mode] = theme.split("-")
    expect(root.getAttribute("data-ditto-theme")).toBe(palette)
    expect(root.getAttribute("data-ditto-mode")).toBe(mode)
    expect(root.style.colorScheme).toBe(mode)
  })

  it("uses Carbon as the fallback while system follows the device", () => {
    const root = applyTheme("system", true)
    expect(root.getAttribute("data-ditto-theme")).toBe("carbon")
    expect(root.getAttribute("data-ditto-mode")).toBe("dark")
  })

  it("drops empty and invalid custom palette values so they fall back to defaults", () => {
    const normalized = normalizeAppearance({
      theme: "custom",
      customPalette: {
        "--background": "not-a-color",
        "--foreground": "",
        "--card": "#12",
        "--primary": "#ABC",
        "--secondary": "url(javascript:alert(1))",
        "--muted": "red; background: url(x)",
        "--border": "#607080",
        "--evil": "#000000",
      },
    })
    expect(normalized.customPalette).toEqual({
      "--primary": "#aabbcc",
      "--border": "#607080",
    })
    expect(
      normalizeAppearance({
        theme: "custom",
        customPalette: { "--background": "" },
      }).customPalette
    ).toBeNull()
  })

  it("never writes a non-colour palette value to the root", () => {
    const root = document.createElement("html")
    applyAppearance(
      root,
      {
        ...DEFAULT_APPEARANCE,
        theme: "custom",
        customPalette: { "--background": "not-a-color", "--card": "#d0e0f0" },
      },
      false
    )
    expect(root.style.getPropertyValue("--background")).toBe("")
    expect(root.style.getPropertyValue("--appearance-custom-background")).toBe(
      ""
    )
    expect(root.style.getPropertyValue("--card")).toBe("#d0e0f0")
  })

  it("keeps colour functions from older saved palettes", () => {
    expect(normalizePaletteColor("oklch(62% 0.14 75)")).toBe(
      "oklch(62% 0.14 75)"
    )
    expect(paletteHexValue("oklch(62% 0.14 75)")).toBeNull()
    expect(paletteHexValue("#FFF")).toBe("#ffffff")
  })

  it("preserves distinct custom background/card aliases and clears them on palette switch", () => {
    const root = document.createElement("html")
    applyAppearance(
      root,
      {
        ...DEFAULT_APPEARANCE,
        theme: "custom",
        customPalette: { "--background": "#102030", "--card": "#304050" },
      },
      false
    )
    expect(root.style.getPropertyValue("--appearance-custom-background")).toBe(
      "#102030"
    )
    expect(root.style.getPropertyValue("--appearance-custom-card")).toBe(
      "#304050"
    )
    applyAppearance(root, { ...DEFAULT_APPEARANCE, theme: "tide-dark" }, false)
    expect(root.style.getPropertyValue("--appearance-custom-background")).toBe(
      ""
    )
    expect(root.style.getPropertyValue("--appearance-custom-card")).toBe("")
  })

  it("previews saved custom colors without applying them to the selected theme", () => {
    const root = document.createElement("html")
    applyAppearance(
      root,
      {
        ...DEFAULT_APPEARANCE,
        theme: "tide-dark",
        customPalette: { "--background": "#111111", "--primary": "#ffcc00" },
      },
      false
    )
    expect(
      root.style.getPropertyValue("--appearance-preview-custom-background")
    ).toBe("#111111")
    expect(
      root.style.getPropertyValue("--appearance-preview-custom-primary")
    ).toBe("#ffcc00")
    expect(root.style.getPropertyValue("--background")).toBe("")
    expect(root.style.getPropertyValue("--primary")).toBe("")
    applyAppearance(root, { ...DEFAULT_APPEARANCE, theme: "tide-dark" }, false)
    expect(
      root.style.getPropertyValue("--appearance-preview-custom-background")
    ).toBe("")
    expect(
      root.style.getPropertyValue("--appearance-preview-custom-primary")
    ).toBe("")
  })
})

describe("readablePalette", () => {
  const surfaces = [
    "--background",
    "--card",
    "--secondary",
    "--muted",
    "--accent",
  ] as const

  it("keeps text readable whatever is picked, in any order", () => {
    // Every shade on every subset would be huge; a fixed walk covers light,
    // dark, mid and saturated picks in full and partial palettes.
    let seed = 33
    const next = () => (seed = (seed * 48271) % 2147483647)
    for (let run = 0; run < 3000; run++) {
      const picks: Record<string, string> = {}
      for (const key of CUSTOM_PALETTE_KEYS) {
        if (next() % 3 === 0) continue
        picks[key] = `#${(next() % 0x1000000).toString(16).padStart(6, "0")}`
      }
      const { base, colors } = readablePalette(picks)
      const painted = { ...PALETTE_DEFAULTS[base], ...colors }
      for (const surface of surfaces) {
        const ratio = paletteContrast(painted["--foreground"], painted[surface])
        if (ratio < 3)
          expect.fail(`${surface} ${ratio} for ${JSON.stringify(picks)}`)
      }
      const button = paletteContrast(
        painted["--primary-foreground"],
        painted["--primary"]
      )
      if (button < 3)
        expect.fail(`primary ${button} for ${JSON.stringify(picks)}`)
    }
  })

  it("takes its light or dark side from the picks", () => {
    const base = (palette: Record<string, string> | null) =>
      resolveBase("custom", false, palette)
    expect(base(null)).toBe("light")
    expect(base({ "--background": "#fff4e0" })).toBe("light")
    expect(base({ "--background": "#1d2233" })).toBe("dark")
    expect(base({ "--foreground": "#f2f2f2" })).toBe("dark")
    expect(base({ "--background": "#777777", "--foreground": "#ffffff" })).toBe(
      "dark"
    )
  })

  it("leaves a readable palette exactly as picked", () => {
    const picks = {
      "--background": "#101820",
      "--foreground": "#f2f2f2",
      "--card": "#18222c",
      "--primary": "#f2aa4c",
      "--primary-foreground": "#101820",
    }
    expect(readablePalette(picks)).toEqual({
      base: "dark",
      colors: picks,
      swapped: [],
    })
  })

  it("swaps white text on white, and names what it swapped", () => {
    const { colors, swapped } = readablePalette({
      "--background": "#ffffff",
      "--foreground": "#ffffff",
      "--card": "#000000",
    })
    expect(swapped).toEqual(["--foreground", "--card"])
    expect(colors["--background"]).toBe("#ffffff")
    expect(paletteContrast(colors["--foreground"]!, "#ffffff")).toBeGreaterThan(
      7
    )
    expect(colors["--card"]).toBe("#ffffff")
  })

  it("stores the picks untouched beside what the next page load paints", () => {
    const customPalette = {
      "--background": "#ffffff",
      "--foreground": "#ffffff",
    }
    writeStoredAppearance({
      ...DEFAULT_APPEARANCE,
      theme: "custom",
      customPalette,
    })
    expect(
      JSON.parse(localStorage.getItem("ditto-appearance")!).customPalette
    ).toEqual(customPalette)
    const painted = JSON.parse(
      localStorage.getItem(APPEARANCE_PAINTED_STORAGE_KEY)!
    )
    expect(painted.palette).toBe(JSON.stringify(customPalette))
    expect(painted.base).toBe("light")
    expect(painted.colors["--foreground"]).not.toBe("#ffffff")

    writeStoredAppearance(DEFAULT_APPEARANCE)
    expect(localStorage.getItem(APPEARANCE_PAINTED_STORAGE_KEY)).toBeNull()
  })
  it("measures colour functions without OffscreenCanvas (older Safari)", () => {
    vi.stubGlobal("OffscreenCanvas", undefined)
    let filled = ""
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({
        set fillStyle(color: string) {
          filled = color
        },
        fillRect: () => {},
        getImageData: () => ({
          data:
            filled === "oklch(1 0 0)" ? [255, 255, 255, 255] : [0, 0, 0, 255],
        }),
      } as unknown as CanvasRenderingContext2D)
    try {
      expect(paletteContrast("oklch(1 0 0)", "oklch(0 0 0)")).toBeCloseTo(21)
      expect(paletteContrast("oklch(1 0 0)", "#ffffff")).toBeCloseTo(1)
    } finally {
      getContext.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it("gives a palette saved before this existed its painted copy on load", () => {
    localStorage.setItem(
      "ditto-appearance",
      JSON.stringify({
        ...DEFAULT_APPEARANCE,
        theme: "custom",
        customPalette: { "--foreground": "#f2f2f2" },
      })
    )
    localStorage.removeItem(APPEARANCE_PAINTED_STORAGE_KEY)
    const stored = readStoredAppearance()
    const painted = JSON.parse(
      localStorage.getItem(APPEARANCE_PAINTED_STORAGE_KEY)!
    )
    expect(painted.palette).toBe(JSON.stringify(stored.customPalette))
    expect(painted.base).toBe("dark")
  })

  it("starts a dark palette with no background of its own on dark chrome", () => {
    const appearance = {
      ...DEFAULT_APPEARANCE,
      theme: "custom" as const,
      customPalette: { "--foreground": "#f2f2f2" },
    }
    writeStoredAppearance(appearance)
    const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8")
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(
      ([, body]) => body.includes("ditto-appearance-painted")
    )![1]
    const meta = document.createElement("meta")
    meta.name = "theme-color"
    document.head.append(meta)
    try {
      new Function(script)()
      expect(document.documentElement).toHaveClass("dark")
      expect(meta.content).toBe(appearanceMetaColor(appearance, false))
      expect(meta.content).toBe(THEMES.dark.metaColor)
    } finally {
      meta.remove()
      localStorage.clear()
    }
  })
})
