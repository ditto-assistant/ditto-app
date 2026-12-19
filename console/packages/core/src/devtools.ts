import { initPulse } from "@omniaura/solid-pulse";
import { mountPanel } from "@omniaura/solid-pulse/panel";
import { attachQueryClient } from "@omniaura/solid-pulse/query";
import { tanstackQueryTab } from "@omniaura/solid-pulse/tanstack";
import { attachScenarioCommands } from "@omniaura/scenario-sim/pulse";
import { queryClient } from "./query-client";
import {
  clearSimulatorRequestFaultOverrides,
  installSimulatorControls,
  reloadClean,
  syncSimulatorControlsFromStatus,
  type SimulatorFailMode,
  type SimulatorRunStatus,
} from "./simulator";

type CommandResult = { ok: true; value: unknown } | { ok: false; error: string };
let installed: ReturnType<typeof initPulse> | undefined;

function isStatus(value: unknown): value is SimulatorRunStatus {
  return !!value && typeof value === "object";
}

function faultMode(value: unknown): SimulatorFailMode | null {
  return value === "off" || value === "data" || value === "all" ? value : null;
}

/** Shared panel and CLI for both consoles, including built simulator QA. */
export function installConsoleDevtools() {
  if (installed) return installed;
  const controls = installSimulatorControls();
  const pulse = initPulse({
    storageKey: "ditto:console:devtools:preferences",
    bridge: import.meta.env.DEV,
    features: {
      solid: false,
      dom: false,
      network: false,
      query: false,
      flash: false,
      queryOverlay: false,
    },
  });
  attachQueryClient(pulse, queryClient);
  installed = pulse;
  let queue: Promise<unknown> = Promise.resolve();
  let stopped = false;
  let controlError = "";
  const intentKey = "ditto:sim:explicit-faults";
  let saved: { latencyMs?: number | null; fail?: SimulatorFailMode | null } = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(intentKey) ?? "{}");
  } catch {
    /* unavailable storage */
  }
  let explicitLatency =
    controls.latencyMs ??
    (typeof saved?.latencyMs === "number" &&
    Number.isFinite(saved.latencyMs) &&
    saved.latencyMs >= 0
      ? saved.latencyMs
      : null);
  let explicitFail = controls.fail ?? faultMode(saved?.fail);
  const saveIntent = () => {
    try {
      sessionStorage.setItem(
        intentKey,
        JSON.stringify({ latencyMs: explicitLatency, fail: explicitFail }),
      );
    } catch {
      /* unavailable storage */
    }
  };
  saveIntent();
  const refreshRunStatus = async () => {
    return (await pulse.run("scenario.status", { run: controls.run })) as CommandResult;
  };
  const transport: typeof fetch = (input, init) => {
    const url = new URL(String(input));
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as { run?: string }) : undefined;
    const run = body?.run ?? url.searchParams.get("run") ?? controls.run;
    const legacy = new Headers(init?.headers).get("x-console-legacy-fault") === "1";
    const request = queue.then(async () => {
      const method = init?.method?.toUpperCase() ?? "GET";
      if (legacy && controls.run === run) {
        // Ensure a newly switched compatibility run is bound to its requested
        // scenario before /faults (the engine otherwise creates the default).
        await fetch(controls.apiBase + "/__sim/state", { headers: controls.headers() });
      }
      const headers = new Headers(init?.headers);
      headers.delete("x-console-legacy-fault");
      const response = await fetch(input, { ...init, headers });
      if (stopped || controls.run !== run) return response;
      if (
        response.ok &&
        method === "GET" &&
        url.pathname.endsWith("/status") &&
        url.searchParams.get("run") === run
      ) {
        const status = await response.clone().json();
        if (isStatus(status) && controls.run === run && !stopped)
          syncSimulatorControlsFromStatus(status);
        controlError = "";
      }
      if (response.ok && method !== "GET") {
        if (url.pathname.endsWith("/faults") || url.pathname.endsWith("/reset")) {
          clearSimulatorRequestFaultOverrides();
          if (!legacy) {
            explicitLatency = null;
            explicitFail = null;
            saveIntent();
          }
        }
        if (url.pathname.endsWith("/select")) {
          explicitLatency = null;
          explicitFail = null;
          saveIntent();
          clearSimulatorRequestFaultOverrides();
          const result = (await response.clone().json()) as { scenario: string };
          controls.setScenario(result.scenario, { reload: false, preserveRun: true });
          const status = await fetch(
            controls.apiBase + "/__sim/status?run=" + encodeURIComponent(run),
          );
          if (status.ok && controls.run === run && !stopped)
            syncSimulatorControlsFromStatus(await status.json());
          void queryClient.resetQueries();
        } else if (url.pathname.endsWith("/reset") || url.pathname.endsWith("/faults")) {
          if (url.pathname.endsWith("/faults")) {
            const result = (await response.clone().json()) as {
              latencyMs?: number;
              failMode?: SimulatorFailMode;
            };
            controls.latencyMs =
              typeof result.latencyMs === "number" && result.latencyMs > 0
                ? result.latencyMs
                : null;
            controls.fail = faultMode(result.failMode ?? null);
          }
          void queryClient.resetQueries();
          const status = await fetch(
            controls.apiBase + "/__sim/status?run=" + encodeURIComponent(run),
          );
          if (status.ok) {
            const value = await status.json();
            if (!stopped && controls.run === run) syncSimulatorControlsFromStatus(value);
          }
        } else if (
          url.pathname.endsWith("/overrides") ||
          url.pathname.endsWith("/clock") ||
          url.pathname.endsWith("/step")
        ) {
          const status = await fetch(
            controls.apiBase + "/__sim/status?run=" + encodeURIComponent(run),
          );
          if (status.ok) {
            const value = await status.json();
            if (!stopped && controls.run === run) syncSimulatorControlsFromStatus(value);
          }
        }
      }
      return response;
    });
    queue = request.catch((error: unknown) => {
      controlError = String(error);
    });
    return request;
  };
  attachScenarioCommands(pulse, {
    kind: "remote",
    controlUrl: controls.apiBase + "/__sim",
    get run() {
      return controls.run;
    },
    fetch: transport,
  });
  const applyLegacyFault = async (
    patch: { latencyMs?: number; failMode?: SimulatorFailMode },
    reload = false,
  ) => {
    const response = await transport(controls.apiBase + "/__sim/faults", {
      method: "POST",
      headers: { "content-type": "application/json", "x-console-legacy-fault": "1" },
      body: JSON.stringify({ run: controls.run, ...patch }),
    });
    if (!response.ok) throw new Error("Simulator fault update failed: " + response.status);
    controlError = "";
    if (reload) reloadClean();
  };
  const activeScenario = () =>
    controls.scenarios.find((scenario) => scenario.name === controls.scenario);
  let catalogue: ReturnType<typeof controls.listScenarios> | undefined;
  const loadCatalogue = () =>
    (catalogue ??= controls.listScenarios().catch((error: unknown) => {
      catalogue = undefined;
      throw error;
    }));
  void loadCatalogue().catch((error: unknown) => {
    controlError = String(error);
  });
  const legacySetLatency = controls.setLatency.bind(controls);
  controls.setLatency = async (ms, options) => {
    explicitLatency = ms;
    saveIntent();
    legacySetLatency(ms, { reload: false });
    try {
      await loadCatalogue();
      await applyLegacyFault(
        { latencyMs: ms ?? activeScenario()?.latencyMs ?? 0 },
        options?.reload !== false,
      );
    } catch (error) {
      controlError = String(error);
    }
  };
  const legacySetFail = controls.setFail.bind(controls);
  controls.setFail = async (mode, options) => {
    explicitFail = mode;
    saveIntent();
    legacySetFail(mode, { reload: false });
    try {
      await loadCatalogue();
      await applyLegacyFault(
        { failMode: mode ?? activeScenario()?.fail ?? "off" },
        options?.reload !== false,
      );
    } catch (error) {
      controlError = String(error);
    }
  };
  const legacySetScenario = controls.setScenario.bind(controls);
  controls.setScenario = (name, options) => {
    if (options?.preserveRun) {
      legacySetScenario(name, options);
      return;
    }
    legacySetLatency(explicitLatency, { reload: false });
    legacySetFail(explicitFail, { reload: false });
    legacySetScenario(name, options);
    if (options?.reload === false)
      void loadCatalogue()
        .then(() =>
          applyLegacyFault({
            latencyMs: explicitLatency ?? activeScenario()?.latencyMs ?? 0,
            failMode: explicitFail ?? activeScenario()?.fail ?? "off",
          }),
        )
        .catch((error: unknown) => {
          controlError = String(error);
        });
  };
  const legacyReset = controls.reset.bind(controls);
  controls.reset = async (options) => {
    const result = await pulse.run("scenario.reset", { run: controls.run });
    if (!result.ok) throw new Error(result.error);
    if (options?.reload !== false) reloadClean();
  };
  pulse.controller.register(
    {
      name: "console.refresh",
      summary: "Refetch or reset active console queries.",
      args: { mode: "refetch|reset" },
    },
    (args) => controls.refreshQueries(args.mode === "reset" ? "reset" : "refetch"),
  );
  const statusLabel = () => {
    // Round 17: without ?scenario= the page shows this browser's scenario (the
    // default, or the last one chosen here), so say where it comes from.
    const fromUrl =
      typeof window !== "undefined" && new URLSearchParams(window.location.search).has("scenario");
    const parts = [
      fromUrl
        ? `Simulator: ${controls.scenario}`
        : `Simulator: ${controls.scenario} (this browser's; add ?scenario= to choose)`,
    ];
    if (controlError) parts.push("mock unavailable");
    if (controls.latencyMs !== null) parts.push(`${controls.latencyMs} ms`);
    if (controls.fail && controls.fail !== "off") parts.push(`fail ${controls.fail}`);
    return parts.join(" · ");
  };
  mountPanel(pulse, {
    position: "top-right",
    launcherInset: { top: 68 },
    storageKey: "ditto:console:devtools:corner",
    statusLabel,
    queryDevtools: tanstackQueryTab({
      client: queryClient,
      panelProps: { style: { height: "360px" }, theme: "dark" },
      load: async () => {
        const [{ SolidQueryDevtoolsPanel }, { render }] = await Promise.all([
          import("@tanstack/solid-query-devtools"),
          import("solid-js/web"),
        ]);
        return {
          Panel: (props) => SolidQueryDevtoolsPanel({ ...props, client: queryClient }),
          render: (code, element) => render(code as () => import("solid-js").JSX.Element, element),
        };
      },
    }),
  });
  if (controls.latencyMs !== null || controls.fail !== null) {
    void applyLegacyFault({
      ...(controls.latencyMs !== null ? { latencyMs: controls.latencyMs } : {}),
      ...(controls.fail !== null ? { failMode: controls.fail } : {}),
    }).catch((error: unknown) => {
      controlError = String(error);
    });
  } else {
    void refreshRunStatus();
  }
  let polling = false;
  const poll = setInterval(() => {
    if (!stopped && !polling) {
      polling = true;
      const headers = controls.headers();
      const latency = headers["X-Sim-Latency"];
      const fail = faultMode(headers["X-Sim-Fail"]);
      const refresh =
        latency !== undefined || fail !== null
          ? applyLegacyFault({
              ...(latency !== undefined ? { latencyMs: Number(latency) } : {}),
              ...(fail !== null ? { failMode: fail } : {}),
            })
          : refreshRunStatus();
      void refresh
        .catch((error: unknown) => {
          controlError = String(error);
        })
        .finally(() => {
          polling = false;
        });
    }
  }, 2000);
  pulse.onDestroy(() => {
    stopped = true;
    clearInterval(poll);
    controls.setLatency = legacySetLatency;
    controls.setFail = legacySetFail;
    controls.setScenario = legacySetScenario;
    controls.reset = legacyReset;
    installed = undefined;
  });
  return pulse;
}
if (import.meta.hot) import.meta.hot.dispose(() => installed?.destroy());
