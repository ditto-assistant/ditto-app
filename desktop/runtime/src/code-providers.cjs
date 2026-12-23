const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnLocalTask, wasLocalTaskCancelled } = require("./local-task.cjs");
const { cliProxyEnvForProvider } = require("./cliproxy.cjs");

const names = { codex: "Codex", claude: "Claude Code", cursor: "Cursor Agent", grok: "Grok" };
const MAX_RESPONSE_CHARS = 200000;
function binaryFor(provider, { platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const grokName = platform === "win32" ? "grok.exe" : "grok";
  const bundledGrok = process.resourcesPath
    ? path.join(process.resourcesPath, "channel-sidecars", grokName)
    : path.join(__dirname, "..", "native", "bin", grokName);
  const pathDirs = String(env.PATH || env.Path || "")
    .split(platform === "win32" ? ";" : path.delimiter)
    .filter(Boolean);
  const winExtraDirs =
    platform === "win32"
      ? [
          env.APPDATA ? path.join(env.APPDATA, "npm") : "",
          env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Programs") : "",
          path.join(home, ".local", "bin"),
          path.join(home, ".bun", "bin"),
        ].filter(Boolean)
      : [];
  const winCandidatesFor = (binName) =>
    [...new Set([...winExtraDirs, ...pathDirs])].flatMap((dir) =>
      [".exe", ".cmd", ".bat"].map((ext) => path.join(dir, `${binName}${ext}`)),
    );
  const candidates =
    platform === "win32"
      ? {
          codex: winCandidatesFor("codex"),
          claude: winCandidatesFor("claude"),
          cursor: winCandidatesFor("cursor-agent"),
          grok: [
            bundledGrok,
            path.join(__dirname, "..", "native", "bin", "grok.exe"),
            ...winCandidatesFor("grok"),
          ],
        }[provider]
      : {
          codex: [
            path.join(home, ".local", "bin", "codex"),
            "/opt/homebrew/bin/codex",
            "/usr/local/bin/codex",
            "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
            ...pathDirs.map((dir) => path.join(dir, "codex")),
          ],
          claude: [
            path.join(home, ".local", "bin", "claude"),
            "/opt/homebrew/bin/claude",
            "/usr/local/bin/claude",
            ...pathDirs.map((dir) => path.join(dir, "claude")),
          ],
          cursor: [
            path.join(home, ".local", "bin", "cursor-agent"),
            "/opt/homebrew/bin/cursor-agent",
            "/usr/local/bin/cursor-agent",
            ...pathDirs.map((dir) => path.join(dir, "cursor-agent")),
          ],
          grok: [
            bundledGrok,
            path.join(__dirname, "..", "native", "bin", "grok"),
            path.join(home, ".local", "bin", "grok"),
            "/opt/homebrew/bin/grok",
            "/usr/local/bin/grok",
            ...pathDirs.map((dir) => path.join(dir, "grok")),
          ],
        }[provider];
  if (!candidates) throw new Error("Unsupported coding provider.");
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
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
  const childEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    PATH: [...extraPathDirs, process.env.PATH || ""].filter(Boolean).join(path.delimiter),
  };
  if (options.route !== "native" && options.cliProxy) {
    const override = cliProxyEnvForProvider(provider, options.cliProxy, childEnv);
    if (override) {
      for (const key of override.unset || []) delete childEnv[key];
      Object.assign(childEnv, override.env);
    }
  }
  const child = spawnLocalTask(process.execPath, [worker], {
    onCancel: () => send({ type: "cancel" }),
    cwd: workspace,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: childEnv,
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

module.exports = { binaryFor, providerAvailability, startProvider };
