const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// The Ditto CLI (@heyditto/cli) that ships with this Desktop release. Desktop
// never runs a `heyditto` from PATH: a separately installed CLI is the
// person's own and may be a different version.
//
// Development resolves the repository's pinned node_modules copy. The packaged
// app stages the same package and its dependencies under the app's
// node_modules, unpacked beside the ASAR (scripts/desktop-heyditto-cli.mjs),
// because the CLI hands its own hook scripts to harnesses by path.
function resolveCliScript() {
  let script;
  try {
    script = path.join(
      path.dirname(require.resolve("@heyditto/cli/package.json")),
      "dist",
      "cli.js",
    );
  } catch {
    return null;
  }
  // Inside a packaged app, run the unpacked copy rather than the ASAR path.
  return script.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
}

let cached;
/** The bundled CLI entry (`dist/cli.js`, not the self-updating `entry.js`). */
function cliScript() {
  if (cached === undefined) cached = resolveCliScript();
  return cached;
}

function cliAvailable() {
  const script = cliScript();
  return Boolean(script && fs.existsSync(script));
}

function cliVersion() {
  try {
    return require("@heyditto/cli/package.json").version || null;
  } catch {
    return null;
  }
}

/**
 * Directories where coding CLIs are usually installed. An app started from
 * Finder gets a minimal PATH, so these are prepended, as LocalRuntime does for
 * its own harnesses.
 */
function harnessPathDirs({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  return platform === "win32"
    ? [
        env.APPDATA ? path.join(env.APPDATA, "npm") : "",
        path.join(home, ".local", "bin"),
        path.join(home, ".bun", "bin"),
      ].filter(Boolean)
    : [
        path.join(home, ".local", "bin"),
        path.join(home, ".bun", "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
      ];
}

function harnessPath(options = {}) {
  const env = options.env || process.env;
  const delimiter = (options.platform || process.platform) === "win32" ? ";" : path.delimiter;
  const current = String(env.PATH || env.Path || "")
    .split(delimiter)
    .filter(Boolean);
  return [...new Set([...harnessPathDirs(options), ...current])].join(delimiter);
}

module.exports = { cliAvailable, cliScript, cliVersion, harnessPath, harnessPathDirs };
