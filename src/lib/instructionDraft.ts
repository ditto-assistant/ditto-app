import type { InstructionSettings } from "@/api/instructionExtensions"

/**
 * Whether two instruction settings say the same thing, so an edited form that
 * is back where it started has nothing to save (DITTO-4380). Ignores what an
 * undone edit leaves behind without a meaning of its own: a new `updatedAt`,
 * a style entry moved to the end of the list, no evidence as `[]` or `null`,
 * and a cleared optional field as `""` or missing.
 */
export function sameInstructionSettings(
  a: InstructionSettings,
  b: InstructionSettings
): boolean {
  return comparable(a) === comparable(b)
}

function comparable(settings: InstructionSettings): string {
  return JSON.stringify([
    settings.enabled,
    settings.syncEnabled,
    settings.cadence,
    settings.extensions
      .map((extension) => [
        extension.key,
        extension.title,
        extension.text,
        extension.enabled,
        extension.origin,
        extension.syncQuery ?? "",
        extension.syncKind ?? "",
        extension.syncStatus ?? "",
        extension.context ?? [],
        extension.evidence ?? [],
      ])
      .sort(([x], [y]) => (String(x) < String(y) ? -1 : 1)),
  ])
}
