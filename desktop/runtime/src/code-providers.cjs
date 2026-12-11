const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnLocalTask, wasLocalTaskCancelled } = require("./local-task.cjs");
const { binaryCandidates, t3ProviderHarnesses } = require("./harness-registry.cjs");
const { applyEnvPlan, isDittoUrl, plansCliProxy, redactPlanSecrets } = require("./harness-env.cjs");
const { prepareGrokHome, removeLaunchDir } = require("./harness-launch.cjs");

// The registry owns harness metadata; this module drives the ones the vendored
// T3 adapter worker supports.
const names = Object.fromEntries(t3ProviderHarnesses().map((entry) => [entry.id, entry.name]));
const MAX_RESPONSE_CHARS = 200000;
const SAFE_MODEL = /^[A-Za-z0-9._:/@-]{1,128}$/;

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

// applyEnvPlan (harness-env.cjs) applies an inference plan ({ set, unset })
// from the harness registry to the worker environment. The adapters hand the
// worker's env to the CLI, so this is how a job reaches CLIProxy or is kept
// on the CLI's own login.

/**
 * `heyditto codex-app` points the built-in OpenAI provider in
 * $CODEX_HOME/config.toml at a Ditto gateway and stores the endpoint key as
 * the API-key login. A subscription job would then run on Ditto credits, or
 * send that key to OpenAI, so it is refused with the way out.
 */
function assertCodexHomeNotDitto(env) {
  const home = env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
  let config;
  try {
    config = fs.readFileSync(path.join(home, "config.toml"), "utf8");
  } catch {
    return;
  }
  const baseUrl = /^openai_base_url\s*=\s*["']([^"'\n]+)["']/m.exec(config)?.[1];
  if (/^# added by `heyditto codex-app`/m.test(config) || (baseUrl && isDittoUrl(baseUrl, env))) {
    const error = new Error(
      "Codex is set up to use Ditto Router (`heyditto codex-app`), so a subscription job would use Ditto credits. Run `heyditto codex-app --unset` and sign in with `codex login`, or use CLIProxy.",
    );
    error.code = "ditto_routed";
    throw error;
  }
}

/**
 * Per-route launch preparation for the T3 adapters: the model selection the
 * adapter applies, and any launch-scoped home a CLIProxy route needs.
 */
function prepareProviderLaunch(provider, options, env) {
  const inference = options.inference;
  const cliproxy = inference?.route === "cliproxy" || plansCliProxy(options.env);
  const model = inference?.model;
  if (model !== undefined && model !== null && (typeof model !== "string" || !SAFE_MODEL.test(model)))
    throw new Error("Model must be a plain model id.");
  if (provider === "codex" && inference?.route === "subscription") assertCodexHomeNotDitto(env);
  if (provider === "grok" && cliproxy) {
    // Fails closed without the proxy details: running on ~/.grok would send
    // the person's saved xAI login to the proxy.
    const home = prepareGrokHome({ stateDir: options.stateDir, sessionId: options.sessionId, inference });
    return { env: home.env, launchDir: home.dir, modelSelection: undefined };
  }
  // Claude takes its model from ANTHROPIC_MODEL; CLIProxy routes name theirs
  // in the launch config. A subscription model rides the adapter's selection.
  const modelSelection =
    model && provider !== "claude" && !cliproxy ? { instanceId: provider, model } : undefined;
  return { env: {}, launchDir: null, modelSelection };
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
  const launch = prepareProviderLaunch(provider, options, env);
  let child;
  try {
    child = spawnLocalTask(process.execPath, [worker], {
      onCancel: () => send({ type: "cancel" }),
      cwd: workspace,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      env: {
        ...env,
        ...launch.env,
        ELECTRON_RUN_AS_NODE: "1",
        PATH: [...extraPathDirs, process.env.PATH || ""].filter(Boolean).join(path.delimiter),
      },
    });
  } catch (error) {
    removeLaunchDir(launch.launchDir);
    throw error;
  }
  const redact = (text) => redactPlanSecrets(text, options.env);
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
    child.once("error", (error) => {
      removeLaunchDir(launch.launchDir);
      reject(new Error(redact(error.message)));
    });
    child.once("close", (code) => {
      removeLaunchDir(launch.launchDir);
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
            redact(
              failure ||
                diagnostic.trim() ||
                `${names[provider]} runtime exited before completing the task.`,
            ),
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
      ...(launch.modelSelection ? { modelSelection: launch.modelSelection } : {}),
      ...(options.resumeCursor ? { resumeCursor: options.resumeCursor } : {}),
    },
  });
  return { child, result };
}

module.exports = { applyEnvPlan, binaryFor, providerAvailability, startProvider };
