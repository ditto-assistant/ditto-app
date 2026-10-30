// Activates a reviewed ditto-desktop data import into the ditto-app desktop
// profile. The copy itself is migration.cjs; this file decides where each
// migrated entry lives, runs only before the local runtimes open their
// databases, and never deletes anything: the legacy folder is read-only input
// and data the new app already wrote is set aside, not merged or removed.
const fs = require("node:fs")
const path = require("node:path")
const crypto = require("node:crypto")
const {
  planMigration,
  copyReviewedMigration,
  verifyMigration,
} = require("./migration.cjs")

const PENDING = "legacy-import-pending.json"
const RECEIPT = "legacy-import.json"
const STAGING = "legacy-import-staging"
// ditto-desktop kept one unscoped data folder. Memory and Pi sessions are
// per account in ditto-app, so they go to the account that consented; chat
// sync stays in the shared local-channels home.
const ACCOUNT = "account"
const PLACEMENT = {
  "local-memory.sqlite": ACCOUNT,
  "pi-agent": ACCOUNT,
  "chat-sync.sqlite": "local-channels",
  "discord-send-receipts.json": "local-channels",
  "knowledge-packets": "local-channels",
}
const SIDECARS = ["", "-wal", "-shm", "-journal"]
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex")

// Must match accountKey in desktop/runtime/capability-host.cjs.
function accountKey(uid) {
  if (typeof uid !== "string" || !uid || uid.length > 256)
    throw new Error("Sign in to import.")
  return hash(`ditto-desktop-account\0${uid}`).slice(0, 32)
}

function legacyImportPaths({ source, userData }) {
  const homeDirectory = (root, account) =>
    PLACEMENT[root] === ACCOUNT
      ? path.join("local-capabilities", "accounts", account)
      : PLACEMENT[root]
  return {
    source,
    userData,
    pending: path.join(userData, PENDING),
    receipt: path.join(userData, RECEIPT),
    staging: path.join(userData, STAGING),
    homeDirectory,
    home: (root, account) => path.join(userData, homeDirectory(root, account)),
  }
}

function readJSON(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return undefined
    throw error
  }
}

function writeJSON(file, value) {
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
  })
  fs.renameSync(temporary, file)
}

function roots(plan) {
  return [
    ...new Set(plan.files.map((file) => file.relative.split(path.sep)[0])),
  ]
}

// Entries the new app already has where an import would land. Includes SQLite
// sidecars so a database is always set aside with its journal.
function conflicts(paths, plan, account) {
  const found = []
  for (const root of roots(plan)) {
    if (!PLACEMENT[root]) throw new Error(`No placement for ${root}.`)
    const names = root.endsWith(".sqlite")
      ? SIDECARS.map((suffix) => root + suffix)
      : [root]
    for (const name of names)
      if (fs.existsSync(path.join(paths.home(root, account), name)))
        found.push(path.join(paths.homeDirectory(root, account), name))
  }
  return found.sort()
}

function reviewID(plan, existing, account) {
  return hash(
    JSON.stringify({ planID: plan.planID, conflicts: existing, account })
  )
}

function summary(plan, existing, account) {
  return {
    reviewID: reviewID(plan, existing, account),
    bytes: plan.bytes,
    files: plan.files.map((file) => ({
      relative: file.relative,
      bytes: file.bytes,
    })),
    unhandled: plan.unhandled,
    excluded: plan.excluded,
    setAside: existing,
  }
}

function inspectLegacyImport(paths, account) {
  const receipt = readJSON(paths.receipt)
  if (receipt?.state === "imported")
    return { state: "imported", importedAt: receipt.importedAt }
  if (fs.existsSync(paths.pending)) return { state: "pending" }
  const lastFailure =
    receipt?.state === "failed"
      ? { reason: receipt.reason, failedAt: receipt.failedAt }
      : undefined
  if (!paths.source || !fs.existsSync(paths.source))
    return { state: "absent", lastFailure }
  if (fs.existsSync(paths.staging))
    return {
      state: "blocked",
      reason: "An earlier import left a staging folder; it was preserved.",
      lastFailure,
    }
  let plan
  try {
    plan = planMigration({ source: paths.source, destination: paths.staging })
  } catch (error) {
    if (/No legacy local database/.test(error.message))
      return { state: "absent", lastFailure }
    throw error
  }
  return {
    state: "ready",
    ...summary(plan, conflicts(paths, plan, account), account),
    lastFailure,
  }
}

// Records consent for exactly the reviewed plan. The import runs on next start.
function scheduleLegacyImport(paths, reviewed, account) {
  const current = inspectLegacyImport(paths, account)
  if (current.state !== "ready" || current.reviewID !== reviewed)
    throw new Error("The import changed after review; review it again.")
  fs.writeFileSync(
    paths.pending,
    JSON.stringify({ reviewID: reviewed, account }),
    {
      mode: 0o600,
      flag: "wx",
    }
  )
  return { state: "pending" }
}

function setAside(paths, existing, stamp) {
  if (existing.length === 0) return undefined
  const aside = path.join(paths.userData, `before-desktop-import-${stamp}`)
  fs.mkdirSync(aside, { mode: 0o700 })
  for (const relative of existing) {
    const target = path.join(aside, relative)
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
    fs.renameSync(path.join(paths.userData, relative), target)
  }
  return aside
}

// Must run before LocalRuntime or ChannelRuntime opens a database.
async function runPendingLegacyImport(paths, now = () => new Date()) {
  const pending = readJSON(paths.pending)
  if (!pending) return undefined
  const account = pending.account
  let createdStaging = false
  try {
    if (typeof account !== "string" || !/^[0-9a-f]{32}$/.test(account))
      throw new Error("The import has no account to receive it.")
    if (fs.existsSync(paths.staging))
      throw new Error(
        "An earlier import left a staging folder; it was preserved."
      )
    const plan = planMigration({
      source: paths.source,
      destination: paths.staging,
    })
    const existing = conflicts(paths, plan, account)
    if (reviewID(plan, existing, account) !== pending.reviewID)
      throw new Error("Ditto Desktop data changed after review.")
    createdStaging = true
    await copyReviewedMigration(plan)
    const copied = verifyMigration(paths.staging)
    const stamp = now().toISOString().replace(/[:.]/g, "-")
    const aside = setAside(paths, existing, stamp)
    const placed = []
    for (const root of roots(plan)) {
      const home = paths.home(root, account)
      fs.mkdirSync(home, { recursive: true, mode: 0o700 })
      const target = path.join(home, root)
      const relative = path.join(paths.homeDirectory(root, account), root)
      if (fs.existsSync(target))
        throw new Error(`Refusing to replace ${relative}.`)
      fs.renameSync(path.join(paths.staging, root), target)
      placed.push(relative)
    }
    const leftover = fs.readdirSync(paths.staging)
    if (leftover.length !== 1 || leftover[0] !== "ditto-migration.json")
      throw new Error("Import staging held unplaced files.")
    fs.rmSync(paths.staging, { recursive: true })
    createdStaging = false
    writeJSON(paths.receipt, {
      version: 1,
      state: "imported",
      importedAt: now().toISOString(),
      source: paths.source,
      account,
      planID: plan.planID,
      sourceID: plan.sourceID,
      files: copied.files,
      placed,
      setAside: aside ? path.relative(paths.userData, aside) : null,
      unhandled: plan.unhandled,
      excluded: plan.excluded,
    })
    return { state: "imported", placed }
  } catch (error) {
    // The staging folder holds only this attempt's copies; the legacy folder
    // and anything set aside are untouched, so it is safe to discard.
    if (createdStaging)
      fs.rmSync(paths.staging, { recursive: true, force: true })
    writeJSON(paths.receipt, {
      version: 1,
      state: "failed",
      failedAt: now().toISOString(),
      reason: error.message,
    })
    return { state: "failed", reason: error.message }
  } finally {
    fs.rmSync(paths.pending, { force: true })
  }
}

module.exports = {
  accountKey,
  legacyImportPaths,
  inspectLegacyImport,
  scheduleLegacyImport,
  runPendingLegacyImport,
}
