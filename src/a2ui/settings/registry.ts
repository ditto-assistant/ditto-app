/**
 * The settings a generated card is allowed to change.
 *
 * WHY A REGISTRY
 *
 * A gen_ui card can carry a `settingControl`, and backend#2125 restricts which
 * settings by a fixed `key` enum. That enum previously listed ten keys chosen
 * by hand, several of which did not correspond to anything the app actually
 * stores — and nothing checked. This module is the single source of truth:
 * every key here is a real setting with real options and a real setter, and
 * `registry.test.ts` fails if the wire enum and this list ever disagree.
 *
 * SCOPE — enumerable settings only, deliberately.
 *
 * A `settingControl` is "pick one of these options". That fits appearance,
 * typography, and behaviour toggles. It does NOT fit free text (display name),
 * secrets (API/MCP keys), money (billing), membership (companies, friends), or
 * anything destructive (delete account, revoke a key). Those are excluded by
 * construction: they have no entry here, so a card cannot name them.
 *
 * The model still supplies only DATA — it names a key and a value. Ditto owns
 * the list, the options, and the setter, exactly as it owns component topology.
 */

import type { Appearance, AppearancePatch } from "@/lib/appearance"

export interface SettingOption {
  value: string
  label: string
  description: string
}

export interface SettingDefinition {
  /** Stable id used on the wire. */
  key: string
  label: string
  /** Which Settings tab a user would find this under. */
  group: "appearance" | "typography" | "behaviour"
  options: SettingOption[]
}

/**
 * The live handles a card needs to read and write settings. Supplied by the
 * host (which owns the providers) so this module stays free of Solid context
 * and is testable as plain data.
 */
export interface SettingsHost {
  appearance: () => Appearance
  setAppearance: (patch: AppearancePatch) => void
  enterKeyBehavior: () => string
  setEnterKeyBehavior: (value: "send" | "newline") => void
}

const opt = (
  value: string,
  label: string,
  description = ""
): SettingOption => ({ value, label, description })

/**
 * Every setting a generated card may render or change.
 *
 * Option lists mirror the unions in `lib/appearance.ts`; `registry.test.ts`
 * asserts they stay in step, so adding a theme there fails here until it is
 * offered to users.
 */
export const SETTINGS: SettingDefinition[] = [
  {
    key: "theme",
    label: "Theme",
    group: "appearance",
    options: [
      opt("system", "System", "Follow the device setting."),
      opt("light", "Light"),
      opt("dark", "Dark"),
      opt("sepia", "Sepia", "Warm, paper-like."),
      opt("high-contrast", "High contrast", "Maximum legibility."),
      opt("midnight", "Midnight", "Deeper dark."),
    ],
  },
  {
    key: "density",
    label: "Layout density",
    group: "appearance",
    options: [
      opt("comfortable", "Comfortable", "Default spacing."),
      opt("compact", "Compact", "More on screen."),
    ],
  },
  {
    key: "radius",
    label: "Corner radius",
    group: "appearance",
    options: [
      opt("sharp", "Sharp"),
      opt("default", "Default"),
      opt("rounded", "Rounded"),
    ],
  },
  {
    key: "font_family",
    label: "Interface font",
    group: "typography",
    options: [
      opt("system", "System"),
      opt("serif", "Serif"),
      opt("mono", "Mono"),
    ],
  },
  {
    key: "font_size",
    label: "Font size",
    group: "typography",
    options: [
      opt("small", "Small"),
      opt("medium", "Medium"),
      opt("large", "Large"),
    ],
  },
  {
    key: "text_spacing",
    label: "Text spacing",
    group: "typography",
    options: [
      opt("tight", "Tight"),
      opt("normal", "Normal"),
      opt("relaxed", "Relaxed", "Easier to read."),
    ],
  },
  {
    key: "user_chat_font",
    label: "Your message font",
    group: "typography",
    options: [
      opt("system", "System"),
      opt("serif", "Serif"),
      opt("mono", "Mono"),
    ],
  },
  {
    key: "user_chat_style",
    label: "Your message style",
    group: "typography",
    options: [opt("normal", "Normal"), opt("italic", "Italic")],
  },
  {
    key: "agent_chat_font",
    label: "Ditto's message font",
    group: "typography",
    options: [
      opt("system", "System"),
      opt("serif", "Serif"),
      opt("mono", "Mono"),
    ],
  },
  {
    key: "agent_chat_style",
    label: "Ditto's message style",
    group: "typography",
    options: [opt("normal", "Normal"), opt("italic", "Italic")],
  },
  {
    key: "enter_key_behavior",
    label: "Enter key",
    group: "behaviour",
    options: [
      opt("send", "Send the message"),
      opt("newline", "Insert a new line", "Use ⌘/Ctrl+Enter to send."),
    ],
  },
]

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]))

export function findSetting(key: string): SettingDefinition | undefined {
  return BY_KEY.get(key)
}

/** The current value of a setting, as the option `value` string. */
export function readSetting(host: SettingsHost, key: string): string {
  const a = host.appearance()
  switch (key) {
    case "theme":
      return a.theme
    case "density":
      return a.density
    case "radius":
      return a.radius
    case "font_family":
      return a.fontFamily
    case "font_size":
      return a.fontSize
    case "text_spacing":
      return a.textSpacing
    case "user_chat_font":
      return a.userChat.family
    case "user_chat_style":
      return a.userChat.style
    case "agent_chat_font":
      return a.agentChat.family
    case "agent_chat_style":
      return a.agentChat.style
    case "enter_key_behavior":
      return host.enterKeyBehavior()
    default:
      return ""
  }
}

/**
 * Apply a setting. Returns false when the key is unknown or the value is not
 * one of that setting's options — a card can therefore never write a value the
 * user could not have picked themselves.
 */
export function applySetting(
  host: SettingsHost,
  key: string,
  value: string
): boolean {
  const definition = BY_KEY.get(key)
  if (!definition) return false
  if (!definition.options.some((o) => o.value === value)) return false

  switch (key) {
    case "theme":
      host.setAppearance({ theme: value as Appearance["theme"] })
      return true
    case "density":
      host.setAppearance({ density: value as Appearance["density"] })
      return true
    case "radius":
      host.setAppearance({ radius: value as Appearance["radius"] })
      return true
    case "font_family":
      host.setAppearance({ fontFamily: value as Appearance["fontFamily"] })
      return true
    case "font_size":
      host.setAppearance({ fontSize: value as Appearance["fontSize"] })
      return true
    case "text_spacing":
      host.setAppearance({ textSpacing: value as Appearance["textSpacing"] })
      return true
    case "user_chat_font":
      host.setAppearance({
        userChat: { family: value as Appearance["userChat"]["family"] },
      })
      return true
    case "user_chat_style":
      host.setAppearance({
        userChat: { style: value as Appearance["userChat"]["style"] },
      })
      return true
    case "agent_chat_font":
      host.setAppearance({
        agentChat: { family: value as Appearance["agentChat"]["family"] },
      })
      return true
    case "agent_chat_style":
      host.setAppearance({
        agentChat: { style: value as Appearance["agentChat"]["style"] },
      })
      return true
    case "enter_key_behavior":
      host.setEnterKeyBehavior(value as "send" | "newline")
      return true
    default:
      return false
  }
}

/** Every key, for the wire schema. Sorted so the enum is stable. */
export const SETTING_KEYS = SETTINGS.map((s) => s.key).sort()

/** A single reversible change, captured before it was applied. */
export interface SettingChange {
  key: string
  /** The value before the change — what `undo` restores. */
  from: string
  to: string
}

/** The human label for an option, e.g. "sepia" → "Sepia". */
export function optionLabel(key: string, value: string): string {
  const option = BY_KEY.get(key)?.options.find((o) => o.value === value)
  return option?.label ?? value
}

/**
 * Apply a setting and return what it takes to undo it.
 *
 * Anything a generated card changes must be one action away from reverting:
 * a card that silently rewrites your interface is the fastest way to make
 * generated UI feel unsafe. Returns `null` when nothing changed (unknown key,
 * value not an option, or already set), so callers never offer a no-op undo.
 */
export function applySettingReversibly(
  host: SettingsHost,
  key: string,
  value: string
): SettingChange | null {
  const definition = BY_KEY.get(key)
  if (!definition) return null
  if (!definition.options.some((o) => o.value === value)) return null

  const from = readSetting(host, key)
  if (from === value) return null
  if (!applySetting(host, key, value)) return null
  return { key, from, to: value }
}

/**
 * Revert a change. Goes back through `applySetting`, so restoring is validated
 * exactly like setting — a recorded `from` that is no longer a legal option
 * (the app changed under us) fails closed rather than writing junk.
 */
export function undoSettingChange(
  host: SettingsHost,
  change: SettingChange
): boolean {
  return applySetting(host, change.key, change.from)
}
