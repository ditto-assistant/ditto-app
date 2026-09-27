#!/usr/bin/env bun
/**
 * Prove the retained-state tests detect representative historical regressions.
 * Each mutant runs in a disposable source copy; the checkout is never edited.
 * Source-anchor drift, missing tests, baseline failures and compiler errors fail
 * closed. See docs/ui-stability-ci.md for the incident-to-contract map.
 */
import { execFileSync, spawnSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import {
  detectedMutation,
  replaceExactlyOnce,
  type TestReport,
} from "./ui-stability-mutation-utils"

type Mutation = {
  id: string
  file: string
  test: string
  assertion: string
  edits: Array<[string, string]>
}
const settings = "src/components/modals/Settings/"
const insight = "src/hooks/useInsightReport.ts"
const insightTest = "src/hooks/useInsightReport.query-reset.test.tsx"
const passport = settings + "PassportWorkspaceSafety.test.tsx"
const mutations: Mutation[] = [
  {
    id: "keyed-owner-does-not-reset-draft",
    file: settings + "InferenceEndpointsSection.tsx",
    test: settings + "InferenceEndpointsSection.query-reset.test.tsx",
    assertion:
      "discards an endpoint draft when a different account has the same shared endpoint",
    edits: [["{(_uid) => (", "{() => ("]],
  },
  {
    id: "metadata-refresh-restarts-request",
    file: settings + "PassportTabContent.tsx",
    test: passport,
    assertion:
      "keeps a resolved export estimate through equivalent graph metadata refreshes",
    edits: [
      ["const graph = untrack(activeGraph)", "const graph = activeGraph()"],
    ],
  },
  {
    id: "pending-authority-enables-writes",
    file: settings + "AdminTabContent.tsx",
    test: settings + "AdminTabContent.test.tsx",
    assertion:
      "disables the toggle and fires zero mutations while the link query is pending",
    edits: [
      [
        "const settled = () => linkQuery.isSuccess",
        "const settled = () => true",
      ],
    ],
  },
  {
    id: "ancestor-suspense-subscription",
    file: "src/hooks/useThreads.tsx",
    test: "src/hooks/useThreads.test.tsx",
    assertion:
      "does not suspend a parent when the successful sessions query resets",
    edits: [
      [
        "return settledLane(kgID, uid, key, () =>\n      queryClient.getQueryData<InfiniteData<ChatSidebarList>>(key)\n    )",
        "return settledLane(kgID, uid, key, () =>\n      recentQuery.isPending ? undefined : recentQuery.data\n    )",
      ],
    ],
  },
  {
    id: "pending-discards-settled-content",
    file: insight,
    test: insightTest,
    assertion:
      "retains completed report DOM and focus through a real delayed reset",
    edits: [
      [
        "if (next !== undefined) {",
        "if (next === undefined) { setReport(null); setReportResolved(false) }\n    if (next !== undefined) {",
      ],
    ],
  },
  {
    id: "scope-retains-private-data",
    file: insight,
    test: insightTest,
    assertion: "clears the report on graph, account and logout boundaries",
    edits: [["scope !== reportScope ||", "false ||"]],
  },
  {
    id: "transient-error-discards-warm-data",
    file: insight,
    test: insightTest,
    assertion:
      "retains warm data on transient errors but clears it on access denial",
    edits: [
      [
        "void query.dataUpdatedAt",
        "void query.dataUpdatedAt; if (query.error) { setReport(null); setReportResolved(false); return }",
      ],
    ],
  },
  {
    id: "access-denial-keeps-private-data",
    file: insight,
    test: insightTest,
    assertion:
      "retains warm data on transient errors but clears it on access denial",
    edits: [
      [
        "      hasErrorStatus(query.error, 401) ||\n      hasErrorStatus(query.error, 403)",
        "      false",
      ],
    ],
  },
  {
    id: "authoritative-empty-ignored",
    file: insight,
    test: insightTest,
    assertion:
      "retains completed report DOM and focus through a real delayed reset",
    edits: [["if (next !== undefined) {", "if (next) {"]],
  },
  {
    id: "fresh-list-recreates-rows",
    file: settings + "ImportTabContent.tsx",
    test: passport,
    assertion: "keeps preview sample row identity across fresh poll objects",
    edits: [
      [
        'setSampleStore("items", reconcile(props.samples, { key: "session_id" }))',
        'setSampleStore("items", []); setSampleStore("items", props.samples)',
      ],
    ],
  },
  {
    id: "background-activity-reorders-sidebar",
    file: "src/components/threads/agentFolders.ts",
    test: "src/components/threads/agentFolders.test.ts",
    assertion:
      "preserves retained order, removes missing IDs, and appends new IDs",
    edits: [
      [
        "const next = previousIds.filter((id) => incoming.has(id))",
        "const next = [...incomingIds]",
      ],
    ],
  },
  {
    id: "late-poll-resurrects-cancelled-job",
    file: settings + "ImportTabContent.tsx",
    test: passport,
    assertion:
      "does not resurrect a cancelled preview from a late in-flight poll",
    edits: [
      [
        "if (!cancelled && activePollId() === id) setJob(result.ok)",
        "setJob(result.ok)",
      ],
    ],
  },
  {
    id: "old-inflight-poll-starves-new-job",
    file: settings + "ImportTabContent.tsx",
    test: passport,
    assertion:
      "polls a new job while the cancelled job's request is still unresolved",
    edits: [
      ["      let pollInFlight = false\n", ""],
      [
        "  createEffect(\n    on(activePollId, (id) => {",
        "  let pollInFlight = false\n  createEffect(\n    on(activePollId, (id) => {",
      ],
    ],
  },
]

const root = resolve(import.meta.dirname, "../..")
const artifacts = join(root, "artifacts/ui-stability-mutations")
mkdirSync(artifacts, { recursive: true })
const sandbox = mkdtempSync(join(tmpdir(), "ditto-ui-contracts-"))
const results: Array<{ id: string; detected: boolean }> = []
try {
  // Copy tracked source/configuration only, never .env files or local artifacts.
  const files = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean)
  for (const file of files) {
    if (
      !(
        file.startsWith("src/") ||
        file.startsWith("public/") ||
        file.startsWith("scripts/") ||
        !file.includes("/")
      )
    )
      continue
    if (file.startsWith(".env") || !existsSync(join(root, file))) continue
    mkdirSync(dirname(join(sandbox, file)), { recursive: true })
    copyFileSync(join(root, file), join(sandbox, file))
  }
  // Share installed packages, but keep Vite's mutable optimization caches private.
  mkdirSync(join(sandbox, "node_modules"))
  for (const name of readdirSync(join(root, "node_modules"))) {
    if (name.startsWith(".vite")) continue
    symlinkSync(
      join(root, "node_modules", name),
      join(sandbox, "node_modules", name)
    )
  }

  function run(id: string, tests: string[], testName?: string) {
    const reportFile = join(artifacts, id + ".json")
    rmSync(reportFile, { force: true })
    const command = spawnSync(
      process.execPath,
      [
        "run",
        "test",
        ...tests,
        ...(testName ? ["-t", testName] : []),
        "--reporter=json",
        "--outputFile=" + reportFile,
      ],
      {
        cwd: sandbox,
        timeout: 120_000,
        encoding: "utf8",
        env: { ...process.env, VITE_SIMULATOR: "false" },
        maxBuffer: 8 * 1024 * 1024,
      }
    )
    writeFileSync(
      join(artifacts, id + ".log"),
      (command.stdout ?? "") + (command.stderr ?? "")
    )
    if (command.error || command.signal || !existsSync(reportFile)) {
      throw new Error(
        id + ": test process failed before producing assertion evidence"
      )
    }
    const report = JSON.parse(readFileSync(reportFile, "utf8")) as TestReport
    return { status: command.status, report }
  }

  const baseline = run("baseline", [...new Set(mutations.map((m) => m.test))])
  if (
    baseline.status !== 0 ||
    baseline.report.numFailedTests !== 0 ||
    baseline.report.numPassedTests === 0
  ) {
    throw new Error("Unmodified baseline must pass before mutations can count")
  }
  for (const mutation of mutations) {
    const target = join(sandbox, mutation.file)
    const original = readFileSync(target, "utf8")
    try {
      let mutated = original
      for (const [before, after] of mutation.edits)
        mutated = replaceExactlyOnce(mutated, before, after)
      writeFileSync(target, mutated)
      const result = run(mutation.id, [mutation.test], mutation.assertion)
      const detected =
        result.status !== 0 &&
        detectedMutation(result.report, mutation.assertion)
      results.push({ id: mutation.id, detected })
      console.log((detected ? "DETECTED " : "SURVIVED ") + mutation.id)
    } finally {
      writeFileSync(target, original)
    }
  }
  if (results.some((r) => !r.detected))
    throw new Error("A UI regression escaped its intended assertion")
  console.log(
    "UI stability mutation contracts: " +
      results.length +
      "/" +
      mutations.length +
      " detected"
  )
} finally {
  writeFileSync(
    join(artifacts, "summary.json"),
    JSON.stringify(results, null, 2)
  )
  rmSync(sandbox, { recursive: true, force: true })
}
