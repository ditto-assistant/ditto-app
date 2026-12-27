// A stand-in for the bundled Ditto CLI that speaks the two commands Desktop
// uses for Ditto-started coding sessions:
//
//   harnesses --json --project <dir>…   prints a HostInventory
//   host start --project <dir>…          reads a session.start frame on stdin,
//                                       prints one session.start.result line
//
// Every call is appended to $FAKE_HEYDITTO_LOG as JSON (argv, the env Desktop
// is responsible for, and the frame), so tests can assert what Desktop ran.
// $FAKE_HEYDITTO_MODE=outdated behaves like a CLI without these commands.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const args = process.argv.slice(2);
const projects = [];
for (let index = 0; index < args.length; index++)
  if (args[index] === "--project") projects.push(args[index + 1]);

function record(entry) {
  if (!process.env.FAKE_HEYDITTO_LOG) return;
  fs.appendFileSync(
    process.env.FAKE_HEYDITTO_LOG,
    JSON.stringify({
      argv: args,
      env: {
        ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE ?? null,
        DITTO_API_KEY: process.env.DITTO_API_KEY ?? null,
        DITTO_HOST_ID: process.env.DITTO_HOST_ID ?? null,
        DITTO_HEYDITTO_SOURCE: process.env.DITTO_HEYDITTO_SOURCE ?? null,
        PATH: process.env.PATH ?? "",
      },
      ...entry,
    }) + "\n",
  );
}

if (process.env.FAKE_HEYDITTO_MODE === "outdated") {
  record({ command: "outdated" });
  process.stderr.write(`error: unknown command '${args[0]}'\n`);
  process.exit(1);
}

const inventory = () => ({
  version: 1,
  collectedAt: new Date().toISOString(),
  heyditto: {
    version: "9.9.9",
    source: process.env.DITTO_HEYDITTO_SOURCE === "desktop" ? "desktop" : "cli",
  },
  profile: "default",
  defaultInference: "router",
  router: { available: true, endpoint: process.env.FAKE_HEYDITTO_ENDPOINT || "my-endpoint" },
  cliproxy: { state: "stopped", available: false, models: [] },
  projects: projects.map((dir) => ({ name: path.basename(dir), path: dir, git: true })),
  harnesses: [
    {
      id: "claude-code",
      name: "Claude Code",
      installed: true,
      version: "2.1.40",
      signedIn: true,
      startable: true,
      inference: ["router", "native"],
      models: { native: ["sonnet"] },
    },
    {
      id: "gemini",
      name: "Gemini",
      installed: true,
      version: "0.4.0",
      signedIn: true,
      startable: true,
      inference: ["native"],
      models: { native: ["gemini-2.5-pro"] },
    },
    {
      id: "cursor",
      name: "Cursor",
      installed: true,
      signedIn: null,
      startable: false,
      inference: ["native"],
      models: {},
    },
  ],
});

if (args[0] === "harnesses") {
  record({ command: "harnesses" });
  process.stdout.write(JSON.stringify(inventory(), null, 2) + "\n");
} else if (args[0] === "host" && args[1] === "start") {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => (input += chunk));
  process.stdin.on("end", () => {
    const frame = JSON.parse(input);
    record({ command: "host start", frame });
    const reply = (result) => {
      process.stdout.write("starting…\n" + JSON.stringify({ type: "session.start.result", ...result }) + "\n");
      process.exitCode = result.ok ? 0 : 1;
    };
    if (frame.harness === "cursor")
      return reply({
        requestId: frame.requestId,
        ok: false,
        error: { code: "unknown_harness", message: "Cursor cannot be started remotely yet" },
      });
    if (frame.harness === "pi")
      return reply({
        requestId: frame.requestId,
        ok: false,
        error: { code: "not_startable", message: "Pi cannot be started remotely yet" },
      });
    if (frame.harness === "malformed")
      return reply({
        requestId: frame.requestId,
        ok: false,
        error: { code: "invalid_request", message: "model must not start with -" },
      });
    if (frame.harness === "weird")
      return reply({
        requestId: frame.requestId,
        ok: false,
        error: { code: "exploded", message: `bad ${process.env.DITTO_API_KEY}` },
      });
    const succeed = () => {
      // The real CLI starts a detached `heyditto <harness> --headless …`. The
      // stand-in ends on its own, so a test that forgets to stop it leaks
      // nothing for long.
      const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      reply({
        requestId: frame.requestId,
        ok: true,
        sessionId: `session-${frame.requestId.slice(0, 8)}`,
        ...(process.env.FAKE_HEYDITTO_NO_PID ? {} : { pid: child.pid }),
      });
    };
    const delay = Number(process.env.FAKE_HEYDITTO_DELAY_MS || 0);
    if (delay > 0) setTimeout(succeed, delay);
    else succeed();
  });
} else {
  process.stderr.write(`error: unknown command '${args[0]}'\n`);
  process.exit(1);
}
