const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { t3BinaryCandidates } = require("./t3-cli.cjs")

// Strictly allowlisted env API keys for local-first Desktop chat.
// Detection reports PRESENCE ONLY — secret values never cross IPC or logs.
const ENV_KEY_SPECS = [
  {
    envVar: "ANTHROPIC_API_KEY",
    provider: "anthropic",
    label: "Anthropic",
    wire: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-5",
  },
  {
    envVar: "OPENAI_API_KEY",
    provider: "openai",
    label: "OpenAI",
    wire: "openai",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
  },
  {
    envVar: "OPENROUTER_API_KEY",
    provider: "openrouter",
    label: "OpenRouter",
    wire: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-haiku-4.5",
  },
  {
    envVar: "INSTANT_API_KEY",
    provider: "instant",
    label: "Instant (SN46)",
    wire: "openai",
    baseUrl: "https://instantnetwork.ai/v1",
    defaultModel: "orcarouter/GLM-5.3-Flash-Uncensored-FP8",
  },
  {
    envVar: "ENGY_API_KEY",
    provider: "engy",
    label: "Engy",
    wire: "openai",
    baseUrl: "https://api.engy.ai/v1",
    defaultModel: "glm-5.3-flash",
  },
  {
    envVar: "GM_API_KEY",
    provider: "gm",
    label: "SayGM (SN28)",
    wire: "openai",
    baseUrl: "https://api.saygm.ai/v1",
    defaultModel: "glm-5.3-flash-tee",
  },
  {
    envVar: "CHUTES_API_KEY",
    provider: "chutes",
    label: "Chutes (SN64)",
    wire: "openai",
    baseUrl: "https://llm.chutes.ai/v1",
    defaultModel: "moonshotai/Kimi-K3-TEE",
  },
]

const ENV_KEY_MAP = new Map(ENV_KEY_SPECS.map((spec) => [spec.envVar, spec]))

function findExecutable(names, extraCandidates = [], env = process.env) {
  const nameList = Array.isArray(names) ? names : [names]
  const pathDirs = String(env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean)
  const home = os.homedir()
  const standardDirs = [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ]
  const dirs = [...new Set([...standardDirs, ...pathDirs])]
  for (const candidate of extraCandidates) {
    try {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile())
        return candidate
    } catch {
      // Ignore unreadable candidate paths.
    }
  }
  for (const dir of dirs) {
    for (const name of nameList) {
      const full = path.join(dir, name)
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) return full
      } catch {
        // Ignore unreadable PATH entries.
      }
    }
  }
  return null
}

function detectLocalCLIs(env = process.env, exists = fs.existsSync) {
  const home = os.homedir()
  const check = (names, extras = []) => {
    if (exists !== fs.existsSync) {
      const list = [
        ...extras,
        ...names.flatMap((n) => [
          path.join(home, ".local", "bin", n),
          `/opt/homebrew/bin/${n}`,
          `/usr/local/bin/${n}`,
        ]),
      ]
      return list.find((p) => exists(p)) || null
    }
    return findExecutable(names, extras, env)
  }

  const cliCandidates = (name) =>
    process.platform === "win32"
      ? [".exe", ".cmd", ".bat"].map((ext) => `${name}${ext}`)
      : [name]

  const claude = check(cliCandidates("claude"))
  const codex = check(
    cliCandidates("codex"),
    [
      "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    ]
  )
  // Keep t3 CLI detection aligned with T3CliClient's direct-spawnable binary
  // constraint (t3.exe on Windows, t3 on POSIX) so the T3 panel never appears
  // for an unspawnable Windows .cmd/.bat shim.
  const t3 = check(t3BinaryCandidates())
  const btcli = check(cliCandidates("btcli"))
  const cursor = check(cliCandidates("cursor-agent"))

  return {
    claude: Boolean(claude),
    codex: Boolean(codex),
    t3: Boolean(t3),
    btcli: Boolean(btcli),
    cursor: Boolean(cursor),
  }
}

/**
 * Presence-only check for supported provider API keys in the process env.
 * Never returns or logs any key value.
 */
function detectEnvApiKeys(env = process.env) {
  const found = []
  for (const spec of ENV_KEY_SPECS) {
    const raw = env[spec.envVar]
    if (typeof raw === "string" && raw.trim().length > 0) {
      found.push({
        id: `env:${spec.envVar}`,
        envVar: spec.envVar,
        provider: spec.provider,
        label: spec.label,
        defaultModel: spec.defaultModel,
      })
    }
  }
  return found
}

/**
 * Ollama lists models that run on its own servers beside local ones. Only an
 * entry that shows weights on this disk, and nothing remote, counts as local.
 */
function isRemoteOllamaModel(item) {
  const names = [item?.name, item?.model].map((name) => String(name || ""))
  return (
    names.some((name) => /(?:^|[:/_.-])cloud(?=$|[:/_.-])/i.test(name)) ||
    Object.keys(item || {}).some((key) => key.startsWith("remote_")) ||
    !(Number.isFinite(item?.size) && item.size > 0) ||
    !(typeof item?.digest === "string" && item.digest.trim())
  )
}

/** Whether an engine answers on this computer. Anything unproven does not. */
async function engineRunsOnDevice(engineId, fetchImpl = fetch) {
  if (typeof engineId !== "string" || !engineId.startsWith("ollama:"))
    return false
  const name = engineId.slice(7).trim()
  try {
    const response = await fetchImpl("http://127.0.0.1:11434/api/tags", {
      signal: AbortSignal.timeout(600),
      redirect: "error",
    })
    if (!response.ok) return false
    const data = await response.json()
    const item = data?.models?.find?.((model) => model?.name?.trim() === name)
    return Boolean(item) && !isRemoteOllamaModel(item)
  } catch {
    return false
  }
}

async function detectOllamaModels(fetchImpl = fetch) {
  try {
    const response = await fetchImpl("http://127.0.0.1:11434/api/tags", {
      signal: AbortSignal.timeout(600),
      redirect: "error",
    })
    if (!response.ok) return []
    const data = await response.json()
    if (!Array.isArray(data?.models)) return []
    return data.models
      .map((item) => ({
        name: typeof item?.name === "string" ? item.name.trim() : "",
        onDevice: !isRemoteOllamaModel(item),
      }))
      .filter((item) => item.name)
      .slice(0, 12)
  } catch {
    return []
  }
}

/**
 * Detects available local inference & coding tools without requiring sign-in.
 * Priority order:
 *   1. Claude Code CLI (`cli:claude`)
 *   2. Codex CLI (`cli:codex`)
 *   3. First detected env API key (`env:<VAR>`)
 *   4. Local Ollama model (`ollama:<model>`)
 *   5. Ditto $1 Free Trial via local ed25519 wallet (`free-trial`)
 */
async function detectLocalEnvironment({
  env = process.env,
  exists = fs.existsSync,
  fetchImpl = fetch,
  harnessAvailable = false,
} = {}) {
  const clis = detectLocalCLIs(env, exists)
  const envKeys = detectEnvApiKeys(env)
  const ollama = await detectOllamaModels(fetchImpl)
  const ollamaModels = ollama.map((item) => item.name)

  const engines = []
  if (clis.claude) {
    engines.push({
      id: "cli:claude",
      kind: "cli",
      provider: "claude",
      label: "Claude Code",
      badge: "Claude Code",
      detail: "Uses the Claude Code CLI on this computer",
    })
  }
  if (clis.codex) {
    engines.push({
      id: "cli:codex",
      kind: "cli",
      provider: "codex",
      label: "Codex",
      badge: "Codex",
      detail: "Uses the Codex CLI on this computer",
    })
  }
  for (const key of envKeys) {
    engines.push({
      id: key.id,
      kind: "env-key",
      provider: key.provider,
      envVar: key.envVar,
      model: key.defaultModel,
      label: `${key.label} (${key.envVar})`,
      badge: key.envVar,
      detail: `Using ${key.envVar} from your environment`,
    })
  }
  for (const { name: model, onDevice } of ollama.slice(0, 4)) {
    engines.push({
      id: `ollama:${model}`,
      kind: "ollama",
      provider: "ollama",
      model,
      label: `Ollama (${model})`,
      badge: `Ollama · ${model}`,
      detail: onDevice
        ? "Runs on this computer with Ollama"
        : "Runs on Ollama's servers",
      onDevice,
    })
  }
  engines.push({
    id: "free-trial",
    kind: "free-trial",
    provider: "ditto-router",
    label: "$1 Free Trial (Ditto Router)",
    badge: "$1 Free Trial",
    detail: "Bittensor-first ladder (Instant → Engy → GM → Haiku 5.5) via local wallet",
  })

  return {
    clis,
    envKeys,
    ollamaModels,
    engines,
    recommendedEngineId: engines[0].id,
    btcliDetected: clis.btcli,
    t3Detected: clis.t3,
    harnessAvailable,
  }
}

/** What to call an engine that may be given excerpts, or null if none may. */
function excerptEngineLabel(engineId) {
  if (engineId === "cli:claude") return "Claude Code"
  if (engineId === "cli:codex") return "Codex"
  if (engineId === "free-trial") return "Ditto Router"
  if (typeof engineId !== "string" || engineId.length > 160) return null
  if (engineId.startsWith("env:"))
    return ENV_KEY_MAP.get(engineId.slice(4))?.label ?? null
  if (/^ollama:[\w./:@-]{1,128}$/.test(engineId))
    return `Ollama (${engineId.slice(7)})`
  return null
}

module.exports = {
  ENV_KEY_SPECS,
  ENV_KEY_MAP,
  engineRunsOnDevice,
  excerptEngineLabel,
  findExecutable,
  detectLocalCLIs,
  detectEnvApiKeys,
  detectOllamaModels,
  detectLocalEnvironment,
}
