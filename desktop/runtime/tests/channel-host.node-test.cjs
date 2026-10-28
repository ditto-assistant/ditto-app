const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { ChannelRuntime } = require("../channel-host.cjs");
const quote = text => `'${text.replaceAll("'", "'\\''")}'`;

for (const service of ["discord", "telegram"]) {
  test(`${service}: native host retains read/send receipts and rejects unrelated capabilities`, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-host-"));
    const bin = path.join(root, "bin");
    fs.mkdirSync(bin);
    const peer = path.join(__dirname, "fixtures/channel-sidecar.cjs");
    fs.writeFileSync(path.join(bin, `ditto-${service}-sidecar`),
      `#!/bin/sh\nexport DITTO_CHANNEL_FIXTURE_SERVICE=${service}\nexec ${quote(process.execPath)} ${quote(peer)} "$@"\n`, { mode: 0o700 });
    const events = [];
    const host = new ChannelRuntime({ home: path.join(root, "state"), binaryDir: bin, emit: e => events.push(e) });
    t.after(async () => { await host.close(); fs.rmSync(root, { recursive: true, force: true }); });
    assert.equal((await host.call("status", service)).connected, true);
    assert.equal((await host.call("conversations", service))[0].id, "fixture-chat");
    assert.equal((await host.call("messages", service, "fixture-chat", 80))[0].content, `${service} local fixture`);
    const intent = randomUUID();
    const first = await host.call("send", service, "fixture-chat", "keep this intent", intent, `${service}-fixture`);
    const retry = await host.call("send", service, "fixture-chat", "keep this intent", intent, `${service}-fixture`);
    assert.equal(retry.id, first.id);
    const requests = fs.readFileSync(path.join(root, "state", "fixture-requests.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(requests.filter(r => r.method === "message.send").length, 1, "a confirmed retry must not submit again");
    await assert.rejects(host.call("send", service, "fixture-chat", "keep this intent", intent, "changed-account"), /account changed/);
    assert.equal((await host.call("messages", service, "fixture-chat", 80)).length, 2);
    assert.equal(events.filter(e => e.event === "message.created").length, 1);
    await assert.rejects(host.call("send", service, "fixture-chat", "bad identity", "invalid"), /stable intent/);
    await assert.rejects(host.call("messages", service, "fixture-chat", 1000), /page size/);
    await assert.rejects(host.call("messages", service, { arbitrary: "object" }), /Choose a conversation/);
    await assert.rejects(host.call("exec", service, "anything"), /Unsupported/);
    await assert.rejects(host.call("status", "arbitrary-provider"), /Choose a local/);
    assert.deepEqual(await host.syncCall("status", "account-a"), []);
    if (service === "discord") {
      await host.syncCall("select", "account-a", service, "fixture-chat", true);
      assert.equal((await host.syncCall("status", "account-a")).length, 1);
      assert.deepEqual(await host.syncCall("status", "account-b"), []);
    } else await assert.rejects(host.syncCall("select", "account-a", service, "fixture-chat", true), /Unsupported/);
    await host.close();
    await assert.rejects(host.call("status", service), /closing/);
  });
}
