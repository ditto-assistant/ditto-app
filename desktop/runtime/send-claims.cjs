const fs = require("node:fs")
const { createHash } = require("node:crypto")
const { DatabaseSync } = require("node:sqlite")

class SendClaims {
  constructor(file) {
    this.db = new DatabaseSync(file)
    fs.chmodSync(file, 0o600)
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS claims(service TEXT,action TEXT,account TEXT,conversation TEXT,
        content_hash TEXT,state TEXT,receipt TEXT,PRIMARY KEY(service,action));`)
  }
  async run(
    {
      service,
      actionId,
      accountId,
      conversationId,
      text,
      replyToId = "",
      attachmentHashes = [],
    },
    send,
    lookup
  ) {
    const material =
      replyToId || attachmentHashes.length > 0
        ? JSON.stringify([text, replyToId, attachmentHashes])
        : text
    const hash = createHash("sha256").update(material).digest("hex")
    const legacyHash = createHash("sha256").update(text).digest("hex")
    const existing = this.db
      .prepare("SELECT * FROM claims WHERE service=? AND action=?")
      .get(service, actionId)
    if (
      existing &&
      (existing.account !== accountId ||
        existing.conversation !== conversationId ||
        (existing.content_hash !== hash &&
          existing.content_hash !== legacyHash))
    )
      throw new Error("A different message needs a new send intent.")
    if (existing?.state === "confirmed") return JSON.parse(existing.receipt)
    if (!existing)
      this.db
        .prepare("INSERT INTO claims VALUES(?,?,?,?,?,'pending',NULL)")
        .run(service, actionId, accountId, conversationId, hash)
    try {
      // A persisted pending row may have reached the provider before an IPC failure
      // or crash. Only a read-only receipt lookup may recover that logical intent.
      const receipt = existing ? await lookup() : await send()
      if (!receipt || typeof receipt.id !== "string" || !receipt.id)
        throw new Error(
          "Delivery is uncertain. Check the latest messages before retrying."
        )
      this.db
        .prepare(
          "UPDATE claims SET state='confirmed',receipt=? WHERE service=? AND action=?"
        )
        .run(JSON.stringify(receipt), service, actionId)
      return receipt
    } catch (error) {
      this.db
        .prepare(
          "UPDATE claims SET state='uncertain' WHERE service=? AND action=?"
        )
        .run(service, actionId)
      throw error
    }
  }
  close() {
    this.db.close()
  }
}

module.exports = { SendClaims }
