import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

// ditto-app#2961: the left sidebar's text read too small and too faint on
// its grey material. The sidebar keeps a 12px floor for every text style and
// AA (4.5:1) for its muted and primary text on the materials it sits on:
// the sidebar's raised grey and the selection fill of the current/hovered row.

const read = (path: string) => readFileSync(resolve(path), "utf8")
const botSidebar = read("src/components/shell/BotSidebar.css")
const studioShell = read("src/components/shell/StudioShell.css")
const tokens = read("src/components/shell/tokens.css")
const brandThemes = read("src/styles/brand-kit-themes.css")

const FLOOR_PX = 12

const ruleBody = (css: string, selector: string): string => {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`missing rule: ${selector}`)
  const end = css.indexOf("}", start)
  return css.slice(start, end)
}
const fontSizePx = (body: string): number => {
  const value = body.match(/font-size:\s*([\d.]+)px/)?.[1]
  if (!value) throw new Error(`no px font-size in: ${body}`)
  return Number(value)
}

it.each([
  [".bot-primary__name", 20],
  [".bot-row__name", 20],
  [".bot-row__subtitle", 16],
] as const)(
  "scales %s with larger fonts while preserving desktop spacing",
  (selector, height) => {
    const body = ruleBody(botSidebar, `\n${selector}`)
    const ratio = body.match(/line-height:\s*([\d.]+);/)?.[1]
    expect(ratio).toBeDefined()
    expect(Number(ratio) * fontSizePx(body)).toBeCloseTo(height)
    expect(body).toContain("text-overflow: ellipsis")
  }
)

it("gives namesake phone pins a separate wrapping suffix", () => {
  const mobileHome = read("src/components/shell/MobileHome.css")
  const base = ruleBody(mobileHome, ".home-pin__name-base")
  expect(base).toContain("overflow: hidden")
  expect(base).toContain("text-overflow: ellipsis")
  const suffix = ruleBody(mobileHome, ".home-pin__name-suffix")
  expect(suffix).toContain("display: block")
  expect(suffix).toContain("white-space: normal")
  expect(suffix).toContain("overflow-wrap: anywhere")
})

it("reserves space for the Main suffix when agent names match", () => {
  const name = ruleBody(
    botSidebar,
    ".bot-primary__name:has(> .bot-row__name-suffix)"
  )
  expect(name).toContain("display: flex")
  expect(ruleBody(botSidebar, ".bot-row__name-base")).toContain(
    "text-overflow: ellipsis"
  )
  expect(ruleBody(botSidebar, ".bot-row__name-suffix")).toContain("flex: none")
})

it("truncates long custom Main names inside the sidebar card", () => {
  const name = ruleBody(botSidebar, "\n.bot-primary__name")
  expect(name).toContain("overflow: hidden")
  expect(name).toContain("text-overflow: ellipsis")
  expect(name).toContain("white-space: nowrap")
})

it("keeps Delete visible beside long section names and the rename field", () => {
  for (const selector of [
    ".bot-heading__label",
    ".bot-heading__label > input",
  ]) {
    expect(ruleBody(botSidebar, selector)).toContain("min-width: 0")
  }
  const name = ruleBody(botSidebar, ".bot-heading__label > button")
  expect(name).toContain("overflow-wrap: anywhere")
  expect(name).toContain("white-space: normal")
  expect(ruleBody(botSidebar, ".bot-section-remove")).toContain(
    "flex-shrink: 0"
  )
})

describe("sidebar text size floor", () => {
  it("sets no BotSidebar text below 12px", () => {
    const sizes = [...botSidebar.matchAll(/font-size:\s*([\d.]+)px/g)].map(
      (match) => Number(match[1])
    )
    expect(sizes.length).toBeGreaterThan(10)
    expect(sizes.filter((size) => size < FLOOR_PX)).toEqual([])
  })

  it.each([".bot-row__count", ".bot-row__needs-you", ".bot-row__toggle"])(
    "%s is at least 12px",
    (selector) => {
      expect(fontSizePx(ruleBody(botSidebar, selector))).toBeGreaterThanOrEqual(
        FLOOR_PX
      )
    }
  )

  it.each([
    ".studio-section-empty",
    ".studio-group-label",
    ".studio-sidebar .sidebar-section-header small",
    ".studio-sidebar .temporary-left",
    ".studio-sidebar .temporary-clear",
  ])("sidebar panel text %s is at least 12px", (selector) => {
    expect(fontSizePx(ruleBody(studioShell, selector))).toBeGreaterThanOrEqual(
      FLOOR_PX
    )
  })
})

it("keeps a pinned agent name visible beside a long translated approval label", () => {
  const mobileHome = read("src/components/shell/MobileHome.css")
  const caption = ruleBody(
    mobileHome,
    ".home-pin__caption:has(.bot-row__needs-you)"
  )
  expect(caption).toContain("flex-wrap: wrap")
  const badge = ruleBody(mobileHome, ".home-pin__caption .bot-row__needs-you")
  expect(badge).toContain("max-width: 100%")
  expect(badge).toContain("white-space: normal")
  expect(badge).toContain("overflow-wrap: anywhere")
  expect(badge).toContain("height: auto")
})

it("keeps long queries inside the mobile search action", () => {
  const mobileHome = read("src/components/shell/MobileHome.css")
  const label = ruleBody(mobileHome, ".mobile-home-search__everything > span")
  expect(label).toContain("min-width: 0")
  expect(label).toContain("overflow-wrap: anywhere")
  expect(label).toContain("overflow: hidden")
  expect(label).toContain("display: -webkit-box")
  expect(label).toContain("-webkit-box-orient: vertical")
  expect(label).toContain("-webkit-line-clamp: 3")
})

// WCAG 2.x relative luminance from oklch() or #rrggbb.
const linearRgb = (value: string): number[] => {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i)?.[1]
  if (hex) {
    return [0, 2, 4].map((offset) => {
      const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4
    })
  }
  const parts = value.trim().match(/^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/)
  if (!parts) throw new Error(`unsupported colour: ${value}`)
  const lightness = Number(parts[1]) / 100
  const chroma = Number(parts[2])
  const hue = (Number(parts[3]) * Math.PI) / 180
  const a = chroma * Math.cos(hue)
  const b = chroma * Math.sin(hue)
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((channel) => Math.min(1, Math.max(0, channel)))
}
const luminance = (value: string) => {
  const [r, g, b] = linearRgb(value)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

type Palette = { name: string; roles: Record<string, string> }
const declarations = (block: string, prefix: string) =>
  Object.fromEntries(
    [...block.matchAll(new RegExp(`--${prefix}([\\w-]+):\\s*([^;]+);`, "g"))]
      .filter(([, , value]) => /^(oklch\(|#)/.test(value.trim()))
      .map(([, name, value]) => [name, value.trim()])
  )

const brandPalettes: Palette[] = [
  ...brandThemes.matchAll(
    /^\[data-ditto-theme="(\w+)"\]\[data-ditto-mode="(\w+)"\] \{([^}]*)\}/gm
  ),
].map(([, theme, mode, block]) => {
  const roles = declarations(block, "ditto-")
  return {
    name: `${theme}-${mode}`,
    roles: {
      ink: roles.ink,
      muted: roles.muted,
      raised: roles.raised,
      selection: roles.selection,
    },
  }
})

const tokenBlock = (selector: string) => {
  const start = tokens.indexOf(selector)
  if (start === -1) throw new Error(`missing theme block: ${selector}`)
  return tokens.slice(start, tokens.indexOf("\n}", start))
}
const legacy = (name: string, selector: string): Palette => {
  const dark = declarations(
    tokenBlock(":where(.product-shell, .portal-scope) {"),
    "app-"
  )
  const own = declarations(tokenBlock(selector), "app-")
  const role = (key: string) => own[key] ?? dark[key]
  return {
    name,
    roles: {
      ink: role("ink"),
      muted: role("muted"),
      raised: role("raised"),
      selection: role("selection"),
    },
  }
}
const palettes: Palette[] = [
  ...brandPalettes,
  legacy("legacy-dark", ":where(.product-shell, .portal-scope) {"),
  legacy("legacy-light", "html:not(.dark) :where("),
  legacy("sepia", 'html[data-theme="sepia"] :where('),
]

describe("sidebar text contrast (WCAG AA)", () => {
  it("covers all five brand palettes in both modes plus the legacy themes", () => {
    expect(brandPalettes.map((palette) => palette.name).sort()).toEqual(
      [
        "carbon-dark",
        "carbon-light",
        "parchment-dark",
        "parchment-light",
        "signal-dark",
        "signal-light",
        "tide-dark",
        "tide-light",
        "vermilion-dark",
        "vermilion-light",
      ].sort()
    )
    for (const palette of palettes)
      for (const role of ["ink", "muted", "raised", "selection"])
        expect(palette.roles[role], `${palette.name} ${role}`).toBeTruthy()
  })

  it.each(palettes.map((palette) => [palette.name, palette] as const))(
    "%s keeps sidebar text at 4.5:1 or better",
    (_name, { roles }) => {
      for (const surface of [roles.raised, roles.selection]) {
        expect(contrast(roles.muted, surface)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(roles.ink, surface)).toBeGreaterThanOrEqual(4.5)
      }
    }
  )

  it("measures a known failing pair as failing", () => {
    // Guards the maths: mid grey on the dark sidebar material fails AA.
    expect(contrast("oklch(50% 0 0)", "oklch(27% 0.009 270)")).toBeLessThan(4.5)
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 1)
  })
})
