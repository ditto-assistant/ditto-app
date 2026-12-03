/**
 * Slash command names for a person's own Discord bot (DITTO-3532).
 *
 * Mirrors the backend's check (pkg/services/discord/register.go) so the field
 * can explain a problem before anything is sent; the backend stays
 * authoritative and answers `discord_command_name_invalid` with the same rule.
 *
 * Discord's naming rule for chat commands: 1-32 characters of letters,
 * numbers, `-`, `_`, the modifier-letter apostrophe U+02BC (itself a letter),
 * and Devanagari or Thai script (whose vowel signs are marks), lowercase where
 * a lowercase form exists, no spaces.
 * https://docs.discord.com/developers/interactions/application-commands#application-command-naming
 */

export const DEFAULT_DISCORD_COMMAND = "ditto"

export const DISCORD_COMMAND_MAX = 32

// `u` flag: \p{...} classes, and {1,32} counts code points like Go counts runes.
const ALLOWED = /^[-_ʼ\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]+$/u
const ALLOWED_CHAR = /^[_ʼ\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]$/u

export type DiscordCommandNameCheck =
  | { ok: true; name: string }
  | { ok: false; reason: "empty" | "too_long" | "spaces" | "characters" }

// Go's unicode.IsSpace, which strings.TrimSpace trims. Unlike String#trim it
// includes U+0085 (NEL) and excludes U+FEFF (BOM).
const GO_SPACE =
  "\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000"
const GO_TRIM = new RegExp(`^[${GO_SPACE}]+|[${GO_SPACE}]+$`, "gu")

// Go's unicode.ToLower is the simple per-character mapping. String#toLowerCase
// uses full and contextual mappings: U+0130 becomes "i" + U+0307 (two code
// points) and a word-final Σ becomes ς. Lowercasing one code point at a time
// avoids the context; U+0130 is the only unconditional full mapping left.
const goToLowerRune = (ch: string): string =>
  ch === "İ" ? "i" : ch.toLowerCase()

/**
 * Trims and lowercases exactly as the backend's NormalizeCommandName does
 * (strings.ToLower(strings.TrimSpace(raw))), so the field accepts and shows
 * the same name the backend will register.
 */
export const normalizeDiscordCommandName = (raw: string): string =>
  Array.from(raw.replace(GO_TRIM, ""), goToLowerRune).join("")

export function checkDiscordCommandName(raw: string): DiscordCommandNameCheck {
  const name = normalizeDiscordCommandName(raw)
  if (name === "") return { ok: false, reason: "empty" }
  if (/\s/u.test(name)) return { ok: false, reason: "spaces" }
  if ([...name].length > DISCORD_COMMAND_MAX)
    return { ok: false, reason: "too_long" }
  if (!ALLOWED.test(name)) return { ok: false, reason: "characters" }
  return { ok: true, name }
}

/**
 * A valid, editable name from a bot's display name ("Northstar Helper" →
 * "northstar-helper"); anything Discord does not allow becomes one hyphen.
 * Falls back to /ditto. Only ever offered, never applied on its own.
 */
export function suggestDiscordCommandName(display: string): string {
  let out = ""
  let count = 0
  let pendingSep = false
  for (const ch of normalizeDiscordCommandName(display)) {
    if (count >= DISCORD_COMMAND_MAX) break
    if (!ALLOWED_CHAR.test(ch)) {
      pendingSep = out.length > 0
      continue
    }
    if (pendingSep) {
      if (count + 2 > DISCORD_COMMAND_MAX) break
      out += "-"
      count++
      pendingSep = false
    }
    out += ch
    count++
  }
  return checkDiscordCommandName(out).ok ? out : DEFAULT_DISCORD_COMMAND
}
