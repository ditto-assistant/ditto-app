/** Smart default ports; explicit ports and --strict-port are strict. */
import { parseArgs } from "node:util";
import { APPS, SIM_PORTS, lanAddress, loadScenarios, type AppName } from "./lib/sim";
import { launchService, stopServices, type RunningService } from "./lib/smart-simulator";
const args = Bun.argv.slice(2).filter((arg) => arg !== "--");
const { values, positionals } = parseArgs({
  args: args.flatMap((arg, i) =>
    arg === "--host" && (!args[i + 1] || args[i + 1]!.startsWith("--"))
      ? ["--host=0.0.0.0"]
      : [arg],
  ),
  allowPositionals: true,
  options: {
    host: { type: "string" },
    port: { type: "string" },
    "admin-port": { type: "string" },
    "platform-port": { type: "string" },
    "mock-port": { type: "string" },
    scenario: { type: "string" },
    "api-base": { type: "string" },
    open: { type: "boolean" },
    "strict-port": { type: "boolean" },
    help: { type: "boolean" },
  },
});
if (values.help) {
  console.log(
    "simulator [admin|platform|all] [--scenario name] [--host [addr]] [--open]\nDefaults: mock3450/admin3150/platform3250, automatically advance when occupied.\n--port N (single app), --admin-port N, --platform-port N, --mock-port N: strict overrides.\n--strict-port: strict defaults. --api-base URL: override public API URL.",
  );
  process.exit(0);
}
const selection = positionals[0] ?? "all";
const apps: AppName[] = selection === "all" ? [...APPS] : APPS.filter((a) => a === selection);
if (!apps.length || positionals.length > 1) throw new Error("use admin, platform or all");
if (apps.length !== 1 && values.port !== undefined) throw new Error("--port requires a single app");
function port(value: string | undefined, fallback: number) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535)
    throw new Error("port must be an integer between 1 and 65535");
  return n;
}
const mockPort = port(values["mock-port"], SIM_PORTS.mock);
const appPorts = apps.map((app) => ({
  app,
  port: port(
    values.port ?? values[(app + "-port") as "admin-port" | "platform-port"],
    SIM_PORTS[app],
  ),
  strictPort:
    !!values["strict-port"] ||
    values.port !== undefined ||
    values[(app + "-port") as "admin-port" | "platform-port"] !== undefined,
}));
const host = !values.host || values.host === "localhost" ? "127.0.0.1" : values.host;
const publicHost = host === "0.0.0.0" || host === "::" ? lanAddress() : host;
const urlHost = publicHost.includes(":") ? "[" + publicHost + "]" : publicHost;
const scenarios = await loadScenarios();
const scenario = values.scenario ?? scenarios[0]!.name;
if (!scenarios.some((s) => s.name === scenario)) throw new Error("unknown scenario: " + scenario);
const children: RunningService[] = [];
let stopping = false;
async function finish(code: number) {
  if (stopping) return;
  stopping = true;
  await stopServices(children);
  process.exit(code);
}
process.on("SIGINT", () => void finish(0));
process.on("SIGTERM", () => void finish(0));
try {
  const mock = await launchService(
    {
      app: "mock",
      port: mockPort,
      host,
      scenario,
      strictPort: !!values["strict-port"] || values["mock-port"] !== undefined,
    },
    children,
  );
  const apiBase = values["api-base"] ?? "http://" + urlHost + ":" + mock.port;
  for (const options of appPorts) {
    await Promise.race([
      ...children.map(({ app, proc }) =>
        proc.exited.then((code) => {
          throw new Error(app + " exited during startup (" + code + ")");
        }),
      ),
      launchService({ ...options, host, scenario, apiBase }, children),
    ]);
  }
  if (children.some(({ proc }) => proc.exitCode !== null))
    throw new Error("child exited during startup");
  const urls = Object.fromEntries(
    children
      .filter((c) => c.app !== "mock")
      .map((c) => [
        c.app === "platform" ? "developer" : "admin",
        "http://" + urlHost + ":" + c.port,
      ]),
  );
  for (const child of children) child.proc.send({ type: "configure", urls });
  console.log("\nsimulator ready · scenario " + scenario + " · mock " + apiBase);
  console.log("  scenario CLI: scenario-sim --url " + apiBase + "/__sim status");
  for (const child of children.filter((child) => child.app !== "mock")) {
    const url = "http://" + urlHost + ":" + child.port;
    console.log("  " + child.app.padEnd(9) + " " + url + "/?scenario=" + scenario);
    console.log("  Pulse CLI: solid-pulse --url " + url + "/__pulse status");
    if (values.open) Bun.spawn(["open", url + "/?scenario=" + scenario]);
  }
  console.log("  scenarios " + scenarios.map((s) => s.name).join(", "));
  console.log("  controls shared Pulse launcher · window.__sim · ?scenario= ?latency= ?fail=");
  const exited = await Promise.race(
    children.map((child) => child.proc.exited.then((code) => ({ child, code }))),
  );
  console.error("[simulator] " + exited.child.app + " exited with " + exited.code);
  await finish(exited.code || 1);
} catch (error) {
  console.error("[simulator] " + (error as Error).message);
  await finish(1);
}
