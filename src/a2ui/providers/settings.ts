/**
 * Settings, as a card.
 *
 * This lived in the simulator's reply function, which meant it only existed
 * when `VITE_SIMULATOR` was set — so against the real backend "set it to light
 * mode" did nothing but burn tokens on a prose answer. It is a provider now,
 * so it works everywhere.
 *
 * The card invents nothing: key, label and options come from the settings
 * registry, and the CURRENT value is read live by `GenUISettingControl`
 * (`props.control.current`, seeded from `preferences`/`appearance` at render)
 * rather than baked in here.
 */

import type { GenUICardValue } from "@/components/chat-message/genUIProtocol"
import { findSetting, SETTINGS } from "@/a2ui/settings/registry"

/** Verbs that mean "change this", as opposed to asking about it. */
const INTENT = /\b(change|set|switch|make|turn|adjust|use|enable|disable)\b/i

/**
 * Direct value requests, so "set it to light mode" lands on Theme without the
 * user naming the setting. Each maps a phrase to the setting it belongs to.
 */
const VALUE_HINTS: { phrase: RegExp; key: string }[] = [
  { phrase: /\blight (mode|theme)\b/i, key: "theme" },
  { phrase: /\bdark (mode|theme)\b/i, key: "theme" },
  { phrase: /\bsepia\b/i, key: "theme" },
  { phrase: /\bhigh[- ]contrast\b/i, key: "theme" },
  { phrase: /\bmidnight\b/i, key: "theme" },
  { phrase: /\b(bigger|larger|smaller) text\b/i, key: "font_size" },
  { phrase: /\bfont size\b/i, key: "font_size" },
  { phrase: /\b(serif|monospace|mono) font\b/i, key: "interface_font" },
  { phrase: /\bcompact\b/i, key: "layout_density" },
  { phrase: /\bspacing\b/i, key: "text_spacing" },
  { phrase: /\bcorner(s)?\b/i, key: "corner_radius" },
  { phrase: /\benter key\b/i, key: "enter_key_behavior" },
]

/** The setting a message is about, or null. */
export function matchSetting(prompt: string): string | null {
  if (!INTENT.test(prompt)) return null

  // A named setting wins over a value hint: "change the font size" is
  // unambiguous, and matching on value words alone would misfire on prose.
  const named = SETTINGS.find(
    (s) =>
      prompt.toLowerCase().includes(s.key.replace(/_/g, " ")) ||
      prompt.toLowerCase().includes(s.label.toLowerCase())
  )
  if (named) return named.key

  const hinted = VALUE_HINTS.find((h) => h.phrase.test(prompt))
  return hinted?.key ?? null
}

/** Build the card for a setting, or null when the key is not a real setting. */
export function settingsCard(key: string): GenUICardValue | null {
  const setting = findSetting(key)
  if (!setting) return null

  return {
    kind: "gen_ui",
    inputs: [],
    version: "1",
    uiId: `setting-${setting.key}`,
    presentation: "choice",
    placement: "inline",
    state: "attention",
    eyebrow: "Settings",
    title: setting.label,
    summary: "Pick one — it applies immediately.",
    sections: [{ type: "text", title: "", body: "", items: [] }],
    actions: [],
    settingControl: {
      key: setting.key,
      label: setting.label,
      // Overwritten with the live value before first paint; see
      // GenUIA2UICard. Never shown to the user as-is.
      current: "",
      options: setting.options,
    },
  } as GenUICardValue
}
