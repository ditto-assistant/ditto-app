// Local, data-only export. Never restores Codex configuration or credentials.
// node scripts/desktop/export-codex-sqlite.mjs <codex-db-folder> <new-output-folder>
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

const { MemoryStore } = createRequire(import.meta.url)(
  "../../desktop/runtime/src/memory.cjs"
)

export async function exportCodexSQLite(source, output) {
  if (!source || !output)
    throw new Error("Specify a Codex database folder and a new output folder.")
  source = path.resolve(source)
  output = path.resolve(output)
  if (!fs.lstatSync(source).isDirectory())
    throw new Error("Choose a regular Codex database folder.")
  // Resolve the parent to prevent a symlinked output parent writing into source.
  const sourceReal = fs.realpathSync(source)
  output = path.join(
    fs.realpathSync(path.dirname(output)),
    path.basename(output)
  )
  const relative = path.relative(sourceReal, output)
  if (
    !relative ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  )
    throw new Error("Choose an output folder outside the source.")
  process.umask(0o077)
  // A new directory prevents accidental reuse of an unrelated index or archive.
  fs.mkdirSync(output, { mode: 0o700 })
  const store = new MemoryStore(path.join(output, "index"))
  let scans = 0
  let indexed = 0
  try {
    let result
    do {
      result = await store.scan({
        roots: [],
        trajectoryRoots: [],
        codexSQLiteRoots: [source],
      })
      if (result.skipped)
        throw new Error(
          "Source could not be read safely. Use a valid, checkpointed Codex database pair."
        )
      indexed += result.codex
      if (++scans > 100000)
        throw new Error(
          "Export reached its scan limit; the local index is preserved."
        )
      if (scans % 25 === 0)
        process.stderr.write(`Scans: ${scans}; indexed messages: ${indexed}\n`)
    } while (result.deferred)
    if (!store.stats().codex)
      throw new Error(
        "No conversation text was found in the supplied database pair."
      )
    const archive = await store.exportDittoImport()
    const summary = {
      source,
      scans,
      messages: store.stats().codex,
      conversations: store.db
        .prepare("SELECT COUNT(DISTINCT path) n FROM docs WHERE source='codex'")
        .get().n,
      orphanConversations: store.db
        .prepare("SELECT ids FROM codex_sqlite_discovery")
        .all()
        .reduce((count, row) => count + JSON.parse(row.ids).length, 0),
      archives: archive.files,
      cloudUploadPerformed: false,
      limits: [
        "Pattern-based redaction may miss sensitive text; review before importing elsewhere.",
        "Only typed user and assistant text is included. Serialized items above 8 MiB are omitted; each indexed message is capped at 100,000 characters. Tool/configuration records are omitted.",
        "Uncheckpointed WAL sources are skipped to keep source files unchanged.",
      ],
    }
    fs.writeFileSync(
      path.join(output, "scan-summary.json"),
      JSON.stringify(summary, null, 2) + "\n",
      { mode: 0o600 }
    )
    return summary
  } finally {
    store.close()
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2)
  if (args.length !== 2) {
    console.error(
      "usage: node scripts/desktop/export-codex-sqlite.mjs <codex-db-folder> <new-output-folder>"
    )
    process.exitCode = 2
  } else {
    try {
      console.log(JSON.stringify(await exportCodexSQLite(...args), null, 2))
    } catch (error) {
      console.error(error.message)
      process.exitCode = 1
    }
  }
}
