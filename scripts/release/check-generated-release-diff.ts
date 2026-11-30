import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import {
  checkReleaseNotesDiff,
  type WorkingTreeChange,
} from "./check-release-notes-diff"
import {
  isTranslationFile,
  translationProblem,
} from "./generated-translations.mjs"
import type { ReleaseNotesPlan } from "./plan-release-notes"

const git = (...args: string[]) =>
  // Locale catalogs exceed Node/Bun's 1 MiB default maxBuffer.
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
const plan: ReleaseNotesPlan = JSON.parse(
  readFileSync(process.env.RELEASE_NOTES_PLAN!, "utf8")
)
const config = JSON.parse(readFileSync("solid-translate.config.json", "utf8"))
const changes: WorkingTreeChange[] = git(
  "status",
  "--porcelain",
  "--untracked-files=all"
)
  .split("\n")
  .filter(Boolean)
  .map((line) => ({ status: line.slice(0, 2).trim(), path: line.slice(3) }))
const notes = changes.filter(
  (change) => !isTranslationFile(change.path, config)
)
const verdict = checkReleaseNotesDiff(
  notes,
  git("show", "HEAD:package.json"),
  readFileSync("package.json", "utf8"),
  (file) => readFileSync(file, "utf8"),
  plan.version,
  plan.releases.map((release) => release.version)
)
if (verdict.kind === "rejected") throw new Error(verdict.reason)
const translations = changes.filter((change) =>
  isTranslationFile(change.path, config)
)
if (translations.length) {
  const contents = Object.fromEntries(
    [
      "src/locales/.solid-translate.lock",
      ...[config.sourceLocale, ...config.targetLocales].map(
        (locale) => `src/locales/${locale}.json`
      ),
    ].map((file) => [file, JSON.parse(readFileSync(file, "utf8"))])
  )
  const baseContents = Object.fromEntries(
    config.targetLocales.map((locale: string) => {
      const file = `src/locales/${locale}.json`
      let existsInHead = true
      try {
        execFileSync("git", ["cat-file", "-e", `HEAD:${file}`], {
          stdio: "ignore",
        })
      } catch {
        existsInHead = false
      }
      if (!existsInHead) return [file, {}]
      return [file, JSON.parse(git("show", `HEAD:${file}`))]
    })
  )
  const problem = translationProblem(
    translations.map((change) => ({
      filename: change.path,
      status:
        change.status === "??" || change.status === "A"
          ? "added"
          : change.status === "M"
            ? "modified"
            : "invalid",
    })),
    contents,
    config,
    baseContents
  )
  if (problem) throw new Error(problem)
}
// This names the EXISTING tag for the generated PR, not a new release.
// Translation-only refreshes must publish too, even when no notes are missing.
// The publisher's chore(release) commit does not cut another semantic tag.
if (changes.length) console.log(`version=${plan.version}`)
