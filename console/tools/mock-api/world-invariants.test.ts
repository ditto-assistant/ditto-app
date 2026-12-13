// @vitest-environment node
import { expect, test } from "vitest";
import { createBaseState } from "./fixtures";
import { scenarios } from "./scenarios";
import { createConsoleSimulator, DEFAULT_CLOCK_AT } from "./server";
import { reconcileWorld, worldViolations } from "./worldInvariants";

/**
 * QA round 13 (structural): every scenario's world, as the simulator builds
 * it, keeps the rules backend main and the engine keep. A violation here is
 * a contradiction a tester would find between two screens.
 */
for (const scenario of scenarios)
  test(`world invariants: ${scenario.name}`, () => {
    const now = Date.parse(scenario.clockAt ?? DEFAULT_CLOCK_AT);
    const world = reconcileWorld(scenario.build(createBaseState(() => now)), now);
    expect(worldViolations(world, now)).toEqual([]);
  });

test("the checker can fail (negative control)", () => {
  const now = Date.parse(DEFAULT_CLOCK_AT);
  const world = scenarios[0]!.build(createBaseState(() => now));
  const run = world.reviewRuns.find((r) => r.id === "rv-run-1307")!;
  run.result!.skipped = [{ path: run.result!.findings![0]!.path, reason: "generated" }];
  run.status = "failed";
  run.reviewUrl = "https://github.com/o/r/pull/1#pullrequestreview-1";
  const violations = worldViolations(world, now);
  expect(violations.some((v) => v.includes("sits in skipped"))).toBe(true);
  expect(violations.some((v) => v.includes("failed but has a reviewUrl"))).toBe(true);
});

test("endpoint spend and Credits & Usage agree for the same window, through the API (round 16)", async () => {
  const OMNI = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
  const sim = createConsoleSimulator();
  try {
    const call = async (path: string) =>
      (await (
        await sim.handle(
          new Request(`http://sim${path}`, {
            headers: { "x-sim-run": "spend-window", "x-sim-scenario": "org-owner" },
          }),
        )
      ).json()) as Record<string, unknown>;
    const list = (await call(`/api/v5/review?company=${OMNI}`)) as {
      repositories: Array<{ endpointId: string; spend?: { endpointSpentUsd?: number } }>;
    };
    const repo = list.repositories.find((r) => typeof r.spend?.endpointSpentUsd === "number")!;
    const month = new Date(Date.parse(DEFAULT_CLOCK_AT));
    const from = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1)).toISOString();
    const usage = (await call(
      `/api/v5/companies/${OMNI}/usage?groupBy=endpoint&from=${from}&to=2030-01-01T00:00:00Z`,
    )) as { rows: Array<{ bucket: string; dittoTokens: number }>; from: string };
    const row = usage.rows.find((r) => r.bucket === repo.endpointId);
    expect(usage.from).toBe(from);
    expect(Math.round((row?.dittoTokens ?? 0) / 1e3)).toBe(
      Math.round((repo.spend!.endpointSpentUsd ?? 0) * 1e6),
    );
  } finally {
    sim.dispose();
  }
});

test("the endpoint-spend-equals-Credits rule can fail (negative control)", () => {
  const now = Date.parse(DEFAULT_CLOCK_AT);
  const world = reconcileWorld(
    scenarios.find((s) => s.name === "org-owner")!.build(createBaseState(() => now)),
    now,
  );
  expect(worldViolations(world, now)).toEqual([]);
  const billed = world.endpoints.find(
    (e) => Number(e.spentTokens ?? 0) > 0 && e.slug === "ditto-review-omniaura",
  )!;
  billed.spentTokens = Number(billed.spentTokens) + 150_000_000;
  expect(
    worldViolations(world, now).some((v) =>
      v.includes("billed to it this month on Credits & Usage"),
    ),
  ).toBe(true);
});

test("the charge-equals-cost rule can fail (negative control)", () => {
  const now = Date.parse(DEFAULT_CLOCK_AT);
  const world = reconcileWorld(
    scenarios.find((s) => s.name === "org-owner")!.build(createBaseState(() => now)),
    now,
  );
  const run = world.reviewRuns.find((r) => r.id === "rv-run-b57")!;
  run.chargedCredits = (run.chargedCredits ?? 0) + 20_000_000; // two cents that no cost explains
  expect(worldViolations(world, now).some((v) => v.startsWith("rv-run-b57: charged"))).toBe(true);
});

test("the resolve-on-fix rules can fail (negative control)", () => {
  const now = Date.parse(DEFAULT_CLOCK_AT);
  const world = reconcileWorld(
    scenarios.find((s) => s.name === "org-owner")!.build(createBaseState(() => now)),
    now,
  );
  expect(worldViolations(world, now)).toEqual([]);
  const resolved = world.reviewRuns.find((r) => r.id === "rv-run-485b")!;
  resolved.result!.rechecks = [{ ...resolved.result!.rechecks![0]!, confidence: 0.5 }];
  const reopened = world.reviewRuns.find((r) => r.id === "rv-run-485c")!;
  reopened.result!.findings = [];
  const violations = worldViolations(world, now);
  expect(violations.some((v) => v.startsWith("rv-run-485b: resolvedThreads"))).toBe(true);
  expect(violations.some((v) => v.startsWith("rv-run-485c: reopenedThreads"))).toBe(true);
});

test("the verdict rules can fail (negative control)", () => {
  const now = Date.parse(DEFAULT_CLOCK_AT);
  const world = reconcileWorld(
    scenarios.find((s) => s.name === "org-owner")!.build(createBaseState(() => now)),
    now,
  );
  expect(worldViolations(world, now)).toEqual([]);
  const changes = world.reviewRuns.find((r) => r.id === "rv-run-482")!;
  changes.result!.verdict = { ...changes.result!.verdict!, event: "APPROVE" };
  const partial = world.reviewRuns.find((r) => r.id === "rv-run-1301")!;
  partial.result!.verdict = { ...partial.result!.verdict!, event: "APPROVE", reason: undefined };
  const violations = worldViolations(world, now);
  expect(violations.some((v) => v.startsWith("rv-run-482: verdict APPROVE"))).toBe(true);
  expect(violations.some((v) => v.startsWith("rv-run-1301: approved a partial"))).toBe(true);
});

test("the dismissal rules can fail (negative control)", () => {
  const now = Date.parse(DEFAULT_CLOCK_AT);
  const world = reconcileWorld(
    scenarios.find((s) => s.name === "org-owner")!.build(createBaseState(() => now)),
    now,
  );
  const later = world.reviewRuns.find((r) => r.id === "rv-run-480b")!;
  const f = later.result!.findings!.find((g) => g.withheldReason === "dismissed")!;
  expect(worldViolations(world, now)).toEqual([]);
  f.dismissal = { ...f.dismissal!, runId: "rv-run-470" };
  f.commentUrl = "https://github.com/o/r/pull/480#discussion_r1";
  const violations = worldViolations(world, now);
  expect(violations.some((v) => v.includes("without a dismissal from this PR"))).toBe(true);
  expect(violations.some((v) => v.includes("withheld as dismissed but links a comment"))).toBe(
    true,
  );
});

/**
 * Round 14 H1: the world as the console first reads it (after the poll's
 * backfill bills the heads the fixtures left unreviewed): an endpoint's spend
 * this month covers the reviews of every repository on it.
 */
for (const scenario of scenarios)
  test(`endpoint spend covers its repositories' reviews after the first poll: ${scenario.name}`, async () => {
    const sim = createConsoleSimulator();
    try {
      const res = await sim.handle(
        new Request("http://sim/api/v5/review", {
          headers: { "x-sim-run": `spend-${scenario.name}`, "x-sim-scenario": scenario.name },
        }),
      );
      if (res.status !== 200) return; // signed out, failing APIs: no list
      const body = (await res.json()) as {
        repositories?: Array<{
          endpointId?: string;
          spend?: { endpointSpentUsd?: number; monthSpentUsd?: number };
        }>;
      };
      const byEndpoint = new Map<string, { endpoint: number; reviews: number }>();
      for (const repo of body.repositories ?? []) {
        if (typeof repo.spend?.endpointSpentUsd !== "number") continue;
        const key = String(repo.endpointId);
        const row = byEndpoint.get(key) ?? { endpoint: repo.spend.endpointSpentUsd, reviews: 0 };
        row.reviews += repo.spend.monthSpentUsd ?? 0;
        byEndpoint.set(key, row);
      }
      for (const [id, row] of byEndpoint)
        expect(row.endpoint + 1e-9, `endpoint ${id}`).toBeGreaterThanOrEqual(row.reviews);
    } finally {
      sim.dispose();
    }
  });

/**
 * Round 17 evaluator H2: an organization's usage rows belong to its own
 * members and service accounts (and Ditto Review's billed runs), in every
 * scenario: another organization's traffic never shows up in it.
 */
for (const scenario of scenarios)
  test(`usage rows belong to the organization's own people: ${scenario.name}`, async () => {
    const sim = createConsoleSimulator();
    try {
      const call = async (path: string) => {
        const res = await sim.handle(
          new Request(`http://sim${path}`, {
            headers: { "x-sim-run": `usage-${scenario.name}`, "x-sim-scenario": scenario.name },
          }),
        );
        return res.status === 200 ? ((await res.json()) as Record<string, unknown>) : null;
      };
      const companies = ((await call("/api/v5/companies"))?.companies ?? []) as Array<{
        id: string;
      }>;
      for (const { id } of companies) {
        const usage = (await call(`/api/v5/companies/${id}/usage?groupBy=member`)) as {
          rows?: Array<{ bucket: string }>;
        } | null;
        if (!usage) continue;
        const members = (
          ((await call(`/api/v5/companies/${id}/members`))?.members ?? []) as Array<
            Record<string, unknown>
          >
        ).map((m) => String(m.userUid ?? ""));
        const accounts = (
          ((await call(`/api/v5/service-accounts?company=${id}`))?.serviceAccounts ?? []) as Array<
            Record<string, unknown>
          >
        ).map((a) => String(a.serviceUid ?? ""));
        const allowed = new Set([...members, ...accounts, "ditto-review"]);
        const strangers = (usage.rows ?? [])
          .map((r) => r.bucket)
          .filter((b) => b && !allowed.has(b));
        expect(strangers, `${scenario.name} ${id}`).toEqual([]);
      }
    } finally {
      sim.dispose();
    }
  }, 30_000);
