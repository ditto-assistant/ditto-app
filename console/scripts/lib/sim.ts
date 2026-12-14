import { createServer } from "node:net";
/**
 * Shared plumbing for the simulator runner, the simulator smoke test and the
 * Chrome QA harness: stable ports, child-process helpers and scenario access.
 */
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import type { ConsoleName, Scenario } from "../../tools/mock-api/scenarios";

export const root = resolve(import.meta.dir, "../..");

/** Long-running simulator ports (distinct from `dev:*` 3100/3200 and `mock-api` 3400). */
export const SIM_PORTS = { mock: 3450, admin: 3150, platform: 3250 } as const;
/** Ports the smoke test uses so it can run beside a live simulator. */
const portOffset = Number(process.env.QA_PORT_OFFSET || 0);
export const SIM_TEST_PORTS = {
  mock: 3459 + portOffset,
  admin: 3159 + portOffset,
  platform: 3259 + portOffset,
} as const;

export type AppName = "admin" | "platform";
export const APPS: readonly AppName[] = ["admin", "platform"];

/** The console name a scenario's QA metadata uses for each app package. */
export const consoleOf: Record<AppName, ConsoleName> = { admin: "admin", platform: "developer" };

export type Child = { name: string; proc: ReturnType<typeof Bun.spawn>; stop: () => void };

/** Terminal noise that is never actionable: Node deprecation notes and Vite's browser-console relay. */
const NOISE = /DeprecationWarning|--trace-deprecation|\[vite\] \(client\) \[console\./;

function pipe(stream: ReadableStream<Uint8Array> | null | number, prefix: string, quiet: boolean) {
  if (!stream || typeof stream === "number") return;
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of stream as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim() || NOISE.test(line) || (quiet && !/error|Error|EADDRINUSE/.test(line)))
          continue;
        console.log(`${prefix} ${line}`);
      }
    }
    if (buffer.trim() && !NOISE.test(buffer) && !quiet) console.log(`${prefix} ${buffer}`);
  })();
}

function spawn(
  name: string,
  cmd: string[],
  options: { cwd?: string; env?: Record<string, string | undefined>; quiet?: boolean },
): Child {
  const proc = Bun.spawn(cmd, {
    cwd: options.cwd ?? root,
    env: { ...process.env, ...options.env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const quiet = options.quiet ?? false;
  pipe(proc.stdout, `[${name}]`, quiet);
  pipe(proc.stderr, `[${name}]`, quiet);
  return { name, proc, stop: () => proc.kill() };
}

export function startMock(options: {
  port: number;
  host?: string;
  scenario?: string;
  quiet?: boolean;
}) {
  return spawn("mock", ["bun", "run", join(root, "tools/mock-api/server.ts")], {
    env: {
      MOCK_API_PORT: String(options.port),
      MOCK_API_HOST: options.host,
      MOCK_SCENARIO: options.scenario,
    },
    quiet: options.quiet,
  });
}

export function startApp(options: {
  app: AppName;
  port: number;
  host?: string;
  apiBase: string;
  scenario?: string;
  quiet?: boolean;
}) {
  const args = [
    "bunx",
    "vite",
    "dev",
    "--mode",
    "simulator",
    "--port",
    String(options.port),
    "--strictPort",
  ];
  if (options.host) args.push("--host", options.host);
  return spawn(options.app, args, {
    cwd: join(root, "apps", options.app),
    env: {
      VITE_SIMULATOR: "true",
      VITE_SIMULATOR_API_BASE: options.apiBase,
      VITE_SIMULATOR_SCENARIO: options.scenario,
    },
    quiet: options.quiet,
  });
}

/** Where `buildApp` writes each app's simulator build. */
export const SIMULATOR_DIST = "dist/simulator";

/**
 * Build one app in simulator mode, for the smoke test to serve as static files.
 *
 * The smoke test does NOT use `startApp` (a Vite dev server) because dev serves
 * modules unbundled, and `lucide-solid`'s package entry statically re-exports
 * ~1900 icon modules. Measured on platform `/dittos?scenario=org-member`:
 *
 *   dev server     2129 requests, 1921 of them lucide-solid
 *   built assets     18 requests,    0 of them lucide-solid
 *
 * At ~1900 sockets per page Chrome runs out and fails requests with
 * ERR_INSUFFICIENT_RESOURCES — static assets included — so under CI load a run
 * fails on whichever route crossed the ceiling first, which is why the failing
 * route moved between runs and why it never reproduced on a developer machine.
 * That storm predates any one change: it was seen on three unrelated branches.
 *
 * `bun run simulator` still uses `startApp`, because HMR is the whole point of
 * the interactive runner. Only the smoke swaps to built output, and it bakes
 * the same VITE_SIMULATOR* values the dev server would have injected, so the
 * stub identity, `?scenario=`, the shared Pulse launcher and `window.__sim`
 * behave identically.
 */
export async function buildApp(options: {
  app: AppName;
  apiBase: string;
  scenario?: string;
  quiet?: boolean;
}) {
  const child = spawn(
    `build:${options.app}`,
    ["bunx", "vite", "build", "--mode", "simulator", "--outDir", SIMULATOR_DIST],
    {
      cwd: join(root, "apps", options.app),
      env: {
        VITE_SIMULATOR: "true",
        VITE_SIMULATOR_API_BASE: options.apiBase,
        VITE_SIMULATOR_SCENARIO: options.scenario,
      },
      quiet: options.quiet,
    },
  );
  const code = await child.proc.exited;
  if (code !== 0) {
    // Never degrade into "serve nothing and let every scenario fail oddly".
    throw new Error(`simulator build failed for ${options.app} (exit ${code})`);
  }
}

/** Serve an app's simulator build as an SPA on `port`. */
export function serveBuiltApp(options: {
  app: AppName;
  port: number;
  host?: string;
  quiet?: boolean;
}) {
  const dir = join(root, "apps", options.app, SIMULATOR_DIST);
  const args = ["bun", "run", join(root, "scripts/lib/serve-spa.ts"), dir, String(options.port)];
  if (options.host) args.push(options.host);
  return spawn(options.app, args, { quiet: options.quiet });
}

export async function waitFor(url: string, tries = 100) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await Bun.sleep(150);
  }
  throw new Error(`timeout waiting for ${url}`);
}

/** First non-internal IPv4 address, for `--host` runs reached from another device. */
export function lanAddress() {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return "localhost";
}

export function stopAll(children: Child[]) {
  for (const child of children) child.stop();
}

export function onExit(children: Child[]) {
  const stop = () => {
    stopAll(children);
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

/** The scenario catalogue, imported directly from the mock's TypeScript. */
export async function loadScenarios(): Promise<readonly Scenario[]> {
  const mod = await import("../../tools/mock-api/scenarios");
  return mod.scenarios;
}

/**
 * Resolve endpoint id placeholders against a live mock for one scenario:
 * `__first_endpoint__` is any endpoint, `__first_org_endpoint__` the first one
 * owned by an organization (the only kind with access controls).
 */
export async function resolveRoutes(routes: string[], mockBase: string, scenario: string) {
  const placeholders = ["__first_endpoint__", "__first_org_endpoint__"] as const;
  if (!routes.some((r) => placeholders.some((p) => r.includes(p)))) return routes;
  const res = await fetch(`${mockBase}/api/v5/inference/endpoints`, {
    // error-api uses the org-owner world but fails all data reads. Only route
    // discovery needs the healthy fixture. Browser requests still exercise 503s.
    headers: { "x-sim-scenario": scenario === "error-api" ? "org-owner" : scenario },
  });
  if (!res.ok) throw new Error(`Endpoint lookup failed for ${scenario} (HTTP ${res.status})`);
  const data = (await res.json()) as { endpoints?: Array<{ id: string; companyId?: string }> };
  if (!Array.isArray(data?.endpoints)) throw new Error(`Invalid endpoint list for ${scenario}`);
  const ids: Record<(typeof placeholders)[number], string | undefined> = {
    __first_endpoint__: data.endpoints?.[0]?.id,
    __first_org_endpoint__: data.endpoints?.find((e) => e.companyId)?.id,
  };
  return routes
    .map((route) =>
      placeholders.reduce((acc, key) => {
        const id = ids[key];
        return id ? acc.replace(key, id) : acc;
      }, route),
    )
    .filter((route) => !placeholders.some((p) => route.includes(p)));
}

export function slugify(value: string) {
  return value.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "") || "home";
}

/** Refuse occupied ports so QA can never attach to a different checkout. */
export async function assertPortsAvailable(ports: readonly number[]) {
  for (const port of ports) {
    await new Promise<void>((resolve, reject) => {
      const server = createServer();
      server.once("error", () =>
        reject(new Error(`QA port ${port} is occupied; choose QA_PORT_OFFSET`)),
      );
      server.listen(port, () => server.close(() => resolve()));
    });
  }
}
