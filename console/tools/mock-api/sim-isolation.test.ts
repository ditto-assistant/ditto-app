// @vitest-environment node
import { expect, test } from "vitest";
import { createConsoleSimulator, DEFAULT_CLOCK_AT } from "./server";

/**
 * QA round 12 (copy, simulator bugs): a dismissal or a post in one world
 * never shows up in another (another run, a reset, another scenario, or
 * another simulator instance), and every world clock starts mid-month
 * except the boundary scenario's.
 */
const client = (sim: ReturnType<typeof createConsoleSimulator>, run: string, scenario: string) => {
  const call = async (path: string, method = "GET", body?: unknown) =>
    (
      await sim.handle(
        new Request(`http://sim${path}`, {
          method,
          headers: {
            "content-type": "application/json",
            "x-sim-run": run,
            "x-sim-scenario": scenario,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      )
    ).json();
  return call;
};

test("a dismissal stays in its own world: other runs, resets, scenarios and instances", async () => {
  const a = createConsoleSimulator();
  const b = createConsoleSimulator();
  try {
    const one = client(a, "one", "org-owner");
    const detail = (await one("/api/v5/review/runs/rv-run-1307")) as {
      result: { findings: { id: string; status: string; dismissed?: boolean }[] };
    };
    const target = detail.result.findings.find((f) => f.status === "posted")!;
    await one(`/api/v5/review/runs/rv-run-1307/findings/${target.id}/dismiss`, "POST", {
      reason: "leak check",
    });
    const dismissedIn = async (call: ReturnType<typeof client>) =>
      (
        (await call("/api/v5/review/runs/rv-run-1307")) as {
          result: { findings: { id: string; dismissed?: boolean }[] };
        }
      ).result.findings.find((f) => f.id === target.id)?.dismissed === true;
    expect(await dismissedIn(one)).toBe(true);
    // Another run of the same scenario, the same scenario in another
    // instance, and another scenario: untouched.
    expect(await dismissedIn(client(a, "two", "org-owner"))).toBe(false);
    expect(await dismissedIn(client(b, "one", "org-owner"))).toBe(false);
    expect(await dismissedIn(client(a, "three", "org-owner"))).toBe(false);
    // A reset of the scenario starts a fresh world.
    await a.handle(new Request("http://sim/__sim/reset?scenario=org-owner", { method: "POST" }));
    expect(await dismissedIn(one)).toBe(false);
  } finally {
    a.dispose();
    b.dispose();
  }
});

test("worlds start mid-month; the boundary scenario ten seconds before February", async () => {
  const sim = createConsoleSimulator();
  try {
    const now = async (scenario: string) =>
      Date.parse(
        String(
          ((await client(sim, `clock-${scenario}`, scenario)("/__sim/state")) as { now: string })
            .now,
        ),
      );
    const mid = await now("org-owner");
    expect(Math.abs(mid - Date.parse(DEFAULT_CLOCK_AT))).toBeLessThan(60_000);
    const edge = await now("month-boundary");
    expect(Date.parse("2026-02-01T00:00:00Z") - edge).toBeGreaterThan(0);
    expect(Date.parse("2026-02-01T00:00:00Z") - edge).toBeLessThan(60_000);
  } finally {
    sim.dispose();
  }
});
