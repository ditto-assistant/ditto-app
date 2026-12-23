// Single-tester prototype. Never loaded by the desktop app.
const { DatabaseSync } = require("node:sqlite")
const { randomBytes, randomUUID } = require("node:crypto")
const { setTimeout: delay } = require("node:timers/promises")
const { execFile } = require("node:child_process")
const { promisify } = require("node:util")
const { mkdtempSync, rmSync } = require("node:fs")
const { tmpdir } = require("node:os")
const { join } = require("node:path")
const { LocalChannels } = require("../../desktop/runtime/src/channels.cjs")
const { imessageText } = require("../../desktop/runtime/src/imessage-text.cjs")

// Start at the live edge. Bind to one existing direct iMessage conversation,
// confirming both the actual sender and the chat membership on each read.
function session(db, handle, code, ask, send, now = Date.now) {
  const chats = db.prepare(`SELECT c.ROWID AS id FROM chat c
    JOIN chat_handle_join j ON j.chat_id=c.ROWID JOIN handle h ON h.ROWID=j.handle_id
    WHERE c.style=45 AND c.service_name='iMessage'
    GROUP BY c.ROWID HAVING COUNT(*)=1 AND MAX(h.id)=?`)
  const matches = chats.all(handle)
  if (matches.length !== 1) throw new Error("Expected one direct iMessage chat")
  const id = matches[0].id
  const incoming =
    db.prepare(`SELECT m.ROWID AS id, m.text, hex(m.attributedBody) AS body
    FROM message m JOIN chat_message_join j ON j.message_id=m.ROWID
    JOIN handle h ON h.ROWID=m.handle_id
    WHERE j.chat_id=? AND m.ROWID>? AND h.id=? AND m.service='iMessage'
    AND m.is_from_me=0 AND m.item_type=0 AND m.associated_message_type=0
    AND m.date >= ? ORDER BY m.ROWID LIMIT 101`)
  let cursor = db
    .prepare("SELECT COALESCE(MAX(ROWID),0) AS id FROM message")
    .get().id
  const start = now()
  let linked = false
  let remaining = 10
  return async () => {
    const valid = () => now() < start + (linked ? 1800000 : 300000)
    if (!valid() || chats.all(handle)[0]?.id !== id) return false
    const pending = () =>
      incoming.all(id, cursor, handle, (start - 978307200000) * 1e6)
    const stopped = (rows) =>
      rows.length > 100 ||
      rows.some((item) =>
        /^stop$/i.test(imessageText(item.text, item.body).trim())
      )
    const rows = pending()
    if (stopped(rows)) return false
    const row = rows[0]
    if (!row) return true
    cursor = row.id
    const text = imessageText(row.text, row.body).trim()
    if (!linked) {
      if (text !== code) return true
      linked = true
      await send(
        String(id),
        "Linked for this test. Start requests with /ditto and send STOP to disconnect.",
        handle
      )
      return true
    }
    const prompt = text.match(/^\/ditto\s+([\s\S]{1,2000})$/i)?.[1]?.trim()
    if (!prompt) return true
    const answer = await ask(prompt)
    if (!valid() || stopped(pending())) return false
    await send(String(id), answer, handle)
    return --remaining > 0
  }
}

async function main() {
  const {
    DITTO_TEST_HANDLE: handle,
    DITTO_TEST_AGENT: agent,
    DITTO_TEST_THREAD: thread,
  } = process.env
  if (
    process.platform !== "darwin" ||
    !process.stdout.isTTY ||
    !agent ||
    !thread ||
    !handle ||
    !/^(?:\+[1-9]\d{7,14}|[\w.+-]+@[\w.-]+\.[a-zA-Z]+)$/.test(handle) ||
    process.argv[2] !== "--dedicated-test-mac"
  )
    throw new Error("Missing test configuration")
  const dir = mkdtempSync(join(tmpdir(), "ditto-messages-beta-"))
  const channels = new LocalChannels("", dir)
  let db
  try {
    db = new DatabaseSync(channels.imessageDatabase, { readOnly: true })
    const code = randomBytes(8).toString("hex")
    const tick = session(
      db,
      handle,
      code,
      async (prompt) => {
        const { stdout } = await promisify(execFile)(
          "heyditto",
          [
            "agents",
            "send",
            "--agent",
            agent,
            "--thread",
            thread,
            "--wait",
            "90",
            "--client-message-id",
            randomUUID(),
            "--output",
            "json",
            "--",
            prompt,
          ],
          { timeout: 110000 }
        )
        const result = JSON.parse(stdout)
        if (result.status !== "completed" || typeof result.answer !== "string")
          throw new Error("No completed answer")
        return result.answer
      },
      (id, text, recipient) => channels.send("imessage", id, text, recipient)
    )
    channels.setMessagesPermission("read", true)
    channels.setMessagesPermission("send", true)
    console.log(
      "Send this one-time pairing code from the test handle within five minutes:",
      code
    )
    while (await tick()) await delay(2000)
  } finally {
    db?.close()
    await channels.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
module.exports = { session }
if (require.main === module)
  main().catch(() => {
    console.error(
      "Messages test stopped. Check the dedicated test configuration and permissions."
    )
    process.exitCode = 1
  })
