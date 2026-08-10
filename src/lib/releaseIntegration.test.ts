import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import releaseConfig from "../../release.config.js"

type Plugin = string | [string, Record<string, unknown>]

const root = resolve(import.meta.dirname, "../..")
const deployWorkflow = readFileSync(
  resolve(root, ".github/workflows/firebase-hosting-merge.yml"),
  "utf8"
)
const notesWorkflow = readFileSync(
  resolve(root, ".github/workflows/release-notes.yml"),
  "utf8"
)
const notesPrompt = readFileSync(
  resolve(root, ".github/release-notes/prompt.md"),
  "utf8"
)

function configuredPlugin(name: string): [string, Record<string, unknown>] {
  const plugin = (releaseConfig.plugins as Plugin[]).find(
    (entry) => Array.isArray(entry) && entry[0] === name
  )
  expect(plugin).toBeDefined()
  return plugin as [string, Record<string, unknown>]
}

describe("semantic-release integration", () => {
  it("updates and commits package.json before publishing the GitHub release", () => {
    const plugins = releaseConfig.plugins as Plugin[]
    const pluginNames = plugins.map((plugin) =>
      Array.isArray(plugin) ? plugin[0] : plugin
    )

    expect(pluginNames).toEqual([
      "@semantic-release/commit-analyzer",
      "@semantic-release/release-notes-generator",
      "@semantic-release/npm",
      "@semantic-release/git",
      "@semantic-release/github",
    ])

    const [, npmOptions] = configuredPlugin("@semantic-release/npm")
    expect(npmOptions).toMatchObject({ npmPublish: false })

    const [, gitOptions] = configuredPlugin("@semantic-release/git")
    expect(gitOptions).toMatchObject({ assets: ["package.json"] })
    expect(gitOptions.message).toContain(
      "chore(release): ${nextRelease.version} [skip ci]"
    )
  })

  it("deploys the package version produced by semantic-release", () => {
    const baselineIndex = deployWorkflow.indexOf("Verify release baseline")
    const releaseIndex = deployWorkflow.indexOf("bunx semantic-release")
    const versionIndex = deployWorkflow.indexOf(
      "require('./package.json').version",
      releaseIndex
    )

    expect(baselineIndex).toBeGreaterThan(-1)
    expect(releaseIndex).toBeGreaterThan(baselineIndex)
    expect(versionIndex).toBeGreaterThan(releaseIndex)
    expect(deployWorkflow).toContain(
      "latest_tag=\"$(git tag --list 'v*' --sort=-v:refname | head -n 1)\""
    )
    expect(deployWorkflow).toContain(
      'if [ "$latest_tag" != "v$package_version" ]'
    )
    expect(deployWorkflow).toContain(
      "VITE_APP_VERSION: ${{ needs.release.outputs.version }}"
    )
  })

  it("starts release notes only after release completes on main", () => {
    expect(notesWorkflow).toContain(
      'workflows: ["Deploy to Firebase Hosting on merge"]'
    )
    expect(notesWorkflow).toContain(
      "github.event.workflow_run.conclusion == 'success'"
    )
    expect(notesWorkflow).toContain(
      "github.event.workflow_run.head_branch == 'main'"
    )
    expect(notesWorkflow).toContain("ref: main")
  })

  it("keeps package version ownership out of the release-notes PR", () => {
    expect(notesWorkflow).toContain(
      'NOTES_FILE="src/components/WhatsNew/versions/${VERSION}.json"'
    )
    expect(notesWorkflow).toContain("Release notes already exist for v$VERSION")
    expect(notesWorkflow).not.toContain("bump the version")

    expect(notesPrompt).toContain("semantic-release owns it")
    expect(notesPrompt).toContain(
      "stage ONLY\n   `src/components/WhatsNew/versions/<version>.json`"
    )
    expect(notesPrompt).not.toContain(
      'edit ONLY the `"version"` field in\n   `package.json`'
    )
  })
})
