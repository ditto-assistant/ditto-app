const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const {
  cliProxyBaseUrl,
  cliProxyConfigPaths,
  cliProxyModel,
  resolveCliProxy,
} = require("../src/cliproxy.cjs");

const KEY = "sk-fixture-local-proxy-key";

/** A loopback stand-in for CLIProxy's OpenAI-compatible /v1/models. */
async function proxyServer(t, { status = 200, body, requireKey = KEY } = {}) {
  const seen = [];
  const server = http.createServer((request, response) => {
    seen.push({ url: request.url, authorization: request.headers.authorization ?? null });
    if (requireKey && request.headers.authorization !== `Bearer ${requireKey}`) {
      response.writeHead(401).end();
      return;
    }
    response.writeHead(status, { "content-type": "application/json" });
    response.end(
      typeof body === "string"
        ? body
        : JSON.stringify(
            body ?? {
              object: "list",
              data: [{ id: "gpt-5.2" }, { id: "claude-sonnet-4-6" }, { id: "claude-sonnet-4-6" }, { id: 7 }, { id: "bad id" }],
            },
          ),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, seen };
}

function configFile(t, contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-cliproxy-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "config.toml");
  fs.writeFileSync(file, contents, { mode: 0o600 });
  return file;
}

async function closedPort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("only loopback /v1 roots without credentials are accepted", () => {
  assert.equal(cliProxyBaseUrl("http://localhost:8317"), "http://127.0.0.1:8317/v1");
  assert.equal(cliProxyBaseUrl("http://127.0.0.1:8317/v1/"), "http://127.0.0.1:8317/v1");
  assert.equal(cliProxyBaseUrl("http://[::1]:9000/"), "http://[::1]:9000/v1");
  for (const bad of [
    "http://192.168.1.4:8317/v1",
    "http://proxy.example:8317/v1",
    "http://user:pass@127.0.0.1:8317/v1",
    "http://127.0.0.1:8317/v1?x=1",
    "http://127.0.0.1:8317/api",
    "ftp://127.0.0.1:8317/v1",
    "not a url",
  ])
    assert.throws(() => cliProxyBaseUrl(bad), /CLIProxy/, bad);
});

test("config discovery follows EasyCLIProxyAPI's per-platform locations", () => {
  assert.deepEqual(cliProxyConfigPaths({ CLIPROXY_CONFIG: "/x/c.toml" }, "darwin", "/h"), ["/x/c.toml"]);
  assert.deepEqual(cliProxyConfigPaths({}, "darwin", "/h"), [
    "/h/Library/Application Support/com.cpa.gui/config.toml",
  ]);
  assert.deepEqual(cliProxyConfigPaths({ XDG_CONFIG_HOME: "/cfg" }, "linux", "/h"), [
    "/h/.local/share/com.cpa.gui/config.toml",
    "/cfg/com.cpa.gui/config.toml",
  ]);
  assert.equal(
    cliProxyConfigPaths({ APPDATA: "C:\\Roaming" }, "win32", "C:\\h")[0],
    path.join("C:\\Roaming", "com.cpa.gui", "config.toml"),
  );
});

test("a running proxy is detected from its config and its key never reaches the status", async (t) => {
  const server = await proxyServer(t);
  const file = configFile(
    t,
    `port = ${server.port}\nhost = "127.0.0.1"\n\n[[api-keys]]\nkey = ""\nremark = "empty"\n\n[[api-keys]]\nkey = "${KEY}"\nremark = "desktop"\n\n[oauth]\nclient-secret = "never-read"\n`,
  );
  const { status, proxy } = await resolveCliProxy({ env: { CLIPROXY_CONFIG: file } });
  assert.equal(status.state, "ready");
  assert.equal(status.available, true);
  assert.equal(status.source, "config");
  assert.equal(status.baseUrl, `http://127.0.0.1:${server.port}/v1`);
  assert.deepEqual(status.models, ["gpt-5.2", "claude-sonnet-4-6"]);
  assert.equal(proxy.apiKey, KEY);
  assert.equal(server.seen[0].url, "/v1/models");
  assert.equal(server.seen[0].authorization, `Bearer ${KEY}`);
  const serialized = JSON.stringify(status);
  assert.ok(!serialized.includes(KEY));
  assert.ok(!serialized.includes("never-read"));
  assert.ok(Object.isFrozen(status));
});

test("plain string api-keys and explicit env configuration are both supported", async (t) => {
  const server = await proxyServer(t);
  const file = configFile(t, `port = ${server.port}\napi-keys = ["${KEY}"]\n`);
  assert.equal((await resolveCliProxy({ env: { CLIPROXY_CONFIG: file } })).status.state, "ready");
  let read = false;
  const fromEnv = await resolveCliProxy({
    env: { CLIPROXY_BASE_URL: `http://localhost:${server.port}`, CLIPROXY_API_KEY: KEY },
    readFile: async () => {
      read = true;
      return "";
    },
  });
  assert.equal(fromEnv.status.state, "ready");
  assert.equal(fromEnv.status.source, "env");
  assert.equal(read, false, "explicit URL and key skip the config file");
});

test("absent, keyless, rejected, empty and malformed proxies are distinguished", async (t) => {
  const port = await closedPort();
  const unreachable = await resolveCliProxy({
    env: { CLIPROXY_BASE_URL: `http://127.0.0.1:${port}/v1`, CLIPROXY_API_KEY: KEY },
  });
  assert.equal(unreachable.status.state, "unreachable");
  assert.equal(unreachable.proxy, null);

  const keyless = await proxyServer(t);
  const noKey = await resolveCliProxy({
    env: { CLIPROXY_BASE_URL: `http://127.0.0.1:${keyless.port}/v1` },
    home: "/nonexistent-home",
  });
  assert.equal(noKey.status.state, "no_key");
  assert.equal(keyless.seen[0].authorization, null);

  const rejected = await resolveCliProxy({
    env: { CLIPROXY_BASE_URL: `http://127.0.0.1:${keyless.port}/v1`, CLIPROXY_API_KEY: "wrong" },
  });
  assert.equal(rejected.status.state, "unauthorized");

  const empty = await proxyServer(t, { body: { object: "list", data: [] } });
  assert.equal(
    (await resolveCliProxy({ env: { CLIPROXY_BASE_URL: `http://127.0.0.1:${empty.port}`, CLIPROXY_API_KEY: KEY } })).status.state,
    "empty",
  );
  const invalid = await proxyServer(t, { body: "<html>not a proxy</html>" });
  assert.equal(
    (await resolveCliProxy({ env: { CLIPROXY_BASE_URL: `http://127.0.0.1:${invalid.port}`, CLIPROXY_API_KEY: KEY } })).status.state,
    "invalid",
  );
  const failing = await proxyServer(t, { status: 500 });
  assert.equal(
    (await resolveCliProxy({ env: { CLIPROXY_BASE_URL: `http://127.0.0.1:${failing.port}`, CLIPROXY_API_KEY: KEY } })).status.state,
    "invalid",
  );
});

test("a LAN-configured proxy is not auto-discovered and its key is not sent elsewhere", async () => {
  const calls = [];
  const { status } = await resolveCliProxy({
    env: { CLIPROXY_CONFIG: "/fixture/config.toml" },
    readFile: async () => `host = "192.168.1.20"\nport = 8317\napi-keys = ["${KEY}"]\n`,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      throw new Error("connection refused");
    },
  });
  assert.equal(status.state, "unreachable");
  assert.equal(status.source, "default");
  assert.equal(calls[0].url, "http://127.0.0.1:8317/v1/models");
  assert.deepEqual(calls[0].init.headers, {}, "the LAN entry's key is not trusted for another URL");
  assert.equal(calls[0].init.redirect, "error");
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test("unreadable explicit configuration and non-loopback URLs are reported, not thrown", async () => {
  const missing = await resolveCliProxy({ env: { CLIPROXY_CONFIG: "/definitely/missing/config.toml" } });
  assert.equal(missing.status.state, "misconfigured");
  const lan = await resolveCliProxy({ env: { CLIPROXY_BASE_URL: "http://10.0.0.2:8317/v1", CLIPROXY_API_KEY: KEY } });
  assert.equal(lan.status.state, "misconfigured");
  assert.equal(lan.proxy, null);
});

test("a harness model comes from the proxy catalog or is null", () => {
  const models = ["gpt-5.2", "claude-sonnet-4-6", "claude-opus-4-1"];
  assert.equal(cliProxyModel(models, /^claude-/), "claude-sonnet-4-6");
  assert.equal(cliProxyModel(models, /^claude-/, "claude-opus-4-1"), "claude-opus-4-1");
  assert.equal(cliProxyModel(models, /^claude-/, "claude-unknown"), null);
  assert.equal(cliProxyModel(["gpt-5.2"], /^claude-/), null);
});

test("without a requested model, the newest preferred model wins over list order", () => {
  const registry = require("../src/harness-registry.cjs");
  const models = [
    "grok-4.7",
    "claude-3-5-haiku-20241022",
    "gemini-4-neon",
    "claude-sonnet-4-6",
    "gpt-6.2-sol",
    "claude-sonnet-5-5",
    "claude-opus-5-5",
  ];
  const pick = (id) => {
    const { cliproxy } = registry.resolveHarness(id);
    return cliProxyModel(models, cliproxy.modelPattern, undefined, cliproxy.prefer);
  };
  assert.equal(pick("claude"), "claude-sonnet-5-5");
  assert.equal(pick("opencode"), "claude-sonnet-5-5", "not grok-4.7, which the proxy listed first");
  assert.equal(pick("pi"), "claude-sonnet-5-5");
  assert.equal(pick("codex"), "gpt-6.2-sol");
  assert.equal(pick("grok"), "grok-4.7");
  assert.equal(cliProxyModel(["grok-4.7", "gpt-6.2-sol"], /./, undefined, [/^claude-/, /^gpt-/]), "gpt-6.2-sol");
  assert.equal(cliProxyModel(["x-1", "y-2"], /./, undefined, [/^claude-/]), "x-1", "falls back to list order");
});
