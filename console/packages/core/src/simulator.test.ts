import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The simulator's controls read the scenario from the URL and keep the mock
// world's run id per tab (sessionStorage) and per scenario across tabs
// (localStorage). Each test installs fresh controls in a fresh module.
async function install(search: string) {
  window.history.replaceState(null, "", `/${search}`);
  delete (window as { __sim?: unknown }).__sim;
  vi.resetModules();
  vi.stubEnv("VITE_SIMULATOR", "true");
  const sim = await import("./simulator");
  return { controls: sim.installSimulatorControls(), headers: sim.simulatorHeaders };
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  delete (window as { __sim?: unknown }).__sim;
});

describe("simulator run slots", () => {
  it("joins the run another tab started for the same scenario", async () => {
    localStorage.setItem("ditto:sim:run:personal", "shared-personal");
    const { controls, headers } = await install("?scenario=personal");
    expect(controls.run).toBe("shared-personal");
    expect(headers()["X-Sim-Run"]).toBe("shared-personal");
  });

  it("never carries a tab's run into another scenario, or into that scenario's shared slot", async () => {
    // This tab was on org-owner with its own world.
    sessionStorage.setItem("ditto:sim:scenario", "org-owner");
    sessionStorage.setItem("ditto:sim:run:org-owner", "run-org-owner");
    localStorage.setItem("ditto:sim:run:personal", "shared-personal");
    const { controls, headers } = await install("?scenario=personal");
    expect(controls.run).toBe("shared-personal");
    expect(localStorage.getItem("ditto:sim:run:personal")).toBe("shared-personal");
    expect(headers()["X-Sim-Scenario"]).toBe("personal");
    expect(headers()["X-Sim-Run"]).toBe("shared-personal");
  });

  it("starts a new world for a scenario no tab has used, without touching the old one", async () => {
    sessionStorage.setItem("ditto:sim:scenario", "org-owner");
    sessionStorage.setItem("ditto:sim:run:org-owner", "run-org-owner");
    localStorage.setItem("ditto:sim:run:org-owner", "run-org-owner");
    const { controls } = await install("?scenario=empty-org");
    expect(controls.run).not.toBe("run-org-owner");
    expect(localStorage.getItem("ditto:sim:run:empty-org")).toBe(controls.run);
    expect(localStorage.getItem("ditto:sim:run:org-owner")).toBe("run-org-owner");
  });

  it("switching scenario gives the new scenario a fresh shared run", async () => {
    const { controls } = await install("?scenario=org-owner");
    const before = controls.run;
    controls.setScenario("personal", { reload: false });
    expect(controls.run).not.toBe(before);
    expect(localStorage.getItem("ditto:sim:run:personal")).toBe(controls.run);
    expect(localStorage.getItem("ditto:sim:run:org-owner")).toBe(before);
    expect(controls.headers()["X-Sim-Run"]).toBe(controls.run);
  });
});

describe("simulator scenario in a new tab", () => {
  it("opens where the last tab chose, not the default (a member's link stays a member's)", async () => {
    await install("?scenario=org-member");
    // A new tab: no sessionStorage, no ?scenario in the link.
    sessionStorage.clear();
    const { headers } = await install("");
    expect(headers()["X-Sim-Scenario"]).toBe("org-member");
  });
});
