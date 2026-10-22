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

describe("semantic-release integration", () => {
  it("tags releases without committing back to main", () => {
    const plugins = releaseConfig.plugins as Plugin[]
    const pluginNames = plugins.map((plugin) =>
      Array.isArray(plugin) ? plugin[0] : plugin
    )

    // The org ruleset rejects GITHUB_TOKEN pushes to main, so no plugin may
    // write a commit there; the release is the tag + GitHub Release.
    expect(pluginNames).toEqual([
      "@semantic-release/commit-analyzer",
      "@semantic-release/release-notes-generator",
      "@semantic-release/github",
    ])
    expect(releaseConfig.tagFormat).toBe("v${version}")
  })

  it("deploys the newest tag and never lets the release block the deploy", () => {
    const baselineIndex = deployWorkflow.indexOf("Establish release baseline")
    const releaseIndex = deployWorkflow.indexOf("bunx semantic-release")
    const versionIndex = deployWorkflow.indexOf(
      "Resolve version to deploy",
      releaseIndex
    )

    expect(baselineIndex).toBeGreaterThan(-1)
    expect(releaseIndex).toBeGreaterThan(baselineIndex)
    expect(versionIndex).toBeGreaterThan(releaseIndex)
    expect(deployWorkflow.match(/continue-on-error: true/g)).toHaveLength(2)
    expect(deployWorkflow).toContain("Report release failures")
    expect(deployWorkflow).toContain('git push origin "v$package_version"')
    expect(deployWorkflow).not.toMatch(/git push origin (main|HEAD)/)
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

  it("syncs package.json to the tag in the release-notes PR, not by the agent", () => {
    expect(notesWorkflow).toContain("grep -E '^v[0-9]+\\.[0-9]+\\.[0-9]+$'")
    expect(notesWorkflow).toContain(
      'NOTES_FILE="src/components/WhatsNew/versions/${VERSION}.json"'
    )
    expect(notesWorkflow).toContain("Sync package.json to the released version")
    expect(notesWorkflow).not.toContain("bump the version")

    expect(notesPrompt).toContain("the workflow owns the version")
    expect(notesWorkflow).toContain(
      'commit -m "chore(release): v${VERSION} release notes"'
    )
    // The agent edits files only; the credentialed step publishes.
    expect(notesWorkflow).toContain("check-release-notes-diff.ts")
    const agentStep = notesWorkflow.slice(
      notesWorkflow.indexOf("- name: Run release-notes agent"),
      notesWorkflow.indexOf("- name: Check the agent's changes")
    )
    expect(agentStep).not.toContain("GH_TOKEN")
    expect(agentStep).not.toContain("GITHUB_TOKEN")
  })
})
