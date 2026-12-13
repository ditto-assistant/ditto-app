// @vitest-environment node
import { expect, test } from "vitest";
import { createConsoleSimulator } from "./server";
import { createBaseState } from "./fixtures";
import { handleConsoleRequest } from "./routes";
import { holdsForApproval, monthSpend, pollOpenPulls, requeueSpendSkips } from "./reviewRoutes";

test("fixture timestamps follow the supplied simulator clock", () => {
  const before = JSON.stringify(createBaseState(() => 0));
  const again = JSON.stringify(createBaseState(() => 0));
  expect(again).toBe(before);
  expect(before).toContain("1970-01-11T00:00:00.000Z");
  expect(JSON.stringify(createBaseState(() => 86400000))).toContain("1970-01-12T00:00:00.000Z");
});

test("onboarding fixture persists a personal template journey across console reads", async () => {
  const sim = createConsoleSimulator();
  const request = (path: string, method = "GET", body?: unknown) =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": "onboarding",
          "x-sim-scenario": "personal",
          "Idempotency-Key": "fixture-key",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  try {
    expect((await (await request("/api/v5/templates")).json()).templates[0].id).toBe(
      "google-docs-notion",
    );
    const created = await request("/api/v5/onboarding/journeys", "POST", {
      templateId: "google-docs-notion",
      acquisition: {},
    });
    expect(created.status).toBe(201);
    const journey = await created.json();
    expect(journey.requirements).toHaveLength(2);
    const resumed = await (await request("/api/v5/onboarding/journeys")).json();
    expect(resumed.journeys[0].id).toBe(journey.id);
  } finally {
    sim.dispose();
  }
});

test("shared engine preserves console CRUD, control parity, isolation and reset", async () => {
  const sim = createConsoleSimulator();
  const request = (path: string, method = "GET", body?: unknown, run = "a") =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": run,
          "x-sim-scenario": "personal",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  try {
    const created = await request("/api/v5/chat-agents", "POST", { name: "parity agent" });
    expect(created.status).toBe(201);
    const agent = (await created.json()) as { id: string };
    await request("/api/v5/chat-agents/" + agent.id, "PATCH", { name: "changed" });
    const read = await (await request("/api/v5/chat-agents")).json();
    expect(read.agents.some((a: { name: string }) => a.name === "changed")).toBe(true);
    const isolated = await (await request("/api/v5/chat-agents", "GET", undefined, "b")).json();
    expect(isolated.agents.some((a: { name: string }) => a.name === "changed")).toBe(false);
    const events = await (await request("/__sim/events?run=a")).json();
    expect(
      events.events.some(
        (e: { kind: string; id: string }) => e.kind === "update" && e.id === "chatAgents",
      ),
    ).toBe(true);
    await request("/__sim/select", "POST", { run: "a", scenario: "empty-org" });
    const state = await (await request("/__sim/state")).json();
    expect(state.scenario).toBe("empty-org");
    expect(state.counts.companies).toBe(2);
    await request("/__sim/select", "POST", { run: "a", scenario: "personal" });
    const next = await (
      await request("/api/v5/chat-agents", "POST", { name: "parity agent" })
    ).json();
    expect(next.id).toBe(agent.id);
  } finally {
    sim.dispose();
  }
});

test("router scope keeps one writer and independent readers in a space", async () => {
  const sim = createConsoleSimulator();
  const request = (path: string, method = "GET", input?: unknown) =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": "router-scope",
          "x-sim-scenario": "personal",
        },
        ...(input === undefined ? {} : { body: JSON.stringify(input) }),
      }),
    );
  try {
    const created = (await (
      await request("/api/v5/inference/endpoints", "POST", { slug: "test-router" })
    ).json()) as { id: string };
    const path = `/api/v5/inference/endpoints/${created.id}/agents`;
    const initial = (await (await request(path)).json()) as {
      writeAgent: { agentId: string } | null;
      readScope: string;
    };
    expect(initial.writeAgent).toBeNull();
    expect(initial.readScope).toBe("legacy");
    const saved = await request(path, "PUT", {
      writeAgent: { agentId: "ca-main", kgId: "user_memories_uid-pat" },
      readAgents: [
        { agentId: "ca-main", kgId: "user_memories_uid-pat" },
        { agentId: "ca-deploy", kgId: "user_memories_uid-pat" },
      ],
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      writeAgent: { agentId: "ca-main" },
      readScope: "agents",
      readAgents: [{ agentId: "ca-main" }, { agentId: "ca-deploy" }],
    });
    const rebound = await request(path, "PUT", {
      writeAgent: { agentId: "ca-deploy", kgId: "user_memories_uid-pat" },
      readAgents: [],
    });
    expect(rebound.status).toBe(409);
    expect(await (await request(path)).json()).toMatchObject({
      writeAgent: { agentId: "ca-main" },
      readAgents: [{ agentId: "ca-main" }, { agentId: "ca-deploy" }],
    });
  } finally {
    sim.dispose();
  }
});

test("review routes follow the v2 contract: detail, pulls, manual review, settings limits", async () => {
  const sim = createConsoleSimulator();
  const request = (path: string, method = "GET", body?: unknown) =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": "review-contract",
          "x-sim-scenario": "org-owner",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  try {
    const list = await (await request("/api/v5/review")).json();
    expect(list.repositories.map((r: { id: string }) => r.id)).toEqual([
      "rv-repo-router-api",
      "rv-repo-console-web",
      "rv-repo-docs-site",
    ]);
    const detail = await (await request("/api/v5/review/runs/rv-run-482")).json();
    expect(detail.repository.id).toBe("rv-repo-router-api");
    expect(detail.result.findings).toHaveLength(10);
    expect((await request("/api/v5/review/runs/rv-run-b57")).status).toBe(404);
    const pulls = await (
      await request("/api/v5/review/repositories/rv-repo-router-api/pulls")
    ).json();
    expect(pulls.pulls.map((p: { number: number }) => p.number)).toContain(477);
    const started = await request(
      "/api/v5/review/repositories/rv-repo-router-api/pulls/477/review",
      "POST",
    );
    expect(started.status).toBe(202);
    const { runId } = await started.json();
    const created = await (await request(`/api/v5/review/runs/${runId}`)).json();
    expect(created.run).toMatchObject({ status: "queued", trigger: "manual", prNumber: 477 });
    // A paused repository is not reviewed on request either (backend
    // ReviewPullNow, DITTO-694): 409 before the pull request is looked up.
    const paused = await request(
      "/api/v5/review/repositories/rv-repo-docs-site/pulls/91/review",
      "POST",
    );
    expect(paused.status).toBe(409);
    expect((await paused.json()).detail).toBe("Resume reviews for this repository first.");
    // Reviewing a head that already has a finished run re-runs that run:
    // the earlier review becomes attempt 1 and its spend stays on the run.
    const again = await (
      await request("/api/v5/review/repositories/rv-repo-console-web/pulls/1307/review", "POST")
    ).json();
    expect(again.runId).toBe("rv-run-1307");
    expect(again.alreadyReviewed).toMatchObject({ runId: "rv-run-1307", attempt: 1 });
    const rerun = await (await request("/api/v5/review/runs/rv-run-1307")).json();
    expect(rerun.run).toMatchObject({ status: "queued", trigger: "manual" });
    // The run carries the count; the detail lists the attempts.
    expect(rerun.run.attempts).toBe(1);
    expect(rerun.attempts[0]).toMatchObject({ attempt: 1, status: "completed" });
    expect(rerun.attempts[0].result.findings).toHaveLength(8);
    expect(rerun.run.chargedCredits).toBe(again.alreadyReviewed.chargedCredits);
    // Cancelling it while queued stops it at once.
    const cancel = await request("/api/v5/review/runs/rv-run-1307/cancel", "POST");
    expect(cancel.status).toBe(200);
    expect(await cancel.json()).toMatchObject({ status: "cancelled", cancelRequested: true });
    expect((await request("/api/v5/review/runs/rv-run-1307/cancel", "POST")).status).toBe(409);
    const repo = list.repositories[1];
    const tooMany = await request("/api/v5/review/repositories", "PUT", {
      ...repo,
      maxComments: 60,
    });
    expect(tooMany.status).toBe(400);
    const legacyBody = { ...repo };
    for (const key of ["mode", "minConfidence", "pathFilters", "autofixMaxPushes"])
      delete legacyBody[key];
    // An omitted v2 setting keeps the saved value (the backend's reviewSettingsBase).
    const saved = await (await request("/api/v5/review/repositories", "PUT", legacyBody)).json();
    expect(saved).toMatchObject({
      mode: repo.mode,
      minConfidence: repo.minConfidence,
      pathFilters: repo.pathFilters,
      autofixMaxPushes: repo.autofixMaxPushes,
    });
    // Backend main (#3066) always sends resolveFixedThreads, on for existing
    // repositories (api/v5/review.go:991), and a PUT of it is kept.
    expect(repo.resolveFixedThreads).toBe(true);
    const kept = await (
      await request("/api/v5/review/repositories", "PUT", { ...repo, resolveFixedThreads: false })
    ).json();
    expect(kept.resolveFixedThreads).toBe(false);
    expect(repo.efficientMode).toBe(true);
    const efficient = await (
      await request("/api/v5/review/repositories", "PUT", { ...kept, efficientMode: false })
    ).json();
    expect(efficient.efficientMode).toBe(false);
    // Fast mode (backend#3351) is not on main yet: no field, and a PUT of it is ignored.
    expect("fastMode" in repo).toBe(false);
    const fast = await (
      await request("/api/v5/review/repositories", "PUT", { ...repo, fastMode: true })
    ).json();
    expect("fastMode" in fast).toBe(false);
    // Contributor approval (backend#3388) is not on main yet either.
    expect("contributorApproval" in repo).toBe(false);
    const approval = await (
      await request("/api/v5/review/repositories", "PUT", { ...repo, contributorApproval: "off" })
    ).json();
    expect("contributorApproval" in approval).toBe(false);
    expect((await request("/api/v5/review/runs/rv-run-470/retry", "POST")).status).toBe(400);
    expect((await request("/api/v5/review/runs/rv-run-476/retry", "POST")).status).toBe(202);
    // A retry is a fresh attempt: the failed attempt's result does not linger,
    // but what it spent stays billed, in `attempts` and in chargedCredits.
    const before = await (await request("/api/v5/review/runs/rv-run-476")).json();
    const retried = await (await request("/api/v5/review/runs/rv-run-476")).json();
    expect(retried.run).toMatchObject({ status: "queued", error: "" });
    expect(retried.run.chargedCredits).toBeGreaterThan(0);
    expect(retried.run.chargedCredits).toBe(before.run.chargedCredits);
    expect(retried.run.attempts).toBe(1);
    expect(retried.attempts).toHaveLength(1);
    // A console retry is recorded as manual; the archived attempt keeps its own.
    expect(retried.run.trigger).toBe("manual");
    expect(retried.attempts[0]).toMatchObject({ status: "failed", trigger: "poll" });
    expect(retried.attempts[0].chargedCredits).toBe(retried.run.chargedCredits);
    expect(retried.result).toEqual({});
    expect(retried.run.summary.findings).toBe(0);
    // Repository ids are never reused after a delete.
    const endpointId = repo.endpointId;
    const add = async (fullName: string) =>
      (await (
        await request("/api/v5/review/repositories", "PUT", {
          ...repo,
          id: undefined,
          fullName,
          endpointId,
        })
      ).json()) as { id: string; repoId: number };
    const first = await add("omniaura/example-api");
    await request(`/api/v5/review/repositories/${first.id}`, "DELETE");
    const second = await add("omniaura/mobile-app");
    expect(second.repoId).not.toBe(first.repoId);
    // Backend main: removing a repository deletes its runs (ON DELETE CASCADE)
    // and the list names no removed repositories.
    const docs = (await (await request("/api/v5/review")).json()) as {
      runs: Array<{ id: string; repositoryId: string }>;
    };
    expect(
      docs.runs.filter((run) => run.repositoryId === "rv-repo-docs-site").length,
    ).toBeGreaterThan(0);
    await request("/api/v5/review/repositories/rv-repo-docs-site", "DELETE");
    const after = (await (await request("/api/v5/review")).json()) as {
      repositories: Array<{ id: string }>;
      runs: Array<{ repositoryId: string }>;
    };
    expect(after.repositories.some((repo) => repo.id === "rv-repo-docs-site")).toBe(false);
    expect(after.runs.filter((run) => run.repositoryId === "rv-repo-docs-site")).toHaveLength(0);
    expect(after).not.toHaveProperty("removedRepositories");
  } finally {
    sim.dispose();
  }
});

test("backend main: resolve-on-fix, removed repositories, spend controls", async () => {
  const sim = createConsoleSimulator();
  const request = (path: string, method = "GET", body?: unknown) =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": "org-owner",
          "x-sim-scenario": "org-owner",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  try {
    const list = await (await request("/api/v5/review")).json();
    const repo = list.repositories[1];
    // resolveFixedThreads: on every row (main's migration set it), kept when
    // omitted, a 400 when not a boolean.
    expect(list.repositories[2].resolveFixedThreads).toBe(true);
    expect(repo.resolveFixedThreads).toBe(true);
    const off = await (
      await request("/api/v5/review/repositories", "PUT", { ...repo, resolveFixedThreads: false })
    ).json();
    expect(off.resolveFixedThreads).toBe(false);
    const { resolveFixedThreads: _omit, ...withoutIt } = off;
    expect(
      (await (await request("/api/v5/review/repositories", "PUT", withoutIt)).json())
        .resolveFixedThreads,
    ).toBe(false);
    expect(
      (await request("/api/v5/review/repositories", "PUT", { ...repo, resolveFixedThreads: "no" }))
        .status,
    ).toBe(400);
    // Backend main deletes a removed repository's runs and names none, and
    // reports totals only (no per-model usage): neither is modeled.
    await request("/api/v5/review/repositories/rv-repo-docs-site", "DELETE");
    const after = await (await request("/api/v5/review")).json();
    expect(
      after.runs.filter(
        (run: { repositoryId: string }) => run.repositoryId === "rv-repo-docs-site",
      ),
    ).toHaveLength(0);
    expect(after).not.toHaveProperty("removedRepositories");
    const detail = await (await request("/api/v5/review/runs/rv-run-482")).json();
    expect(detail.result).not.toHaveProperty("usage");
    // Spend controls: a monthly budget of $1 to $100,000 (else the generic 400),
    // a spend block, and a preflight that skips with a kind.
    expect(
      (await request("/api/v5/review/repositories", "PUT", { ...off, monthlyBudgetUsd: 0.5 }))
        .status,
    ).toBe(400);
    const capped = await (
      await request("/api/v5/review/repositories", "PUT", { ...off, monthlyBudgetUsd: 1 })
    ).json();
    expect(capped.monthlyBudgetUsd).toBe(1);
    expect(capped.spend).toMatchObject({ monthlyBudgetUsd: 1 });
    await request(`/api/v5/inference/endpoints/${capped.endpointId}`, "PATCH", {
      spendLimitTokens: 1_000_000_000,
      spentTokens: 1_000_000_000,
    });
    const pulls = await (await request(`/api/v5/review/repositories/${capped.id}/pulls`)).json();
    const started = await (
      await request(
        `/api/v5/review/repositories/${capped.id}/pulls/${pulls.pulls[0].number}/review`,
        "POST",
        {},
      )
    ).json();
    const skipped = await (await request(`/api/v5/review/runs/${started.runId}`)).json();
    expect(skipped.run).toMatchObject({ status: "skipped", skipKind: "spend_limit" });
    expect(skipped.run.error).toMatch(
      /^This repository's endpoint reached its monthly spending limit/,
    );
    expect(skipped.run.requestedBy).toMatchObject({ kind: "ditto", name: "Pat Lee" });
    // Retry accepts a skipped run.
    expect((await request(`/api/v5/review/runs/${started.runId}/retry`, "POST", {})).status).toBe(
      202,
    );
  } finally {
    sim.dispose();
  }
});

test.each([["org-owner", "backend main"]] as const)(
  "one GitHub repository is active in one workspace (%s: %s)",
  async (scenario) => {
    const sim = createConsoleSimulator();
    const request = (path: string, method = "GET", body?: unknown) =>
      sim.handle(
        new Request("http://sim" + path, {
          method,
          headers: {
            "content-type": "application/json",
            "x-sim-run": `duplicate-${scenario}`,
            "x-sim-scenario": scenario,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      );
    try {
      const org = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
      const inOrg = await (await request(`/api/v5/review?company=${org}`)).json();
      const billing = inOrg.repositories.find(
        (r: { fullName: string }) => r.fullName === "omniaura/billing-service",
      );
      expect(billing?.enabled).toBe(true);
      const personal = await (await request("/api/v5/review")).json();
      const endpointId = personal.repositories[0].endpointId;
      const body = {
        fullName: "omniaura/billing-service",
        endpointId,
        instructions: "",
        budgetCents: 100,
        maxMinutes: 30,
        enabled: true,
        verify: true,
        reviewDrafts: false,
      };
      const refused = await request("/api/v5/review/repositories", "PUT", body);
      expect(refused.status).toBe(409);
      const problem = await refused.json();
      // Backend main since #3075 (both scenarios): review_repository_elsewhere
      // with codereview.DuplicateRepositoryReason, naming the workspace to its
      // members.
      expect(problem).toMatchObject({
        code: "review_repository_elsewhere",
        message:
          "This repository is already reviewed by another Ditto workspace. Remove it there first. If you can't reach that workspace, ask a GitHub admin of the repository to remove the Ditto app access for it, or contact support.",
        params: { workspace: "Omni Aura" },
      });
      // Saving it disabled is allowed.
      expect(
        (await request("/api/v5/review/repositories", "PUT", { ...body, enabled: false })).status,
      ).toBe(200);
    } finally {
      sim.dispose();
    }
  },
);

test("month spend is a ledger by settlement time (backend#3075), not by run creation", () => {
  // A December attempt re-run in January, and a January attempt that ran
  // across midnight into February.
  const run = (over: Record<string, unknown>) =>
    ({
      id: String(over.id),
      repositoryId: "repo",
      prNumber: 1,
      headSha: "h",
      status: "completed",
      error: "",
      reviewUrl: "",
      createdAt: "2025-12-31T23:40:00Z",
      startedAt: "2026-01-01T00:05:00Z",
      finishedAt: "2026-01-01T00:06:00Z",
      chargedCredits: 0,
      creditsPerDollar: 1e9,
      result: {},
      summary: {},
      ...over,
    }) as never;
  const state = {
    reviewRepositories: [{ id: "repo", budgetCents: 100 }],
    reviewProgress: {},
    reviewRuns: [
      run({
        id: "rerun",
        chargedCredits: 102_000_000 + 68_600_000,
        attempts: [
          {
            attempt: 1,
            status: "failed",
            startedAt: "2025-12-31T23:40:00Z",
            finishedAt: "2025-12-31T23:59:00Z",
            chargedCredits: 102_000_000,
          },
        ],
      }),
      run({
        id: "midnight",
        createdAt: "2026-01-31T23:58:00Z",
        startedAt: "2026-01-31T23:59:00Z",
        finishedAt: "2026-02-01T00:01:00Z",
        chargedCredits: 50_000_000,
      }),
      run({ id: "live", status: "running", finishedAt: null, chargedCredits: 10_000_000 }),
    ],
  } as never;
  const jan = monthSpend(state, "repo", Date.parse("2026-01-15T00:00:00Z"));
  // January: the re-run's own attempt only ($0.0686), not December's $0.102;
  // the midnight run is booked in February; the live run reserves $1 − $0.01.
  expect(jan.spentUsd).toBeCloseTo(0.0686, 10);
  expect(jan.reservedUsd).toBeCloseTo(0.99, 10);
  const feb = monthSpend(state, "repo", Date.parse("2026-02-10T00:00:00Z"));
  expect(feb.spentUsd).toBeCloseTo(0.05, 10);
  const dec = monthSpend(state, "repo", Date.parse("2025-12-15T00:00:00Z"));
  expect(dec.spentUsd).toBeCloseTo(0.102, 10);
});

test("the poll gives every open PR head on an every-push repository a run (backend main)", async () => {
  const sim = createConsoleSimulator();
  const request = (path: string) =>
    sim.handle(
      new Request("http://sim" + path, {
        headers: { "x-sim-run": "poll", "x-sim-scenario": "org-owner" },
      }),
    );
  try {
    const list = await (await request("/api/v5/review")).json();
    const repos = list.repositories as Array<{
      id: string;
      fullName: string;
      enabled: boolean;
      trigger?: string;
      reviewDrafts?: boolean;
    }>;
    let checked = 0;
    for (const repo of repos.filter((r) => r.enabled && (r.trigger ?? "auto") === "auto")) {
      const { pulls } = await (
        await request(`/api/v5/review/repositories/${repo.id}/pulls`)
      ).json();
      for (const pull of pulls as Array<{ number: number; headSha: string; draft: boolean }>) {
        if (pull.draft && !repo.reviewDrafts) continue;
        checked += 1;
        expect(
          (list.runs as Array<{ repositoryId: string; prNumber: number; headSha: string }>).some(
            (r) =>
              r.repositoryId === repo.id &&
              r.prNumber === pull.number &&
              r.headSha === pull.headSha,
          ),
          `${repo.fullName}#${pull.number}@${pull.headSha.slice(0, 7)} has a run`,
        ).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(3);
  } finally {
    sim.dispose();
  }
});

test("backend main: requestedBy on every trigger but poll, and posting a withheld finding", async () => {
  const sim = createConsoleSimulator();
  const request = (path: string, method = "GET") =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": "next-post",
          "x-sim-scenario": "org-owner",
        },
      }),
    );
  try {
    const list = await (await request("/api/v5/review")).json();
    const runs = list.runs as Array<{
      id: string;
      trigger?: string;
      requestedBy?: { kind?: string };
    }>;
    const mention = runs.filter((r) => r.trigger === "mention");
    const manual = runs.filter((r) => r.trigger === "manual");
    const poll = runs.filter((r) => (r.trigger ?? "poll") === "poll");
    expect(mention.length && manual.length && poll.length).toBeTruthy();
    expect(mention.every((r) => r.requestedBy?.kind === "github")).toBe(true);
    expect(manual.every((r) => r.requestedBy?.kind === "ditto")).toBe(true);
    expect(poll.every((r) => !r.requestedBy)).toBe(true);
    // Only the PR's newest review at its current head can post: #482's
    // current head is Ditto's push, reviewed by the poll.
    const stale = await (await request("/api/v5/review/runs/rv-run-482")).json();
    expect(stale.result.findings.some((f: { canPost?: boolean }) => f.canPost)).toBe(false);
    const staleHeld = stale.result.findings.find(
      (f: { status: string }) => f.status === "withheld",
    );
    const refused = await request(
      `/api/v5/review/runs/rv-run-482/findings/${staleHeld.id}/post`,
      "POST",
    );
    expect(refused.status).toBe(409);
    expect((await refused.json()).code).toBe("review_stale_head");
    const follow = runs.find(
      (r) => r.trigger === "autofix" && (r as { prNumber?: number }).prNumber === 482,
    )!;
    const detail = await (await request(`/api/v5/review/runs/${follow.id}`)).json();
    // A postable finding GitHub answers at once (below_confidence ones are
    // simulated as an ambiguous 202, covered by the pending test).
    const held = detail.result.findings.find(
      (f: { canPost?: boolean; withheldReason?: string }) =>
        f.canPost && f.withheldReason !== "below_confidence",
    );
    expect(held).toBeTruthy();
    // Verified at a low score, the below-confidence one is postable too; an
    // unverified finding never is.
    for (const f of detail.result.findings as Array<{
      canPost?: boolean;
      status: string;
      withheldReason?: string;
      verification?: { kind?: string };
    }>)
      if (f.status === "withheld" && f.verification?.kind === "unverified")
        expect(f.canPost).not.toBe(true);
    // Never postable: a verifier rejection, with its reason.
    const rejected = detail.result.findings.find(
      (f: { withheldReason?: string }) => f.withheldReason === "rejected_by_verifier",
    );
    if (rejected) {
      const no = await request(
        `/api/v5/review/runs/${follow.id}/findings/${rejected.id}/post`,
        "POST",
      );
      expect(no.status).toBe(409);
      expect((await no.json()).params.reason).toBe("rejected_by_verifier");
    }
    const posted = await request(
      `/api/v5/review/runs/${follow.id}/findings/${held.id}/post`,
      "POST",
    );
    expect(posted.status).toBe(200);
    const body = await posted.json();
    expect(body).toMatchObject({ alreadyPosted: false, postedBy: { name: "Pat Lee" } });
    expect(body.commentUrl).toMatch(/^https:\/\/github\.com\//);
    // Idempotent: the same post again answers with the same comment.
    const again = await (
      await request(`/api/v5/review/runs/${follow.id}/findings/${held.id}/post`, "POST")
    ).json();
    expect(again).toMatchObject({ alreadyPosted: true, commentUrl: body.commentUrl });
    const after = await (await request(`/api/v5/review/runs/${follow.id}`)).json();
    expect(after.result.findings.find((f: { id: string }) => f.id === held.id)).toMatchObject({
      status: "posted",
      postedBy: { name: "Pat Lee" },
    });
    // An ambiguous GitHub outcome (simulated for below-confidence findings):
    // 202 pending, not offered again, a second post waits.
    const low = after.result.findings.find(
      (f: { canPost?: boolean; withheldReason?: string }) =>
        f.canPost && f.withheldReason === "below_confidence",
    );
    if (low) {
      const pending = await request(
        `/api/v5/review/runs/${follow.id}/findings/${low.id}/post`,
        "POST",
      );
      expect(pending.status).toBe(202);
      expect(await pending.json()).toMatchObject({
        code: "review_finding_post_pending",
        status: "pending",
        retryAfterMs: 5000,
      });
      const view = await (await request(`/api/v5/review/runs/${follow.id}`)).json();
      const now = view.result.findings.find((f: { id: string }) => f.id === low.id);
      expect(now).toMatchObject({ postPending: true, status: "withheld" });
      expect(now.canPost).toBeUndefined();
      // Posting again confirms first: still unknown, so 202 again (never a second comment).
      const again = await request(
        `/api/v5/review/runs/${follow.id}/findings/${low.id}/post`,
        "POST",
      );
      expect(again.status).toBe(202);
      expect((await again.json()).code).toBe("review_finding_post_pending");
    }
    // Cancelled by: the first manager to cancel is kept (main, #3082).
    const queued = await (
      await request("/api/v5/review/repositories/rv-repo-router-api/pulls/477/review", "POST")
    ).json();
    await request(`/api/v5/review/runs/${queued.runId}/cancel`, "POST");
    const cancelled = await (await request(`/api/v5/review/runs/${queued.runId}`)).json();
    expect(cancelled.run).toMatchObject({ status: "cancelled", cancelledBy: { name: "Pat Lee" } });
  } finally {
    sim.dispose();
  }
  // Backend main has neither.
  const main = createConsoleSimulator();
  try {
    const detail = await (
      await main.handle(
        new Request("http://sim/api/v5/review/runs/rv-run-482", {
          headers: { "x-sim-run": "main-post", "x-sim-scenario": "org-owner" },
        }),
      )
    ).json();
    expect(detail.result.findings.some((f: { canPost?: boolean }) => f.canPost)).toBe(false);
  } finally {
    main.dispose();
  }
});

test("credits usage adds up to the same total in every grouping (DITTO-103 fidelity)", async () => {
  const sim = createConsoleSimulator();
  const omni = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
  const rows = async (groupBy: string) =>
    (
      await (
        await sim.handle(
          new Request(`http://sim/api/v5/companies/${omni}/usage?groupBy=${groupBy}`, {
            headers: { "x-sim-run": "usage", "x-sim-scenario": "org-owner" },
          }),
        )
      ).json()
    ).rows as { bucket: string; calls: number; dittoTokens: number }[];
  const totals = async (groupBy: string) => {
    const list = await rows(groupBy);
    return {
      calls: list.reduce((n, r) => n + r.calls, 0),
      ditto: list.reduce((n, r) => n + r.dittoTokens, 0),
    };
  };
  try {
    const member = await totals("member");
    for (const groupBy of ["endpoint", "provider", "leg"])
      expect(await totals(groupBy)).toEqual(member);
    // Backend main buckets by endpoint id (a UUID), never a slug; the console
    // names them. The Ditto Review endpoint's spend is in the ledger.
    const byEndpoint = await rows("endpoint");
    expect(byEndpoint.every((r) => r.bucket === "" || /^[0-9a-f-]{36}$/.test(r.bucket))).toBe(true);
    expect(byEndpoint.some((r) => r.bucket === "ditto-review-omniaura")).toBe(false);
    expect(byEndpoint.length).toBeGreaterThan(2);
    // A member sees only their own rows (GetCompanyUsage).
    const own = await (
      await sim.handle(
        new Request(`http://sim/api/v5/companies/${omni}/usage?groupBy=member`, {
          headers: { "x-sim-run": "usage-member", "x-sim-scenario": "org-member" },
        }),
      )
    ).json();
    expect((own.rows as { bucket: string }[]).map((r) => r.bucket)).toEqual(["uid-pat"]);
  } finally {
    sim.dispose();
  }
});

test("endpoint reasoning ceiling: typed field and providerOptions follow the backend contract", async () => {
  const sim = createConsoleSimulator();
  const request = (path: string, method = "GET", body?: unknown) =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": "reasoning-ceiling",
          "x-sim-scenario": "org-owner",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  try {
    const owned = await (await request("/api/v5/inference/endpoints")).json();
    const endpoint = owned.endpoints.find((e: { companyId: string }) => e.companyId);
    const path = `/api/v5/inference/endpoints/${endpoint.id}`;
    const patch = async (body: unknown) => {
      const response = await request(path, "PATCH", body);
      return {
        status: response.status,
        body: (response.status === 200 ? await response.json() : null) as {
          reasoningCeiling: string;
          providerOptions: Record<string, unknown>;
        } | null,
      };
    };
    // Malformed values are refused on either path, as the backend refuses them.
    for (const body of [
      { reasoningCeiling: "max" },
      { reasoningCeiling: ["high"] },
      { providerOptions: { ditto_reasoning_ceiling: "max" } },
      { providerOptions: { ditto_reasoning_ceiling: 3 } },
    ])
      expect((await patch(body)).status, JSON.stringify(body)).toBe(400);
    // The bag path normalizes and sets the typed field.
    const viaBag = await patch({ providerOptions: { ditto_reasoning_ceiling: " High " } });
    expect(viaBag.body?.reasoningCeiling).toBe("high");
    expect(viaBag.body?.providerOptions.ditto_reasoning_ceiling).toBe("high");
    // A bag that omits it keeps it.
    const kept = await patch({ providerOptions: { temperature: 0.3 } });
    expect(kept.body?.reasoningCeiling).toBe("high");
    expect(kept.body?.providerOptions.ditto_reasoning_ceiling).toBe("high");
    // "" clears it, through the bag or the typed field.
    const cleared = await patch({ providerOptions: { ditto_reasoning_ceiling: "" } });
    expect(cleared.body?.reasoningCeiling).toBe("");
    expect(cleared.body?.providerOptions).not.toHaveProperty("ditto_reasoning_ceiling");
    // Create resolves the bag the same way, and validates it.
    const created = await request("/api/v5/inference/endpoints", "POST", {
      slug: "ceiling-from-bag",
      providerOptions: { ditto_reasoning_ceiling: "Medium", temperature: 0.2 },
    });
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody.reasoningCeiling).toBe("medium");
    expect(createdBody.providerOptions).toEqual({
      ditto_reasoning_ceiling: "medium",
      temperature: 0.2,
    });
    const refused = await request("/api/v5/inference/endpoints", "POST", {
      slug: "ceiling-max",
      providerOptions: { ditto_reasoning_ceiling: "max" },
    });
    expect(refused.status).toBe(400);
    // providerOptions must be an object, as the backend requires, on either path.
    for (const providerOptions of ["x", 3, null, ["high"]]) {
      const create = await request("/api/v5/inference/endpoints", "POST", {
        slug: "ceiling-bad-options",
        providerOptions,
      });
      expect(create.status, `create ${JSON.stringify(providerOptions)}`).toBe(400);
      expect(
        (await patch({ reasoningCeiling: "high", providerOptions })).status,
        `patch ${JSON.stringify(providerOptions)}`,
      ).toBe(400);
    }
  } finally {
    sim.dispose();
  }
});

test("endpoint key selection: members cannot change it, and sharing copies the original key", async () => {
  const sim = createConsoleSimulator();
  const request = (scenario: string, path: string, method = "GET", body?: unknown) =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": `keys-${scenario}`,
          "x-sim-scenario": scenario,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  try {
    // A member who can use, but not manage, an organization endpoint.
    const listed = await (await request("org-member", "/api/v5/inference/endpoints")).json();
    const used = listed.endpoints.find(
      (e: { companyId: string; access?: { manage: boolean } }) =>
        e.companyId && e.access && !e.access.manage,
    );
    expect(used).toBeTruthy();
    const refused = await request("org-member", `/api/v5/inference/endpoints/${used.id}`, "PATCH", {
      providerKeyIds: [],
    });
    expect(refused.status).toBe(403);
    const owned = await (await request("org-owner", "/api/v5/inference/endpoints")).json();
    const managed = owned.endpoints.find((e: { companyId: string }) => e.companyId);
    const allowed = await request(
      "org-owner",
      `/api/v5/inference/endpoints/${managed.id}`,
      "PATCH",
      { providerKeyIds: [] },
    );
    expect(allowed.status).toBe(200);

    // A labelled key listed ahead of the original must not be what a share copies.
    const keys = (await (await request("personal", "/api/v5/key-storage")).json()).keys as {
      provider: string;
      label?: string;
      keyHint: string;
    }[];
    const original = keys.find((k) => k.provider === "openrouter" && !k.label)!;
    await request("personal", "/api/v5/key-storage", "DELETE", { providers: ["openrouter"] });
    await request("personal", "/api/v5/key-storage", "PUT", {
      keys: [{ provider: "openrouter", label: "Side", key: "sk-or-v1-labelled-dead" }],
    });
    await request("personal", "/api/v5/key-storage", "PUT", {
      keys: [{ provider: "openrouter", key: `sk-or-v1-original-${original.keyHint}` }],
    });
    const companies = (await (await request("personal", "/api/v5/companies")).json()).companies as {
      id: string;
      role: string;
    }[];
    const target = companies.find((c) => c.role === "owner" || c.role === "admin")!;
    await request("personal", `/api/v5/keys/openrouter/share/${target.id}`, "DELETE");
    const shared = await request("personal", "/api/v5/keys/openrouter/share", "POST", {
      companyId: target.id,
    });
    expect(shared.status).toBeLessThan(300);
    const vault = await (
      await request("personal", `/api/v5/companies/${target.id}/provider-keys`)
    ).json();
    const copy = vault.keys.filter(
      (k: { provider: string; source: string }) =>
        k.provider === "openrouter" && k.source === "shared",
    );
    expect(copy.map((k: { keyHint: string }) => k.keyHint)).toEqual([original.keyHint]);
  } finally {
    sim.dispose();
  }
});

test("a run held for contributor approval waits for an approval, not for spend room", () => {
  const now = Date.parse("2026-10-13T12:00:00Z");
  for (const [kind, requeued] of [
    ["spend_limit", true],
    ["approval_required", false],
  ] as const) {
    const state = createBaseState(() => now);
    // The newest run of a PR, as the sweep only looks at those.
    const run = [...state.reviewRuns].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )[0]!;
    Object.assign(run, {
      status: "skipped",
      skipKind: kind,
      finishedAt: new Date(now).toISOString(),
    });
    requeueSpendSkips(state, now);
    expect(run.status === "queued").toBe(requeued);
    if (!requeued) expect(run.skipKind).toBe("approval_required");
  }
});

test("with contributor approval, the poll holds an outside contributor's head as the backend does", () => {
  const now = Date.parse("2026-10-13T12:00:00Z");
  const state = createBaseState(() => now);
  state.reviewFeatures.contributorApproval = true;
  const repo = state.reviewRepositories.find(
    (r) =>
      r.enabled && (r.trigger ?? "auto") === "auto" && (state.reviewPulls[r.fullName] ?? []).length,
  )!;
  const pull = { ...state.reviewPulls[repo.fullName]![0]!, number: 9901, headSha: "f".repeat(40) };
  const outside = { ...pull, authorAssociation: "FIRST_TIME_CONTRIBUTOR" };
  // The decision, per setting: auto holds on a public repository only.
  const publicRepo = { ...repo, fullName: "pat-lee/docs-site" };
  expect(holdsForApproval({ ...publicRepo, contributorApproval: "auto" }, outside)).toBe(true);
  expect(
    holdsForApproval(
      { ...repo, fullName: "pat-lee/router-api", contributorApproval: "auto" },
      outside,
    ),
  ).toBe(false);
  expect(holdsForApproval({ ...repo, contributorApproval: "off" }, outside)).toBe(false);
  expect(holdsForApproval(repo, pull)).toBe(false); // a member's PR
  expect(
    holdsForApproval({ ...repo, contributorApproval: "first_time_contributors" }, {
      ...pull,
      authorAssociation: "CONTRIBUTOR",
    } as typeof pull),
  ).toBe(false);
  expect(
    holdsForApproval({ ...repo, contributorApproval: "all_outside_collaborators" }, {
      ...pull,
      authorAssociation: "CONTRIBUTOR",
    } as typeof pull),
  ).toBe(true);
  // The poll: held, skipped before any model, never re-queued by the spend sweep.
  repo.contributorApproval = "first_time_contributors";
  state.reviewPulls[repo.fullName]!.push(outside);
  pollOpenPulls(state, now);
  pollOpenPulls(state, now + 5 * 60_000);
  const run = state.reviewRuns.find((r) => r.prNumber === 9901)!;
  expect(run.status).toBe("skipped");
  expect(run.skipKind).toBe("approval_required");
  requeueSpendSkips(state, now + 5 * 60_000);
  expect(run.status).toBe("skipped");
});

test("skip rules are capability gated and malformed lists return validation responses", async () => {
  const sim = createConsoleSimulator();
  const request = (scenario: string, route: string, method = "GET", body?: unknown) =>
    sim.handle(
      new Request("http://sim" + route, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": `skip-contract-${scenario}`,
          "x-sim-scenario": scenario,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  try {
    const legacy = await (await request("org-owner", "/api/v5/review")).json();
    expect(legacy.repositories.every((r: Record<string, unknown>) => !("skipRules" in r))).toBe(
      true,
    );
    const supported = await (await request("review-skip-rules", "/api/v5/review")).json();
    const repo = supported.repositories[0];
    expect(repo.skipRules).toEqual({});
    for (const rules of [
      { authors: "dependabot[bot]" },
      { labels: [3] },
      { labels: null },
      { bots: "yes" },
      [],
      { author: ["typo"] },
    ]) {
      const response = await request("review-skip-rules", "/api/v5/review/repositories", "PUT", {
        ...repo,
        skipRules: rules,
      });
      expect(response.status).toBe(400);
    }
    const saved = await request("review-skip-rules", "/api/v5/review/repositories", "PUT", {
      ...repo,
      skipRules: { authors: ["dependabot[bot]"] },
    });
    expect(saved.status).toBe(200);
    expect((await saved.json()).skipRules.authors).toEqual(["dependabot[bot]"]);
  } finally {
    sim.dispose();
  }
});

test("automatic skip rules exclude matching PRs while explicit requests override them", async () => {
  const now = Date.parse("2026-10-13T12:00:00Z");
  const state = createBaseState(() => now);
  state.reviewFeatures.skipRules = true;
  const repo = state.reviewRepositories.find(
    (r) => r.enabled && !r.companyId && (state.reviewPulls[r.fullName] ?? []).length,
  )!;
  repo.skipRules = { authors: ["dependabot[bot]"] };
  const original = state.reviewPulls[repo.fullName]![0]!;
  const matching = {
    ...original,
    number: 9902,
    headSha: "c".repeat(40),
    author: "dependabot[bot]",
  };
  const human = { ...original, number: 9903, headSha: "d".repeat(40), author: "human" };
  state.reviewPulls[repo.fullName]!.push(matching, human);
  pollOpenPulls(state, now);
  expect(state.reviewRuns.some((r) => r.prNumber === 9902)).toBe(false);
  expect(state.reviewRuns.some((r) => r.prNumber === 9903)).toBe(true);
  const response = await handleConsoleRequest(
    new Request(`http://sim/api/v5/review/repositories/${repo.id}/pulls/9902/review`, {
      method: "POST",
    }),
    state,
  );
  expect(response.status).toBe(202);
  expect(state.reviewRuns.find((r) => r.prNumber === 9902)?.trigger).toBe("manual");
  expect(repo.skipRules).toEqual({ authors: ["dependabot[bot]"] });
});

test("a backend without skip rules preserves malformed stored policy on unrelated saves", async () => {
  const state = createBaseState();
  const repo = state.reviewRepositories.find((r) => !r.companyId)!;
  const malformed = { authors: "legacy" };
  Object.assign(repo, { skipRules: malformed });
  const response = await handleConsoleRequest(
    new Request("http://sim/api/v5/review/repositories", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...repo, skipRules: { authors: ["ignored"] } }),
    }),
    state,
  );
  expect(response.status).toBe(200);
  expect(await response.json()).not.toHaveProperty("skipRules");
  expect(repo.skipRules).toEqual(malformed);
});

test("malformed stored skip rules stop automatic discovery without crashing reads or explicit review", async () => {
  const now = Date.parse("2026-10-13T12:00:00Z");
  const state = createBaseState(() => now);
  state.reviewFeatures.skipRules = true;
  const repo = state.reviewRepositories.find(
    (r) => r.enabled && !r.companyId && (state.reviewPulls[r.fullName] ?? []).length,
  )!;
  const pull = { ...state.reviewPulls[repo.fullName]![0]!, number: 9904, headSha: "e".repeat(40) };
  state.reviewPulls[repo.fullName]!.push(pull);
  Object.assign(repo, { skipRules: { authors: "legacy" } });
  expect(() => pollOpenPulls(state, now)).not.toThrow();
  expect(state.reviewRuns.some((r) => r.prNumber === 9904)).toBe(false);
  expect(repo.lastError).toContain("skip rules");
  expect((await handleConsoleRequest(new Request("http://sim/api/v5/review"), state)).status).toBe(
    200,
  );
  const response = await handleConsoleRequest(
    new Request(`http://sim/api/v5/review/repositories/${repo.id}/pulls/9904/review`, {
      method: "POST",
    }),
    state,
  );
  expect(response.status).toBe(202);
  expect(state.reviewRuns.find((r) => r.prNumber === 9904)?.trigger).toBe("manual");
});

test("skip-rule settings accept valid policies beyond the legacy body limit", async () => {
  const state = createBaseState();
  state.reviewFeatures.skipRules = true;
  const repo = state.reviewRepositories.find((r) => !r.companyId)!;
  const skipRules = Object.fromEntries(
    ["authors", "labels", "titles", "headBranches", "baseBranches"].map((key) => [
      key,
      Array(50).fill("x".repeat(200)),
    ]),
  );
  const body = JSON.stringify({ ...repo, skipRules });
  expect(new TextEncoder().encode(body).length).toBeGreaterThan(32_768);
  const response = await handleConsoleRequest(
    new Request("http://sim/api/v5/review/repositories", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body,
    }),
    state,
  );
  expect(response.status).toBe(200);
  expect((await response.json()).skipRules).toEqual(skipRules);
});

test("DELETE archives an endpoint, ?archived=true lists it, unarchive restores it", async () => {
  const sim = createConsoleSimulator();
  const request = (path: string, method = "GET", body?: unknown) =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": "endpoint-archive",
          "x-sim-scenario": "personal",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  type Listed = { endpoints: { id: string; slug: string; archivedAt?: string }[]; used: number };
  const live = async () => (await (await request("/api/v5/inference/endpoints")).json()) as Listed;
  const archived = async () =>
    (await (await request("/api/v5/inference/endpoints?archived=true")).json()) as Listed;
  try {
    const created = (await (
      await request("/api/v5/inference/endpoints", "POST", { slug: "archive-me" })
    ).json()) as { id: string };
    const before = await live();
    expect((await archived()).endpoints).toEqual([]);

    expect((await request(`/api/v5/inference/endpoints/${created.id}`, "DELETE")).status).toBe(204);
    const afterArchive = await live();
    expect(afterArchive.endpoints.some((e) => e.id === created.id)).toBe(false);
    // The slot is freed.
    expect(afterArchive.used).toBe(before.used - 1);
    const listed = await archived();
    expect(listed.endpoints.map((e) => e.slug)).toEqual(["archive-me"]);
    expect(listed.endpoints[0]!.archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // Live endpoints never carry archivedAt.
    expect(afterArchive.endpoints.every((e) => e.archivedAt === undefined)).toBe(true);

    // A live endpoint took the slug meanwhile: 409 endpoint_slug_taken.
    const squatter = (await (
      await request("/api/v5/inference/endpoints", "POST", { slug: "archive-me" })
    ).json()) as { id: string };
    const taken = await request(`/api/v5/inference/endpoints/${created.id}/unarchive`, "POST");
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ code: "endpoint_slug_taken" });
    expect((await archived()).endpoints).toHaveLength(1);

    // Archive the squatter, then the original restores without archivedAt.
    await request(`/api/v5/inference/endpoints/${squatter.id}`, "DELETE");
    const restored = await request(`/api/v5/inference/endpoints/${created.id}/unarchive`, "POST");
    expect(restored.status).toBe(200);
    const body = (await restored.json()) as { id: string; slug: string; archivedAt?: string };
    expect(body).toMatchObject({ id: created.id, slug: "archive-me" });
    expect(body.archivedAt).toBeUndefined();
    expect((await live()).endpoints.some((e) => e.id === created.id)).toBe(true);
    expect((await archived()).endpoints.map((e) => e.id)).toEqual([squatter.id]);

    // Restoring what is not archived (or unknown) is a 404.
    expect(
      (await request(`/api/v5/inference/endpoints/${created.id}/unarchive`, "POST")).status,
    ).toBe(404);
    expect((await request("/api/v5/inference/endpoints/nope/unarchive", "POST")).status).toBe(404);
  } finally {
    sim.dispose();
  }
});

test("unarchive answers 402 when no endpoint slot is free", async () => {
  const state = createBaseState(() => 0);
  const call = (path: string, method = "GET", body?: unknown) =>
    handleConsoleRequest(
      new Request("http://sim" + path, {
        method,
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      state,
    );
  const own = state.endpoints.find((e) => !e.companyId && e.createdByUid === state.user.userID)!;
  expect(own).toBeTruthy();
  expect((await call(`/api/v5/inference/endpoints/${own.id}`, "DELETE")).status).toBe(204);
  // Fill every live slot (the mock plan allows 10).
  for (let i = 0; state.endpoints.length < 10; i += 1)
    await call("/api/v5/inference/endpoints", "POST", { slug: `filler-${i}` });
  const refused = await call(`/api/v5/inference/endpoints/${own.id}/unarchive`, "POST");
  expect(refused.status).toBe(402);
  expect(state.archivedEndpoints.map((e) => e.id)).toEqual([own.id]);
});

test("organization archived list is scoped to that organization", async () => {
  const state = createBaseState(() => 0);
  const call = (path: string, method = "GET") =>
    handleConsoleRequest(new Request("http://sim" + path, { method }), state);
  const org = state.endpoints.find((e) => e.companyId)!;
  expect((await call(`/api/v5/inference/endpoints/${org.id}`, "DELETE")).status).toBe(204);
  const scoped = (await (
    await call(`/api/v5/inference/endpoints?archived=true&company=${org.companyId}`)
  ).json()) as { endpoints: { id: string }[] };
  expect(scoped.endpoints.map((e) => e.id)).toEqual([org.id]);
  const personal = (await (await call("/api/v5/inference/endpoints?archived=true")).json()) as {
    endpoints: { id: string }[];
  };
  expect(personal.endpoints).toEqual([]);
});

test("an organization manager archives an org endpoint that has no access policy of its own", async () => {
  const state = createBaseState(() => 0);
  const call = (path: string, method = "GET") =>
    handleConsoleRequest(new Request("http://sim" + path, { method }), state);
  const org = state.endpoints.find((e) => e.companyId)!;
  (org as { accessPolicy?: unknown }).accessPolicy = null;
  expect((await call(`/api/v5/inference/endpoints/${org.id}`, "DELETE")).status).toBe(204);
  expect((await call(`/api/v5/inference/endpoints/${org.id}/unarchive`, "POST")).status).toBe(200);
});

test("company mutations enforce ownership and reject invalid transfers", async () => {
  const state = createBaseState();
  const owner = state.companies.find((c) => c.kind === "company" && c.role === "owner")!;
  const member = state.companies.find((c) => c.role === "member")!;
  const post = (path: string, data: unknown) =>
    handleConsoleRequest(
      new Request("http://sim/api/v5/" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      }),
      state,
    );
  const before = JSON.stringify(state.companies);
  for (const [source, target] of [
    [owner, member],
    [member, owner],
  ] as const) {
    expect(
      (await post(`companies/${source.id}/merge`, { targetCompanyId: target.id })).status,
    ).toBe(403);
  }
  expect(JSON.stringify(state.companies)).toBe(before);
  for (const tokens of [0, -1, 1.5, "10"]) {
    expect((await post(`companies/${owner.id}/credits/transfer`, { tokens })).status).toBe(400);
  }
  const graph = state.apps.find((app) => app.kind === "graph")!;
  expect((await post(`graphs/${graph.appID}/promote`, { companyId: member.id })).status).toBe(403);
  expect(graph.kind).toBe("graph");
});

test("a GET cannot reset simulator runs", async () => {
  const sim = createConsoleSimulator();
  try {
    expect((await sim.handle(new Request("http://sim/__sim/reset?scenario=all"))).status).toBe(405);
  } finally {
    sim.dispose();
  }
});

test("personal endpoints and organization moves respect the current account", async () => {
  const state = createBaseState();
  const personal = state.endpoints.find((e) => !e.companyId)!;
  const org = state.endpoints.find((e) => e.companyId)!;
  const request = (id: string, method: string) =>
    handleConsoleRequest(
      new Request("http://sim/api/v5/inference/endpoints/" + id, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
      state,
    );
  personal.createdByUid = "another-account";
  expect((await request(personal.id, "PATCH")).status).toBe(404);
  const source = state.companies.find((c) => c.id === org.companyId)!;
  source.role = "";
  expect((await request(org.id + "/keys", "POST")).status).toBe(404);
  expect((await request(org.id + "/keys/key", "DELETE")).status).toBe(404);
  source.role = "member";
  const before = JSON.stringify(state.endpointAccess);
  const member = state.members[source.id]!.find((m) => m.status === "active")!;
  const url =
    "http://sim/api/v5/inference/endpoints/" + org.id + "/access/members/" + member.userUid;
  expect((await handleConsoleRequest(new Request(url), state)).ok).toBe(false);
  expect(JSON.stringify(state.endpointAccess)).toBe(before);
  expect((await request(org.id + "/move", "POST")).status).toBe(403);
  expect(org.companyId).toBe(source.id);
});
