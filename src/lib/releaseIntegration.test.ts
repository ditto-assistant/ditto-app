import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import releaseConfig from "../../release.config.js"
import { isBuildAPIBasePinned } from "./apiBase"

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
const notesPlanner = readFileSync(
  resolve(root, "scripts/release/plan-release-notes.ts"),
  "utf8"
)
const notesPublisher = readFileSync(
  resolve(root, "scripts/release/apply-release-notes-draft.ts"),
  "utf8"
)
const androidWorkflow = readFileSync(
  resolve(root, ".github/workflows/android-release.yml"),
  "utf8"
)

describe("semantic-release integration", () => {
  it("pins the release tooling to a combination that renders notes", () => {
    const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"))
    // conventional-changelog-conventionalcommits 10.4+ needs
    // conventional-changelog-writer 9, but release-notes-generator 14 still
    // ships writer 8, so a floating range breaks every release at the notes
    // step. The release job installs exactly these versions.
    expect(
      pkg.devDependencies["conventional-changelog-conventionalcommits"]
    ).toBe("10.3.0")
    expect(pkg.devDependencies["semantic-release"]).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it("ships extension-only changes through the app semantic release", () => {
    const chrome = readFileSync(
      resolve(root, ".github/workflows/chrome-web-store-release.yml"),
      "utf8"
    )
    expect(deployWorkflow).toContain('"extensions/ditto-companion/**"')
    const job = deployWorkflow.slice(
      deployWorkflow.indexOf("  chrome_web_store_release:"),
      deployWorkflow.indexOf("  build_and_deploy:")
    )
    expect(job).toContain("needs: release")
    expect(job).toContain("version: ${{ needs.release.outputs.new_version }}")
    expect(chrome).toContain(
      "ref: refs/tags/v${{ steps.release.outputs.version }}"
    )
    expect(chrome).toContain(
      "VITE_APP_VERSION: ${{ steps.release.outputs.version }}"
    )
    expect(chrome).toContain('--version "$VERSION"')
  })

  it("pins every packaged app to the production backend", () => {
    for (const [name, builds] of [
      ["desktop-release", 2],
      ["android-release", 1],
      ["ios-release", 1],
      ["chrome-web-store-release", 1],
    ] as const) {
      const workflow = readFileSync(
        resolve(root, `.github/workflows/${name}.yml`),
        "utf8"
      )
      // One in each step that builds the app's web bundle.
      const pinned = workflow
        .split(/^ {6}- /m)
        .filter((step) => step.includes(" VITE_APP_VERSION: "))
        .map((step) =>
          /^ {10}VITE_DITTO_BACKEND_ALIAS: production$/m.test(step)
        )
      expect({ name, pinned }).toEqual({
        name,
        pinned: Array(builds).fill(true),
      })
    }
    for (const mode of ["production", "capacitor"])
      expect(isBuildAPIBasePinned(mode, "production")).toBe(true)
  })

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

  it("deploys the newest tag and never lets a release failure block the deploy", () => {
    const source = deployWorkflow
    const baselineIndex = source.indexOf("Establish release baseline")
    const releaseIndex = source.indexOf("./node_modules/.bin/semantic-release")
    const versionIndex = source.indexOf(
      "Resolve version to deploy",
      releaseIndex
    )

    expect(baselineIndex).toBeGreaterThan(-1)
    expect(releaseIndex).toBeGreaterThan(baselineIndex)
    expect(versionIndex).toBeGreaterThan(releaseIndex)
    // The release job's own steps; the deploy job has optional ones too.
    const releaseSteps = source.slice(
      0,
      source.indexOf("\n  build_and_deploy:")
    )
    expect(releaseSteps.match(/continue-on-error: true/g)).toHaveLength(2)
    expect(source).toContain("Report release failures")
    expect(source).toContain('git push origin "v$package_version"')
    expect(source).not.toMatch(/git push origin (main|HEAD)/)
    expect(source).toContain(
      "VITE_APP_VERSION: ${{ steps.version.outputs.version }}"
    )
    expect(source).toContain(
      "VITE_GOOGLE_REDIRECT_HOSTS: ${{ vars.GOOGLE_REDIRECT_HOSTS }}"
    )
    expect(source).toContain(
      "AUTH_CONSENT_ENABLED: ${{ vars.AUTH_CONSENT_ENABLED }}"
    )
    // A failed release job falls back to the newest tag, not package.json.
    expect(source).toContain("RELEASED: ${{ needs.release.outputs.version }}")
    // Both version steps resolve through the one script, which falls back to
    // package.json explicitly and refuses an empty version
    // (scripts/release/resolve-version.test.ts).
    expect(
      source.match(/bun scripts\/release\/resolve-version\.ts/g)
    ).toHaveLength(2)
    // The release job holds a contents:write token; it never runs on a
    // persistent self-hosted machine.
    const releaseJob = source.slice(
      source.indexOf("  release:"),
      source.indexOf("  build_and_deploy:")
    )
    expect(releaseJob).toContain("runs-on: ubuntu-24.04")
    expect(releaseJob).not.toMatch(/runs-on: \[?self-hosted/)
  })

  it("warns when required production variables are unset or malformed", () => {
    const start = deployWorkflow.indexOf(
      "- name: Check production workflow variables"
    )
    const end = deployWorkflow.indexOf(
      "- run: bun install --frozen-lockfile",
      start
    )
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const guardStep = deployWorkflow.slice(start, end)
    expect(guardStep).toContain("Missing repository variable")
    expect(guardStep).toContain("Invalid repository variable")
    expect(guardStep).toContain("AUTH_CONSENT_ENABLED")
    expect(guardStep).toContain("GOOGLE_REDIRECT_HOSTS")
  })

  it("pins the production deploy job's third-party actions to commit SHAs", () => {
    // build_and_deploy holds the Firebase deploy secrets; a moved tag must
    // not be able to change the code it runs, the deploy action (which
    // receives the service account) above all.
    const source = deployWorkflow
    const deployJob = source.slice(source.indexOf("  build_and_deploy:"))
    for (const action of [
      "oven-sh/setup-bun",
      "actions/checkout",
      "actions/setup-node",
      "omniaura/firebase-action-hosting-deploy",
    ]) {
      const uses = [
        ...deployJob.matchAll(new RegExp(`uses: ${action}@(\\S+)`, "g")),
      ].map((m) => m[1])
      expect(uses.length, action).toBeGreaterThan(0)
      for (const ref of uses) expect(ref, action).toMatch(/^[0-9a-f]{40}$/)
    }
  })

  it("deploys only main from push or manual dispatch", () => {
    const release = deployWorkflow.slice(
      deployWorkflow.indexOf("  release:"),
      deployWorkflow.indexOf("\n  desktop_release:")
    )
    const deploy = deployWorkflow.slice(
      deployWorkflow.indexOf("  build_and_deploy:")
    )
    expect(release).toContain("if: ${{ github.ref == 'refs/heads/main' }}")
    expect(deploy).toContain(
      "if: ${{ !cancelled() && github.ref == 'refs/heads/main' }}"
    )
    expect(deployWorkflow).toMatch(/^  push:\n    branches:\n      - main$/m)
    expect(deployWorkflow).toMatch(/^  workflow_dispatch:$/m)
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
    // Both jobs compute their own plan. The draft never controls the publish
    // allowlist or package.json; runtime cases live beside these scripts.
    expect(
      notesWorkflow.match(/bun scripts\/release\/plan-release-notes.ts/g)
    ).toHaveLength(2)
    expect(notesWorkflow).toContain(
      "RELEASE_NOTES_PLAN: ${{ runner.temp }}/effective-plan.json"
    )
    expect(notesPublisher).toContain("setPackageVersion(before, plan.version)")
    expect(notesPublisher).not.toContain('join(draft, "package.json")')
    expect(notesPrompt).toContain("Only create notes paths named in the plan")
    expect(notesWorkflow).toContain(
      'commit -m "chore(release): v${VERSION} release notes and translations"'
    )
    // The agent edits files only; the credentialed step publishes.
    expect(notesWorkflow).toContain("check-release-notes-diff.ts")
    const agentStep = notesWorkflow.slice(
      notesWorkflow.indexOf("- name: Run release-notes agent"),
      notesWorkflow.indexOf("- name: Upload the draft")
    )
    expect(agentStep).not.toContain("GH_TOKEN")
    expect(agentStep).not.toContain("GITHUB_TOKEN")
    // The draft gate may use the read-only GitHub token; the agent step has
    // none, and only the publish job may mint the write-capable App token.
    const draftJob = notesWorkflow.slice(
      notesWorkflow.indexOf("  draft:"),
      notesWorkflow.indexOf("  publish:")
    )
    expect(draftJob).not.toMatch(
      /create-github-app-token|contents:\s*write|pull-requests:\s*write/
    )
    expect(draftJob).toContain("contents: read")
  })

  it("captures the input plan immutably before the agent can edit it", () => {
    const preserve = notesWorkflow.indexOf(
      "- name: Preserve the draft-time release plan"
    )
    const agent = notesWorkflow.indexOf("- name: Run release-notes agent")
    expect(preserve).toBeGreaterThan(-1)
    expect(preserve).toBeLessThan(agent)
    const preservationStep = notesWorkflow.slice(
      preserve,
      notesWorkflow.indexOf("- name: Install dependencies", preserve)
    )
    expect(preservationStep).toContain(
      "name: release-notes-plan-${{ github.run_attempt }}"
    )
    expect(preservationStep).toContain(
      "path: ${{ runner.temp }}/release-notes-input/plan.json"
    )
    expect(preservationStep).not.toContain("overwrite:")
    const publishJob = notesWorkflow.slice(notesWorkflow.indexOf("  publish:"))
    expect(publishJob).toContain(
      "name: ${{ needs.draft.outputs.plan_artifact }}"
    )
    expect(publishJob).toContain(
      "name: ${{ needs.draft.outputs.draft_artifact }}"
    )
    expect(notesWorkflow).toContain(
      "plan_artifact: release-notes-plan-${{ github.run_attempt }}"
    )
    expect(publishJob).toContain('"${RUNNER_TEMP}/draft-plan/plan.json"')
    const draftUpload = notesWorkflow.slice(
      notesWorkflow.indexOf("- name: Upload the draft"),
      notesWorkflow.indexOf("- name: Cleanup")
    )
    expect(draftUpload).toContain(
      "path: src/components/WhatsNew/versions/*.json"
    )
    expect(draftUpload).toContain(
      "name: release-notes-draft-${{ github.run_attempt }}"
    )
    expect(notesWorkflow).toContain(
      "draft_artifact: release-notes-draft-${{ github.run_attempt }}"
    )
    expect(notesPublisher).toContain("join(draft, `${release.version}.json`)")
  })

  it("ships Android's newest release a few times a day, not every release", () => {
    // Play refuses uploads past a daily limit, which a release per merge
    // exceeds. The newest release tag decides, not the web deploy's result.
    const triggers = androidWorkflow.slice(
      androidWorkflow.indexOf("\non:"),
      androidWorkflow.indexOf("\npermissions:")
    )
    expect(triggers).toContain('- cron: "17 */6 * * *"')
    expect(triggers).toContain("workflow_dispatch:")
    expect(triggers).not.toMatch(/^ {2}(push|workflow_run):/m)
    expect(androidWorkflow).toContain("git tag --merged HEAD --list 'v*'")
  })

  it("restores the Bun cache before installing in the Android build", () => {
    const buildJob = androidWorkflow.slice(androidWorkflow.indexOf("  build:"))
    const cacheIndex = buildJob.indexOf("- name: Cache Bun packages")
    const cacheStep = buildJob.slice(
      cacheIndex,
      buildJob.indexOf("- name:", cacheIndex + 1)
    )
    expect(cacheIndex).toBeGreaterThan(-1)
    expect(cacheIndex).toBeLessThan(
      buildJob.indexOf("- name: Install dependencies")
    )
    // This job decodes the signing keystore: pin the action to a commit.
    expect(cacheStep).toMatch(/uses: actions\/cache@[0-9a-f]{40} /)
    expect(cacheStep).toContain("path: .bun-cache")
    expect(cacheStep).toContain("hashFiles('bun.lock')")
    expect(buildJob).toContain('--cache-dir "$PWD/.bun-cache"')
  })

  it("gives the release-notes agent no way to run commands", () => {
    // The agent can edit the checkout, so any command it may run (a package
    // script, bunx, even git with an edited .git/config) could run its own
    // code with the Router key in the environment.
    const draftJob = notesWorkflow.slice(
      notesWorkflow.indexOf("  draft:"),
      notesWorkflow.indexOf("  publish:")
    )
    expect(draftJob).toContain('bash: "deny"')
    expect(draftJob).toContain('shell: "deny"')
    expect(draftJob).toContain("formatter: false")
    expect(draftJob).toContain("lsp: false")
    expect(draftJob).not.toMatch(/runs-on: \[?self-hosted/)
    // Commit bodies are indented, so a body line shaped like a commit header
    // cannot start a fake record in the agent's input.
    expect(notesPlanner).toContain("--format=%n=== %h %s%n%n%w(0,4,4)%b")
    // The agent no longer scaffolds or formats; publish formats instead.
    expect(notesPrompt).not.toMatch(/generate:whats-new|bunx|git show/)
    const publishJob = notesWorkflow.slice(notesWorkflow.indexOf("  publish:"))
    expect(publishJob).toContain('bunx oxfmt "${notes[@]}"')
  })

  it("runs the release-notes agent on the Ditto Router with usable inputs", () => {
    const draftJob = notesWorkflow.slice(
      notesWorkflow.indexOf("  draft:"),
      notesWorkflow.indexOf("  publish:")
    )
    // OpenAI-compatible Router endpoint, keyed by its own secret.
    expect(draftJob).toContain('baseURL: "https://router.heyditto.ai/v1"')
    expect(draftJob).toContain('apiKey: "{env:DITTO_ROUTER_API_KEY}"')
    expect(draftJob).toContain("secrets.DITTO_ROUTER_RELEASE_NOTES_KEY")
    expect(notesWorkflow).not.toContain("OPENCODE_ZEN_API_KEY")
    // With no shell the agent cannot expand env vars, so the task carries the
    // real values, and the prompt never asks it to read one.
    expect(draftJob).not.toContain("\\$PLAN_FILE")
    expect(draftJob).toContain("then read ${PLAN_FILE}")
    expect(notesPrompt).not.toMatch(/\$(COMMITS_FILE|BASE_SHA|RELEASE_VERSION)/)
    // opencode grants outside-checkout reads per directory, not per file.
    expect(draftJob).toContain(
      '--arg input "${RUNNER_TEMP}/release-notes-input/*"'
    )
    expect(draftJob).toContain(
      "PLAN_FILE: ${{ runner.temp }}/release-notes-input/plan.json"
    )
    // opencode run blocks on an open stdin.
    expect(draftJob).toMatch(/opencode_bin.*< \/dev\/null/i)
  })
})
