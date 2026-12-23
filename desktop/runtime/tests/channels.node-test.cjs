const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { LocalChannels } = require("../src/channels.cjs");

test("unconfigured Telegram never attempts restoration or login", async () => {
  const channels = new LocalChannels("/unused", "/unused");
  const calls = [];
  channels.clients.telegram.request = async (method) => {
    calls.push(method);
    if (method !== "status") throw new Error("An unconfigured client must not launch login");
    return { configured: false, connected: false };
  };
  assert.equal((await channels.status("telegram")).restoring, undefined);
  await assert.rejects(channels.startLogin("telegram"), /credentials/);
  assert.deepEqual(calls, ["status", "status"]);
});

test("Telegram restores saved sign-in again after its channel component restarts", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-telegram-restart-"));
  fs.writeFileSync(
    path.join(root, "ditto-telegram-sidecar"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const input = require("node:readline").createInterface({ input: process.stdin });
let connected = false;
input.on("line", line => {
  const { id, method } = JSON.parse(line);
  if (method === "connection.restore") {
    fs.appendFileSync(path.join(process.argv[3], "restores"), "restored\\n");
    connected = true;
  }
  console.log(JSON.stringify({ id, result: { configured: true, connected } }));
});
input.on("close", () => process.exit(0));
`,
    { mode: 0o700 },
  );
  const channels = new LocalChannels(root, root);
  const children = new Set();
  t.after(async () => {
    if (channels.clients.telegram.child) children.add(channels.clients.telegram.child);
    const closed = [...children].map((child) =>
      child.exitCode === null && child.signalCode === null
        ? once(child, "close")
        : Promise.resolve(),
    );
    channels.close();
    await Promise.all(closed);
    fs.rmSync(root, { recursive: true, force: true });
  });
  assert.equal((await channels.status("telegram")).restoring, true);
  const first = channels.clients.telegram.child;
  children.add(first);
  await channels.telegramRestore;
  assert.equal((await channels.status("telegram")).connected, true);
  const exited = once(first, "close");
  first.kill("SIGTERM");
  await exited;
  assert.equal((await channels.status("telegram")).restoring, true);
  await channels.telegramRestore;
  assert.equal((await channels.status("telegram")).connected, true);
  assert.equal(fs.readFileSync(path.join(root, "restores"), "utf8"), "restored\nrestored\n");
});

test("concurrent Discord status checks share one restore operation", async () => {
  const channels = new LocalChannels("/unused", "/unused");
  const calls = [];
  channels.clients.discord.request = async (method) => {
    calls.push(method);
    await new Promise((resolve) => setImmediate(resolve));
    return { connected: method === "connection.restore" };
  };
  const states = await Promise.all([channels.status("discord"), channels.status("discord")]);
  assert.ok(states.every((s) => s.connected));
  assert.deepEqual(calls, ["status", "connection.restore"]);
});

test("disconnect clears cached conversations so the next account cannot see them", async () => {
  const channels = new LocalChannels("/unused", "/unused");
  channels.cache.set("discord", { at: Date.now(), value: [{ id: "old-account" }] });
  channels.clients.discord.request = async () => ({ connected: false });
  await channels.logout("discord");
  assert.equal(channels.cache.has("discord"), false);
});

test("a pending Discord QR survives switching away from the connection screen", async () => {
  const channels = new LocalChannels("/unused", "/unused");
  let pending = false;
  channels.clients.discord.request = async (method) => {
    if (method === "login.start") {
      pending = true;
      return { qrUrl: "https://discord.com/ra/qa", expiresInSeconds: 180 };
    }
    return { connected: false, loginPending: pending };
  };
  await channels.startLogin("discord");
  const status = await channels.status("discord");
  assert.equal(status.qrUrl, "https://discord.com/ra/qa");
  assert.ok(status.qrDataUrl.startsWith("data:image/png;base64,"));
});

for (const service of ["discord", "telegram"]) {
  for (const transition of ["logout", "login", "event"]) {
    test(`${service} rejects old conversations after account transition via ${transition}`, async (t) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-switch-"));
      const binary = path.join(root, `ditto-${service}-sidecar`);
      fs.writeFileSync(
        binary,
        `#!/usr/bin/env node
      const readline = require("node:readline");
      let account = "old-account";
      let pending;
      const reply = (id, result) => process.stdout.write(JSON.stringify({ id, result }) + "\\n");
      const input = readline.createInterface({ input: process.stdin });
      input.on("line", (line) => {
        const { id, method } = JSON.parse(line);
        if (method === "conversations.list" && account === "old-account") {
          pending = id;
          process.stdout.write(JSON.stringify({ event: "connection.qa-loading" }) + "\\n");
        } else if (method === "conversations.list") reply(id, [{ id: account }]);
        else if (method === "logout") { account = "new-account"; reply(id, { connected: false }); }
        else if (method === "status") reply(id, { connected: true });
        else if (method === "login.start") { account = "new-account"; reply(id, { connected: true }); }
        else if (method === "qa.switch") {
          account = "new-account";
          process.stdout.write(JSON.stringify({ event: "${service === "discord" ? "login.completed" : "connection.status"}", data: { connected: true } }) + "\\n");
          reply(id, {});
        }
        else if (method === "qa.release") { reply(pending, [{ id: "old-account" }]); reply(id, {}); }
      });
      input.on("close", () => process.exit(0));
    `,
        { mode: 0o700 },
      );
      const loading = Promise.withResolvers();
      const channels = new LocalChannels(root, root, () => loading.resolve());
      let child;
      t.after(async () => {
        const exited = child && child.exitCode === null ? once(child, "exit") : Promise.resolve();
        channels.close();
        await exited;
        fs.rmSync(root, { recursive: true, force: true });
      });
      const stale = channels.conversations(service).then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
      child = channels.clients[service].child;
      await loading.promise;
      if (transition === "logout") await channels.logout(service);
      else if (transition === "login") await channels.startLogin(service);
      else await channels.clients[service].request("qa.switch");
      await channels.clients[service].request("qa.release");
      const receipt = await stale;
      assert.match(receipt.error?.message || "returned old account", /connection changed/i);
      assert.equal(channels.cache.has(service), false);
      assert.deepEqual(await channels.conversations(service), [{ id: "new-account" }]);
    });
  }
}

test("directory.changed and message.created clear cache without aborting an in-flight Discord conversations.list", async () => {
  const channels = new LocalChannels("/unused", "/unused");
  let resolveList;
  channels.clients.discord.request = async (method, params) => {
    if (method === "conversations.list") {
      return new Promise((resolve) => {
        resolveList = () => resolve([{ id: `dm-for-${params?.accountId || "default"}` }]);
      });
    }
    return {};
  };

  const pending = channels.conversations("discord", "acct-b");
  // Simulate Discord streaming READY / GUILD_CREATE directory.changed and message.created mid-load.
  channels.clearConversationCache("discord", "acct-b");
  resolveList();
  const rows = await pending;
  assert.deepEqual(rows, [{ id: "dm-for-acct-b" }]);
  // Because cache was cleared mid-flight, stale rows must not stay pinned in the 15s cache.
  assert.equal(channels.cache.has("discord:acct-b"), false);
});

test("per-account Discord invalidation does not abort a sibling account's in-flight conversations.list", async () => {
  const channels = new LocalChannels("/unused", "/unused");
  const resolvers = new Map();
  channels.clients.discord.request = async (method, params) => {
    if (method === "conversations.list") {
      return new Promise((resolve) => {
        resolvers.set(params.accountId, () => resolve([{ id: `dm-${params.accountId}` }]));
      });
    }
    return { connected: true };
  };

  const flightA = channels.conversations("discord", "acct-a");
  const flightB = channels.conversations("discord", "acct-b").then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  // Disconnect acct-b while both accounts are loading.
  await channels.logout("discord", "acct-b");
  resolvers.get("acct-a")();
  resolvers.get("acct-b")();

  assert.deepEqual(await flightA, [{ id: "dm-acct-a" }]);
  const resultB = await flightB;
  assert.match(resultB.error?.message || "", /connection changed/i);
});

test("Discord only attempts connection.restore once per sidecar process after a failed restore", async () => {
  const channels = new LocalChannels("/unused", "/unused");
  const calls = [];
  channels.clients.discord.request = async (method) => {
    calls.push(method);
    return {
      connected: false,
      detail: "Your Discord session expired or was signed out. Scan a QR code to reconnect.",
    };
  };

  const first = await channels.status("discord");
  assert.equal(first.connected, false);
  const second = await channels.status("discord");
  assert.equal(second.connected, false);
  const third = await channels.status("discord");
  assert.equal(third.connected, false);
  assert.deepEqual(calls, ["status", "connection.restore", "status", "status"]);
});

test("Discord separates blocked restores from ordinary 403s without sharing raw details", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "discord-health-"));
  const events = [];
  const channels = new LocalChannels(root, root, (event) => events.push(event));
  t.after(() => {
    channels.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const client = channels.clients.discord;
  for (const message of ['HTTP 403 {"code": 40333, "message":"PRIVATE"}', "HTTP 403 Forbidden"])
    client.onEvent({ event: "login.failed", data: { code: "permission_denied", message } });
  const entries = fs.readFileSync(path.join(root, "channel-health.jsonl"), "utf8")
    .trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(entries.map((entry) => entry.code), ["discord_blocked_40333", "permission_denied"]);
  assert.ok(!JSON.stringify(entries).includes("PRIVATE"));
  events.length = 0;
  for (const result of [{ connected: true }, { connected: false }, { detailCode: "discord_blocked_40333" }])
    client.onDiagnostic({ method: "connection.restore", outcome: "ok", ...result });
  assert.deepEqual(events.map((e) => e.data.reason), ["success", "disconnected", "discord_blocked_40333"]);
});

test("channel-health.jsonl logs classified error codes for sidecar push events and status details without raw secrets", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-health-"));
  const binary = path.join(root, "ditto-discord-sidecar");
  fs.writeFileSync(
    binary,
    `#!/usr/bin/env node
const readline = require("node:readline");
const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  const { id, method } = JSON.parse(line);
  if (method === "status") {
    process.stdout.write(JSON.stringify({
      event: "connection.error",
      data: { message: "load Discord identity: HTTP 429 / Cloudflare 1015 SECRET_TOKEN_MUST_NOT_LOG" }
    }) + "\\n");
    process.stdout.write(JSON.stringify({
      id,
      result: {
        connected: false,
        loginPending: false,
        detail: "Discord is temporarily rate-limiting this network (HTTP 429 / Cloudflare 1015). SECRET_DETAIL"
      }
    }) + "\\n");
  } else if (method === "connection.restore") {
    process.stdout.write(JSON.stringify({
      id,
      result: { connected: false, detail: "HTTP 429 / Cloudflare 1015" }
    }) + "\\n");
  } else if (method === "login.start") {
    process.stdout.write(JSON.stringify({
      id,
      result: {
        connected: false,
        qrUrl: "https://discord.com/ra/test",
        expiresInSeconds: 180,
        rateLimitWarning: "Cloudflare 1015 active"
      }
    }) + "\\n");
  }
});
input.on("close", () => process.exit(0));
`,
    { mode: 0o700 },
  );
  const channels = new LocalChannels(root, root);
  t.after(async () => {
    const child = channels.clients.discord.child;
    const exited = child && child.exitCode === null ? once(child, "exit") : Promise.resolve();
    channels.close();
    await exited;
    fs.rmSync(root, { recursive: true, force: true });
  });

  await channels.status("discord");
  const started = await channels.startLogin("discord");
  assert.equal(started.rateLimitWarning, "Cloudflare 1015 active");

  const rawLog = fs.readFileSync(path.join(root, "channel-health.jsonl"), "utf8");
  assert.equal(rawLog.includes("SECRET_TOKEN_MUST_NOT_LOG"), false);
  assert.equal(rawLog.includes("SECRET_DETAIL"), false);
  const entries = rawLog.trim().split("\n").map((line) => JSON.parse(line));
  const errEvent = entries.find((e) => e.event === "connection.error");
  assert.ok(errEvent, "expected connection.error entry in channel-health.jsonl");
  assert.equal(errEvent.outcome, "error");
  assert.equal(errEvent.code, "rate_limited");
  const statusEntry = entries.find((e) => e.method === "status");
  assert.equal(statusEntry?.detailCode, "rate_limited");
});

test("Discord login.captcha invokes the interactive solver, submits the token, and redacts secrets from events and logs", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-discord-captcha-"));
  const binary = path.join(root, "ditto-discord-sidecar");
  const submittedFile = path.join(root, "submitted.json");
  const sidecarDeadline = new Date(Date.now() + 95_000).toISOString();
  fs.writeFileSync(
    binary,
    `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "login.start") {
    process.stdout.write(JSON.stringify({
      id,
      result: { connected: false, qrUrl: "https://discord.com/ra/cap-test", expiresInSeconds: 10 }
    }) + "\\n");
    process.stdout.write(JSON.stringify({
      event: "login.captcha",
      data: {
        challengeId: "ch-1",
        service: "hcaptcha",
        sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
        rqdata: "SECRET_RQDATA_PAYLOAD",
        rqtoken: "SECRET_RQTOKEN_PAYLOAD",
        sessionId: "sess-1",
        expiresAt: ${JSON.stringify(sidecarDeadline)}
      }
    }) + "\\n");
  } else if (method === "login.captcha.submit") {
    fs.writeFileSync(${JSON.stringify(submittedFile)}, JSON.stringify(params));
    process.stdout.write(JSON.stringify({ id, result: { accepted: true } }) + "\\n");
    process.stdout.write(JSON.stringify({ event: "login.completed", accountId: "acct-1", data: { connected: true } }) + "\\n");
  } else if (method === "status") {
    process.stdout.write(JSON.stringify({ id, result: { connected: false, loginPending: false } }) + "\\n");
  }
});
input.on("close", () => process.exit(0));
`,
    { mode: 0o700 },
  );

  const rendererEvents = [];
  const solvedChallenges = [];
  const solveOptions = [];
  let cancelCalls = 0;
  let qrExpiresAtDuringCaptcha = null;
  let captchaExpiresAtDuringCaptcha = null;
  const completed = Promise.withResolvers();
  const channels = new LocalChannels(
    root,
    root,
    (evt) => {
      rendererEvents.push(evt);
      if (evt.event === "login.completed") completed.resolve();
    },
    {
      discordDeps: {
        solveCaptcha: async (challenge, opts) => {
          qrExpiresAtDuringCaptcha = channels.loginCodes.get("discord")?.expiresAt ?? null;
          captchaExpiresAtDuringCaptcha = channels.discordCaptchaExpiresAt;
          solvedChallenges.push(challenge);
          solveOptions.push(opts);
          return { ok: true, captchaKey: "P1_SECRET_SOLVED_TOKEN" };
        },
        cancelCaptcha: () => {
          cancelCalls += 1;
        },
      },
    },
  );
  t.after(async () => {
    const child = channels.clients.discord.child;
    const exited = child && child.exitCode === null ? once(child, "exit") : Promise.resolve();
    channels.close();
    await exited;
    fs.rmSync(root, { recursive: true, force: true });
  });

  await channels.startLogin("discord");
  await completed.promise;

  assert.equal(solvedChallenges.length, 1);
  assert.equal(solvedChallenges[0].sitekey, "a9b5fb07-92ff-493f-86fe-352a2803b3df");
  assert.equal(solvedChallenges[0].rqdata, "SECRET_RQDATA_PAYLOAD");
  assert.equal(captchaExpiresAtDuringCaptcha, Date.parse(sidecarDeadline));
  assert.ok(
    qrExpiresAtDuringCaptcha < Date.parse(sidecarDeadline),
    "loginCodes QR expiry must not be extended to the later CAPTCHA deadline",
  );
  assert.ok(
    solveOptions[0]?.timeoutMs > 0 && solveOptions[0]?.timeoutMs <= 95_000,
    `expected timeoutMs bounded by sidecar deadline, got ${solveOptions[0]?.timeoutMs}`,
  );

  const submitted = JSON.parse(fs.readFileSync(submittedFile, "utf8"));
  assert.deepEqual(submitted, {
    challengeId: "ch-1",
    captchaKey: "P1_SECRET_SOLVED_TOKEN",
    rqtoken: "SECRET_RQTOKEN_PAYLOAD",
    sessionId: "sess-1",
  });

  const captchaEvent = rendererEvents.find((e) => e.event === "login.captcha");
  assert.deepEqual(captchaEvent, {
    service: "discord",
    event: "login.captcha",
    data: { pending: true },
  });
  assert.ok(cancelCalls >= 1, "expected login.completed to cancel any lingering CAPTCHA window");

  const rawLog = fs.readFileSync(path.join(root, "channel-health.jsonl"), "utf8");
  assert.equal(rawLog.includes("SECRET_RQDATA_PAYLOAD"), false);
  assert.equal(rawLog.includes("SECRET_RQTOKEN_PAYLOAD"), false);
  assert.equal(rawLog.includes("P1_SECRET_SOLVED_TOKEN"), false);
  const entries = rawLog.trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(entries.some((e) => e.event === "login.captcha" && e.outcome === "pending"));
});

test("Discord login.captcha cancels immediately when no interactive solver is wired", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-discord-captcha-nosolver-"));
  const binary = path.join(root, "ditto-discord-sidecar");
  const submittedFile = path.join(root, "submitted.json");
  const done = Promise.withResolvers();
  fs.writeFileSync(
    binary,
    `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "login.start") {
    process.stdout.write(JSON.stringify({
      id,
      result: { connected: false, qrUrl: "https://discord.com/ra/cap-nosolver", expiresInSeconds: 60 }
    }) + "\\n");
    process.stdout.write(JSON.stringify({
      event: "login.captcha",
      data: { challengeId: "ch-nosolver", service: "hcaptcha", sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df" }
    }) + "\\n");
  } else if (method === "login.captcha.submit") {
    fs.writeFileSync(${JSON.stringify(submittedFile)}, JSON.stringify(params));
    process.stdout.write(JSON.stringify({ id, result: { ok: true } }) + "\\n");
    process.stdout.write(JSON.stringify({ event: "login.failed", data: { code: "captcha_required", message: "captcha" } }) + "\\n");
  } else if (method === "status") {
    process.stdout.write(JSON.stringify({ id, result: { connected: false, loginPending: false } }) + "\\n");
  }
});
input.on("close", () => process.exit(0));
`,
    { mode: 0o700 },
  );

  const channels = new LocalChannels(root, root, (evt) => {
    if (evt.event === "login.failed") done.resolve();
  });
  t.after(async () => {
    const child = channels.clients.discord.child;
    const exited = child && child.exitCode === null ? once(child, "exit") : Promise.resolve();
    channels.close();
    await exited;
    fs.rmSync(root, { recursive: true, force: true });
  });

  await channels.startLogin("discord");
  await done.promise;

  const submitted = JSON.parse(fs.readFileSync(submittedFile, "utf8"));
  assert.deepEqual(submitted, {
    challengeId: "ch-nosolver",
    cancelled: true,
    reason: "unsupported",
  });
});

test("Discord sidecar exit cancels an active CAPTCHA window and suppresses stale submission", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-discord-captcha-exit-"));
  const binary = path.join(root, "ditto-discord-sidecar");
  const submittedFile = path.join(root, "submitted.json");
  fs.writeFileSync(
    binary,
    `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "login.start") {
    process.stdout.write(JSON.stringify({
      id,
      result: { connected: false, qrUrl: "https://discord.com/ra/cap-exit", expiresInSeconds: 60 }
    }) + "\\n");
    process.stdout.write(JSON.stringify({
      event: "login.captcha",
      data: {
        challengeId: "ch-exit",
        service: "hcaptcha",
        sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
        expiresAt: new Date(Date.now() + 180_000).toISOString()
      }
    }) + "\\n");
  } else if (method === "login.captcha.submit") {
    fs.writeFileSync(${JSON.stringify(submittedFile)}, JSON.stringify(params));
    process.stdout.write(JSON.stringify({ id, result: { accepted: true } }) + "\\n");
  } else if (method === "status") {
    process.stdout.write(JSON.stringify({ id, result: { connected: false, loginPending: false } }) + "\\n");
  }
});
input.on("close", () => process.exit(0));
`,
    { mode: 0o700 },
  );

  const solveStarted = Promise.withResolvers();
  const solveFinish = Promise.withResolvers();
  let onCancel = null;
  let cancelCalls = 0;

  const channels = new LocalChannels(root, root, () => {}, {
    discordDeps: {
      solveCaptcha: async () => {
        solveStarted.resolve();
        return solveFinish.promise;
      },
      cancelCaptcha: () => {
        cancelCalls += 1;
        onCancel?.();
      },
    },
  });
  t.after(async () => {
    const child = channels.clients.discord.child;
    const exited = child && child.exitCode === null ? once(child, "exit") : Promise.resolve();
    channels.close();
    await exited;
    fs.rmSync(root, { recursive: true, force: true });
  });

  await channels.startLogin("discord");
  await solveStarted.promise;

  // Reset after startLogin's pre-flight cancel so we specifically prove sidecar exit cancels.
  cancelCalls = 0;
  const cancelledOnExit = Promise.withResolvers();
  onCancel = () => cancelledOnExit.resolve();

  // Simulate an unexpected sidecar crash while the CAPTCHA window is open.
  const child = channels.clients.discord.child;
  const exited = once(child, "exit");
  child.kill("SIGKILL");
  await exited;
  await cancelledOnExit.promise;
  assert.equal(cancelCalls, 1);

  // Even if the solver resolves afterwards, it must not submit to a respawned sidecar.
  solveFinish.resolve({ ok: true, captchaKey: "late-token" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fs.existsSync(submittedFile), false);
  assert.equal(channels.clients.discord.child, null);
});

test("queued login.captcha event emitted during cancelLogin does not reopen verification", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-discord-captcha-cancelrace-"));
  const binary = path.join(root, "ditto-discord-sidecar");
  fs.writeFileSync(
    binary,
    `#!/usr/bin/env node
const readline = require("node:readline");
const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  const { id, method } = JSON.parse(line);
  if (method === "login.start") {
    process.stdout.write(JSON.stringify({
      id,
      result: { connected: false, qrUrl: "https://discord.com/ra/cap-race", expiresInSeconds: 60 }
    }) + "\\n");
  } else if (method === "login.cancel") {
    // Emit a stale login.captcha that was already queued on stdout before login.cancel completed.
    process.stdout.write(JSON.stringify({
      event: "login.captcha",
      data: {
        challengeId: "ch-stale",
        service: "hcaptcha",
        sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
        expiresAt: new Date(Date.now() + 180_000).toISOString()
      }
    }) + "\\n");
    process.stdout.write(JSON.stringify({ id, result: { cancelled: true } }) + "\\n");
  } else if (method === "status") {
    process.stdout.write(JSON.stringify({ id, result: { connected: false, loginPending: false } }) + "\\n");
  }
});
input.on("close", () => process.exit(0));
`,
    { mode: 0o700 },
  );

  let solveCalls = 0;
  const channels = new LocalChannels(root, root, () => {}, {
    discordDeps: {
      solveCaptcha: async () => {
        solveCalls += 1;
        return { ok: true, captchaKey: "should-never-open" };
      },
      cancelCaptcha: () => {},
    },
  });
  t.after(async () => {
    const child = channels.clients.discord.child;
    const exited = child && child.exitCode === null ? once(child, "exit") : Promise.resolve();
    channels.close();
    await exited;
    fs.rmSync(root, { recursive: true, force: true });
  });

  await channels.startLogin("discord");
  await channels.cancelLogin("discord");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(solveCalls, 0);
});

test("channel-health.jsonl throttles repeated identical unchanged status polls while recording transitions", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-health-throttle-"));
  const binary = path.join(root, "ditto-discord-sidecar");
  fs.writeFileSync(
    binary,
    `#!/usr/bin/env node
const readline = require("node:readline");
const input = readline.createInterface({ input: process.stdin });
let connected = false;
input.on("line", (line) => {
  const { id, method } = JSON.parse(line);
  if (method === "status") {
    process.stdout.write(JSON.stringify({
      id,
      result: {
        connected,
        loginPending: false,
        detail: connected ? "Connected." : "Discord asked for a CAPTCHA to finish QR sign-in."
      }
    }) + "\\n");
  } else if (method === "connection.restore") {
    process.stdout.write(JSON.stringify({ id, result: { connected: false } }) + "\\n");
  } else if (method === "login.start") {
    connected = true;
    process.stdout.write(JSON.stringify({ id, result: { connected: true } }) + "\\n");
  }
});
input.on("close", () => process.exit(0));
`,
    { mode: 0o700 },
  );
  const channels = new LocalChannels(root, root);
  t.after(async () => {
    const child = channels.clients.discord.child;
    const exited = child && child.exitCode === null ? once(child, "exit") : Promise.resolve();
    channels.close();
    await exited;
    fs.rmSync(root, { recursive: true, force: true });
  });

  // 5 identical status polls should write only 1 status line to channel-health.jsonl.
  for (let i = 0; i < 5; i += 1) {
    await channels.status("discord");
  }
  const entriesBefore = fs
    .readFileSync(path.join(root, "channel-health.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.method === "status");
  assert.equal(entriesBefore.length, 1);

  // State change (now connected) writes a new status entry immediately.
  await channels.startLogin("discord");
  await channels.status("discord");
  const entriesAfter = fs
    .readFileSync(path.join(root, "channel-health.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.method === "status");
  assert.equal(entriesAfter.length, 2);
  assert.equal(entriesAfter[1].connected, true);
});
