const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { binaryFor } = require("./code-providers.cjs");
const {
  detectCliProxy,
  engineCliProxyCoverage,
  sanitizeCliProxyStatus,
} = require("./cliproxy.cjs");
const { spawnLocalTask, cancelLocalTask } = require("./local-task.cjs");

const PACKAGES = {
  codex: "@openai/codex",
  claude: "@anthropic-ai/claude-code",
  grok: "@xai-official/grok",
};
const NAMES = {
  pi: "Ditto Code",
  codex: "Codex",
  claude: "Claude Code",
  cursor: "Cursor Agent",
  grok: "Grok",
};
const processEnv = () => {
  const extraDirs =
    process.platform === "win32"
      ? [
          process.env.APPDATA ? path.join(process.env.APPDATA, "npm") : "",
          path.join(os.homedir(), ".local", "bin"),
        ].filter(Boolean)
      : [path.join(os.homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  return {
    ...process.env,
    PATH: [...extraDirs, process.env.PATH || ""].filter(Boolean).join(path.delimiter),
  };
};

// Resolve ownership from the executable's real path. Never replace a vendor
// app's bundled binary or turn an unknown installation into an npm install.
function updatePlan(provider, binary) {
  if (!Object.hasOwn(NAMES, provider)) throw new Error("Unsupported coding engine.");
  if (provider === "pi")
    return { supported: false, detail: "Ditto Code updates with Ditto Desktop." };
  if (!binary || !fs.existsSync(binary))
    return {
      supported: false,
      detail:
        process.platform === "darwin" ? "Not installed on this Mac." : "Not installed on this computer.",
    };
  const real = fs.realpathSync(binary);
  const realPosix = real.replaceAll("\\", "/");
  if (
    real.startsWith(path.resolve(__dirname, "..") + path.sep) ||
    realPosix.includes("/channel-sidecars/")
  ) {
    return { supported: false, detail: "This engine updates with Ditto Desktop." };
  }
  if (realPosix.includes(".app/Contents/"))
    return { supported: false, detail: "Update the app that installed this engine." };
  const pkg = PACKAGES[provider];
  if (pkg) {
    const segment = `/lib/node_modules/${pkg}/`;
    const at = realPosix.lastIndexOf(segment);
    if (at > 0 && !realPosix.slice(0, at).includes("/node_modules/")) {
      const prefix = real.slice(0, at);
      const npm = path.join(prefix, "bin", "npm");
      try {
        const manifest = JSON.parse(
          fs.readFileSync(path.join(prefix, "lib", "node_modules", pkg, "package.json"), "utf8"),
        );
        if (manifest.name === pkg && fs.existsSync(npm))
          return {
            supported: true,
            detail: "Managed by npm.",
            executable: npm,
            args: ["install", "-g", "--prefix", prefix, `--allow-scripts=${pkg}`, `${pkg}@latest`],
            lock: `npm:${prefix}`,
          };
      } catch {
        /* Ownership must be verifiable. */
      }
    }
    if (process.platform === "win32") {
      const winSegment = `/node_modules/${pkg}/`;
      const winAt = realPosix.lastIndexOf(winSegment);
      if (winAt > 0 && !realPosix.slice(0, winAt).includes("/node_modules/")) {
        const prefix = real.slice(0, winAt);
        const npmCmd = path.join(prefix, "npm.cmd");
        try {
          const manifest = JSON.parse(
            fs.readFileSync(path.join(prefix, "node_modules", pkg, "package.json"), "utf8"),
          );
          if (manifest.name === pkg && fs.existsSync(npmCmd)) {
            return {
              supported: true,
              detail: "Managed by npm.",
              executable: npmCmd,
              args: ["install", "-g", "--prefix", prefix, `--allow-scripts=${pkg}`, `${pkg}@latest`],
              lock: `npm:${prefix}`,
            };
          }
        } catch {
          /* Ownership must be verifiable. */
        }
      }
    }
  }
  const brew = /^(\/opt\/homebrew|\/usr\/local)\/(Cellar|Caskroom)\/([a-z0-9@._-]+)\/[^/]+\//.exec(
    realPosix,
  );
  if (brew && fs.existsSync(path.join(brew[1], "bin/brew")))
    return {
      supported: true,
      detail: "Managed by Homebrew.",
      executable: path.join(brew[1], "bin/brew"),
      args: ["upgrade", ...(brew[2] === "Caskroom" ? ["--cask"] : []), brew[3]],
      lock: `brew:${brew[1]}`,
    };
  const home = os.homedir();
  const cursorVersions = path.join(home, ".local", "share", "cursor-agent", "versions") + path.sep;
  const claudeVersions = path.join(home, ".local", "share", "claude", "versions") + path.sep;
  if (
    (provider === "cursor" && real.startsWith(cursorVersions)) ||
    (provider === "claude" && real.startsWith(claudeVersions)) ||
    (provider === "codex" && realPosix.includes("/packages/standalone/"))
  ) {
    return {
      supported: true,
      detail: "Managed by the engine’s updater.",
      executable: binary,
      args: ["update"],
      lock: provider,
    };
  }
  return { supported: false, detail: "Update this installation through its original installer." };
}

function quoteCmdToken(value) {
  const text = String(value);
  if (/[\r\n\0]/.test(text)) {
    throw new Error("Command arguments may not contain control characters.");
  }
  if (text.includes("%")) {
    throw new Error("Command arguments may not contain '%'.");
  }
  // Escape backslashes preceding quotes and quotes per Windows CommandLineToArgvW.
  const escaped = text.replace(/(\\*)"/g, "$1$1\\\"").replace(/(\\+)$/, "$1$1");
  return `"${escaped}"`;
}

function resolveCommandInvocation(
  executable,
  args,
  platform = process.platform,
  env = processEnv(),
) {
  if (platform === "win32" && /\.(?:cmd|bat)$/i.test(executable)) {
    const comspec = env.ComSpec || env.COMSPEC || "cmd.exe";
    const inner = [executable, ...args].map(quoteCmdToken).join(" ");
    // With /s, cmd.exe strips only the outermost pair of quotes and parses the
    // interior command line with every executable and argument boundary intact.
    return {
      command: comspec,
      args: ["/d", "/s", "/c", `"${inner}"`],
      options: {
        shell: false,
        windowsVerbatimArguments: true,
        windowsHide: true,
      },
    };
  }
  return {
    command: executable,
    args,
    options: {},
  };
}

function runCommand(executable, args, { timeoutMs = 300000 } = {}) {
  return new Promise((resolve, reject) => {
    const env = processEnv();
    const invocation = resolveCommandInvocation(executable, args, process.platform, env);
    const child = spawnLocalTask(invocation.command, invocation.args, {
      cwd: os.homedir(),
      env,
      stdio: ["ignore", "pipe", "pipe"],
      ...invocation.options,
    });
    let output = "";
    let expired = false;
    const append = (chunk) => {
      // oxlint-disable-next-line no-control-regex -- strip ANSI escape sequences from command output
      output = (output + chunk.toString().replace(/\x1b\[[0-9;]*m/g, "")).slice(-10000);
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const timer = setTimeout(() => {
      expired = true;
      cancelLocalTask(child);
    }, timeoutMs);
    const clear = () => {
      clearTimeout(timer);
    };
    child.once("error", (error) => {
      clear();
      reject(error);
    });
    child.once("close", (code) => {
      clear();
      if (expired)
        reject(new Error("The update timed out. Check the installation before retrying."));
      else if (code !== 0)
        reject(
          new Error(
            `The engine updater exited with code ${code}.${output.trim() ? `\n${output.trim()}` : ""}`,
          ),
        );
      else resolve(output.trim());
    });
  });
}

class EngineMaintenance {
  constructor({
    busy = () => false,
    resolveBinary = binaryFor,
    run = runCommand,
    onStatus = () => {},
    detectProxy = detectCliProxy,
  } = {}) {
    this.busy = busy;
    this.resolveBinary = resolveBinary;
    this.run = run;
    this.onStatus = onStatus;
    this.detectProxy = detectProxy;
    this.active = null;
  }
  async status() {
    const [proxyDetection, rawEngines] = await Promise.all([
      this.detectProxy().catch(() => null),
      Promise.all(
        Object.entries(NAMES).map(async ([id, name]) => {
          const binary = id === "pi" ? null : this.resolveBinary(id);
          const plan = updatePlan(id, binary);
          let version =
            id === "pi"
              ? require("../../../package.json").dependencies["@earendil-works/pi-coding-agent"]
              : null;
          if (binary) {
            try {
              version = (await this.run(binary, ["--version"], { timeoutMs: 8000 })).slice(0, 180);
            } catch {
              /* Show installation status if version inspection fails. */
            }
          }
          return {
            id,
            name,
            installed: id === "pi" || Boolean(binary),
            version,
            updatable: plan.supported,
            detail: plan.detail,
          };
        }),
      ),
    ]);
    const cliproxy = sanitizeCliProxyStatus(proxyDetection);
    const engines = rawEngines.map((engine) => ({
      ...engine,
      cliProxy: engineCliProxyCoverage(proxyDetection, engine.id),
    }));
    return { engines, cliproxy, updating: this.active, busy: this.busy() };
  }
  async update(provider) {
    if (!Object.hasOwn(NAMES, provider)) throw new Error("Unsupported coding engine.");
    if (this.active || this.busy())
      throw new Error("Wait for active coding tasks and updates to finish first.");
    const plan = updatePlan(provider, provider === "pi" ? null : this.resolveBinary(provider));
    if (!plan.supported) throw new Error(plan.detail);
    this.active = provider;
    this.onStatus({ provider, updating: true, detail: `Updating ${NAMES[provider]}…` });
    try {
      await this.run(plan.executable, plan.args);
      const status = await this.status();
      const engine = status.engines.find((item) => item.id === provider);
      this.onStatus({
        provider,
        updating: false,
        detail: `${NAMES[provider]} update finished.`,
        version: engine.version,
      });
      return engine;
    } catch (error) {
      this.onStatus({ provider, updating: false, detail: error.message });
      throw error;
    } finally {
      this.active = null;
    }
  }
}

module.exports = { updatePlan, EngineMaintenance, resolveCommandInvocation };
