const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { SendClaims } = require("../send-claims.cjs");

test("ambiguous delivery survives restart and recovers only through a read-only receipt", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-send-claims-"));
  const file = path.join(root, "claims.sqlite");
  let claims = new SendClaims(file);
  t.after(() => { claims.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const intent = { service: "discord", actionId: "intent", accountId: "account-a", conversationId: "chat-a", text: "original" };
  let sends = 0, reads = 0;
  const send = async () => { sends++; throw new Error("HTTP response lost after provider accepted"); };
  await assert.rejects(claims.run(intent, send, async () => { reads++; return null; }), /response lost/);
  claims.close();
  claims = new SendClaims(file);
  await assert.rejects(claims.run(intent, send, async () => { reads++; return null; }), /uncertain/);
  assert.equal(sends, 1, "a missing receipt must never submit the message again");
  const receipt = { id: "provider-message", content: "original" };
  assert.deepEqual(await claims.run(intent, send, async () => { reads++; return receipt; }), receipt);
  assert.deepEqual(await claims.run(intent, send, async () => { throw new Error("confirmed receipt needs no new lookup"); }), receipt);
  for (const changed of [{ accountId: "account-b" }, { conversationId: "chat-b" }, { text: "edited" }])
    await assert.rejects(claims.run({ ...intent, ...changed }, send, async () => receipt), /new send intent/);
  assert.equal(sends, 1);
  assert.equal(reads, 2);
});

test("a crash-persisted pending claim cannot resume an outbound send", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-send-pending-"));
  const claims = new SendClaims(path.join(root, "claims.sqlite"));
  t.after(() => { claims.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const intent = { service: "telegram", actionId: "intent", accountId: "account", conversationId: "chat", text: "pending" };
  const hash = require("node:crypto").createHash("sha256").update(intent.text).digest("hex");
  claims.db.prepare("INSERT INTO claims VALUES(?,?,?,?,?,'pending',NULL)").run(intent.service, intent.actionId, intent.accountId, intent.conversationId, hash);
  let sends = 0;
  await assert.rejects(claims.run(intent, async () => { sends++; return { id: "must-not-send" }; }, async () => null), /uncertain/);
  assert.equal(sends, 0);
});
