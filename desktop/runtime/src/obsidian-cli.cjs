const fs = require("node:fs")
const fsp = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const { spawn } = require("node:child_process")
const { StringDecoder } = require("node:string_decoder")
const { realPath } = require("./workspace.cjs")

const CLI_TIMEOUT_MS = 15000
const MAX_OUTPUT_BYTES = 120 * 1024
const MAX_READ_FILE_BYTES = 120 * 1024
const MAX_CONTEXT_SEARCH_BYTES = 96 * 1024
const MAX_SEARCH_FILES = 10000
// Where the CLI cannot be asked, a large vault has no other way to be searched.
const MAX_FALLBACK_FILES = 50000
const CLI_PATH_PARAM_KEYS = new Set(["path", "file", "folder", "to", "from", "template"])

const MAX_CLI_VALUE_LEN = 2000
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f\x7f]/
const ANY_TEXT = /^[^]+$/
const TABLE_FORMAT = /^(json|tsv|csv)$/
const FILE_TARGET = { file: ANY_TEXT, path: ANY_TEXT }
const SEARCH_PARAMS = {
  query: ANY_TEXT,
  path: ANY_TEXT,
  limit: /^[1-9]\d{0,5}$/,
  format: /^(text|json)$/,
}
const PLUGIN_PARAMS = { filter: /^(core|community)$/, format: TABLE_FORMAT }

// Safe allowlist for the raw `obsidian_cli` tool: each command with the only
// parameters and flags it may receive (https://obsidian.md/help/cli). Never
// allows arbitrary JS execution (`eval`, `dev:cdp`, `dev:debug`,
// `plugin:install`, etc.).
const ALLOWED_RAW_CLI_COMMANDS = new Map(
  Object.entries({
    version: {},
    vault: { params: { info: /^(name|path|files|folders|size)$/ } },
    vaults: { flags: ["total", "verbose"] },
    open: { params: FILE_TARGET, flags: ["newtab"] },
    commands: { params: { filter: ANY_TEXT } },
    plugins: { params: PLUGIN_PARAMS, flags: ["versions"] },
    "plugins:enabled": { params: PLUGIN_PARAMS, flags: ["versions"] },
    themes: { flags: ["versions"] },
    theme: { params: { name: ANY_TEXT } },
    snippets: {},
    "snippets:enabled": {},
    workspaces: { flags: ["total"] },
    workspace: { flags: ["ids"] },
    tabs: { flags: ["ids"] },
    recents: { flags: ["total"] },
    "sync:status": {},
    "sync:deleted": { flags: ["total"] },
    bookmarks: { params: { format: TABLE_FORMAT }, flags: ["total", "verbose"] },
    bases: {},
    "base:views": {},
    "base:query": {
      params: { ...FILE_TARGET, view: ANY_TEXT, format: /^(json|csv|tsv|md|paths)$/ },
    },
    templates: { flags: ["total"] },
    tags: {
      params: { ...FILE_TARGET, sort: /^(count|name)$/, format: TABLE_FORMAT },
      flags: ["total", "counts", "active"],
    },
    properties: {
      params: {
        ...FILE_TARGET,
        name: ANY_TEXT,
        sort: /^(count|name)$/,
        format: /^(yaml|json|tsv)$/,
      },
      flags: ["total", "counts", "active"],
    },
    aliases: { params: FILE_TARGET, flags: ["total", "verbose", "active"] },
    orphans: { flags: ["total"] },
    deadends: { flags: ["total"] },
    unresolved: { params: { format: TABLE_FORMAT }, flags: ["total", "counts", "verbose"] },
    backlinks: { params: { ...FILE_TARGET, format: TABLE_FORMAT }, flags: ["counts", "total"] },
    links: { params: FILE_TARGET, flags: ["total"] },
    outline: { params: { ...FILE_TARGET, format: /^(tree|md|json)$/ }, flags: ["total"] },
    wordcount: { params: FILE_TARGET, flags: ["words", "characters"] },
    tasks: {
      params: { ...FILE_TARGET, status: /^[^]$/u, format: TABLE_FORMAT },
      flags: ["total", "done", "todo", "verbose", "active", "daily"],
    },
    "daily:path": {},
    "daily:read": {},
    search: { params: SEARCH_PARAMS, flags: ["total", "case"] },
    "search:context": { params: SEARCH_PARAMS, flags: ["case"] },
    files: { params: { folder: ANY_TEXT, ext: /^[a-zA-Z0-9]{1,16}$/ }, flags: ["total"] },
    folders: { params: { folder: ANY_TEXT }, flags: ["total"] },
    file: { params: FILE_TARGET },
    folder: { params: { path: ANY_TEXT, info: /^(files|folders|size)$/ } },
    read: { params: FILE_TARGET },
  }).map(([command, { params = {}, flags = [] }]) => [
    command,
    { params: new Map(Object.entries(params)), flags: new Set(flags) },
  ])
)

// Given a note, these use nothing else.
const NAMED_NOTE_COMMANDS = new Set([
  "aliases",
  "file",
  "links",
  "open",
  "outline",
  "properties",
  "read",
  "tags",
  "tasks",
  "wordcount",
])

const jsonOutput = (result) => JSON.stringify(result)
const fileList = (key) => (result, { format }, flags) => {
  if (flags.has("total")) return String(result.total)
  return format === "json" ? JSON.stringify(result[key]) : result[key].join("\n")
}

const searchArgs = ({ query, path: folder, limit }, flags) => ({
  query,
  path: folder,
  limit: limit || 200,
  case_sensitive: flags.has("case"),
})
/**
 * How Ditto answers, from the vault's own files, the commands that cover more
 * than one named note: [tool, its arguments, its result as the CLI prints it].
 */
const LOCAL_ANSWERS = {
  search: (p, flags) => ["search", searchArgs(p, flags), fileList("files")],
  "search:context": (p, flags) => [
    "search",
    { ...searchArgs(p, flags), context: true },
    ({ matches }) =>
      p.format === "json"
        ? JSON.stringify(matches)
        : matches.map((m) => `${m.path}:${m.line}: ${m.text}`).join("\n"),
  ],
  files: ({ folder, ext }) => ["list_files", { folder, ext }, fileList("files")],
  folders: ({ folder }) => ["list_files", { folder, kind: "folders" }, fileList("folders")],
  folder: (p) => ["manage_file", { action: "folder_info", path: p.path }, jsonOutput],
  tags: ({ sort }) => ["tags", { sort }, jsonOutput],
  properties: () => ["properties", { action: "list" }, jsonOutput],
  aliases: () => ["properties", { action: "aliases" }, jsonOutput],
  tasks: ({ status }, flags) => [
    "tasks",
    { status, filter: flags.has("done") ? "done" : flags.has("todo") ? "todo" : undefined },
    jsonOutput,
  ],
  orphans: () => ["links", { action: "orphans" }, jsonOutput],
  deadends: () => ["links", { action: "deadends" }, jsonOutput],
  unresolved: () => ["links", { action: "unresolved" }, jsonOutput],
  backlinks: (p) => ["links", { action: "backlinks", path: p.path, file: p.file }, jsonOutput],
  bases: () => ["bookmarks_and_bases", { action: "bases" }, fileList("bases")],
  templates: () => ["templates", { action: "list" }, fileList("templates")],
}
// These read notes too, but need a note's name, the daily note's or Obsidian itself.
const VAULT_COMMANDS = new Set([
  ...Object.keys(LOCAL_ANSWERS),
  ...NAMED_NOTE_COMMANDS,
  "base:query",
  "base:views",
  "daily:read",
])

// What a command makes Obsidian read: nothing of a vault, the notes at `paths`,
// or whatever it finds, as for a name, a search or the open note.
const READS_NOTHING = { reads: "nothing" }
const READS_VAULT = { reads: "vault" }
const readsNotes = (...paths) => ({ reads: "notes", paths })

class UnsafeLinkError extends Error {
  constructor() {
    super(
      "This vault has a link that leads outside it or into a protected folder, so this needs a note's path. It cannot use the open note, a whole base or a name that was looked up while links changed."
    )
  }
}

const LOCAL_ANSWER_NOTE =
  "This vault has a link that leads outside it or into a protected folder. Ditto answered from the vault's own files instead of asking Obsidian, so linked files are left out and Obsidian's search operators do not apply."

// Obsidian's CLI is its Electron binary on Windows and Linux. Chromium reads
// switches from any position, even after `--`, and on Windows a switch may also
// start with "/", so none may ever reach it.
function assertSafeCliArgs(args) {
  for (const arg of args) {
    if (typeof arg !== "string" || !arg || /^[-/]/.test(arg) || CONTROL_CHARS.test(arg)) {
      throw new Error("Invalid Obsidian CLI argument.")
    }
  }
}

function isExecutable(filePath) {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return false
    if (process.platform !== "win32") fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function searchPathFor(binaryNames, extraPaths = []) {
  const dirs = String(process.env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean)
  const candidates = []
  for (const dir of dirs) {
    for (const name of binaryNames) candidates.push(path.join(dir, name))
  }
  candidates.push(...extraPaths)
  for (const candidate of candidates) {
    if (candidate && isExecutable(candidate)) return candidate
  }
  return null
}

function defaultObsidianConfigPath() {
  const home = os.homedir()
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "obsidian", "obsidian.json")
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming")
    return path.join(appData, "obsidian", "obsidian.json")
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, ".config")
  return path.join(xdg, "obsidian", "obsidian.json")
}

function detectObsidianInstallation() {
  const home = os.homedir()
  let appInstalled = false
  let bundledCliPath = null
  const cliExtra = []

  if (process.platform === "darwin") {
    const appBundle = "/Applications/Obsidian.app"
    const userAppBundle = path.join(home, "Applications", "Obsidian.app")
    if (fs.existsSync(appBundle)) {
      appInstalled = true
      const bundled = path.join(appBundle, "Contents", "MacOS", "obsidian-cli")
      if (isExecutable(bundled)) bundledCliPath = bundled
    } else if (fs.existsSync(userAppBundle)) {
      appInstalled = true
      const bundled = path.join(userAppBundle, "Contents", "MacOS", "obsidian-cli")
      if (isExecutable(bundled)) bundledCliPath = bundled
    }
    cliExtra.push("/usr/local/bin/obsidian", path.join(home, ".local", "bin", "obsidian"), "/opt/homebrew/bin/obsidian")
    if (bundledCliPath) cliExtra.push(bundledCliPath)
  } else if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local")
    const dirs = [
      path.join(localAppData, "Programs", "Obsidian"),
      path.join(localAppData, "Obsidian"),
    ]
    for (const dir of dirs) {
      if (fs.existsSync(path.join(dir, "Obsidian.exe"))) appInstalled = true
      const com = path.join(dir, "Obsidian.com")
      if (isExecutable(com)) {
        bundledCliPath = com
        cliExtra.push(com)
      }
    }
  } else {
    const localBin = path.join(home, ".local", "bin", "obsidian")
    cliExtra.push(localBin, "/usr/local/bin/obsidian", "/usr/bin/obsidian")
    if (fs.existsSync("/opt/Obsidian/obsidian") || fs.existsSync("/usr/bin/obsidian")) {
      appInstalled = true
    }
    if (isExecutable("/opt/Obsidian/obsidian-cli")) {
      bundledCliPath = "/opt/Obsidian/obsidian-cli"
      cliExtra.push(bundledCliPath)
    }
  }

  const cliPath = searchPathFor(
    process.platform === "win32" ? ["obsidian.com", "obsidian.exe", "obsidian"] : ["obsidian"],
    cliExtra
  )
  const headlessPath = searchPathFor(
    process.platform === "win32" ? ["ob.cmd", "ob.exe", "ob"] : ["ob"],
    [path.join(home, ".local", "bin", "ob"), "/usr/local/bin/ob", "/opt/homebrew/bin/ob"]
  )

  return {
    appInstalled,
    cliInstalled: Boolean(cliPath),
    cliPath: cliPath || "",
    bundledCliPath: bundledCliPath || "",
    canInstallCli: Boolean(bundledCliPath && !cliPath),
    headlessCliInstalled: Boolean(headlessPath),
    headlessCliPath: headlessPath || "",
  }
}

function runBinary(binary, args, { cwd, timeoutMs = CLI_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    assertSafeCliArgs(args)
    const child = spawn(binary, args, {
      cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })
    let stdout = ""
    let stderr = ""
    let truncated = false
    const outDecoder = new StringDecoder("utf8")
    const errDecoder = new StringDecoder("utf8")
    const appendText = (isErr, text) => {
      if (!text) return
      const current = isErr ? stderr : stdout
      const currentBytes = Buffer.byteLength(current, "utf8")
      const textBytes = Buffer.byteLength(text, "utf8")
      if (!isErr && currentBytes + textBytes > MAX_OUTPUT_BYTES) truncated = true
      if (currentBytes >= MAX_OUTPUT_BYTES) return
      let remaining = MAX_OUTPUT_BYTES - currentBytes
      let kept = ""
      if (textBytes <= remaining) {
        kept = text
      } else {
        for (const char of text) {
          const charBytes = Buffer.byteLength(char, "utf8")
          if (charBytes > remaining) break
          kept += char
          remaining -= charBytes
        }
      }
      if (isErr) stderr += kept
      else stdout += kept
    }
    child.stdout.on("data", (chunk) => appendText(false, outDecoder.write(chunk)))
    child.stderr.on("data", (chunk) => appendText(true, errDecoder.write(chunk)))
    const timer = setTimeout(() => {
      child.kill("SIGTERM")
      setTimeout(() => child.kill("SIGKILL"), 2000).unref()
      reject(new Error("Obsidian CLI timed out."))
    }, timeoutMs)
    child.on("error", (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      appendText(false, outDecoder.end())
      appendText(true, errDecoder.end())
      if (code !== 0) {
        reject(new Error((stderr || stdout || `Obsidian CLI exited with code ${code}`).trim().slice(0, 600)))
        return
      }
      resolve({ stdout: stdout.trim(), stderr: stderr.trim(), truncated })
    })
  })
}

// Returns a vault-relative path for the CLI, refusing links that leave the vault.
function cliVaultPath(vault, relPath) {
  // The CLI also accepts a note's name without its extension.
  resolveInsideVault(vault.path, `${relPath}.md`)
  return resolveInsideVault(vault.path, relPath).clean
}

/**
 * Whether Obsidian could reach a file through a link that leads out of the
 * vault or into a protected folder. Links between the vault's own folders are
 * fine: what they lead to is checked where it really is.
 */
async function hasUnsafeLink(vaultRoot) {
  const realRoot = realPath(vaultRoot)
  const isUnsafe = async (link) => {
    let target
    try {
      target = await fsp.realpath(link)
    } catch {
      try {
        // The target is missing, and may be created later.
        target = realPath(followVaultLinks(realRoot, path.relative(realRoot, link)))
      } catch {
        return true // Unknown, so names are looked up here and not by Obsidian.
      }
    }
    return (
      !isContainedPath(realRoot, target) ||
      path.relative(realRoot, target).split(path.sep).some(isProtectedVaultPath)
    )
  }
  const pending = [realRoot]
  while (pending.length) {
    // Several folders at once, for vaults with thousands of them.
    const found = await Promise.all(
      pending.splice(-SCAN_BATCH).map(async (dir) => {
        const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
        const links = []
        for (const entry of entries) {
          // Obsidian never lists its settings, trash or Git data. Settings may
          // be shared between vaults by a link.
          if (isProtectedVaultPath(entry.name) && (dir === realRoot || !entry.isSymbolicLink())) continue
          const full = path.join(dir, entry.name)
          if (entry.isSymbolicLink()) links.push(full)
          else if (entry.isDirectory()) pending.push(full)
        }
        for (const link of links) if (await isUnsafe(link)) return true
        return false
      })
    )
    if (found.includes(true)) return true
  }
  return false
}

/** The path of a note given by name, looked up here among the vault's own files. */
async function findNote(vault, name) {
  const { files } = await walkVault(vault.path, { maxFiles: MAX_FALLBACK_FILES })
  const notes = files.filter((file) => file.path.toLowerCase().endsWith(".md"))
  try {
    return resolveVaultFile(notes, "", name).path
  } catch {
    return resolveVaultFile(files, "", name).path
  }
}

/** The start of `text` that fits in one answer. */
function boundedOutput(text) {
  const bytes = Buffer.from(text, "utf8")
  if (bytes.length <= MAX_OUTPUT_BYTES) return { output: text, truncated: false }
  // A character cut in half at the end is left out.
  return { output: new StringDecoder("utf8").write(bytes.subarray(0, MAX_OUTPUT_BYTES)), truncated: true }
}

async function installObsidianCli() {
  const detected = detectObsidianInstallation()
  if (detected.cliInstalled && detected.cliPath && detected.cliPath !== detected.bundledCliPath) {
    return { installed: true, cliPath: detected.cliPath, message: "Obsidian CLI is already installed." }
  }
  if (!detected.bundledCliPath) {
    if (!detected.appInstalled) {
      return {
        installed: false,
        cliPath: "",
        message: "Install Obsidian 1.12.7+ from obsidian.md, then enable Settings -> General -> Command line interface.",
      }
    }
    return {
      installed: false,
      cliPath: "",
      message: "Upgrade Obsidian to installer 1.12.7+ and enable Settings -> General -> Command line interface.",
    }
  }
  if (process.platform === "darwin" || process.platform === "linux") {
    const targetDir = path.join(os.homedir(), ".local", "bin")
    const target = path.join(targetDir, "obsidian")
    await fsp.mkdir(targetDir, { recursive: true, mode: 0o755 })
    try {
      const st = await fsp.lstat(target)
      let replaceStaleObsidianLink = false
      if (process.platform === "darwin" && st.isSymbolicLink() && !fs.existsSync(target)) {
        const linkTarget = path.resolve(path.dirname(target), await fsp.readlink(target))
        const knownCliPaths = new Set([
          "/Applications/Obsidian.app/Contents/MacOS/obsidian-cli",
          path.join(os.homedir(), "Applications", "Obsidian.app", "Contents", "MacOS", "obsidian-cli"),
        ])
        if (knownCliPaths.has(linkTarget)) {
          replaceStaleObsidianLink = true
        }
      }
      if (replaceStaleObsidianLink) {
        await fsp.unlink(target)
      } else {
        return {
          installed: false,
          cliPath: "",
          message: `${target} already exists; remove it before installing the Obsidian CLI.`,
        }
      }
    } catch (err) {
      if (err.code !== "ENOENT") throw err
    }
    if (process.platform === "darwin") {
      await fsp.symlink(detected.bundledCliPath, target)
    } else {
      await fsp.copyFile(detected.bundledCliPath, target)
      await fsp.chmod(target, 0o755)
    }
    return {
      installed: true,
      cliPath: target,
      message: `Registered Obsidian CLI at ${target}.`,
    }
  }
  return {
    installed: true,
    cliPath: detected.bundledCliPath,
    message: `Found Obsidian CLI at ${detected.bundledCliPath}.`,
  }
}

function discoverObsidianVaults(configPath = defaultObsidianConfigPath()) {
  const vaults = []
  try {
    if (!fs.existsSync(configPath)) return vaults
    const raw = JSON.parse(fs.readFileSync(configPath, "utf8"))
    const entries = raw && typeof raw.vaults === "object" ? Object.entries(raw.vaults) : []
    for (const [id, info] of entries) {
      if (!info || typeof info.path !== "string") continue
      const resolved = path.resolve(info.path)
      if (!fs.existsSync(resolved)) continue
      vaults.push({
        id,
        name: path.basename(resolved),
        path: resolved,
        open: Boolean(info.open),
        source: "obsidian",
      })
    }
  } catch {
    // Malformed or unreadable obsidian.json simply returns empty discovery.
  }
  return vaults
}

function sanitizeRelPath(raw) {
  if (typeof raw !== "string") throw new Error("Invalid path.")
  const normalized = raw.trim().replaceAll("\\", "/").replace(/^\.\//, "")
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
    throw new Error("Absolute paths are not allowed.")
  }
  const hasTrailingDotProtected = normalized.split("/").some((segment) => {
    const lower = segment.toLowerCase()
    const stripped = lower.replace(/[. ]+$/, "")
    return (stripped === ".obsidian" || stripped === ".trash" || stripped === ".git") && stripped !== lower
  })
  if (hasTrailingDotProtected) {
    throw new Error("Invalid protected vault path segment.")
  }
  let cleaned = path.posix.normalize(normalized)
  if (process.platform === "win32") {
    // Windows drops trailing dots and spaces, which would turn ".." into "".
    if (cleaned.split("/").some((segment) => /^[. ]+$/.test(segment))) {
      throw new Error("Path traversal is not allowed.")
    }
    cleaned = cleaned
      .split("/")
      .map((segment) => segment.replace(/[. ]+$/, ""))
      .join("/")
  }
  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned.startsWith("../") || cleaned.includes("/../")) {
    throw new Error("Path traversal is not allowed.")
  }
  return cleaned
}

function isProtectedVaultPath(clean) {
  const first = (clean.split("/")[0] || "").replace(/[. ]+$/, "").toLowerCase()
  return first === ".obsidian" || first === ".trash" || first === ".git"
}

function isContainedPath(root, target) {
  const rel = path.relative(root, target)
  return rel.split(path.sep)[0] !== ".." && !path.isAbsolute(rel)
}

const MAX_LINKS = 40
const SCAN_BATCH = 32

/** Where following a link starts, and the parts that are left to walk. */
function startOfLink(current, target, platformPath = path) {
  const windows = platformPath.sep === "\\"
  const clean = windows
    ? target.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\(?=[a-z]:[\\/])/i, "")
    : target
  // "D:name" is relative to that drive's current folder, which is not known here.
  // The others name a device or a volume by its id.
  if (windows && /^([a-z]:(?![\\/])|[\\/]{2}[?.][\\/]|\\\?\?\\)/i.test(clean)) {
    throw new Error("Symlink path escapes vault root.")
  }
  const { root } = platformPath.parse(clean)
  return {
    // "\\name" on Windows starts at the root of the link's own drive.
    from: root ? platformPath.resolve(current, root) : current,
    parts: clean.slice(root.length).split(windows ? /[\\/]/ : "/"),
  }
}

/**
 * Where a vault-relative path really leads, following every link on the way,
 * including one whose target does not exist yet: writing there would create it.
 */
function followVaultLinks(realRoot, relPath) {
  let current = realRoot
  let links = 0
  // Elsewhere than on Windows a name may contain a backslash.
  const pending = relPath.split(path.sep === "\\" ? /[\\/]/ : "/")
  while (pending.length) {
    const part = pending.shift()
    if (!part || part === ".") continue
    if (part === "..") {
      current = path.dirname(current)
      continue
    }
    const next = path.join(current, part)
    const isLink = fs.lstatSync(next, { throwIfNoEntry: false })?.isSymbolicLink()
    if (!isLink) {
      current = next
      continue
    }
    if (++links > MAX_LINKS) throw new Error("Too many links in vault path.")
    const { from, parts } = startOfLink(current, fs.readlinkSync(next))
    current = from
    pending.unshift(...parts)
  }
  return current
}

function resolveInsideVault(vaultRoot, relPath, { allowConfig = false } = {}) {
  const clean = sanitizeRelPath(relPath)
  if (!allowConfig && isProtectedVaultPath(clean)) {
    throw new Error("Access to .obsidian, .trash, or .git paths is not allowed.")
  }
  const root = path.resolve(vaultRoot)
  const full = path.resolve(root, clean)
  if (!isContainedPath(root, full)) {
    throw new Error("Path escapes vault root.")
  }
  let real = clean
  // Links must not lead out of the vault, even ones whose target is missing.
  if (fs.existsSync(root)) {
    const realRoot = realPath(root)
    // A disk can know one name by several spellings, so compare the one it uses.
    const realTarget = realPath(followVaultLinks(realRoot, clean))
    if (!isContainedPath(realRoot, realTarget)) {
      throw new Error("Symlink path escapes vault root.")
    }
    real = path.relative(realRoot, realTarget).replaceAll("\\", "/")
    if (!allowConfig && isProtectedVaultPath(real)) {
      throw new Error("Access to .obsidian, .trash, or .git paths is not allowed.")
    }
  }
  return { clean, full, real }
}

async function walkVault(vaultRoot, { includeHidden = false, maxFiles = MAX_SEARCH_FILES } = {}) {
  const files = []
  const folders = []
  const root = path.resolve(vaultRoot)

  async function visit(dir, prefix) {
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      if (!includeHidden && isProtectedVaultPath(entry.name)) {
        continue
      }
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        folders.push(rel)
        await visit(full, rel)
      } else if (entry.isFile()) {
        if (files.length >= maxFiles) {
          throw new Error(
            maxFiles > MAX_SEARCH_FILES
              ? `This vault has more than ${maxFiles} files and a link that leads outside it, so it cannot be searched. Name a note by its path, or remove the link.`
              : `Vault exceeds the ${maxFiles}-file local scan limit; use the Obsidian CLI or a smaller vault.`
          )
        }
        try {
          const st = await fsp.stat(full)
          files.push({
            path: rel,
            size: st.size,
            created: Math.round(st.birthtimeMs || st.ctimeMs),
            modified: Math.round(st.mtimeMs),
          })
        } catch {
          // skip unreadable file
        }
      }
    }
  }

  await visit(root, "")
  files.sort((a, b) => a.path.localeCompare(b.path))
  folders.sort()
  return { files, folders }
}

function normalizeFolderFilter(raw) {
  return String(raw || "")
    .trim()
    .replaceAll("\\", "/")
    .replace(/^\/|\/$/g, "")
}

function resolveVaultFile(files, exactPath, fileName) {
  if (exactPath && String(exactPath).trim()) {
    const clean = sanitizeRelPath(exactPath)
    const exact = files.find((f) => f.path === clean)
    if (exact) return exact
    if (!clean.toLowerCase().endsWith(".md")) {
      const md = files.find((f) => f.path === `${clean}.md`)
      if (md) return md
    }
    throw new Error(`File not found: ${clean}`)
  }
  const target = String(fileName || "").trim().replace(/\.md$/i, "").toLowerCase()
  if (!target) throw new Error("Provide either path or file.")
  const exact = files.find(
    (f) => f.path.toLowerCase() === target || f.path.replace(/\.md$/i, "").toLowerCase() === target
  )
  if (exact) return exact
  const matches = files.filter((f) => {
    const base = path.posix.basename(f.path).toLowerCase()
    const baseNoExt = base.replace(/\.[^.]+$/, "")
    return base === target || baseNoExt === target
  })
  if (matches.length === 0) throw new Error(`File not found: ${fileName}`)
  if (matches.length > 1) {
    const sample = matches
      .slice(0, 5)
      .map((m) => m.path)
      .join(", ")
    throw new Error(`Ambiguous note name "${fileName}" matches multiple files (${sample}); specify an exact path.`)
  }
  return matches[0]
}

function splitFrontmatter(content) {
  if (!content.startsWith("---\n") && !content.startsWith("---\r\n")) return ["", content]
  const lines = content.split("\n")
  for (let i = 1; i < lines.length; i++) {
    const t = lines[i].replace(/\r$/, "")
    if (t === "---" || t === "...") {
      return [lines.slice(0, i + 1).join("\n") + "\n", lines.slice(i + 1).join("\n")]
    }
  }
  return ["", content]
}

function parseFrontmatter(content) {
  const [fm] = splitFrontmatter(content)
  const props = {}
  if (!fm) return props
  const lines = fm.split("\n")
  let listKey = ""
  for (let i = 1; i < lines.length - 1; i++) {
    const line = lines[i].replace(/\r$/, "")
    const trimmed = line.trim()
    if (!trimmed || trimmed === "---") continue
    if (listKey && trimmed.startsWith("- ")) {
      props[listKey].push(trimmed.slice(2).trim().replace(/^["']|["']$/g, ""))
      continue
    }
    listKey = ""
    const colon = line.indexOf(":")
    if (colon <= 0) continue
    const key = line.slice(0, colon).trim()
    const val = line.slice(colon + 1).trim()
    if (!val) {
      listKey = key
      props[key] = []
    } else if (val.startsWith("[") && val.endsWith("]")) {
      const inner = val.slice(1, -1).trim()
      props[key] = inner ? inner.split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")) : []
    } else {
      props[key] = val.replace(/^["']|["']$/g, "")
    }
  }
  return props
}

function formatYamlFrontmatterValue(raw) {
  const value = String(raw)
  if (/[\r\n]/.test(value)) {
    throw new Error("Frontmatter property values cannot contain line breaks.")
  }
  if (
    value === "" ||
    value.trim() !== value ||
    /[:#"']/.test(value) ||
    /^[-?:,[\]{}#&*!|>%@`~]/.test(value) ||
    /^(true|false|yes|no|on|off|null|y|n|\.nan|\.inf|-\.inf|\+\.inf)$/i.test(value)
  ) {
    return JSON.stringify(value)
  }
  return value
}

function setFrontmatterProp(content, name, value) {
  const cleanName = String(name || "").trim()
  if (!cleanName || /[\r\n:]/.test(cleanName)) {
    throw new Error("Invalid frontmatter property name.")
  }
  const [fm, body] = splitFrontmatter(content)
  const line = `${cleanName}: ${formatYamlFrontmatterValue(value)}`
  if (!fm) return `---\n${line}\n---\n${body}`
  const lines = fm.replace(/\n$/, "").split("\n")
  const out = []
  let replaced = false
  let skipping = false
  for (let i = 0; i < lines.length; i++) {
    if (i === 0 || i === lines.length - 1) {
      if (i === lines.length - 1 && !replaced) out.push(line)
      out.push(lines[i])
      continue
    }
    if (skipping) {
      if (/^[ \t]/.test(lines[i]) || lines[i].trim().startsWith("- ")) continue
      skipping = false
    }
    if (!/^[ \t]/.test(lines[i])) {
      const colon = lines[i].indexOf(":")
      if (colon > 0 && lines[i].slice(0, colon).trim() === cleanName) {
        out.push(line)
        replaced = true
        if (!lines[i].slice(colon + 1).trim()) skipping = true
        continue
      }
    }
    out.push(lines[i])
  }
  return `${out.join("\n")}\n${body}`
}

function removeFrontmatterProp(content, name) {
  const [fm, body] = splitFrontmatter(content)
  if (!fm) return content
  const lines = fm.replace(/\n$/, "").split("\n")
  const out = []
  let skipping = false
  for (let i = 0; i < lines.length; i++) {
    if (i === 0 || i === lines.length - 1) {
      out.push(lines[i])
      continue
    }
    if (skipping) {
      if (/^[ \t]/.test(lines[i]) || lines[i].trim().startsWith("- ")) continue
      skipping = false
    }
    if (!/^[ \t]/.test(lines[i])) {
      const colon = lines[i].indexOf(":")
      if (colon > 0 && lines[i].slice(0, colon).trim() === name) {
        if (!lines[i].slice(colon + 1).trim()) skipping = true
        continue
      }
    }
    out.push(lines[i])
  }
  return out.length <= 2 ? body : `${out.join("\n")}\n${body}`
}

function extractTags(content) {
  const tags = []
  const props = parseFrontmatter(content)
  for (const key of ["tags", "tag"]) {
    const val = props[key]
    const list = Array.isArray(val) ? val : typeof val === "string" && val ? [val] : []
    for (const item of list) {
      const clean = String(item).trim().replace(/^#/, "")
      if (clean) tags.push(clean)
    }
  }
  const [, body] = splitFrontmatter(content)
  let inFence = false
  for (const line of body.split("\n")) {
    if (line.trim().startsWith("```")) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    for (const m of line.matchAll(/(?:^|[\s(])#([A-Za-z0-9_/-]+)/g)) {
      tags.push(m[1])
    }
  }
  return tags
}

function extractLinks(content) {
  const [, body] = splitFrontmatter(content)
  const links = []
  let inFence = false
  for (const line of body.split("\n")) {
    if (line.trim().startsWith("```")) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    for (const m of line.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
      if (m[1].trim()) links.push(m[1].trim())
    }
  }
  return links
}

function formatDateYMD(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

class LocalObsidian {
  constructor({ configPath, runBinaryImpl = runBinary } = {}) {
    this.configPath = configPath || defaultObsidianConfigPath()
    this.runBinary = runBinaryImpl
    this.vaultLocks = new Map()
  }

  withVaultLock(vaultPath, fn) {
    const key = path.resolve(vaultPath)
    const prev = this.vaultLocks.get(key) || Promise.resolve()
    const next = prev.then(fn)
    const settled = next.then(
      () => {},
      () => {}
    )
    this.vaultLocks.set(key, settled)
    settled.then(() => {
      if (this.vaultLocks.get(key) === settled) this.vaultLocks.delete(key)
    })
    return next
  }

  cliVaultArg(vault, customVaults) {
    if (vault.source === "obsidian" && vault.id) {
      return `vault=${vault.id}`
    }
    const all = this.listVaults(customVaults)
    const duplicates = all.filter((v) => v.name.toLowerCase() === vault.name.toLowerCase())
    if (duplicates.length > 1) {
      throw new Error(`Multiple local vaults share the name "${vault.name}"; open the vault in Obsidian or use its Obsidian vault ID.`)
    }
    return `vault=${vault.name}`
  }

  detect() {
    return detectObsidianInstallation()
  }

  async installCli() {
    return installObsidianCli()
  }

  listVaults(customVaults = []) {
    const discovered = discoverObsidianVaults(this.configPath)
    const byPath = new Map()
    for (const v of discovered) byPath.set(v.path, v)
    for (const custom of customVaults) {
      if (!custom || typeof custom.path !== "string") continue
      const resolved = path.resolve(custom.path)
      if (!fs.existsSync(resolved) || byPath.has(resolved)) continue
      byPath.set(resolved, {
        id: custom.id || `custom:${resolved}`,
        name: custom.name || path.basename(resolved),
        path: resolved,
        open: false,
        source: "custom",
      })
    }
    return [...byPath.values()]
  }

  selectVault(customVaults, selector) {
    const vaults = this.listVaults(customVaults)
    if (vaults.length === 0) throw new Error("No local Obsidian vaults found. Add a vault folder in Ditto Desktop settings.")
    if (!selector || !String(selector).trim()) {
      return vaults.find((v) => v.open) || vaults[0]
    }
    const want = String(selector).trim().toLowerCase()
    const idMatch = vaults.find((v) => v.id.toLowerCase() === want)
    if (idMatch) return idMatch
    const matches = vaults.filter((v) => v.name.toLowerCase() === want)
    if (matches.length > 1) {
      throw new Error(`Multiple local vaults match "${selector}"; use the vault ID instead of the name.`)
    }
    if (matches.length === 0) throw new Error(`Local Obsidian vault not found: ${selector}`)
    return matches[0]
  }

  async callTool(name, args = {}, { customVaults = [], mode = "auto" } = {}) {
    if (name === "obsidian_cli") {
      return this.runAllowlistedCli(args, customVaults)
    }
    if (name === "vaults" && args.action !== "info") {
      const vaults = this.listVaults(customVaults)
      return { total: vaults.length, vaults: vaults.map(({ id, name: vName, open, source }) => ({ id, name: vName, open, source })) }
    }
    const vault = this.selectVault(customVaults, args.vault)

    // Try official Obsidian CLI for CLI-native operations (like history),
    // propagating real CLI execution errors instead of silently masking them,
    // and serializing mutating CLI operations (like history restore) with vault writes.
    if (mode === "cli" || (mode === "auto" && name === "history")) {
      const runCli = () => this.tryOfficialCli(name, args, vault, customVaults)
      const cliMutates = name === "history" && String(args.action || "") === "restore"
      const cliAttempt = cliMutates ? await this.withVaultLock(vault.path, runCli) : await runCli()
      if (cliAttempt !== null) return cliAttempt
    }
    const isMutating =
      name === "write_note" ||
      name === "edit_note" ||
      (name === "manage_file" && args.action !== "info" && args.action !== "folder_info") ||
      (name === "daily_note" && (args.action === "append" || args.action === "prepend")) ||
      (name === "properties" && (args.action === "set" || args.action === "remove")) ||
      (name === "tasks" && args.action && args.action !== "list" && args.action !== "show") ||
      (name === "bookmarks_and_bases" && args.action === "bookmark_add")
    if (isMutating) {
      return this.withVaultLock(vault.path, () => this.executeOnFilesystem(name, args, vault))
    }
    return this.executeOnFilesystem(name, args, vault)
  }

  async runAllowlistedCli(args, customVaults) {
    const cmd = String(args.command || "").trim()
    const schema = ALLOWED_RAW_CLI_COMMANDS.get(cmd)
    if (!schema) {
      throw new Error(`Obsidian CLI command "${cmd}" is not allowlisted for agent execution.`)
    }
    const detected = this.detect()
    if (!detected.cliInstalled) {
      throw new Error("Obsidian CLI is not installed. Enable Command line interface in Obsidian 1.12.7+ or click Install CLI in Ditto Desktop.")
    }
    const params =
      args.params && typeof args.params === "object" && !Array.isArray(args.params)
        ? Object.entries(args.params)
        : []
    // Paths and links are checked in one vault, so the CLI must be told to use it.
    const needsVault = VAULT_COMMANDS.has(cmd) || params.some(([k]) => CLI_PATH_PARAM_KEYS.has(k))
    const vault = args.vault || needsVault ? this.selectVault(customVaults, args.vault) : null
    const cliArgs = vault ? [this.cliVaultArg(vault, customVaults), cmd] : [cmd]
    const checked = {}
    for (const [k, v] of params) {
      const allowed = schema.params.get(k)
      if (!allowed) throw new Error(`Parameter "${k}" is not allowed for Obsidian CLI command "${cmd}".`)
      let val = String(v)
      if (val.length > MAX_CLI_VALUE_LEN || CONTROL_CHARS.test(val) || !allowed.test(val)) {
        throw new Error(`Invalid value for Obsidian CLI parameter "${k}".`)
      }
      if (CLI_PATH_PARAM_KEYS.has(k)) val = cliVaultPath(vault, val)
      checked[k] = val
    }
    const flags = new Set()
    for (const flag of Array.isArray(args.flags) ? args.flags : []) {
      const clean = String(flag).trim()
      if (!schema.flags.has(clean)) {
        throw new Error(`Flag "${clean}" is not allowed for Obsidian CLI command "${cmd}".`)
      }
      flags.add(clean)
    }

    if (checked.path && checked.file) throw new Error('Give either "path" or "file", not both.')
    const argsWith = (note) => [
      ...cliArgs,
      ...Object.entries(checked).map(([k, val]) => (note && (k === "path" || k === "file") ? note : `${k}=${val}`)),
      ...flags,
    ]
    const reply = ({ stdout, truncated }) => ({ command: cmd, output: stdout, truncated })
    const usesOpenNote = flags.has("active") || flags.has("daily")
    if (NAMED_NOTE_COMMANDS.has(cmd) && (checked.path || checked.file) && !usesOpenNote)
      return reply(await this.askAboutNote(vault, checked, argsWith))
    try {
      return reply(await this.askObsidian(vault, argsWith(), VAULT_COMMANDS.has(cmd) ? READS_VAULT : READS_NOTHING))
    } catch (error) {
      if (!(error instanceof UnsafeLinkError)) throw error
      return this.answerFromVault(cmd, checked, flags, vault, customVaults)
    }
  }

  /**
   * The only way to Obsidian's CLI. What the command may read is checked before
   * it runs and again before its answer, or its error, is used, because a link
   * may be added meanwhile. Anything but the two narrower cases counts as the
   * whole vault.
   */
  async askObsidian(vault, args, scope) {
    const check = async () => {
      if (scope?.reads === "nothing") return
      if (scope?.reads === "notes" && scope.paths.length) {
        for (const notePath of scope.paths) cliVaultPath(vault, notePath)
      } else if (!vault || (await hasUnsafeLink(vault.path))) throw new UnsafeLinkError()
    }
    const { cliPath } = this.detect()
    await check()
    let result
    let failure
    try {
      result = await this.runBinary(cliPath, args)
    } catch (error) {
      failure = error
    }
    await check()
    if (failure) throw failure
    return result
  }

  /**
   * Asks about one note. Obsidian looks a name up in every folder and follows
   * links, so in a vault with an unsafe link the name is looked up here.
   */
  async askAboutNote(vault, { path: notePath, file }, argsWith) {
    let target = notePath
    if (!target) {
      const name = cliVaultPath(vault, file)
      if (!(await hasUnsafeLink(vault.path))) return this.askObsidian(vault, argsWith(`file=${name}`), READS_VAULT)
      target = await findNote(vault, name)
    }
    const clean = cliVaultPath(vault, target)
    return this.askObsidian(vault, argsWith(`path=${clean}`), readsNotes(clean))
  }

  /** Answers a command in a vault whose links Obsidian must not follow. */
  async answerFromVault(cmd, params, flags, vault, customVaults) {
    if (cmd === "daily:read" || flags.has("daily")) {
      const found = await this.askObsidian(vault, [this.cliVaultArg(vault, customVaults), "daily:path"], READS_NOTHING)
      const { file: _file, ...rest } = params
      return this.runAllowlistedCli(
        {
          command: cmd === "daily:read" ? "read" : cmd,
          vault: vault.id,
          params: { ...rest, path: found.stdout.trim() },
          flags: [...flags].filter((flag) => flag !== "daily"),
        },
        customVaults
      )
    }
    const answer = LOCAL_ANSWERS[cmd]
    if (!answer || flags.has("active") || (cmd === "backlinks" && !params.path && !params.file)) {
      throw new UnsafeLinkError()
    }
    // Files are listed where they really are, not under links between folders.
    const real = { ...params }
    for (const k of ["path", "folder"]) if (real[k]) ({ real: real[k] } = resolveInsideVault(vault.path, real[k]))
    const [tool, toolArgs, print] = answer(real, flags)
    const result = await this.executeOnFilesystem(tool, toolArgs, vault, { maxFiles: MAX_FALLBACK_FILES })
    const { output, truncated } = boundedOutput(print(result, params, flags))
    return { command: cmd, output, truncated: truncated || Boolean(result.truncated), note: LOCAL_ANSWER_NOTE }
  }

  async tryOfficialCli(name, args, vault, customVaults) {
    const detected = this.detect()
    if (!detected.cliInstalled) return null
    const vaultArg = this.cliVaultArg(vault, customVaults)
    const historyVersion = () => {
      const version = String(args.version || 1)
      if (!/^[1-9]\d{0,8}$/.test(version)) throw new Error("Invalid history version.")
      return version
    }
    if (name !== "history") return null
    // Each action's command, and what follows the note.
    const noteActions = {
      list: () => ["sync:history"],
      diff: () => ["diff", ...(args.version ? [`from=${historyVersion()}`] : [])],
      read: () => ["sync:read", `version=${historyVersion()}`],
      restore: () => ["sync:restore", `version=${historyVersion()}`],
    }
    const action = String(args.action || "status")
    let res
    if (action === "status" || action === "deleted") {
      res = await this.askObsidian(vault, [vaultArg, `sync:${action}`], READS_NOTHING)
    } else if (Object.hasOwn(noteActions, action)) {
      const [command, ...rest] = noteActions[action]()
      const argsWith = (note) => [vaultArg, command, note, ...rest]
      const note = { path: args.path && String(args.path), file: args.file && String(args.file) }
      // Without a note, Obsidian uses the open one.
      res = await (note.path || note.file
        ? this.askAboutNote(vault, note, argsWith)
        : this.askObsidian(vault, [vaultArg, command, ...rest], READS_VAULT))
    } else return null
    return { source: "obsidian-cli", output: res.stdout, truncated: res.truncated }
  }

  async executeOnFilesystem(name, args, vault, { maxFiles } = {}) {
    const statExplicitFile = async (exactPath) => {
      const candidates = [String(exactPath || "").trim()]
      if (candidates[0] && !candidates[0].toLowerCase().endsWith(".md")) {
        candidates.push(`${candidates[0]}.md`)
      }
      for (const candidate of candidates) {
        if (!candidate) continue
        const { clean, full } = resolveInsideVault(vault.path, candidate)
        try {
          const st = await fsp.stat(full)
          if (st.isFile()) {
            return {
              path: clean,
              size: st.size,
              created: Math.round(st.birthtimeMs || st.ctimeMs),
              modified: Math.round(st.mtimeMs),
            }
          }
        } catch {
          // try next candidate
        }
      }
      throw new Error(`File not found: ${sanitizeRelPath(exactPath)}`)
    }
    const writeText = async (rel, content) => {
      const { full } = resolveInsideVault(vault.path, rel)
      const dir = path.dirname(full)
      await fsp.mkdir(dir, { recursive: true })
      let mode
      try {
        mode = (await fsp.stat(full)).mode & 0o777
      } catch (err) {
        if (err.code !== "ENOENT") throw err
      }
      const tmpDir = await fsp.mkdtemp(path.join(dir, ".ditto-write-"))
      const tmp = path.join(tmpDir, path.basename(full))
      try {
        await fsp.writeFile(tmp, content, { encoding: "utf8", mode })
        await fsp.rename(tmp, full)
      } finally {
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
      }
    }
    const readBoundedDirect = async (rel, knownSize) => {
      const { clean, full } = resolveInsideVault(vault.path, rel)
      const size = knownSize !== undefined ? knownSize : (await fsp.stat(full)).size
      if (size > MAX_READ_FILE_BYTES) {
        throw new Error(`File ${clean} is ${size} bytes, exceeding the ${MAX_READ_FILE_BYTES}-byte local read limit.`)
      }
      return fsp.readFile(full, "utf8")
    }

    // Fast path for explicit-path single-file operations: avoid walking the entire vault.
    if (name === "read_note" && !args.random && args.path && String(args.path).trim()) {
      const target = await statExplicitFile(args.path)
      const content = await readBoundedDirect(target.path, target.size)
      return {
        path: target.path,
        name: path.posix.basename(target.path, path.posix.extname(target.path)),
        extension: path.posix.extname(target.path).slice(1),
        size: Buffer.byteLength(content, "utf8"),
        created: target.created,
        modified: target.modified,
        content,
      }
    }
    if (name === "write_note" && !args.template) {
      let targetRel = String(args.path || "").trim()
      const isGeneratedUnique = Boolean(args.unique && !targetRel)
      if (!targetRel) {
        let base = String(args.name || "").trim() || (args.unique ? formatDateYMD().replaceAll("-", "") : "Untitled")
        if (!base.toLowerCase().endsWith(".md")) base += ".md"
        targetRel = base
      } else if (!path.posix.basename(targetRel).includes(".")) {
        targetRel += ".md"
      }
      let resolved = resolveInsideVault(vault.path, targetRel)
      if (isGeneratedUnique && fs.existsSync(resolved.full)) {
        const ext = path.posix.extname(resolved.clean)
        const stem = ext ? resolved.clean.slice(0, -ext.length) : resolved.clean
        for (let i = 1; i <= 1000; i++) {
          const candidate = resolveInsideVault(vault.path, `${stem}-${i}${ext}`)
          if (!fs.existsSync(candidate.full)) {
            resolved = candidate
            break
          }
        }
      }
      const { clean, full } = resolved
      if (!args.overwrite && fs.existsSync(full)) {
        throw new Error(`File already exists: ${clean} (pass overwrite=true to replace)`)
      }
      const body = String(args.content || "")
      await writeText(clean, body)
      return { path: clean, bytes: Buffer.byteLength(body, "utf8"), status: "created" }
    }
    if (name === "edit_note" && args.path && String(args.path).trim()) {
      const mode = String(args.mode || "")
      if (mode !== "append" && mode !== "prepend") throw new Error("mode must be 'append' or 'prepend'.")
      const target = await statExplicitFile(args.path)
      const existing = await readBoundedDirect(target.path, target.size)
      const insert = String(args.content || "")
      const sep = args.inline ? "" : "\n"
      let updated
      if (mode === "append") {
        updated = existing ? (existing.endsWith("\n") || args.inline ? existing + insert : `${existing}\n${insert}`) : insert
      } else {
        const [fm, rest] = splitFrontmatter(existing)
        updated = rest ? `${fm}${insert}${sep}${rest}` : `${fm}${insert}`
      }
      await writeText(target.path, updated)
      return { path: target.path, mode, bytes: Buffer.byteLength(updated, "utf8") }
    }
    if (name === "daily_note") {
      const dailyPath = await this.dailyNotePath(vault.path)
      const action = String(args.action || "read")
      if (action === "path") return { path: dailyPath }
      if (action === "read") return this.executeOnFilesystem("read_note", { path: dailyPath }, vault)
      if (action === "append" || action === "prepend") {
        const { full } = resolveInsideVault(vault.path, dailyPath)
        if (!fs.existsSync(full)) {
          await writeText(dailyPath, String(args.content || ""))
          return { path: dailyPath, mode: action, created: true }
        }
        return this.executeOnFilesystem("edit_note", { mode: action, path: dailyPath, content: args.content, inline: args.inline }, vault)
      }
      throw new Error(`Unsupported daily_note action: ${action}`)
    }

    const { files, folders } = await walkVault(vault.path, { maxFiles })
    const fileSizes = new Map(files.map((f) => [f.path, f.size]))
    const readText = async (rel) => readBoundedDirect(rel, fileSizes.get(sanitizeRelPath(rel)))
    let skippedFiles = 0
    const readScanText = async (fileEntry) => {
      if (fileEntry.size > MAX_READ_FILE_BYTES) {
        skippedFiles++
        return ""
      }
      try {
        return await readText(fileEntry.path)
      } catch {
        skippedFiles++
        return ""
      }
    }
    const partialMeta = () => (skippedFiles > 0 ? { partial: true, skipped_files: skippedFiles } : {})

    switch (name) {
      case "vaults": {
        const totalSize = files.reduce((sum, f) => sum + f.size, 0)
        return { name: vault.name, files: files.length, folders: folders.length, size_bytes: totalSize, adapter: "local" }
      }
      case "list_files": {
        const folderFilter = normalizeFolderFilter(args.folder)
        if (args.kind === "folders") {
          const list = folderFilter ? folders.filter((d) => d.startsWith(`${folderFilter}/`)) : folders
          return args.total_only ? { total: list.length } : { total: list.length, folders: list }
        }
        const ext = String(args.ext || "").trim().toLowerCase().replace(/^\./, "")
        const list = files.filter((f) => {
          if (folderFilter && !f.path.startsWith(`${folderFilter}/`)) return false
          if (ext && path.posix.extname(f.path).slice(1).toLowerCase() !== ext) return false
          return true
        })
        return args.total_only
          ? { total: list.length }
          : { total: list.length, files: list.map((f) => f.path) }
      }
      case "read_note": {
        let target
        if (args.random) {
          const folderFilter = normalizeFolderFilter(args.folder)
          const md = files.filter(
            (f) => f.path.toLowerCase().endsWith(".md") && (!folderFilter || f.path.startsWith(`${folderFilter}/`))
          )
          if (md.length === 0) throw new Error("No markdown notes found.")
          target = md[Math.floor(Math.random() * md.length)]
        } else {
          target = resolveVaultFile(files, args.path, args.file)
        }
        if (target.size > MAX_READ_FILE_BYTES) {
          throw new Error(
            `File ${target.path} is ${target.size} bytes, exceeding the ${MAX_READ_FILE_BYTES}-byte local read limit.`
          )
        }
        const content = await readText(target.path)
        return {
          path: target.path,
          name: path.posix.basename(target.path, path.posix.extname(target.path)),
          extension: path.posix.extname(target.path).slice(1),
          size: Buffer.byteLength(content, "utf8"),
          created: target.created,
          modified: target.modified,
          content,
        }
      }
      case "write_note": {
        let targetRel = String(args.path || "").trim()
        const isGeneratedUnique = Boolean(args.unique && !targetRel)
        if (!targetRel) {
          let base = String(args.name || "").trim() || (args.unique ? formatDateYMD().replaceAll("-", "") : "Untitled")
          if (!base.toLowerCase().endsWith(".md")) base += ".md"
          targetRel = base
        } else if (!path.posix.basename(targetRel).includes(".")) {
          targetRel += ".md"
        }
        let resolved = resolveInsideVault(vault.path, targetRel)
        if (isGeneratedUnique && fs.existsSync(resolved.full)) {
          const ext = path.posix.extname(resolved.clean)
          const stem = ext ? resolved.clean.slice(0, -ext.length) : resolved.clean
          for (let i = 1; i <= 1000; i++) {
            const candidate = resolveInsideVault(vault.path, `${stem}-${i}${ext}`)
            if (!fs.existsSync(candidate.full)) {
              resolved = candidate
              break
            }
          }
        }
        const { clean, full } = resolved
        if (!args.overwrite && fs.existsSync(full)) {
          throw new Error(`File already exists: ${clean} (pass overwrite=true to replace)`)
        }
        let body = String(args.content || "")
        if (args.template) {
          const tpl = await this.readTemplate(vault.path, files, args.template, path.posix.basename(clean, ".md"), true)
          body = body ? `${tpl}\n${body}` : tpl
        }
        await writeText(clean, body)
        return { path: clean, bytes: Buffer.byteLength(body, "utf8"), status: "created" }
      }
      case "edit_note": {
        const mode = String(args.mode || "")
        if (mode !== "append" && mode !== "prepend") throw new Error("mode must be 'append' or 'prepend'.")
        const target = resolveVaultFile(files, args.path, args.file)
        const existing = await readText(target.path)
        const insert = String(args.content || "")
        const sep = args.inline ? "" : "\n"
        let updated
        if (mode === "append") {
          updated = existing ? (existing.endsWith("\n") || args.inline ? existing + insert : `${existing}\n${insert}`) : insert
        } else {
          const [fm, rest] = splitFrontmatter(existing)
          updated = rest ? `${fm}${insert}${sep}${rest}` : `${fm}${insert}`
        }
        await writeText(target.path, updated)
        return { path: target.path, mode, bytes: Buffer.byteLength(updated, "utf8") }
      }
      case "manage_file": {
        const action = String(args.action || "")
        if (action === "folder_info") {
          const clean = sanitizeRelPath(args.path)
          const subFiles = files.filter((f) => f.path.startsWith(`${clean}/`))
          const subFolders = folders.filter((d) => d.startsWith(`${clean}/`))
          return { path: clean, files: subFiles.length, folders: subFolders.length, size: subFiles.reduce((s, f) => s + f.size, 0) }
        }
        const target = resolveVaultFile(files, args.path, args.file)
        if (action === "info") return target
        if (action === "delete") {
          const { full } = resolveInsideVault(vault.path, target.path)
          if (args.permanent) {
            await fsp.unlink(full)
          } else {
            const { full: trashDir } = resolveInsideVault(vault.path, ".trash", { allowConfig: true })
            await fsp.mkdir(trashDir, { recursive: true })
            const ext = path.extname(target.path)
            const stem = path.basename(target.path, ext)
            let trashPath = path.join(trashDir, `${stem}${ext}`)
            for (let suffix = 1; fs.existsSync(trashPath); suffix++) {
              trashPath = path.join(trashDir, `${stem}-${Date.now()}-${suffix}${ext}`)
            }
            await fsp.rename(full, trashPath)
          }
          return { path: target.path, deleted: true, permanent: Boolean(args.permanent) }
        }
        if (action === "move" || action === "rename") {
          let dstRel
          if (action === "move") {
            const cleanTo = sanitizeRelPath(args.to)
            const isDir = String(args.to).endsWith("/") || folders.includes(cleanTo)
            dstRel = isDir ? path.posix.join(cleanTo, path.posix.basename(target.path)) : cleanTo
            if (!path.posix.extname(dstRel) && path.posix.extname(target.path)) dstRel += path.posix.extname(target.path)
          } else {
            const newName = String(args.name || "").trim()
            if (!newName || newName.includes("/")) throw new Error("rename requires a filename without slashes.")
            const withExt = path.posix.extname(newName) ? newName : newName + path.posix.extname(target.path)
            const dir = path.posix.dirname(target.path)
            dstRel = dir === "." ? withExt : path.posix.join(dir, withExt)
          }
          const src = resolveInsideVault(vault.path, target.path)
          const dst = resolveInsideVault(vault.path, dstRel)
          if (src.full === dst.full) return { from: src.clean, to: dst.clean, changed: false }
          if (fs.existsSync(dst.full)) {
            let sameFile = false
            try {
              const [srcSt, dstSt] = await Promise.all([fsp.stat(src.full), fsp.stat(dst.full)])
              sameFile = srcSt.dev === dstSt.dev && srcSt.ino === dstSt.ino
            } catch {
              sameFile = false
            }
            if (!sameFile) {
              throw new Error(`Destination already exists: ${dst.clean}`)
            }
          }
          await fsp.mkdir(path.dirname(dst.full), { recursive: true })
          await fsp.rename(src.full, dst.full)
          return { from: src.clean, to: dst.clean, changed: true }
        }
        throw new Error(`Unsupported manage_file action: ${action}`)
      }
      case "daily_note": {
        const dailyPath = await this.dailyNotePath(vault.path)
        const action = String(args.action || "read")
        if (action === "path") return { path: dailyPath }
        if (action === "read") return this.executeOnFilesystem("read_note", { path: dailyPath }, vault)
        if (action === "append" || action === "prepend") {
          const { full } = resolveInsideVault(vault.path, dailyPath)
          if (!fs.existsSync(full)) {
            await writeText(dailyPath, String(args.content || ""))
            return { path: dailyPath, mode: action, created: true }
          }
          return this.executeOnFilesystem("edit_note", { mode: action, path: dailyPath, content: args.content, inline: args.inline }, vault)
        }
        throw new Error(`Unsupported daily_note action: ${action}`)
      }
      case "search": {
        const query = String(args.query || "").trim()
        if (!query) throw new Error("Search query is required.")
        const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200)
        const maxMatches = limit * 4
        const folderFilter = normalizeFolderFilter(args.path)
        const needle = args.case_sensitive ? query : query.toLowerCase()
        const matchedFiles = []
        const matches = []
        let matchBytes = 0
        let truncated = false
        outerSearch: for (const f of files) {
          if (!f.path.toLowerCase().endsWith(".md")) continue
          if (folderFilter && !f.path.startsWith(`${folderFilter}/`)) continue
          const body = await readScanText(f)
          if (!body) continue
          const hay = args.case_sensitive ? body : body.toLowerCase()
          if (!hay.includes(needle)) continue
          if (matchedFiles.length >= limit) {
            truncated = true
            break
          }
          matchedFiles.push(f.path)
          if (args.context) {
            const lines = body.split("\n")
            for (let i = 0; i < lines.length; i++) {
              const cmp = args.case_sensitive ? lines[i] : lines[i].toLowerCase()
              if (cmp.includes(needle)) {
                const entry = { path: f.path, line: i + 1, text: lines[i].trim().slice(0, 300) }
                const entryBytes = Buffer.byteLength(JSON.stringify(entry), "utf8") + 2
                if (matches.length >= maxMatches || matchBytes + entryBytes > MAX_CONTEXT_SEARCH_BYTES) {
                  truncated = true
                  break outerSearch
                }
                matches.push(entry)
                matchBytes += entryBytes
              }
            }
          }
        }
        return args.context
          ? { query, total: matchedFiles.length, files: matchedFiles, matches, ...(truncated ? { truncated: true } : {}), ...partialMeta() }
          : { query, total: matchedFiles.length, files: matchedFiles, ...(truncated ? { truncated: true } : {}), ...partialMeta() }
      }
      case "tags": {
        const targets = args.path || args.file
          ? [resolveVaultFile(files, args.path, args.file)]
          : files.filter((f) => f.path.toLowerCase().endsWith(".md"))
        const counts = new Map()
        const tagFiles = new Map()
        for (const f of targets) {
          const tags = extractTags(await readScanText(f))
          const seen = new Set()
          for (const t of tags) {
            counts.set(t, (counts.get(t) || 0) + 1)
            if (!seen.has(t)) {
              seen.add(t)
              if (!tagFiles.has(t)) tagFiles.set(t, [])
              tagFiles.get(t).push(f.path)
            }
          }
        }
        if (args.tag) {
          const want = String(args.tag).trim().replace(/^#/, "")
          return { tag: want, count: counts.get(want) || 0, files: tagFiles.get(want) || [], ...partialMeta() }
        }
        const list = [...counts.entries()].map(([tag, count]) => ({ tag, count }))
        list.sort((a, b) => (args.sort === "count" && b.count !== a.count ? b.count - a.count : a.tag.localeCompare(b.tag)))
        return { total: list.length, tags: list, ...partialMeta() }
      }
      case "properties": {
        const action = String(args.action || "list")
        const targets = args.path || args.file
          ? [resolveVaultFile(files, args.path, args.file)]
          : files.filter((f) => f.path.toLowerCase().endsWith(".md"))
        if (action === "list") {
          if (args.path || args.file) {
            return { path: targets[0].path, properties: parseFrontmatter(await readText(targets[0].path)) }
          }
          const counts = {}
          for (const f of targets) {
            for (const k of Object.keys(parseFrontmatter(await readScanText(f)))) {
              counts[k] = (counts[k] || 0) + 1
            }
          }
          return { total: Object.keys(counts).length, counts, ...partialMeta() }
        }
        if (action === "aliases") {
          const aliases = []
          for (const f of targets) {
            const props = parseFrontmatter(await readScanText(f))
            for (const key of ["aliases", "alias"]) {
              const v = props[key]
              const arr = Array.isArray(v) ? v : typeof v === "string" && v ? [v] : []
              for (const a of arr) aliases.push({ alias: a, path: f.path })
            }
          }
          return { total: aliases.length, aliases, ...partialMeta() }
        }
        const target = resolveVaultFile(files, args.path, args.file)
        const content = await readText(target.path)
        if (action === "read") {
          const props = parseFrontmatter(content)
          return { path: target.path, name: args.name, exists: Object.hasOwn(props, args.name), value: props[args.name] }
        }
        if (action === "set") {
          const rawVal = args.value == null ? "" : String(args.value)
          await writeText(target.path, setFrontmatterProp(content, String(args.name || ""), rawVal))
          return { path: target.path, name: args.name, value: rawVal, updated: true }
        }
        if (action === "remove") {
          await writeText(target.path, removeFrontmatterProp(content, String(args.name || "")))
          return { path: target.path, name: args.name, removed: true }
        }
        throw new Error(`Unsupported properties action: ${action}`)
      }
      case "links": {
        const mdFiles = files.filter((f) => f.path.toLowerCase().endsWith(".md"))
        const outgoing = new Map()
        const incoming = new Map()
        const unresolved = new Map()
        for (const f of mdFiles) {
          const links = extractLinks(await readScanText(f))
          const out = []
          for (const rawTarget of links) {
            try {
              const resolved = resolveVaultFile(files, "", rawTarget)
              out.push(resolved.path)
              if (!incoming.has(resolved.path)) incoming.set(resolved.path, new Map())
              const m = incoming.get(resolved.path)
              m.set(f.path, (m.get(f.path) || 0) + 1)
            } catch {
              if (!unresolved.has(rawTarget)) unresolved.set(rawTarget, [])
              unresolved.get(rawTarget).push(f.path)
            }
          }
          outgoing.set(f.path, out)
        }
        const action = String(args.action || "")
        if (action === "links") {
          const t = resolveVaultFile(files, args.path, args.file)
          const list = outgoing.get(t.path) || []
          return { path: t.path, total: list.length, links: list, ...partialMeta() }
        }
        if (action === "backlinks") {
          const t = resolveVaultFile(files, args.path, args.file)
          const m = incoming.get(t.path) || new Map()
          const list = [...m.entries()].map(([p, count]) => ({ path: p, count }))
          return { path: t.path, total: list.length, backlinks: list, ...partialMeta() }
        }
        if (action === "unresolved") {
          const list = [...unresolved.entries()].map(([link, sources]) => ({ link, count: sources.length, sources }))
          return { total: list.length, unresolved: list, ...partialMeta() }
        }
        if (action === "orphans") {
          const list = mdFiles.filter((f) => !(incoming.get(f.path)?.size > 0)).map((f) => f.path)
          return { total: list.length, orphans: list, ...partialMeta() }
        }
        if (action === "deadends") {
          const list = mdFiles.filter((f) => !(outgoing.get(f.path)?.length > 0)).map((f) => f.path)
          return { total: list.length, deadends: list, ...partialMeta() }
        }
        throw new Error(`Unsupported links action: ${action}`)
      }
      case "tasks": {
        let exactPath = args.path
        let lineNum = Number(args.line) || 0
        if (args.ref && String(args.ref).includes(":")) {
          const idx = String(args.ref).lastIndexOf(":")
          exactPath = String(args.ref).slice(0, idx)
          lineNum = Number(String(args.ref).slice(idx + 1)) || 0
        }
        if (args.daily) exactPath = await this.dailyNotePath(vault.path)
        const action = String(args.action || "list")
        const taskRe = /^(\s*[-*+]\s+\[)(.)(\]\s*)(.*)$/
        if (action === "list") {
          const targets = exactPath || args.file
            ? [resolveVaultFile(files, exactPath, args.file)]
            : files.filter((f) => f.path.toLowerCase().endsWith(".md"))
          const tasks = []
          for (const f of targets) {
            const lines = (await readScanText(f)).split("\n")
            for (let i = 0; i < lines.length; i++) {
              const m = lines[i].match(taskRe)
              if (!m) continue
              const ch = m[2]
              const done = ch === "x" || ch === "X"
              if (args.filter === "done" && !done) continue
              if (args.filter === "todo" && ch !== " ") continue
              if (args.status && ch !== args.status) continue
              tasks.push({ path: f.path, line: i + 1, ref: `${f.path}:${i + 1}`, status: ch, done, text: m[4].trim() })
            }
          }
          return { total: tasks.length, tasks, ...partialMeta() }
        }
        const target = resolveVaultFile(files, exactPath, args.file)
        const lines = (await readText(target.path)).split("\n")
        if (lineNum < 1 || lineNum > lines.length) throw new Error(`Line ${lineNum} out of range.`)
        const m = lines[lineNum - 1].match(taskRe)
        if (!m) throw new Error(`Line ${lineNum} is not a markdown task.`)
        const cur = m[2]
        if (action === "show") return { path: target.path, line: lineNum, ref: `${target.path}:${lineNum}`, status: cur, done: cur === "x" || cur === "X", text: m[4].trim() }
        const next = action === "toggle" ? (cur === "x" || cur === "X" ? " " : "x")
          : action === "done" ? "x"
          : action === "todo" ? " "
          : action === "set_status" ? String(args.status || " ").slice(0, 1)
          : null
        if (next === null) throw new Error(`Unsupported task action: ${action}`)
        lines[lineNum - 1] = `${m[1]}${next}${m[3]}${m[4]}`
        await writeText(target.path, lines.join("\n"))
        return { path: target.path, line: lineNum, ref: `${target.path}:${lineNum}`, prev_status: cur, status: next, text: m[4].trim() }
      }
      case "outline_wordcount": {
        const target = resolveVaultFile(files, args.path, args.file)
        const body = await readText(target.path)
        if (args.action === "wordcount") {
          const [, content] = splitFrontmatter(body)
          const trimmed = content.trim()
          return { path: target.path, words: trimmed ? trimmed.split(/\s+/).length : 0, characters: [...content].length }
        }
        const headings = []
        let inFence = false
        body.split("\n").forEach((line, idx) => {
          if (line.trim().startsWith("```")) { inFence = !inFence; return }
          if (inFence) return
          const m = line.match(/^(#{1,6})\s+(.+?)\s*$/)
          if (m) headings.push({ level: m[1].length, text: m[2].trim(), line: idx + 1 })
        })
        return { path: target.path, total: headings.length, headings }
      }
      case "templates": {
        const folder = await this.templatesFolder(vault.path)
        if (args.action === "list") {
          const list = files
            .filter((f) => f.path.startsWith(`${folder}/`) && f.path.toLowerCase().endsWith(".md"))
            .map((f) => path.posix.basename(f.path, ".md"))
          return { total: list.length, templates: list }
        }
        const content = await this.readTemplate(vault.path, files, args.name, args.title || "", Boolean(args.resolve))
        return { name: args.name, content }
      }
      case "bookmarks_and_bases": {
        const action = String(args.action || "bookmarks")
        if (action === "bookmarks") {
          const { full: bmPath } = resolveInsideVault(vault.path, ".obsidian/bookmarks.json", { allowConfig: true })
          if (!fs.existsSync(bmPath)) return { total: 0, items: [] }
          const doc = JSON.parse(await fsp.readFile(bmPath, "utf8"))
          const items = Array.isArray(doc.items) ? doc.items : []
          return { total: items.length, items }
        }
        if (action === "bookmark_add") {
          const { full: bmPath } = resolveInsideVault(vault.path, ".obsidian/bookmarks.json", { allowConfig: true })
          let doc = { items: [] }
          if (fs.existsSync(bmPath)) {
            try { doc = JSON.parse(await fsp.readFile(bmPath, "utf8")) } catch { doc = { items: [] } }
          }
          if (!Array.isArray(doc.items)) doc.items = []
          const entry = { ctime: Date.now() }
          if (args.path || args.file) {
            const f = resolveVaultFile(files, args.path, args.file)
            entry.type = "file"
            entry.path = f.path
          } else if (args.folder) {
            entry.type = "folder"
            entry.path = sanitizeRelPath(args.folder)
          } else if (args.query) {
            entry.type = "search"
            entry.query = String(args.query)
          } else if (args.url) {
            entry.type = "url"
            entry.url = String(args.url)
          } else {
            throw new Error("Provide path/file, folder, query, or url to bookmark.")
          }
          if (args.title) entry.title = String(args.title)
          doc.items.push(entry)
          await fsp.mkdir(path.dirname(bmPath), { recursive: true })
          await fsp.writeFile(bmPath, JSON.stringify(doc, null, 2), "utf8")
          return { added: true, bookmark: entry }
        }
        if (action === "bases") {
          const bases = files.filter((f) => f.path.toLowerCase().endsWith(".base")).map((f) => f.path)
          return { total: bases.length, bases }
        }
        if (action === "base_query") {
          const target = resolveVaultFile(files, args.path, args.file)
          return { path: target.path, definition: await readText(target.path) }
        }
        throw new Error(`Unsupported bookmarks_and_bases action: ${action}`)
      }
      case "history":
        throw new Error("Local file/sync history requires Obsidian CLI (Obsidian 1.12.7+ with Command line interface enabled).")
      default:
        throw new Error(`Unknown local Obsidian tool: ${name}`)
    }
  }

  // Only the folder name is read from the two settings files below, and every
  // path built from it is checked, so a vault may link .obsidian to shared settings.
  async dailyNotePath(vaultRoot) {
    let folder = ""
    try {
      const cfg = JSON.parse(await fsp.readFile(path.join(vaultRoot, ".obsidian", "daily-notes.json"), "utf8"))
      if (typeof cfg.folder === "string") folder = cfg.folder.trim().replaceAll("\\", "/").replace(/^\/|\/$/g, "")
    } catch {
      // default root
    }
    const name = `${formatDateYMD()}.md`
    return folder ? `${folder}/${name}` : name
  }

  async templatesFolder(vaultRoot) {
    try {
      const cfg = JSON.parse(await fsp.readFile(path.join(vaultRoot, ".obsidian", "templates.json"), "utf8"))
      if (typeof cfg.folder === "string" && cfg.folder.trim()) return cfg.folder.trim().replace(/^\/|\/$/g, "")
    } catch {
      // default
    }
    return "Templates"
  }

  async readTemplate(vaultRoot, files, name, title, resolve) {
    const folder = await this.templatesFolder(vaultRoot)
    const tplFiles = files.filter((f) => f.path.startsWith(`${folder}/`))
    let target
    try {
      target = resolveVaultFile(tplFiles, "", name)
    } catch {
      target = resolveVaultFile(files, name, name)
    }
    const { full } = resolveInsideVault(vaultRoot, target.path)
    const { size } = await fsp.stat(full)
    if (size > MAX_READ_FILE_BYTES) {
      throw new Error(`Template ${target.path} is ${size} bytes, exceeding the ${MAX_READ_FILE_BYTES}-byte local read limit.`)
    }
    let body = await fsp.readFile(full, "utf8")
    if (resolve) {
      const now = new Date()
      const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
      body = body.replaceAll("{{date}}", formatDateYMD(now)).replaceAll("{{time}}", time).replaceAll("{{title}}", title)
    }
    return body
  }
}

module.exports = {
  ALLOWED_RAW_CLI_COMMANDS,
  LocalObsidian,
  detectObsidianInstallation,
  discoverObsidianVaults,
  installObsidianCli,
  sanitizeRelPath,
  startOfLink,
}
