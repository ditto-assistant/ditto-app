/**
 * audit-query-guards — reusable multi-agent audit + fix for Solid Query correctness.
 *
 * Run it with the Workflow tool:
 *   Workflow({ name: "audit-query-guards" })                       // full default sweep, applies fixes
 *   Workflow({ name: "audit-query-guards", args: { dryRun: true } })  // report only, no edits
 *   Workflow({ name: "audit-query-guards", args: {
 *     classes: ["missing-error-state"],          // one or both of: suspense-guard | missing-error-state
 *     targets: ["src/components/modals/Settings", "src/hooks"],  // override the default file buckets
 *     dryRun: false,
 *   }})
 *
 * Covers two related bug classes (see AGENTS.md "Solid Query"):
 *   A. suspense-guard      — unguarded query.data reads that bubble to a high-level <Suspense>
 *   B. missing-error-state — content surfaces that fetch but show empty (not an error) on failure
 *
 * Phases: Map (suspense boundaries) → Find (parallel finders) → Verify (adversarial, per file)
 *         → Fix (per file; skipped when dryRun). Per-file fixing avoids parallel write conflicts.
 */

export const meta = {
  name: "audit-query-guards",
  description:
    "Audit + fix Solid Query correctness: unguarded .data suspense reads and missing error/loading states",
  whenToUse:
    "When auditing or fixing Solid Query usage — unguarded query.data reads that blank the app via Suspense, or content surfaces that show an empty state instead of an error on fetch failure.",
  phases: [
    {
      title: "Map",
      detail: "Map the Suspense boundary tree (high-level vs isolated-inner)",
    },
    {
      title: "Find",
      detail: "Parallel finders locate unguarded reads + missing error states",
    },
    {
      title: "Verify",
      detail: "Adversarially confirm each file's findings are real bugs",
    },
    {
      title: "Fix",
      detail:
        "Apply minimal guards / error states per file (skipped on dryRun)",
    },
  ],
}

// ---- Parameters (args) -------------------------------------------------------
const ALL_CLASSES = ["suspense-guard", "missing-error-state"]
const CLASSES =
  Array.isArray(args?.classes) && args.classes.length
    ? args.classes
    : ALL_CLASSES
const DO_SUSPENSE = CLASSES.includes("suspense-guard")
const DO_ERRORSTATE = CLASSES.includes("missing-error-state")
const DRY_RUN = !!args?.dryRun

const DEFAULT_BUCKETS = [
  {
    label: "find:top-surfaces",
    files:
      "src/App.tsx, src/FullApp.tsx, src/OnboardingApp.tsx, src/components/DesktopLayout.tsx, src/components/MobileLayout.tsx, src/components/TopBar.tsx, src/components/SubjectSurface.tsx, src/components/MemoriesSurface.tsx, src/components/PersonalitySidebarContent.tsx, src/components/NewChat.tsx, src/components/HomeScreen.tsx, src/components/theme-provider.tsx, src/components/LiveMode.tsx, src/components/InsightReport.tsx",
  },
  {
    label: "find:chat",
    files:
      "src/components/ChatFeed.tsx, src/components/SendMessage.tsx, and every file under src/components/chat-message/",
  },
  {
    label: "find:settings",
    files:
      "every file under src/components/modals/Settings/ (skip *.test.* files)",
  },
  {
    label: "find:modals-modelprefs",
    files:
      "src/components/modals/*.tsx (NOT the Settings subdir, skip *.test.*), and every file under src/components/model-preferences/",
  },
  {
    label: "find:agent-apps-screens",
    files:
      "every file under src/components/agent-tasks/, src/components/apps/, src/components/threads/, src/components/memories/, src/components/WhatsNew/, and src/screens/ (skip *.test.*)",
  },
  {
    label: "find:hooks",
    files:
      'every hook under src/hooks/ that returns a query or exposes a DERIVED ACCESSOR which internally reads query.data (e.g. const x = () => query.data?...). Grep for "createMemo", "=> .*\\.data", and ".data" in src/hooks.',
  },
]

const BUCKETS =
  Array.isArray(args?.targets) && args.targets.length
    ? args.targets.map((t, i) =>
        typeof t === "string" ? { label: `find:custom-${i}`, files: t } : t
      )
    : DEFAULT_BUCKETS

// ---- Grounding ---------------------------------------------------------------
const GROUNDING_A = `
## Bug class A — unguarded Solid Query .data access that triggers unwanted Suspense

In @tanstack/solid-query (this app uses it via useDittoQuery and useQuery), a query SUSPENDS BY DEFAULT
inside a <Suspense> boundary. Reading \`query.data\` (or any derived accessor that reads it) while the query
is pending throws a promise that propagates to the NEAREST enclosing <Suspense>, replacing that whole subtree
with the fallback. If the nearest boundary is HIGH-LEVEL (App / FullApp / DesktopLayout / a layout wrapper), a
single small query loading turns a large part of the app non-interactive.

CRITICAL NUANCES (get these right — they determine false positives):
1. \`fallback\` on useDittoQuery does NOT prevent suspense. It only substitutes on fetch/validation ERROR or
   HTTP 204. During the initial pending state, data is undefined and .data access STILL SUSPENDS.
2. \`placeholderData\` / \`initialData\` DO prevent suspense — data is defined synchronously from first render.
3. A guard is: a \`.isLoading\`/\`.isPending\` check that returns before touching .data; an enclosing
   \`<Show when={!q.isLoading && q.data}>\`; or an intentional inner \`<Suspense>\` isolating the subtree.
4. Reads INSIDE an event handler / onClick / async callback / createEffect / onMount do NOT suspend — suspense
   only triggers during reactive RENDER tracking (component body, createMemo, derived accessor used in JSX,
   JSX expressions).
5. Optional chaining \`query.data?.foo\` does NOT prevent suspense. The suspense fires on the .data read.
6. A derived ACCESSOR inside a hook (e.g. \`const items = () => query.data?.list ?? []\`) is a hidden landmine:
   it suspends at the CONSUMER's call site, inheriting the consumer's nearest boundary. Flag these and fix at
   the hook source so every consumer is safe.

CORRECT fix (in order of preference):
- Add an \`.isLoading\`/\`.isPending\` guard returning a safe default before reading .data
  (e.g. \`createMemo(() => q.isLoading ? FALLBACK : q.data?.x)\`). Return the SAME empty value the accessor
  already yields, so behavior is identical — only "suspend" is swapped for "show empty briefly".
- For JSX: \`<Show when={!q.isLoading && q.data}>{(d) => ...}</Show>\`.
- If the region must block, wrap THAT region in its own inner <Suspense> so suspension stays local.
`

const GROUNDING_B = `
## Bug class B — data-fetching content surfaces with no error/loading state

A content surface (list, detail panel, catalog) that fetches data should distinguish loading, error, and
empty. Many only handle loading (\`<Show when={isPending}>\`) + empty, with NO error branch — so a failed
fetch falls through to the empty state ("nothing here") instead of an error. Worse, a \`fallback\` on
useDittoQuery MASKS errors entirely: it makes the query resolve *successfully* with the fallback value on
error, so \`query.isError\` NEVER fires — the failure is invisible.

Flag content surfaces (NOT trivial scalars like badge counts / avatars / timestamps — those should keep a
bare default) that read a query's list/detail data for rendering AND have no error branch
(\`query.error\` / \`isError\` / \`<Match when={q.error}>\` / \`<ErrorBoundary>\`).

CORRECT fix:
- If the hook sets an error-masking \`fallback\`, REMOVE it (and any now-dead EMPTY_* constant / type import)
  so isError fires. Keep \`fallback\` only on trivial scalar surfaces where empty-on-error is fine.
- Render an explicit \`<Switch>\` ordered error → loading → empty → content (reuse \`ErrorState\` with onRetry
  and the \`Skeleton\` primitive), OR wrap the region in an inner \`<Suspense fallback={<Skeleton/>}>\` +
  \`<ErrorBoundary>\`.
- Gate the error branch on "nothing to show" (\`isError && empty\`) so a failed BACKGROUND poll doesn't blow
  away an already-rendered list (react-query keeps the last data).
Reference implementation: src/components/agent-tasks/AgentJobsList.tsx (CombinedListView).
`

const GROUNDING =
  (DO_SUSPENSE ? GROUNDING_A : "") + (DO_ERRORSTATE ? GROUNDING_B : "")

log(
  `Auditing classes: ${CLASSES.join(", ")} | ${BUCKETS.length} buckets | ${DRY_RUN ? "DRY RUN (no edits)" : "will apply fixes"}`
)

// ---- Phase: Map (suspense boundaries; only needed for class A) ----------------
let MAP_CONTEXT = ""
if (DO_SUSPENSE) {
  phase("Map")
  const boundaryMap = await agent(
    `${GROUNDING_A}

TASK: Map the <Suspense> boundary hierarchy of this SolidJS app so downstream agents know which boundary a
component's query suspension would bubble to.

Read these files (and follow their render tree as needed): src/App.tsx, src/FullApp.tsx, src/OnboardingApp.tsx,
src/components/DesktopLayout.tsx, src/components/MobileLayout.tsx, src/components/SubjectSurface.tsx,
src/components/SendMessage.tsx, src/lib/LazyShow.tsx. Also grep for "<Suspense" across src to find every boundary.

For each <Suspense> boundary determine: file:line; the fallback (FullScreenSpinner / AppSkeleton / small
skeleton); whether it is HIGH-LEVEL (wraps a large interactive surface) or ISOLATED-INNER (intentionally wraps
a small widget); and a one-line description of what it wraps. Then produce a routing summary: for the major
surfaces (top bar, sidebar, chat feed, send message, modals, settings, personality/memories), which boundary's
fallback would appear if a query there suspended. Call out surfaces whose ONLY enclosing boundary is high-level.`,
    {
      label: "map:suspense-tree",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["boundaries", "highLevelBoundaries", "routingSummary"],
        properties: {
          boundaries: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["location", "fallback", "kind", "wraps"],
              properties: {
                location: { type: "string" },
                fallback: { type: "string" },
                kind: {
                  type: "string",
                  enum: ["high-level", "isolated-inner"],
                },
                wraps: { type: "string" },
              },
            },
          },
          highLevelBoundaries: { type: "array", items: { type: "string" } },
          routingSummary: { type: "string" },
        },
      },
    }
  )
  log(
    `Mapped ${boundaryMap.boundaries.length} Suspense boundaries (${boundaryMap.highLevelBoundaries.length} high-level)`
  )
  MAP_CONTEXT = `\n## Suspense boundary map\nHigh-level boundaries (suspension here is BAD):\n${boundaryMap.highLevelBoundaries
    .map((b) => "- " + b)
    .join("\n")}\n\nRouting summary:\n${boundaryMap.routingSummary}\n`
}

// ---- Phase: Find -------------------------------------------------------------
const FINDING_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["findings"],
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "file",
          "line",
          "bugClass",
          "symbol",
          "snippet",
          "isBug",
          "evidence",
          "severity",
        ],
        properties: {
          file: { type: "string" },
          line: { type: "number" },
          bugClass: {
            type: "string",
            enum: ["suspense-guard", "missing-error-state"],
          },
          symbol: {
            type: "string",
            description:
              "the query var / derived accessor / component whose behavior is at issue",
          },
          snippet: { type: "string", description: "the exact line(s) of code" },
          isBug: {
            type: "boolean",
            description:
              "true if this is a candidate bug (unguarded read / missing error state); false if evaluated-but-fine",
          },
          evidence: {
            type: "string",
            description: "why it is (or is not) a bug",
          },
          suspectedBubbleTarget: {
            type: "string",
            enum: ["high-level", "inner", "unknown", "n/a"],
          },
          severity: { type: "string", enum: ["high", "medium", "low"] },
        },
      },
    },
  },
}

phase("Find")
const rawFindings = (
  await parallel(
    BUCKETS.map(
      (b) => () =>
        agent(
          `${GROUNDING}${MAP_CONTEXT}

TASK: Audit these files for the bug class(es) above (${CLASSES.join(" and ")}). Files in scope:
${b.files}

For class A (suspense-guard): find every place a Solid Query result's \`.data\` is read — directly or through a
derived accessor (including hook-exposed accessors) — inside a reactive render-tracking context. Decide whether
it is properly guarded. Set suspectedBubbleTarget from the boundary map (only "high-level" if the nearest
enclosing <Suspense> is high-level).

For class B (missing-error-state): find content surfaces that fetch list/detail data and render it but have NO
error branch (and note any error-masking \`fallback\` on the backing hook). Skip trivial scalar surfaces.

Report ALL accesses/surfaces you evaluate with isBug set (true = candidate bug, false = evaluated-but-fine),
so the verify phase has full context. Be rigorous about false positives (reads in handlers/effects don't
suspend; placeholderData/initialData are safe; fallback is NOT a guard for class A but IS the masking culprit
for class B; scalar surfaces are out of scope for class B). Return raw data only.`,
          { label: b.label, phase: "Find", schema: FINDING_SCHEMA }
        )
    )
  )
)
  .filter(Boolean)
  .flatMap((r) => r.findings)

const bugs = rawFindings.filter((f) => f.isBug)
log(`Evaluated ${rawFindings.length} sites; ${bugs.length} candidate bugs`)

// Group by file so each file is verified + fixed by one agent (no parallel write conflicts).
const byFile = {}
for (const f of bugs) (byFile[f.file] ||= []).push(f)
const fileGroups = Object.entries(byFile).map(([file, findings]) => ({
  file,
  findings,
}))
log(`${fileGroups.length} files with candidate bugs`)

// ---- Phase: Verify (+ Fix) ---------------------------------------------------
const VERDICT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["file", "confirmed"],
  properties: {
    file: { type: "string" },
    confirmed: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "line",
          "bugClass",
          "symbol",
          "snippet",
          "isRealBug",
          "prescribedFix",
          "fixSketch",
          "reasoning",
        ],
        properties: {
          line: { type: "number" },
          bugClass: {
            type: "string",
            enum: ["suspense-guard", "missing-error-state"],
          },
          symbol: { type: "string" },
          snippet: { type: "string" },
          isRealBug: { type: "boolean" },
          prescribedFix: {
            type: "string",
            enum: [
              "isLoading-guard",
              "show-guard",
              "inner-suspense",
              "switch-error-state",
              "remove-fallback",
              "none",
            ],
          },
          fixSketch: {
            type: "string",
            description: "concrete description of the exact edit to make",
          },
          reasoning: { type: "string" },
        },
      },
    },
  },
}

const FIX_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["file", "edits", "summary"],
  properties: {
    file: { type: "string" },
    edits: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["line", "change", "fixType"],
        properties: {
          line: { type: "number" },
          change: { type: "string" },
          fixType: {
            type: "string",
            enum: [
              "isLoading-guard",
              "show-guard",
              "inner-suspense",
              "switch-error-state",
              "remove-fallback",
            ],
          },
        },
      },
    },
    summary: { type: "string" },
  },
}

phase("Verify")
const results = await pipeline(
  fileGroups,
  // Stage 1: adversarial verify (no edits)
  (group) =>
    agent(
      `${GROUNDING}${MAP_CONTEXT}

TASK (ADVERSARIAL VERIFY — make NO edits): A finder flagged these candidate bugs in ${group.file}. Read the
FULL file (and any hook it uses, if a finding is through a derived accessor) and decide, for each candidate,
whether it is a REAL bug.

For class A, default isRealBug=false unless you can trace a concrete suspension path during loading that
bubbles to a boundary making more of the app non-interactive than intended. Reject reads in handlers/effects,
queries with placeholderData/initialData, already-guarded reads, and acceptable isolated-inner boundaries.

For class B, confirm the surface genuinely renders fetched content and has no error branch (and identify any
error-masking \`fallback\` to remove). Reject trivial scalar surfaces.

For each REAL bug prescribe the minimal fix and a concrete fixSketch. Candidates:
${JSON.stringify(
  group.findings.map((f) => ({
    line: f.line,
    bugClass: f.bugClass,
    symbol: f.symbol,
    snippet: f.snippet,
    suspectedBubbleTarget: f.suspectedBubbleTarget,
    evidence: f.evidence,
  })),
  null,
  2
)}`,
      {
        label: `verify:${group.file.split("/").pop()}`,
        phase: "Verify",
        schema: VERDICT_SCHEMA,
      }
    ),
  // Stage 2: fix confirmed bugs (skipped entirely on dryRun)
  (verdict, group) => {
    const real = (verdict?.confirmed || []).filter((c) => c.isRealBug)
    if (DRY_RUN)
      return {
        file: group.file,
        edits: [],
        summary: `dry run: ${real.length} confirmed bug(s) — not applied`,
        confirmed: real,
      }
    if (!real.length)
      return {
        file: group.file,
        edits: [],
        summary: "No real bugs confirmed; no changes.",
      }
    return agent(
      `${GROUNDING}

TASK (APPLY FIXES): Edit ${group.file} to fix ONLY these confirmed bugs with the minimal change described in
each fixSketch. Preserve all existing behavior and types. For class A the only behavioral change is that the
value returned WHILE LOADING is a safe default instead of suspending. For class B, removing an error-masking
fallback + adding an explicit <Switch>/error branch must keep the success and empty states identical; gate the
error branch on isError && empty. Match surrounding style (2-space indent, double quotes); don't reformat
unrelated code; add imports (Show/Switch/Match/Suspense/ErrorState/Skeleton) only if used. Confirmed bugs:
${JSON.stringify(real, null, 2)}

Return exactly what you changed. If an edit would break behavior or was already safe, skip it and note that in
summary rather than forcing a bad edit.`,
      {
        label: `fix:${group.file.split("/").pop()}`,
        phase: "Fix",
        schema: FIX_SCHEMA,
      }
    )
  }
)

const done = results.filter(Boolean)
const totalEdits = done.reduce((n, r) => n + (r.edits?.length || 0), 0)
return {
  classes: CLASSES,
  dryRun: DRY_RUN,
  bucketsAudited: BUCKETS.length,
  sitesEvaluated: rawFindings.length,
  candidateBugs: bugs.length,
  filesWithBugs: fileGroups.length,
  totalEdits,
  filesTouched: done
    .filter((r) => (r.edits?.length || 0) > 0)
    .map((r) => ({ file: r.file, edits: r.edits, summary: r.summary })),
  dryRunFindings: DRY_RUN
    ? done
        .filter((r) => r.confirmed?.length)
        .map((r) => ({ file: r.file, confirmed: r.confirmed }))
    : undefined,
}
