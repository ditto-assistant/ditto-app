import { describe, expect, test } from "bun:test"
import {
  addedMissingStrings,
  collectMissingStrings,
  parseTranslationCheckResult,
  ratchetMissingStrings,
  type TranslationCheckReport,
} from "./i18n-missing-ratchet"

const report = (
  missing: string[],
  localeMissing: string[] = missing
): TranslationCheckReport => ({
  fresh: missing.length === 0,
  lock: { missing, changed: [], orphaned: [] },
  locales: {
    es: { missing: localeMissing, orphaned: [], fileExists: true },
  },
})

describe("i18n missing-string ratchet", () => {
  test("collects lock and locale gaps", () => {
    expect(
      collectMissingStrings(
        report(["View plans"], ["View plans", "Play video: {{name}}"])
      )
    ).toEqual(["Play video: {{name}}", "View plans"])
  })

  test("allows the current baseline and rejects a newly missing string", () => {
    const baseline = ["Subtitle uploads are disabled for this account."]
    expect(
      addedMissingStrings(
        ["Subtitle uploads are disabled for this account."],
        baseline
      )
    ).toEqual([])
    expect(
      ratchetMissingStrings(
        report([
          "Subtitle uploads are disabled for this account.",
          "Garden ratchet probe",
        ]),
        baseline
      )
    ).toEqual(["Garden ratchet probe"])
  })

  test("reports i18n:check stderr when exit 1 produces no JSON", () => {
    expect(() =>
      parseTranslationCheckResult({
        status: 1,
        stdout: "",
        stderr: "VersionNotesSchema.parse failed",
      })
    ).toThrow(
      "i18n:check exited 1 without a parseable report: VersionNotesSchema.parse failed"
    )
  })
})
