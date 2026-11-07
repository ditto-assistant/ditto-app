const fs = require("node:fs")
const path = require("node:path")
const crypto = require("node:crypto")
const { DatabaseSync, backup } = require("node:sqlite")

const RECEIPT = "ditto-migration.json"
const DATABASE = "local-memory.sqlite"
const DATABASES = new Set([DATABASE, "chat-sync.sqlite"])
const sourceID = (value) =>
  crypto.createHash("sha256").update(value).digest("hex")

function checkedDirectory(folder) {
  const stat = fs.lstatSync(folder)
  if (stat.isSymbolicLink() || !stat.isDirectory())
    throw new Error("Use a real source directory.")
  const resolved = fs.realpathSync(folder)
  if (path.resolve(folder) !== resolved)
    throw new Error("Source path must not traverse symlinks.")
  return resolved
}

function present(file) {
  try {
    fs.lstatSync(file)
    return true
  } catch (error) {
    if (error.code === "ENOENT") return false
    throw error
  }
}

function regularFile(file) {
  const stat = fs.lstatSync(file)
  if (
    stat.isSymbolicLink() ||
    !stat.isFile() ||
    fs.realpathSync(file) !== path.resolve(file)
  )
    throw new Error("Migration source contains a symlink or special file.")
  return stat
}

function readFileBounded(file, consume) {
  regularFile(file)
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY |
      (fs.constants.O_NOFOLLOW || 0) |
      (fs.constants.O_NONBLOCK || 0)
  )
  try {
    if (!fs.fstatSync(fd).isFile())
      throw new Error("Source changed during migration.")
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    let bytes
    while ((bytes = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0)
      consume(buffer.subarray(0, bytes))
  } finally {
    fs.closeSync(fd)
  }
}

function checksum(file) {
  const hash = crypto.createHash("sha256")
  readFileBounded(file, (bytes) => hash.update(bytes))
  return hash.digest("hex")
}

function fingerprint(source, relative) {
  const file = path.join(source, relative)
  const stat = regularFile(file)
  return {
    relative,
    bytes: stat.size,
    device: stat.dev,
    inode: stat.ino,
    modified: stat.mtimeMs,
    sha256: checksum(file),
  }
}

function discover(source) {
  const files = []
  const unhandled = []
  const walk = (relative, transcriptsOnly = false) => {
    const full = path.join(source, relative)
    const stat = fs.lstatSync(full)
    if (stat.isSymbolicLink())
      throw new Error("Migration source contains a symlink.")
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(full).sort())
        walk(path.join(relative, name), transcriptsOnly)
    } else if (stat.isFile()) {
      if (transcriptsOnly && !relative.endsWith(".jsonl")) {
        unhandled.push(relative)
        return
      }
      const parts = [fingerprint(source, relative)]
      if (DATABASES.has(relative))
        for (const suffix of ["-wal", "-journal"])
          if (present(full + suffix))
            parts.push(fingerprint(source, relative + suffix))
      files.push({
        relative,
        bytes: parts.reduce((sum, part) => sum + part.bytes, 0),
        kind: DATABASES.has(relative) ? "sqlite" : "file",
        parts,
      })
    } else throw new Error("Migration source contains a special file.")
  }
  for (const database of DATABASES)
    if (present(path.join(source, database))) walk(database)
  if (present(path.join(source, "discord-send-receipts.json")))
    walk("discord-send-receipts.json")
  if (present(path.join(source, "knowledge-packets"))) walk("knowledge-packets")
  // Provider logins, Keychain material, cookies and API keys stay outside this copy.
  // ditto-desktop set PI_CODING_AGENT_DIR to <data>/pi-agent; only its session
  // transcripts move. models.json and Pi logins stay with the source.
  if (present(path.join(source, "pi-agent"))) {
    checkedDirectory(path.join(source, "pi-agent"))
    for (const name of fs.readdirSync(path.join(source, "pi-agent")).sort())
      if (name === "sessions") walk(path.join("pi-agent", name), true)
      else unhandled.push(path.join("pi-agent", name))
  }
  const recognized = new Set([
    DATABASE,
    "chat-sync.sqlite",
    "discord-send-receipts.json",
    "knowledge-packets",
    "pi-agent",
  ])
  for (const name of fs.readdirSync(source).sort())
    if (
      !recognized.has(name) &&
      ![...DATABASES].some(
        (db) =>
          name === db + "-wal" ||
          name === db + "-shm" ||
          name === db + "-journal"
      )
    )
      unhandled.push(name)
  return { files, unhandled }
}

function planMigration({ source, destination }) {
  source = checkedDirectory(source)
  const parent = checkedDirectory(path.dirname(destination))
  destination = path.join(parent, path.basename(destination))
  if (destination === source || destination.startsWith(source + path.sep))
    throw new Error("Choose a destination outside the source.")
  if (fs.existsSync(destination))
    throw new Error("Destination already exists; preserve it.")
  const { files, unhandled } = discover(source)
  if (!files.some((file) => file.relative === DATABASE))
    throw new Error("No legacy local database found.")
  const plan = {
    version: 1,
    source,
    destination,
    files,
    unhandled,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    sourceID: sourceID(source),
    excluded: [
      "credentials",
      "cookies",
      "provider logins",
      "running processes",
    ],
  }
  plan.planID = sourceID(JSON.stringify(plan))
  return plan
}

function copyPart(source, part, target) {
  const current = fingerprint(source, part.relative)
  if (JSON.stringify(current) !== JSON.stringify(part))
    throw new Error("Source changed; review a fresh migration plan.")
  const fd = fs.openSync(target, "wx", 0o600)
  try {
    readFileBounded(path.join(source, part.relative), (bytes) => {
      let written = 0
      while (written < bytes.length)
        written += fs.writeSync(fd, bytes, written, bytes.length - written)
    })
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  if (checksum(target) !== part.sha256)
    throw new Error("Source changed during snapshot copy.")
}

// No app/IPC entry point invokes this yet. Real data cutover requires approval
// of the concrete plan; tests use only fixtures owned by the test.
async function copyReviewedMigration(plan) {
  if (plan.version !== 1 || plan.sourceID !== sourceID(plan.source))
    throw new Error("Invalid migration plan.")
  const { planID, ...reviewed } = plan
  if (planID !== sourceID(JSON.stringify(reviewed)))
    throw new Error("Migration plan changed after review.")
  const current = planMigration(plan)
  if (
    JSON.stringify(current.files) !== JSON.stringify(plan.files) ||
    JSON.stringify(current.unhandled) !== JSON.stringify(plan.unhandled)
  )
    throw new Error("Source changed; review a fresh migration plan.")
  const space = fs.statfsSync(path.dirname(plan.destination))
  const required =
    plan.bytes +
    Math.max(
      ...plan.files
        .filter((file) => file.kind === "sqlite")
        .map((file) => file.bytes),
      0
    ) +
    32 * 1024 * 1024
  if (space.bavail * space.bsize < required)
    throw new Error("Not enough free space for a preserved snapshot.")
  fs.mkdirSync(plan.destination, { mode: 0o700 }) // exclusive; never replaces even an empty destination
  const marker = path.join(plan.destination, RECEIPT)
  fs.writeFileSync(marker, JSON.stringify({ ...plan, state: "copying" }), {
    mode: 0o600,
    flag: "wx",
  })
  const copied = []
  for (const file of plan.files) {
    const target = path.join(plan.destination, file.relative)
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
    if (file.kind === "sqlite") {
      // SQLite sees only an isolated, hash-bound DB/journal cohort. Opening even
      // a read-only live WAL database can create shared-memory sidecars.
      const work = fs.mkdtempSync(
        path.join(plan.destination, ".sqlite-snapshot-")
      )
      let db
      try {
        for (const part of file.parts)
          copyPart(
            plan.source,
            part,
            path.join(work, path.basename(part.relative))
          )
        db = new DatabaseSync(path.join(work, file.relative))
        db.exec("PRAGMA trusted_schema=OFF")
        const integrity = db.prepare("PRAGMA quick_check").all()
        if (integrity.length !== 1 || integrity[0].quick_check !== "ok")
          throw new Error("Legacy snapshot failed its SQLite integrity check.")
        if (present(target))
          throw new Error("Destination already exists; preserve it.")
        await backup(db, target)
      } finally {
        db?.close()
        // Only this function's private scratch cohort, on success or failure.
        fs.rmSync(work, { recursive: true, force: true })
      }
    } else copyPart(plan.source, file.parts[0], target)
    fs.chmodSync(target, 0o600)
    copied.push({
      relative: file.relative,
      sha256: checksum(target),
      bytes: fs.statSync(target).size,
    })
  }
  const finalSource = discover(checkedDirectory(plan.source))
  if (
    JSON.stringify(finalSource.files) !== JSON.stringify(plan.files) ||
    JSON.stringify(finalSource.unhandled) !== JSON.stringify(plan.unhandled)
  )
    throw new Error(
      "Source changed during migration; keep using the original data."
    )
  const receipt = {
    version: 1,
    sourceID: plan.sourceID,
    source: plan.source,
    state: "complete",
    completedAt: new Date().toISOString(),
    files: copied,
    planID: plan.planID,
    unhandled: plan.unhandled,
    activation: "rehearsal-only",
  }
  const temporary = marker + ".complete"
  fs.writeFileSync(temporary, JSON.stringify(receipt, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  })
  fs.renameSync(temporary, marker)
  return receipt
}

function verifyMigration(destination) {
  destination = checkedDirectory(destination)
  const marker = path.join(destination, RECEIPT)
  // Never follow a planted link to a FIFO or device while verifying.
  const info = fs.lstatSync(marker)
  if (!info.isFile() || info.size > 64 * 1024 * 1024)
    throw new Error("Migration receipt must be a regular file.")
  const receipt = JSON.parse(fs.readFileSync(marker, "utf8"))
  if (
    receipt.version !== 1 ||
    receipt.state !== "complete" ||
    !Array.isArray(receipt.files)
  )
    throw new Error("Migration is incomplete; keep using the original data.")
  if (!receipt.files.some((file) => file.relative === DATABASE))
    throw new Error("Migration has no database receipt.")
  const expected = new Set([
    RECEIPT,
    ...receipt.files.map((file) => file.relative),
  ])
  const inspect = (relative) => {
    const item = path.join(destination, relative)
    const stat = fs.lstatSync(item)
    if (stat.isSymbolicLink())
      throw new Error("Migration contains an unreviewed symlink.")
    if (stat.isDirectory())
      for (const name of fs.readdirSync(item))
        inspect(path.join(relative, name))
    else if (!stat.isFile() || !expected.has(relative))
      throw new Error("Migration contains an unreviewed file.")
  }
  for (const name of fs.readdirSync(destination)) inspect(name)
  for (const file of receipt.files) {
    if (
      typeof file.relative !== "string" ||
      path.isAbsolute(file.relative) ||
      file.relative.split(path.sep).includes("..")
    )
      throw new Error("Invalid migration receipt.")
    const target = path.join(destination, file.relative)
    if (
      fs.realpathSync(target) !== target ||
      fs.lstatSync(target).isSymbolicLink() ||
      checksum(target) !== file.sha256
    )
      throw new Error("Migrated file does not match its receipt.")
  }
  return receipt
}

module.exports = { planMigration, copyReviewedMigration, verifyMigration }
