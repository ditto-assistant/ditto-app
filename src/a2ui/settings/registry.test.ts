import { describe, expect, it, vi } from "vitest"
import { GenUISettingControlSchema } from "@/components/chat-message/genUIProtocol"
import { DEFAULT_APPEARANCE } from "@/lib/appearance"
import {
  applySetting,
  applySettingReversibly,
  findSetting,
  optionLabel,
  readSetting,
  SETTING_KEYS,
  SETTINGS,
  type SettingsHost,
  undoSettingChange,
} from "./registry"

function makeHost(overrides: Partial<SettingsHost> = {}) {
  const setAppearance = vi.fn()
  const setEnterKeyBehavior = vi.fn()
  const host: SettingsHost = {
    appearance: () => DEFAULT_APPEARANCE,
    setAppearance,
    enterKeyBehavior: () => "send",
    setEnterKeyBehavior,
    ...overrides,
  }
  return { host, setAppearance, setEnterKeyBehavior }
}

/** The `key` enum the wire schema accepts. */
const wireKeys = (
  GenUISettingControlSchema.shape.key as unknown as { options: string[] }
).options

/**
 * Wire keys this registry deliberately does not model: their options come
 * from a live query (the model catalog, the voice list), not a fixed list,
 * so `GenUISettingControl` reads them straight off the card instead of the
 * registry (see registry.ts's SCOPE comment).
 */
const DYNAMIC_CATALOG_KEYS = [
  "main_model",
  "read_aloud_voice",
  "reasoning_effort",
]

describe("settings registry", () => {
  it("covers every wire key except the dynamic-catalog ones", () => {
    // The enum used to be hand-written and had drifted from anything the app
    // actually stored. Neither side may change alone: a new wire key must
    // either gain an entry here or be added to DYNAMIC_CATALOG_KEYS.
    expect([...wireKeys].sort()).toEqual(
      [...SETTING_KEYS, ...DYNAMIC_CATALOG_KEYS].sort()
    )
  })

  it("gives every setting options and a unique key", () => {
    const keys = SETTINGS.map((s) => s.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const setting of SETTINGS) {
      expect(setting.label, `${setting.key} label`).toBeTruthy()
      expect(
        setting.options.length,
        `${setting.key} needs >= 2 options`
      ).toBeGreaterThan(1)
      const values = setting.options.map((o) => o.value)
      expect(new Set(values).size, `${setting.key} duplicate values`).toBe(
        values.length
      )
      for (const option of setting.options) {
        expect(option.label, `${setting.key}.${option.value}`).toBeTruthy()
      }
    }
  })

  it("stays within the catalog's twelve-option cap", () => {
    // GenUISettingControlSchema caps options at 12; a longer list would be
    // rejected at the boundary instead of rendering.
    for (const setting of SETTINGS) {
      expect(setting.options.length, setting.key).toBeLessThanOrEqual(12)
    }
  })

  it("reads a real current value for every setting", () => {
    const { host } = makeHost()
    for (const setting of SETTINGS) {
      const current = readSetting(host, setting.key)
      expect(current, `${setting.key} has no current value`).toBeTruthy()
      // The current value must be one the user could pick, or the control
      // would render with nothing selected.
      expect(
        setting.options.some((o) => o.value === current),
        `${setting.key} current "${current}" is not an option`
      ).toBe(true)
    }
  })

  it("applies every setting through a real setter", () => {
    for (const setting of SETTINGS) {
      const { host, setAppearance, setEnterKeyBehavior } = makeHost()
      // Pick an option other than the current one where possible.
      const current = readSetting(host, setting.key)
      const target =
        setting.options.find((o) => o.value !== current) ?? setting.options[0]
      expect(applySetting(host, setting.key, target.value), setting.key).toBe(
        true
      )
      const called =
        setAppearance.mock.calls.length + setEnterKeyBehavior.mock.calls.length
      expect(called, `${setting.key} applied nothing`).toBe(1)
    }
  })

  it("refuses a value the user could not have picked", () => {
    const { host, setAppearance } = makeHost()
    // A hallucinated value must not reach the appearance store.
    expect(applySetting(host, "theme", "neon")).toBe(false)
    expect(applySetting(host, "theme", "")).toBe(false)
    expect(applySetting(host, "theme", "__proto__")).toBe(false)
    expect(setAppearance).not.toHaveBeenCalled()
  })

  it("refuses a setting that is not in the registry", () => {
    const { host, setAppearance, setEnterKeyBehavior } = makeHost()
    // Free text, secrets, billing and membership are excluded by construction:
    // there is no entry, so a card cannot name them.
    for (const key of [
      "display_name",
      "api_key",
      "billing_plan",
      "delete_account",
      "mcp_server_url",
    ]) {
      expect(applySetting(host, key, "anything"), key).toBe(false)
    }
    expect(setAppearance).not.toHaveBeenCalled()
    expect(setEnterKeyBehavior).not.toHaveBeenCalled()
  })

  it("looks settings up by key", () => {
    expect(findSetting("theme")?.label).toBe("Theme")
    expect(findSetting("nope")).toBeUndefined()
  })
})

describe("registry matches the appearance model", () => {
  // If someone adds a theme to `lib/appearance.ts` these fail until it is
  // offered here too, so the two cannot silently diverge.
  it("offers every selectable theme except `custom`", () => {
    const themes = findSetting("theme")!.options.map((o) => o.value)
    // `custom` is driven by a palette editor, not a one-of-N pick.
    expect(themes).toEqual([
      "system",
      "light",
      "dark",
      "sepia",
      "high-contrast",
      "midnight",
    ])
  })

  it("offers the full font, size, spacing, density and radius axes", () => {
    expect(findSetting("interface_font")!.options.map((o) => o.value)).toEqual([
      "system",
      "serif",
      "mono",
    ])
    expect(findSetting("font_size")!.options.map((o) => o.value)).toEqual([
      "small",
      "medium",
      "large",
    ])
    expect(findSetting("text_spacing")!.options.map((o) => o.value)).toEqual([
      "tight",
      "normal",
      "relaxed",
    ])
    expect(findSetting("layout_density")!.options.map((o) => o.value)).toEqual([
      "comfortable",
      "compact",
    ])
    expect(findSetting("corner_radius")!.options.map((o) => o.value)).toEqual([
      "sharp",
      "default",
      "rounded",
    ])
  })
})

describe("every change is reversible", () => {
  it("reports what it takes to undo, and undoing restores the old value", () => {
    let theme = "dark"
    const host: SettingsHost = {
      appearance: () => ({ ...DEFAULT_APPEARANCE, theme }) as never,
      setAppearance: (patch) => {
        if (patch.theme) theme = patch.theme
      },
      enterKeyBehavior: () => "send",
      setEnterKeyBehavior: () => {},
    }

    const change = applySettingReversibly(host, "theme", "sepia")
    expect(change).toEqual({ key: "theme", from: "dark", to: "sepia" })
    expect(theme).toBe("sepia")

    expect(undoSettingChange(host, change!)).toBe(true)
    expect(theme, "undo must restore the exact previous value").toBe("dark")
  })

  it("offers no undo when nothing actually changed", () => {
    const { host } = makeHost()
    const current = readSetting(host, "theme")
    // Re-selecting the current value is a no-op, not a change to take back.
    expect(applySettingReversibly(host, "theme", current)).toBeNull()
  })

  it("offers no undo for a rejected value", () => {
    const { host, setAppearance } = makeHost()
    expect(applySettingReversibly(host, "theme", "neon")).toBeNull()
    expect(applySettingReversibly(host, "not_a_setting", "x")).toBeNull()
    expect(setAppearance).not.toHaveBeenCalled()
  })

  it("validates on the way back too", () => {
    const { host } = makeHost()
    // A recorded `from` that is no longer legal must fail closed rather than
    // writing junk back into the store.
    expect(
      undoSettingChange(host, { key: "theme", from: "gone", to: "light" })
    ).toBe(false)
  })

  it("names options in human terms for the undo message", () => {
    expect(optionLabel("theme", "high-contrast")).toBe("High contrast")
    expect(optionLabel("font_size", "large")).toBe("Large")
    // Unknown values degrade to the raw value rather than throwing.
    expect(optionLabel("theme", "mystery")).toBe("mystery")
  })

  it("is reversible for every setting in the registry", () => {
    for (const setting of SETTINGS) {
      const { host } = makeHost()
      const from = readSetting(host, setting.key)
      const to = setting.options.find((o) => o.value !== from)
      if (!to) continue
      // The registry is the contract; no setting may be a one-way door.
      const change = applySettingReversibly(host, setting.key, to.value)
      expect(change, `${setting.key} is not reversible`).toEqual({
        key: setting.key,
        from,
        to: to.value,
      })
    }
  })
})
