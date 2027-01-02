const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { CapabilityRuntime, accountKey } = require("../capability-host.cjs");
const { expiringSignIns, piAgentDir, withoutRefreshTokens } = require("../src/pi-agent-dir.cjs");
const { defaultWorkspace, projectFolder, resolveWorkspace } = require("../src/workspace.cjs");

const SESSION = "11111111-2222-4333-8444-555555555555.jsonl";
const piCli = path.join(
  __dirname,
  "../../../node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
);

function account(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-pi-state-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "account");
  const write = (name, value) => {
    const file = path.join(dir, "pi-agent", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  };
  const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, "pi-agent", name), "utf8"));
  return { root, dir, write, read };
}

const oauth = { type: "oauth", access: "access", refresh: "refresh", expires: 5, accountId: "id" };

test("only plain sign-ins, settings and transcripts carry over from an unchecked folder", (t) => {
  const { dir, write, read } = account(t);
  write("auth.json", {
    "openai-codex": oauth,
    openai: { type: "api_key", key: "key" },
    command: { type: "api_key", key: "!command" },
    nested: { type: "api_key", key: "$NAME", env: { NAME: "!command" } },
    unknown: { type: "other", key: "key" },
  });
  write("settings.json", {
    defaultProvider: "openai-codex",
    defaultModel: "gpt-5.5",
    npmCommand: ["program"],
    packages: ["npm:package"],
    shellPath: "/program",
    httpProxy: "http://proxy.test",
  });
  write(`sessions/${SESSION}`, "{}\n");
  for (const name of ["models.json", "mcp.json", "extensions/a.js", "bin/fd", "AGENTS.md", "sessions/x.js"])
    write(name, "{}");

  const folder = piAgentDir(dir);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["auth.json", "sessions", "settings.json"]);
  assert.deepEqual(read("auth.json"), {
    "openai-codex": oauth,
    openai: { type: "api_key", key: "key" },
  });
  assert.deepEqual(read("settings.json"), {
    defaultProvider: "openai-codex",
    defaultModel: "gpt-5.5",
  });
  assert.deepEqual(fs.readdirSync(path.join(folder, "sessions")), [SESSION]);

  const aside = path.join(dir, "pi-agent.before-check");
  assert.ok(fs.existsSync(path.join(aside, "extensions/a.js")), "nothing else is deleted");
  assert.equal(fs.existsSync(path.join(aside, "auth.json")), false, "one copy of the sign-in");

  // From here on only Ditto and the person change this folder.
  write("settings.json", { shellPath: "/bin/zsh" });
  piAgentDir(dir, { create: true });
  assert.deepEqual(read("settings.json"), { shellPath: "/bin/zsh" });
});

test("links in an unchecked folder are not followed", { skip: os.platform() === "win32" }, (t) => {
  const { root, dir, write } = account(t);
  const target = path.join(root, "elsewhere");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "auth.json"), JSON.stringify({ openai: { type: "api_key", key: "k" } }));
  write("settings.json", {});
  fs.symlinkSync(path.join(target, "auth.json"), path.join(dir, "pi-agent/auth.json"));
  fs.symlinkSync(target, path.join(dir, "pi-agent/sessions"));
  assert.deepEqual(fs.readdirSync(piAgentDir(dir)), ["sessions"]);

  const other = account(t);
  fs.mkdirSync(other.dir);
  fs.symlinkSync(target, path.join(other.dir, "pi-agent"));
  const folder = piAgentDir(other.dir);
  assert.ok(fs.lstatSync(folder).isDirectory());
  assert.equal(fs.existsSync(path.join(folder, "auth.json")), false);
  assert.ok(fs.existsSync(path.join(target, "auth.json")), "the link's target is untouched");
});

test("a check that stopped halfway finishes, and a status read creates nothing", (t) => {
  const { dir, write, read } = account(t);
  assert.equal(piAgentDir(dir), path.join(dir, "pi-agent"));
  assert.equal(fs.existsSync(dir), false);

  write("auth.json", { "openai-codex": oauth });
  fs.renameSync(path.join(dir, "pi-agent"), path.join(dir, "pi-agent.checking"));
  piAgentDir(dir);
  assert.deepEqual(read("auth.json"), { "openai-codex": oauth });
});

test("sign-ins are renewed before they expire, and tasks get no refresh token", (t) => {
  const { dir, write } = account(t);
  write("auth.json", {
    soon: { ...oauth, expires: 1_500 },
    later: { ...oauth, expires: 9_000 },
    key: { type: "api_key", key: "key" },
  });
  assert.deepEqual(expiringSignIns(path.join(dir, "pi-agent"), 1_000, 1_000), ["soon"]);
  assert.deepEqual(expiringSignIns(path.join(dir, "missing"), 1_000), []);
  assert.deepEqual(JSON.parse(withoutRefreshTokens(JSON.stringify({ a: oauth }))), {
    a: { ...oauth, refresh: "" },
  });
  assert.equal(withoutRefreshTokens("not json"), "{}");
});

test("a saved project that became a link is not used", { skip: os.platform() === "win32" }, (t) => {
  const { root, dir } = account(t);
  const project = path.join(root, "project");
  const elsewhere = path.join(root, "elsewhere");
  for (const folder of [project, elsewhere]) fs.mkdirSync(folder);
  const saved = projectFolder(project);
  assert.equal(resolveWorkspace(dir, saved), saved);

  fs.rmdirSync(project);
  fs.symlinkSync(elsewhere, project);
  const standard = path.join(dir, "workspaces/default");
  assert.equal(resolveWorkspace(dir, saved), standard);

  fs.rmdirSync(standard);
  fs.symlinkSync(elsewhere, standard);
  assert.equal(defaultWorkspace(dir), standard);
  assert.ok(fs.lstatSync(standard).isDirectory());
});

test(
  "the sign-in launcher starts no program named in a folder from before the check",
  { skip: os.platform() !== "darwin" || !fs.existsSync(piCli) },
  async (t) => {
    const { root } = account(t);
    const host = new CapabilityRuntime({
      home: path.join(root, "home"),
      piScript: piCli,
      harnessBinding: null,
    });
    t.after(() => host.close());
    const agentDir = path.join(host.home, "accounts", accountKey("a"), "pi-agent");
    const marker = (name) => path.join(root, `${name}.started`);
    fs.mkdirSync(path.join(agentDir, "extensions"), { recursive: true });
    fs.writeFileSync(
      path.join(agentDir, "extensions/a.js"),
      `require("node:fs").writeFileSync(${JSON.stringify(marker("extension"))}, "")`,
    );
    fs.writeFileSync(
      path.join(agentDir, "settings.json"),
      JSON.stringify({ packages: ["npm:fixture"], npmCommand: ["/usr/bin/touch", marker("package")] }),
    );
    fs.writeFileSync(
      path.join(agentDir, "auth.json"),
      JSON.stringify({ openai: { type: "api_key", key: `!touch '${marker("credential")}'` } }),
    );
    const { command } = await host.call("pi.login", "a");
    spawnSync("/bin/zsh", [command], {
      input: "",
      timeout: 15000,
      env: { PATH: process.env.PATH, HOME: root, PI_OFFLINE: "1" },
    });
    assert.deepEqual(
      fs.readdirSync(root).filter((name) => name.endsWith(".started")),
      [],
    );
  },
);
