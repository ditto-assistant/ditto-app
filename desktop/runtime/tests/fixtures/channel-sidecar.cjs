// Disposable protocol peer: no network, Keychain, credentials or provider account.
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const service = process.env.DITTO_CHANNEL_FIXTURE_SERVICE || "discord";
const directory = process.argv[process.argv.indexOf("--state-dir") + 1];
const receipts = new Map();
let connected = true;
const initial = { id: "fixture-original", content: `${service} local fixture`,
  timestamp: "2026-10-28T12:00:00Z", author: { id: "fixture-peer", displayName: "Fixture peer" } };
const messages = [initial];
const status = () => ({ configured: true, connected, user: { id: `${service}-fixture`, displayName: "Disposable local account" } });
const write = value => process.stdout.write(JSON.stringify(value) + "\n");
readline.createInterface({ input: process.stdin }).on("line", line => {
  const request = JSON.parse(line);
  fs.appendFileSync(path.join(directory, "fixture-requests.jsonl"), JSON.stringify({ service, ...request }) + "\n");
  let result;
  switch (request.method) {
    case "status": case "connection.restore": result = status(); break;
    case "login.start": connected = true; result = status(); break;
    case "login.cancel": result = status(); break;
    case "logout": connected = false; result = status(); break;
    case "conversations.list": result = [{ id: "fixture-chat", title: `${service} fixture conversation`, kind: "direct" }]; break;
    case "messages.list": result = messages; break;
    case "message.receipt": result = { receipt: receipts.get(request.params.idempotencyKey) || null }; break;
    case "message.send": {
      const { idempotencyKey, content } = request.params;
      result = receipts.get(idempotencyKey);
      if (!result) {
        result = { id: `receipt-${idempotencyKey}`, content, timestamp: new Date().toISOString(), author: { id: `${service}-fixture`, displayName: "You", isSelf: true } };
        receipts.set(idempotencyKey, result);
        messages.push(result);
        write({ event: "message.created", data: { channelId: request.params.channelId } });
        if (content.includes("fixture ambiguous send")) {
          write({ id: request.id, error: { message: "Fixture response lost after delivery" } });
          return;
        }
      }
      break;
    }
    default: write({ id: request.id, error: { message: "Unsupported fixture request" } }); return;
  }
  write({ id: request.id, result });
});
