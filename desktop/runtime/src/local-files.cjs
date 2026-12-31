const fs = require("node:fs")
const fsp = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const { redact } = require("./memory.cjs")

// Read-only access to the folders a person granted in Settings. Nothing here
// writes, and nothing outside a granted folder is ever opened.

const MAX_LIST = 500
const MAX_MATCHES = 50
const MAX_WALK = 20_000
const MAX_SEARCH_MS = 8_000
const MAX_SEARCH_FILE = 1024 * 1024
const MAX_READ = 48 * 1024
const SNIPPET = 240

const FILE_TOOLS = new Set([
  "list_folders",
  "list_files",
  "search_files",
  "read_file",
])

// Keys, certificates and password stores stay out even inside a granted folder.
const SECRET_FILE =
  /(?:\.(?:pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx?|keychain(?:-db)?|gpg|asc|ovpn|env)|^id_(?:rsa|dsa|ecdsa|ed25519).*|\.env\..*|^credentials(?:\.[a-z]+)?|^ssh_host(?:_[a-z0-9]+)?_key)$/i
// Large folders of other people's code or app internals: not worth walking.
const SKIP_WALK =
  /^(?:node_modules|bower_components|__pycache__|venv)$|\.(?:app|framework|bundle|photoslibrary|xcodeproj)$/i

const blocked = (name) => name.startsWith(".") || SECRET_FILE.test(name)
const segments = (relative) => relative.split(path.sep).filter(Boolean)
const inside = (relative) =>
  relative !== ".." &&
  !relative.startsWith(`..${path.sep}`) &&
  !path.isAbsolute(relative)
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino
const shown = (relative) => segments(relative).join("/")

/** An error whose text may be shown to the person and the model. */
class FileAccessError extends Error {}

function explain(error) {
  if (error instanceof FileAccessError) return error
  // Node's own messages name the full path on this computer, so none is passed on.
  switch (error?.code) {
    case "ENOENT":
    case "ENOTDIR":
      return new FileAccessError("That file or folder does not exist.")
    case "EACCES":
    case "EPERM":
      return new FileAccessError(
        "This computer is blocking Ditto from reading that. On a Mac, allow Ditto in System Settings, Privacy & Security, Files & Folders."
      )
    default:
      return new FileAccessError("Ditto could not read that.")
  }
}

/**
 * The real path of a folder that may be granted, or null. The home folder, any
 * folder that contains it, hidden folders and app data are too broad or too
 * private to hand over as a whole.
 */
function grantableFolder(folder, home = os.homedir()) {
  if (typeof folder !== "string" || !path.isAbsolute(folder)) return null
  try {
    const real = fs.realpathSync.native(folder)
    const stat = fs.statSync(real)
    if (!stat.isDirectory()) return null
    const realHome = fs.realpathSync.native(home)
    // By identity, not by name: macOS can reach one folder by several paths.
    for (let dir = realHome; ; dir = path.dirname(dir)) {
      if (sameFile(fs.statSync(dir), stat)) return null
      if (dir === path.dirname(dir)) break
    }
    if (segments(real).some((name) => name.startsWith("."))) return null
    if (segments(real)[0] === "System" && path.sep === "/") return null
    const fromHome = segments(path.relative(realHome, real))
    if (fromHome[0] === "AppData") return null
    // iCloud Drive and other cloud drives live in Library; the rest is app data.
    if (
      fromHome[0] === "Library" &&
      !(["Mobile Documents", "CloudStorage"].includes(fromHome[1]))
    )
      return null
    return real
  } catch {
    return null
  }
}

function text(args, key, { max = 1000, fallback } = {}) {
  const value = args[key] ?? fallback
  if (typeof value !== "string" || value.length > max || value.includes("\0"))
    throw new FileAccessError(`Give "${key}" as text.`)
  return value
}

function whole(args, key, fallback, max) {
  const value = args[key] ?? fallback
  if (!Number.isSafeInteger(value) || value < 0)
    throw new FileAccessError(`Give "${key}" as a whole number.`)
  return Math.min(value, max)
}

/** Drops a UTF-8 character that the end of the chunk cut in half. */
function wholeCharacters(chunk) {
  let start = chunk.length - 1
  while (start > 0 && start > chunk.length - 4 && (chunk[start] & 0xc0) === 0x80)
    start--
  const lead = chunk[start]
  const size = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
  return start >= 0 && start + size > chunk.length
    ? chunk.subarray(0, start)
    : chunk
}

class LocalFiles {
  /** `getFolders` returns the grants as they are now: [{ id, name, path }]. */
  constructor({ getFolders, now = Date.now }) {
    this.getFolders = getFolders
    this.now = now
  }

  async callTool(name, args) {
    try {
      switch (name) {
        case "list_folders":
          return { folders: this.listFolders() }
        case "list_files":
          return await this.listFiles(args)
        case "search_files":
          return await this.searchFiles(args)
        case "read_file":
          return await this.readFile(args)
        default:
          throw new FileAccessError("Unknown file tool.")
      }
    } catch (error) {
      throw explain(error)
    }
  }

  listFolders() {
    return this.getFolders().map(({ id, name, path: folder }) => ({
      id,
      name,
      available: this.present(folder),
    }))
  }

  // A granted folder replaced by a link to somewhere else is no longer the
  // folder the person chose.
  present(folder) {
    try {
      return (
        fs.realpathSync.native(folder) === folder &&
        fs.statSync(folder).isDirectory()
      )
    } catch {
      return false
    }
  }

  folder(value) {
    const grants = this.getFolders()
    const byId = grants.find(({ id }) => id === value)
    const byName = grants.filter(({ name }) => name === value)
    const grant = byId ?? (byName.length === 1 ? byName[0] : null)
    if (!grant)
      throw new FileAccessError(
        "That folder is not granted. Call list_folders and use one of its ids."
      )
    if (!this.present(grant.path))
      throw new FileAccessError(
        "That folder was moved or removed. Add it again in Settings, On this computer."
      )
    return grant
  }

  /** Called before anything leaves: the person may have removed the folder. */
  stillGranted(grant) {
    if (!this.getFolders().some(({ id }) => id === grant.id))
      throw new FileAccessError("Access to that folder was removed.")
  }

  /** The real path of `value` in the folder; links and `..` can't lead out. */
  async resolve(grant, value) {
    if (path.isAbsolute(value) || (path.sep === "\\" && value.includes(":")))
      throw new FileAccessError("Give a path relative to the granted folder.")
    const wanted = path.relative(grant.path, path.join(grant.path, value))
    const check = (relative) => {
      if (!inside(relative))
        throw new FileAccessError("That path is outside the granted folder.")
      if (segments(relative).some(blocked))
        throw new FileAccessError(
          "Hidden files, keys and credentials are never shared with Ditto."
        )
    }
    check(wanted)
    const real = await fsp.realpath(path.join(grant.path, wanted))
    check(path.relative(grant.path, real))
    return real
  }

  /** Opens a regular file without following a link swapped in meanwhile. */
  async open(grant, value) {
    const real = await this.resolve(grant, value)
    const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants
    const handle = await fsp.open(real, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    try {
      const stat = await handle.stat()
      if (!stat.isFile())
        throw new FileAccessError("That is not a file. Use list_files.")
      // A hard link shares its contents with a name that may be outside.
      if (stat.nlink > 1)
        throw new FileAccessError(
          "That file is also linked from another place, so Ditto can't read it."
        )
      const again = await this.resolve(grant, value)
      if (!sameFile(await fsp.stat(again), stat))
        throw new FileAccessError("That file changed. Try again.")
      return { handle, stat, relative: path.relative(grant.path, real) }
    } catch (error) {
      await handle.close()
      throw error
    }
  }

  async listFiles(args) {
    const grant = this.folder(text(args, "folder"))
    const dir = await this.resolve(grant, text(args, "path", { fallback: "" }))
    const entries = []
    let total = 0
    let withheld = 0
    const opened = await fsp.opendir(dir)
    // Swapped for a link after the check above: refuse what was opened.
    if ((await this.resolve(grant, path.relative(grant.path, dir))) !== dir) {
      await opened.close()
      throw new FileAccessError("That folder changed. Try again.")
    }
    for await (const entry of opened) {
      if (blocked(entry.name)) {
        withheld++
        continue
      }
      if (!entry.isFile() && !entry.isDirectory()) continue
      total++
      if (entries.length < MAX_LIST) entries.push(entry)
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    const listed = await Promise.all(
      entries.map(async (entry) => {
        if (entry.isDirectory()) return { name: entry.name, type: "folder" }
        const stat = await fsp
          .lstat(path.join(dir, entry.name))
          .catch(() => null)
        return {
          name: entry.name,
          type: "file",
          ...(stat && {
            size: stat.size,
            modified: stat.mtime.toISOString(),
          }),
        }
      })
    )
    this.stillGranted(grant)
    return {
      folder: grant.id,
      path: shown(path.relative(grant.path, dir)),
      entries: listed,
      total,
      truncated: total > listed.length,
      withheld,
    }
  }

  async readFile(args) {
    const grant = this.folder(text(args, "folder"))
    const offset = whole(args, "offset", 0, Number.MAX_SAFE_INTEGER)
    const { handle, stat, relative } = await this.open(
      grant,
      text(args, "path")
    )
    try {
      const buffer = Buffer.alloc(MAX_READ)
      const { bytesRead } = await handle.read(buffer, 0, MAX_READ, offset)
      let chunk = buffer.subarray(0, bytesRead)
      if (chunk.includes(0))
        throw new FileAccessError(
          "That is not a text file. Ask the person to attach it to the chat instead."
        )
      if (offset + bytesRead < stat.size) chunk = wholeCharacters(chunk)
      const next = offset + chunk.length
      this.stillGranted(grant)
      return {
        folder: grant.id,
        path: shown(relative),
        size: stat.size,
        modified: stat.mtime.toISOString(),
        content: redact(chunk.toString("utf8")),
        ...(chunk.length && next < stat.size ? { next_offset: next } : {}),
      }
    } finally {
      await handle.close()
    }
  }

  async searchFiles(args) {
    const query = text(args, "query", { max: 200 }).trim().normalize("NFC")
    if (!query) throw new FileAccessError("Say what to search for.")
    const needle = query.toLowerCase()
    const inContent = args.content !== false
    const grants = args.folder
      ? [this.folder(text(args, "folder"))]
      : this.getFolders().filter(({ path: folder }) => this.present(folder))
    const start = text(args, "path", { fallback: "" })
    if (start && grants.length !== 1)
      throw new FileAccessError('Give "folder" together with "path".')
    const deadline = this.now() + MAX_SEARCH_MS
    const matches = []
    // Breadth first, so files near the top are found before deep ones.
    const queue = []
    for (const grant of grants)
      queue.push({ grant, dir: await this.resolve(grant, start) })
    let seen = 0
    let complete = true
    walk: for (let next = queue.shift(); next; next = queue.shift()) {
      const { grant, dir } = next
      const entries = await this.walk(grant, dir).catch(() => [])
      for (const entry of entries) {
        if (
          ++seen > MAX_WALK ||
          matches.length >= MAX_MATCHES ||
          this.now() > deadline
        ) {
          complete = false
          break walk
        }
        // Links are skipped, so a search can't leave the folder or loop.
        if (blocked(entry.name)) continue
        const full = path.join(dir, entry.name)
        const relative = path.relative(grant.path, full)
        const found = {
          folder: grant.id,
          path: shown(relative),
        }
        const named = entry.name.normalize("NFC").toLowerCase().includes(needle)
        if (entry.isDirectory()) {
          if (named) matches.push({ ...found, type: "folder" })
          if (!SKIP_WALK.test(entry.name)) queue.push({ grant, dir: full })
        } else if (entry.isFile()) {
          const line = inContent
            ? await this.findLine(grant, relative, needle).catch(() => null)
            : null
          if (named || line) matches.push({ ...found, type: "file", ...line })
        }
      }
    }
    for (const grant of grants) this.stillGranted(grant)
    return { matches, complete }
  }

  /**
   * The entries of a folder found earlier in a search. It may have been swapped
   * for a link since, so it is resolved again before and after it is read.
   */
  async walk(grant, dir) {
    const relative = path.relative(grant.path, dir)
    const real = await this.resolve(grant, relative)
    const entries = await fsp.readdir(real, { withFileTypes: true })
    if ((await this.resolve(grant, relative)) !== real) return []
    return entries
  }

  async findLine(grant, relative, needle) {
    const { handle, stat } = await this.open(grant, relative)
    try {
      if (stat.size > MAX_SEARCH_FILE) return null
      const body = await handle.readFile()
      if (body.includes(0)) return null
      // Redacted first, so a search can't confirm a secret piece by piece.
      const lines = redact(body.toString("utf8")).normalize("NFC").split(/\r?\n/)
      const index = lines.findIndex((line) =>
        line.toLowerCase().includes(needle)
      )
      if (index < 0) return null
      const at = lines[index].toLowerCase().indexOf(needle)
      const from = Math.max(0, at - SNIPPET / 2)
      return {
        line: index + 1,
        excerpt: lines[index].slice(from, from + SNIPPET).trim(),
      }
    } finally {
      await handle.close()
    }
  }
}

module.exports = { LocalFiles, FILE_TOOLS, grantableFolder }
