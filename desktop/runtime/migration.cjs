const fs = require("node:fs")
const path = require("node:path")
const crypto = require("node:crypto")
const { DatabaseSync, backup } = require("node:sqlite")

const RECEIPT = "ditto-migration.json"
const DATABASE = "local-memory.sqlite"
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

function discover(source) {
  const files = []
  const walk = (relative) => {
    const full = path.join(source, relative)
    const stat = fs.lstatSync(full)
    if (stat.isSymbolicLink())
      throw new Error("Migration source contains a symlink.")
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(full).sort())
        walk(path.join(relative, name))
    } else if (stat.isFile()) {
      if (relative === DATABASE || relative.endsWith(".jsonl"))
        files.push({ relative, bytes: stat.size })
    } else throw new Error("Migration source contains a special file.")
  }
  if (fs.existsSync(path.join(source, DATABASE))) walk(DATABASE)
  // Only conversation transcripts. Provider logins, Keychain material, cookies,
  // API keys and the old application's config are deliberately outside this copy.
  if (fs.existsSync(path.join(source, "pi", "sessions")))
    walk(path.join("pi", "sessions"))
  return files
}

function planMigration({ source, destination }) {
  source = checkedDirectory(source)
  const parent = checkedDirectory(path.dirname(destination))
  destination = path.join(parent, path.basename(destination))
  if (destination === source || destination.startsWith(source + path.sep))
    throw new Error("Choose a destination outside the source.")
  if (fs.existsSync(destination))
    throw new Error("Destination already exists; preserve it.")
  const files = discover(source)
  if (!files.some((file) => file.relative === DATABASE))
    throw new Error("No legacy local database found.")
  return {
    version: 1,
    source,
    destination,
    files,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    sourceID: sourceID(source),
    excluded: [
      "credentials",
      "cookies",
      "provider logins",
      "running processes",
    ],
  }
}

// No app/IPC entry point invokes this yet. Real data cutover requires approval
// of the concrete plan; tests use only fixtures owned by the test.
async function copyReviewedMigration(plan) {
  if (plan.version !== 1 || plan.sourceID !== sourceID(plan.source))
    throw new Error("Invalid migration plan.")
  const current = planMigration(plan)
  if (JSON.stringify(current.files) !== JSON.stringify(plan.files))
    throw new Error("Source changed; review a fresh migration plan.")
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
    if (file.relative === DATABASE) {
      const db = new DatabaseSync(path.join(plan.source, DATABASE), {
        readOnly: true,
      })
      try {
        await backup(db, target)
      } finally {
        db.close()
      }
    } else
      fs.copyFileSync(
        path.join(plan.source, file.relative),
        target,
        fs.constants.COPYFILE_EXCL
      )
    fs.chmodSync(target, 0o600)
    copied.push({
      relative: file.relative,
      sha256: sourceID(fs.readFileSync(target)),
      bytes: fs.statSync(target).size,
    })
  }
  const receipt = {
    version: 1,
    sourceID: plan.sourceID,
    source: plan.source,
    state: "complete",
    completedAt: new Date().toISOString(),
    files: copied,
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
  const receipt = JSON.parse(
    fs.readFileSync(path.join(destination, RECEIPT), "utf8")
  )
  if (
    receipt.version !== 1 ||
    receipt.state !== "complete" ||
    !Array.isArray(receipt.files)
  )
    throw new Error("Migration is incomplete; keep using the original data.")
  if (!receipt.files.some((file) => file.relative === DATABASE))
    throw new Error("Migration has no database receipt.")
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
      sourceID(fs.readFileSync(target)) !== file.sha256
    )
      throw new Error("Migrated file does not match its receipt.")
  }
  return receipt
}

module.exports = { planMigration, copyReviewedMigration, verifyMigration }
