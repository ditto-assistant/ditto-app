import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  applyReleaseNotesDraft,
  reconcileReleasePlans,
} from "./apply-release-notes-draft"
import { checkReleaseNotesDiff } from "./check-release-notes-diff"
import { NOTES_DIR, type ReleaseNotesPlan } from "./plan-release-notes"

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true })
})
const notes = JSON.stringify({
  sections: [
    {
      title: "Chat",
      features: [
        {
          type: "fixed",
          title: "Reliable chat",
          description: "Your draft is preserved.",
        },
      ],
    },
  ],
})
const pkg = (version: string) =>
  `{\n  "version": "${version}",\n  "private": true\n}\n`

function fixture(mainVersion = "1.0.0", draftVersion = "1.2.0") {
  const cwd = mkdtempSync(join(tmpdir(), "release-notes-apply-"))
  directories.push(cwd)
  const draft = join(cwd, "draft")
  const write = (root: string, file: string, content: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  write(cwd, "package.json", pkg(mainVersion))
  mkdirSync(join(cwd, NOTES_DIR), { recursive: true })
  write(
    draft,
    "package.json",
    pkg(draftVersion).replace('"private": true', '"private": false')
  )
  const plan: ReleaseNotesPlan = {
    version: "1.2.0",
    releases: ["1.1.0", "1.2.0"].map((version) => ({
      version,
      sha: "a".repeat(40),
      base: null,
      notes: `${NOTES_DIR}/${version}.json`,
      commits: `${version}.txt`,
    })),
  }
  return { cwd, draft, write, plan }
}

describe("trusted release notes publication", () => {
  it("applies a multi-release backfill and only the trusted package version line", () => {
    const { cwd, draft, write, plan } = fixture()
    for (const release of plan.releases)
      write(draft, `${release.version}.json`, notes)
    write(draft, "9.0.0.json", notes)
    write(draft, ".github/workflows/evil.yml", "untrusted")
    const applied = applyReleaseNotesDraft(plan, plan, draft, cwd)
    expect(applied).toHaveLength(2)
    expect(readFileSync(join(cwd, "package.json"), "utf8")).toBe(pkg("1.2.0"))
    expect(existsSync(join(cwd, `${NOTES_DIR}/9.0.0.json`))).toBe(false)
    expect(existsSync(join(cwd, ".github/workflows/evil.yml"))).toBe(false)
    expect(
      checkReleaseNotesDiff(
        [
          { path: "package.json", status: "M" },
          ...applied.map((path) => ({ path, status: "??" })),
        ],
        pkg("1.0.0"),
        pkg("1.2.0"),
        (file) => readFileSync(join(cwd, file), "utf8"),
        plan.version,
        plan.releases.map((release) => release.version)
      )
    ).toEqual({ kind: "ok", version: "1.2.0" })
  })

  it("preserves existing notes and a package version ahead of the tag", () => {
    const { cwd, draft, write, plan } = fixture("2.0.0")
    write(cwd, plan.releases[0].notes, "reviewed notes")
    for (const release of plan.releases)
      write(draft, `${release.version}.json`, notes)
    expect(applyReleaseNotesDraft(plan, plan, draft, cwd)).toEqual([
      plan.releases[1].notes,
    ])
    expect(readFileSync(join(cwd, plan.releases[0].notes), "utf8")).toBe(
      "reviewed notes"
    )
    expect(readFileSync(join(cwd, "package.json"), "utf8")).toBe(pkg("2.0.0"))
  })

  it("does not bump the package when the agent writes no notes", () => {
    const { cwd, draft, plan } = fixture()
    expect(applyReleaseNotesDraft(plan, plan, draft, cwd)).toEqual([])
    expect(readFileSync(join(cwd, "package.json"), "utf8")).toBe(pkg("1.0.0"))
  })

  it("rejects a stale trusted plan even when the agent forges the new package version", () => {
    const { cwd, draft, write, plan } = fixture("1.0.0", "1.2.0")
    write(draft, `${plan.releases[0].version}.json`, notes)
    expect(() =>
      applyReleaseNotesDraft(plan, { ...plan, version: "1.1.0" }, draft, cwd)
    ).toThrow("Invalid drafted release plan")
    expect(existsSync(join(cwd, plan.releases[0].notes))).toBe(false)
  })

  it("rejects a changed tag range even when the release version is the same", () => {
    const { cwd, draft, write, plan } = fixture()
    write(draft, `${plan.releases[0].version}.json`, notes)
    const draftedPlan = structuredClone(plan)
    draftedPlan.releases[0].sha = "b".repeat(40)
    expect(() => applyReleaseNotesDraft(plan, draftedPlan, draft, cwd)).toThrow(
      "release range changed"
    )
    expect(existsSync(join(cwd, plan.releases[0].notes))).toBe(false)
  })

  it("accepts a smaller publish plan when some notes merged during drafting", () => {
    const { cwd, draft, write, plan } = fixture()
    write(draft, `${plan.releases[1].version}.json`, notes)
    const current = { ...plan, releases: plan.releases.slice(1) }
    expect(applyReleaseNotesDraft(current, plan, draft, cwd)).toEqual([
      plan.releases[1].notes,
    ])
  })

  it("publishes only the independently revalidated drafted ranges when a new tag appears", () => {
    const { cwd, draft, write, plan } = fixture()
    for (const release of plan.releases)
      write(draft, `${release.version}.json`, notes)
    const newer = {
      ...plan,
      version: "1.3.0",
      releases: [
        ...plan.releases,
        {
          ...plan.releases[1],
          version: "1.3.0",
          sha: "c".repeat(40),
          base: "a".repeat(40),
          notes: `${NOTES_DIR}/1.3.0.json`,
          commits: "1.3.0.txt",
        },
      ],
    }
    write(draft, "1.3.0.json", notes)
    expect(reconcileReleasePlans(newer, plan).version).toBe("1.2.0")
    expect(applyReleaseNotesDraft(newer, plan, draft, cwd)).toHaveLength(2)
    expect(readFileSync(join(cwd, "package.json"), "utf8")).toBe(pkg("1.2.0"))
    expect(existsSync(join(cwd, `${NOTES_DIR}/1.3.0.json`))).toBe(false)
  })

  it("fails closed when a prior range changes, a historical tag appears, or recovery advances", () => {
    const { plan } = fixture()
    const newer = {
      ...plan,
      version: "1.3.0",
      releases: [...plan.releases, { ...plan.releases[1], version: "1.3.0" }],
    }
    const retagged = structuredClone(newer)
    retagged.releases[1].sha = "b".repeat(40)
    expect(() => reconcileReleasePlans(retagged, plan)).toThrow(
      "release range changed"
    )
    const historical = structuredClone(newer)
    historical.releases.push({ ...plan.releases[0], version: "1.0.5" })
    expect(() => reconcileReleasePlans(historical, plan)).toThrow(
      "release range changed"
    )
    const recovery = { ...newer, recovery: { mode: "regenerate" } }
    expect(() => reconcileReleasePlans(recovery, plan)).toThrow(
      "during recovery"
    )
    // Auto-discovered supersession opens a new PR and safely follows catch-up
    const supersede = { ...newer, recovery: { mode: "supersede" } }
    expect(reconcileReleasePlans(supersede, plan).version).toBe("1.2.0")
  })

  it("validates every backfilled file and rejects unplanned or edited entries", () => {
    const targets = ["1.1.0", "1.2.0"]
    const changes = targets.map((version) => ({
      path: `${NOTES_DIR}/${version}.json`,
      status: "??",
    }))
    const check = (entries = changes, read = (_file: string) => notes) =>
      checkReleaseNotesDiff(
        entries,
        pkg("1.0.0"),
        pkg("1.2.0"),
        read,
        "1.2.0",
        targets
      )
    expect(check()).toEqual({ kind: "ok", version: "1.2.0" })
    expect(
      check(changes, (file) =>
        file.endsWith("1.1.0.json") ? '{"sections":[]}' : notes
      ).kind
    ).toBe("rejected")
    expect(
      check([...changes, { path: `${NOTES_DIR}/1.0.0.json`, status: "??" }])
        .kind
    ).toBe("rejected")
    expect(check([{ ...changes[0], status: "M" }, changes[1]]).kind).toBe(
      "rejected"
    )
  })
})
