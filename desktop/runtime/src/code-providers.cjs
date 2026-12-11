const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnLocalTask, wasLocalTaskCancelled } = require("./local-task.cjs");
const { binaryCandidates, t3ProviderHarnesses } = require("./harness-registry.cjs");

// The registry owns harness metadata; this module drives the ones the vendored
// T3 adapter worker supports.
const names = Object.fromEntries(t3ProviderHarnesses().map((entry) => [entry.id, entry.name]));
const MAX_RESPONSE_CHARS = 200000;
// The launcher's own process plumbing; an inference plan never replaces these.
const PROTECTED_ENV = new Set(["PATH", "Path", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"]);
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,127}$/;

function binaryFor(provider, { platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (!Object.hasOwn(names, provider)) throw new Error("Unsupported coding provider.");
  // Existence is checked here, with this module's fs, so fixtures that load
  // it in isolation keep control of discovery.
  const candidates = binaryCandidates(provider, {
    platform,
    env,
    home,
    bundledDir: path.join(__dirname, "..", "native", "bin"),
    resourcesPath: process.resourcesPath,
  });
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

/**
 * Apply an inference plan ({ set, unset }) from the harness registry to the
 * worker environment. The adapters hand the worker's env to the CLI, so this
 * is how a job reaches CLIProxy or is kept on the CLI's own login.
 */
function applyEnvPlan(env, plan) {
  if (!plan) return env;
  const next = { ...env };
  for (const key of plan.unset ?? []) {
    if (!ENV_NAME.test(key) || PROTECTED_ENV.has(key)) throw new Error("Invalid inference environment.");
    delete next[key];
  }
  for (const [key, value] of Object.entries(plan.set ?? {})) {
    if (!ENV_NAME.test(key) || PROTECTED_ENV.has(key) || typeof value !== "string" || /[\0\r\n]/.test(value))
      throw new Error("Invalid inference environment.");
    next[key] = value;
  }
  return next;
}

function providerAvailability() {
  const hostLabel = process.platform === "darwin" ? "Mac" : "computer";
  return Object.entries(names).map(([id, name]) => ({
    id,
    name,
    available: Boolean(binaryFor(id)),
    detail: binaryFor(id)
      ? `Installed on this ${hostLabel}`
      : `${name} CLI is not installed on this ${hostLabel}.`,
  }));
}

function startProvider(provider, prompt, workspace, onText, options = {}) {
  const binary = binaryFor(provider);
  const hostLabel = process.platform === "darwin" ? "Mac" : "computer";
  if (!binary) throw new Error(`${names[provider]} CLI is not installed on this ${hostLabel}.`);
  const worker = path.join(
    __dirname,
    "..",
    "native",
    "provider-runtime",
    "desktop-provider-worker.mjs",
  );
  if (!fs.existsSync(worker))
    throw new Error("Coding runtime is missing. Rebuild Ditto Desktop before running this engine.");
  const extraPathDirs =
    process.platform === "win32"
      ? [
          process.env.APPDATA ? path.join(process.env.APPDATA, "npm") : "",
          path.join(os.homedir(), ".local", "bin"),
          path.join(os.homedir(), ".bun", "bin"),
        ].filter(Boolean)
      : [path.join(os.homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const env = applyEnvPlan(process.env, options.env);
  const child = spawnLocalTask(process.execPath, [worker], {
    onCancel: () => send({ type: "cancel" }),
    cwd: workspace,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...env,
      ELECTRON_RUN_AS_NODE: "1",
      PATH: [...extraPathDirs, process.env.PATH || ""].filter(Boolean).join(path.delimiter),
    },
  });
  let answer = "";
  let response;
  let resumeCursor = options.resumeCursor;
  let failure;
  let diagnostic = "";
  const send = (message) => {
    if (!child.connected || (wasLocalTaskCancelled(child) && message.type !== "cancel")) return;
    child.send(message, (error) => {
      if (error && !wasLocalTaskCancelled(child)) failure = error.message;
    });
  };
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    diagnostic = (diagnostic + chunk).slice(-5000);
  });
  // SDK diagnostics belong on stderr, never in the assistant transcript.
  child.stdout.resume();
  child.on("message", (message) => {
    if (message.type === "event") {
      const event = message.event;
      options.onEvent?.(event, message.live === true);
      if (message.tool) options.onTool?.(message.tool);
      if (
        message.live &&
        event.type === "content.delta" &&
        event.payload.streamKind === "assistant_text"
      ) {
        const text = event.payload.delta.slice(0, Math.max(0, MAX_RESPONSE_CHARS - answer.length));
        answer += text;
        if (text) onText(text);
      }
    } else if (message.type === "session") {
      resumeCursor = message.resumeCursor;
      options.onResumeCursor?.(resumeCursor);
    } else if (message.type === "approval") {
      // A missing or failed presentation handler must never silently approve.
      Promise.resolve()
        .then(() => options.approve?.(message.event) ?? "decline")
        .then(
          (decision) => send({ type: "approval", requestId: message.event.requestId, decision }),
          () => send({ type: "approval", requestId: message.event.requestId, decision: "decline" }),
        );
    } else if (message.type === "result") response = message.result;
    else if (message.type === "error") failure = message.message;
  });
  const result = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (wasLocalTaskCancelled(child))
        resolve({
          text: answer.trim(),
          cancelled: true,
          resumeCursor: response?.resumeCursor || resumeCursor,
        });
      else if (code === 0 && response && !failure) resolve({ ...response, text: answer.trim() });
      else
        reject(
          new Error(
            failure ||
              diagnostic.trim() ||
              `${names[provider]} runtime exited before completing the task.`,
          ),
        );
    });
  });
  send({
    type: "start",
    provider,
    binaryPath: binary,
    prompt,
    stateDir: options.stateDir || path.join(os.tmpdir(), "ditto-provider-runtime"),
    session: {
      threadId: options.sessionId || require("node:crypto").randomUUID(),
      cwd: workspace,
      runtimeMode: "auto-accept-edits",
      ...(options.resumeCursor ? { resumeCursor: options.resumeCursor } : {}),
    },
  });
  return { child, result };
}

module.exports = { applyEnvPlan, binaryFor, providerAvailability, startProvider };
