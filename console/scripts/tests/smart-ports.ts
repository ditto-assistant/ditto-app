import assert from "node:assert/strict";
import { createServer } from "node:http";
import { launchService, stopServices, type RunningService } from "../lib/smart-simulator";
import { chromium } from "playwright";

const blockers = [
  createServer((_req, res) => res.end("unrelated server")),
  createServer((_req, res) => res.end("unrelated server")),
];
for (const server of blockers)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const ports = blockers.map((s) => (s.address() as { port: number }).port);
const children: RunningService[] = [];
const config = { host: "127.0.0.1", scenario: "org-owner", strictPort: false };
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const mocks = await Promise.all(
    [0, 1].map(() => launchService({ ...config, app: "mock", port: ports[0]! }, children)),
  );
  assert.equal(new Set(mocks.map((s) => s.port)).size, 2);
  assert(mocks.every((s) => s.port !== ports[0]));
  const apps = await Promise.all(
    mocks.map((mock) =>
      launchService(
        { ...config, app: "platform", port: ports[1]!, apiBase: "http://127.0.0.1:" + mock.port },
        children,
      ),
    ),
  );
  assert.equal(new Set(apps.map((s) => s.port)).size, 2);
  assert(apps.every((s) => s.port !== ports[1]));
  const admins = await Promise.all(
    mocks.map((mock) =>
      launchService(
        { ...config, app: "admin", port: ports[1]!, apiBase: "http://127.0.0.1:" + mock.port },
        children,
      ),
    ),
  );
  for (let i = 0; i < apps.length; i++) {
    const urls = {
      developer: "http://127.0.0.1:" + apps[i]!.port,
      admin: "http://127.0.0.1:" + admins[i]!.port,
    };
    apps[i]!.proc.send({ type: "configure", urls });
    admins[i]!.proc.send({ type: "configure", urls });
  }
  for (let i = 0; i < apps.length; i++) {
    const page = await browser.newPage();
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    await page.goto("http://127.0.0.1:" + apps[i]!.port + "/?scenario=org-owner&company=personal");
    await page.waitForFunction(() => !!window.__SOLID_PULSE__ && !!window.__sim, undefined, {
      timeout: 60_000,
    });
    const result = await page.evaluate(async () => {
      const pulse = window.__SOLID_PULSE__!;
      const result = await pulse.run("scenario.status");
      return {
        result,
        state: await window.__sim!.state(),
        launchers: document.querySelectorAll(".sp-fab").length,
      };
    });
    assert.equal(result.launchers, 1);
    assert.equal(result.result.ok, true);
    assert.equal(result.state.scenario, "org-owner");
    const siblingLink = page.getByRole("link", { name: "Admin console", exact: true }).first();
    await siblingLink.waitFor();
    const sibling = await siblingLink.getAttribute("href");
    assert.equal(sibling, "http://127.0.0.1:" + admins[i]!.port + "/");
    assert(requests.some((url) => url.startsWith("http://127.0.0.1:" + mocks[i]!.port + "/")));
    assert(!requests.some((url) => url.startsWith("http://127.0.0.1:" + mocks[1 - i]!.port + "/")));
    const cli = Bun.spawn(
      [
        process.execPath,
        "node_modules/@omniaura/scenario-sim/dist/cli.js",
        "--url",
        "http://127.0.0.1:" + mocks[i]!.port + "/__sim",
        "scenarios",
        "--json",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    assert.equal(await cli.exited, 0);
    assert((await new Response(cli.stdout).text()).includes("org-owner"));
    await page.close();
  }
  for (const app of ["mock", "platform"] as const) {
    await assert.rejects(
      launchService(
        {
          ...config,
          app,
          port: ports[app === "mock" ? 0 : 1]!,
          strictPort: true,
          apiBase: "http://127.0.0.1:" + mocks[0]!.port,
        },
        children,
      ),
      /exited before readiness/,
    );
  }
  for (const port of ports)
    assert.equal(await (await fetch("http://127.0.0.1:" + port)).text(), "unrelated server");
  const runner = Bun.spawn(
    [process.execPath, "scripts/simulator.ts", "platform", "--port", String(ports[1])],
    { stdout: "pipe", stderr: "pipe" },
  );
  const output = new Response(runner.stdout).text();
  const errors = new Response(runner.stderr).text();
  const timeout = setTimeout(() => runner.kill("SIGKILL"), 30_000);
  assert.equal(await runner.exited, 1);
  clearTimeout(timeout);
  assert(
    !(await output).includes("simulator ready"),
    "unrelated listener must not satisfy readiness",
  );
  assert((await errors).includes("exited before readiness"));
  // Exercise the public runner's URL map and readiness protocol, not only helpers.
  const live = Bun.spawn([process.execPath, "scripts/simulator.ts", "all"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  let log = "";
  const drain = (async () => {
    for await (const chunk of live.stdout) log += new TextDecoder().decode(chunk);
  })();
  const stderr = new Response(live.stderr).text();
  try {
    const deadline = Date.now() + 60_000;
    while (!log.includes("controls shared Pulse launcher")) {
      if (live.exitCode !== null || Date.now() > deadline) throw new Error("runner failed: " + log);
      await Bun.sleep(50);
    }
    const admin = log.match(/admin\s+(http:\/\/[^\s]+)\/\?scenario=/)?.[1];
    const platform = log.match(/platform\s+(http:\/\/[^\s]+)\/\?scenario=/)?.[1];
    assert(admin && platform, log);
    for (const [origin, label, sibling] of [
      [admin, "Developer console", platform],
      [platform, "Admin console", admin],
    ]) {
      const page = await browser.newPage();
      await page.goto(origin!);
      const link = page.getByRole("link", { name: label, exact: true }).first();
      await link.waitFor({ timeout: 60_000 });
      assert.equal(await link.getAttribute("href"), sibling + "/");
      await page.close();
    }
  } finally {
    live.kill("SIGTERM");
    const force = setTimeout(() => live.kill("SIGKILL"), 5000);
    await live.exited;
    clearTimeout(force);
    await drain;
    await stderr;
  }
} finally {
  await browser.close();
  await stopServices(children);
  for (const server of blockers)
    await new Promise<void>((resolve) => server.close(() => resolve()));
}
assert(children.every(({ proc }) => proc.exitCode !== null));
console.log(
  "smart ports: occupied app/API ports, two concurrent isolated launches, panel/scenario/CLI parity, strict rejection and owned-child cleanup passed",
);
