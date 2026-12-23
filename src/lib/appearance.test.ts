import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
  appearanceMetaColor,
  applyAppearance,
  DEFAULT_APPEARANCE,
  manifestHrefFor,
  normalizeAppearance,
  normalizePaletteColor,
  paletteHexValue,
  type Theme,
  THEMES,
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
        customPalette: { "--background": "not-a-color", "--card": "#304050" },
      },
      false
    )
    expect(root.style.getPropertyValue("--background")).toBe("")
    expect(root.style.getPropertyValue("--appearance-custom-background")).toBe(
      ""
    )
    expect(root.style.getPropertyValue("--card")).toBe("#304050")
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
