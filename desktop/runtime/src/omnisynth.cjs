const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { execFile, spawn } = require("node:child_process")

// Plain-Node port of ditto-desktop PR #29 (d734e95d, Omar Barazanji):
// apps/server/src/omnisynth/OmniSynthService.ts. OmniSynth writes bridge.json
// {protocol, port, token, ...} while it runs and removes it on quit. Reading that
// file is the whole discovery protocol; its token is the only credential and it
// never leaves the main process. A stale file is "installed, not running".
const PROTOCOL = 1
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/
const TIMEOUTS = { probe: 3000, tool: 60000, generate: 15 * 60000 }

function discoveryPath(platform = os.platform(), env = process.env, home = os.homedir()) {
  if (platform === "darwin")
    return path.join(home, "Library", "Application Support", "OmniSynth", "bridge.json")
  if (platform === "win32")
    return path.join(env.APPDATA ?? path.join(home, "AppData", "Roaming"), "OmniSynth", "bridge.json")
  return path.join(env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "omnisynth", "bridge.json")
}

function appCandidates(platform = os.platform(), env = process.env, home = os.homedir()) {
  if (platform === "darwin")
    return ["/Applications/OmniSynth.app", path.join(home, "Applications", "OmniSynth.app")]
  if (platform === "win32")
    return [path.join(env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), "Programs", "OmniSynth", "OmniSynth.exe")]
  return ["/usr/bin/omnisynth", "/opt/OmniSynth/omnisynth", path.join(home, ".local", "bin", "omnisynth")]
}

// macOS hands the app to LaunchServices; elsewhere the candidate is the
// executable itself, started detached so it outlives this request. A failure to
// start is reported instead of waiting out the bridge timeout.
function openApp(appPath, url, platform = os.platform()) {
  return new Promise((resolve, reject) => {
    if (platform === "darwin") {
      execFile("/usr/bin/open", url ? ["-a", appPath, url] : [appPath], { timeout: 10000 }, (error) =>
        error ? reject(new Error("OmniSynth could not be opened.")) : resolve()
      )
      return
    }
    const child = spawn(appPath, url ? [url] : [], { detached: true, stdio: "ignore" })
    child.once("error", () => reject(new Error("OmniSynth could not be opened.")))
    child.once("spawn", () => {
      child.unref()
      resolve()
    })
  })
}

class OmniSynth {
  constructor({
    discovery = discoveryPath(),
    apps = appCandidates(),
    fetchImpl = fetch,
    open = (appPath, url) => openApp(appPath, url),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    launchWaitMs = 12000,
  } = {}) {
    Object.assign(this, { discovery, apps, fetchImpl, open, sleep, launchWaitMs })
  }
  info() {
    try {
      const info = JSON.parse(fs.readFileSync(this.discovery, "utf8"))
      if (
        info?.protocol === PROTOCOL &&
        Number.isInteger(info.port) &&
        info.port > 0 &&
        info.port < 65536 &&
        typeof info.token === "string" &&
        info.token
      )
        return info
    } catch {
      /* Missing or malformed discovery means not running. */
    }
    return null
  }
  appPath() {
    return this.apps.find((candidate) => fs.existsSync(candidate))
  }
  async request(info, method, route, body, timeout) {
    const response = await this.fetchImpl(`http://127.0.0.1:${info.port}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${info.token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
    const text = await response.text().catch(() => "")
    let json = {}
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      json = { error: text.slice(0, 200) }
    }
    if (response.status >= 400)
      throw new Error(json && json.error ? String(json.error) : `OmniSynth answered HTTP ${response.status}.`)
    return json
  }
  async live() {
    const info = this.info()
    const appPath = this.appPath()
    const unavailable = (installed) =>
      new Error(
        installed
          ? "OmniSynth is installed but not running. Open it, or launch it from Ditto."
          : "OmniSynth is not installed on this computer."
      )
    if (!info) throw unavailable(Boolean(appPath))
    const health = await this.request(info, "GET", "/health", undefined, TIMEOUTS.probe).catch(() => null)
    if (health?.ok !== true) throw unavailable(true)
    return { info, health }
  }
  async status({ includeTools = true } = {}) {
    const result = await this.live().catch(() => null)
    if (!result) {
      const info = this.info()
      return { installed: Boolean(this.appPath() || info), running: false, tools: [] }
    }
    const tools = includeTools
      ? await this.request(result.info, "GET", "/tools", undefined, TIMEOUTS.probe)
          .then((list) =>
            Array.isArray(list)
              ? list
                  .filter((tool) => typeof tool?.name === "string")
                  .map(({ name, description }) => ({ name, description: String(description ?? "") }))
              : []
          )
          .catch(() => [])
      : []
    return {
      installed: true,
      running: true,
      version: result.health.version ?? result.info.version,
      tools,
      ...(result.health.song === undefined ? {} : { song: result.health.song }),
    }
  }
  async state() {
    const { info } = await this.live()
    return this.request(info, "GET", "/state", undefined, TIMEOUTS.probe)
  }
  async callTool(name, args = {}) {
    if (typeof name !== "string" || !TOOL_NAME.test(name)) throw new Error("Choose an OmniSynth tool.")
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("OmniSynth tool arguments must be an object.")
    if (JSON.stringify(args).length > 100000) throw new Error("OmniSynth tool arguments are too large.")
    const { info } = await this.live()
    const out = await this.request(info, "POST", `/tools/${encodeURIComponent(name)}`, args, TIMEOUTS.tool)
    if (!out.ok) throw new Error(out.error ?? "The OmniSynth tool failed.")
    return typeof out.result === "string" ? out.result : JSON.stringify(out.result ?? null)
  }
  async generate({ prompt, attachments = [], mode = "iterate" }) {
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 8000)
      throw new Error("Describe the music in under 8,000 characters.")
    if (!["new", "iterate"].includes(mode)) throw new Error("Choose new or iterate.")
    if (!Array.isArray(attachments) || attachments.length > 10 || attachments.some((item) => typeof item !== "string" || item.length > 4096))
      throw new Error("Attach at most ten file paths.")
    const { info } = await this.live()
    const out = await this.request(
      info,
      "POST",
      "/generate",
      { prompt, attachments: attachments.map((file) => ({ path: file })), mode, source: "ditto-desktop", wait: true },
      TIMEOUTS.generate
    )
    if (!out.ok) throw new Error(out.error ?? "OmniSynth generation failed.")
    return { summary: out.summary ?? "Done.", state: out.state ?? null }
  }
  async launch(prompt) {
    if (prompt !== undefined && (typeof prompt !== "string" || prompt.length > 8000))
      throw new Error("Describe the music in under 8,000 characters.")
    const running = await this.live().catch(() => null)
    if (running && prompt === undefined) return this.status()
    const appPath = this.appPath()
    if (!appPath) throw new Error("OmniSynth is not installed on this computer.")
    const url =
      prompt === undefined ? undefined : `omnisynth://generate?prompt=${encodeURIComponent(prompt)}&source=ditto-desktop`
    await this.open(appPath, url)
    const deadline = Date.now() + this.launchWaitMs
    while (Date.now() < deadline) {
      if (await this.live().catch(() => null)) break
      await this.sleep(500)
    }
    return this.status()
  }
}

// Just-in-time guidance from PR #29's handlers.ts, returned with status so the
// agent learns the DAW from the tool result rather than an always-on prompt.
function quickStart({ installed, running }) {
  if (!installed)
    return "OmniSynth is not installed on this machine. It is open source: https://github.com/omniaura/omnisynth. Tell the user instead of trying another route."
  if (!running)
    return "OmniSynth is installed but not running. Call omnisynth_launch (optionally with a prompt) or ask the user to open it; the tools work once its bridge is up."
  return [
    "The user has OmniSynth open and hears every change immediately.",
    "For a whole track or a big change, call omnisynth_generate with a vivid prompt and any image/audio/text paths; it takes minutes and returns the producer's summary.",
    "For precise edits, call omnisynth_state first, then omnisynth_tool with a DAW tool name such as add_track, update_track, create_patch, set_track_fx, set_param, automate_param, add_modulation, create_section, set_arrangement, set_evolution, set_visuals or set_view.",
    "Do not remove tracks the user did not ask about. Keep going until the request is complete; the DAW is playing while you work.",
  ].join("\n")
}

module.exports = { OmniSynth, PROTOCOL, discoveryPath, appCandidates, quickStart, openApp }
