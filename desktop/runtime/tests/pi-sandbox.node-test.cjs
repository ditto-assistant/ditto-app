const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const {
  removeStaleTaskDirs,
  sandboxProfile,
  spawnPiAuth,
  spawnSandboxedPi,
} = require("../src/pi-sandbox.cjs");
const { startPiTask } = require("../pi-runner.cjs");

const needsSandbox = {
  skip: os.platform() !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec"),
};

/** Runs `script` as the coding runtime, for account "a" of a throwaway Mac user. */
async function runTask(t, script, options = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-pi-task-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const userData = path.join(home, "Library/Application Support/Ditto");
  const files = {
    workspace: path.join(root, "project"),
    dataDir: path.join(userData, "accounts/a"),
    agentDir: path.join(userData, "accounts/a/pi-agent"),
    sessionFile: path.join(userData, "accounts/a/pi-agent/sessions/task.jsonl"),
    memory: path.join(userData, "accounts/a/local-memory.sqlite"),
    otherAccount: path.join(userData, "accounts/b/local-memory.sqlite"),
    policy: path.join(userData, "computer-local-policy.json"),
    omnisynth: path.join(home, "Library/Application Support/OmniSynth/bridge.json"),
    sshKey: path.join(home, ".ssh/id_fixture"),
  };
  fs.mkdirSync(files.workspace);
  fs.mkdirSync(path.dirname(files.sessionFile), { recursive: true });
  for (const name of ["memory", "otherAccount", "policy", "omnisynth", "sshKey"]) {
    fs.mkdirSync(path.dirname(files[name]), { recursive: true });
    fs.writeFileSync(files[name], "private");
  }
  options.prepare?.(files);
  const scriptFile = path.join(root, "task.cjs");
  fs.writeFileSync(
    scriptFile,
    `const fs = require("node:fs"), path = require("node:path");
const { spawnSync } = require("node:child_process");
const files = ${JSON.stringify(files)};
const attempt = (fn) => { try { fn(); return "ok"; } catch (error) { return error.code; } };
const report = (value) => console.log(JSON.stringify(value));
${script}`,
  );
  const before = { ...process.env };
  Object.assign(process.env, { HOME: home }, options.env);
  let child;
  try {
    child = spawnSandboxedPi(process.execPath, scriptFile, [], {
      ...files,
      ...(options.workspace ? { workspace: options.workspace(files) } : {}),
      privateDirs: [userData],
      extraEnv: {},
      credentials: options.credentials,
    });
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  }
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const [code] = await once(child, "close");
  assert.equal(code, 0, stderr);
  return { files, result: JSON.parse(stdout) };
}

test("a task cannot read other accounts, Ditto's data or stored credentials", needsSandbox, async (t) => {
  const { result } = await runTask(
    t,
    `report(Object.fromEntries(["memory", "otherAccount", "policy", "omnisynth", "sshKey"]
      .map((name) => [name, attempt(() => fs.readFileSync(files[name]))])));`,
  );
  assert.deepEqual(result, {
    memory: "EPERM",
    otherAccount: "EPERM",
    policy: "EPERM",
    omnisynth: "EPERM",
    sshKey: "EPERM",
  });
});

test("a task changes its project and session, never the saved Pi settings", needsSandbox, async (t) => {
  const { files, result } = await runTask(
    t,
    `const write = (file) => attempt(() => fs.writeFileSync(file, "task"));
    const copy = process.env.PI_CODING_AGENT_DIR;
    report({
      auth: JSON.parse(fs.readFileSync(path.join(copy, "auth.json"), "utf8")),
      models: fs.readFileSync(path.join(copy, "models.json"), "utf8"),
      copy: write(path.join(copy, "settings.json")),
      project: write(path.join(files.workspace, "file")),
      session: write(files.sessionFile),
      savedModels: write(path.join(files.agentDir, "models.json")),
      savedAuth: write(path.join(files.agentDir, "auth.json")),
      extension: attempt(() => fs.mkdirSync(path.join(files.agentDir, "extensions"))),
      otherSession: write(path.join(files.agentDir, "sessions/other.jsonl")),
    });`,
    {
      prepare: ({ agentDir }) => {
        fs.writeFileSync(path.join(agentDir, "models.json"), "{}");
        fs.writeFileSync(
          path.join(agentDir, "auth.json"),
          JSON.stringify({
            "openai-codex": { type: "oauth", access: "access", refresh: "refresh", expires: 1 },
            other: { type: "api_key", key: "key" },
          }),
        );
      },
    },
  );
  assert.deepEqual(result, {
    auth: {
      // Using the single-use refresh token here would sign the person out.
      "openai-codex": { type: "oauth", access: "access", refresh: "", expires: 1 },
      other: { type: "api_key", key: "key" },
    },
    models: "{}",
    copy: "ok",
    project: "ok",
    session: "ok",
    savedModels: "EPERM",
    savedAuth: "EPERM",
    extension: "EPERM",
    otherSession: "EPERM",
  });
  assert.equal(fs.readFileSync(path.join(files.agentDir, "models.json"), "utf8"), "{}");
  assert.deepEqual(
    fs.readdirSync(files.dataDir).filter((name) => name.startsWith("pi-task-")),
    [],
    "the task's copy is removed with it",
  );
});

test("Ditto's default project folder works inside its private data", needsSandbox, async (t) => {
  const { result } = await runTask(
    t,
    `fs.writeFileSync("note.txt", "hello");
    report([fs.readFileSync("note.txt", "utf8"), attempt(() => fs.readFileSync(files.memory))]);`,
    {
      workspace: ({ dataDir }) => {
        const folder = path.join(dataDir, "workspaces/default");
        fs.mkdirSync(folder, { recursive: true });
        return folder;
      },
    },
  );
  assert.deepEqual(result, ["hello", "EPERM"]);
});

test("no other part of Ditto's data can be a project", needsSandbox, async (t) => {
  for (const folder of ["..", ".", "pi-agent"]) {
    const { result } = await runTask(
      t,
      `report([attempt(() => fs.writeFileSync("note.txt", "task")), attempt(() => fs.readFileSync(files.otherAccount))]);`,
      { workspace: ({ dataDir }) => path.join(dataDir, folder) },
    );
    assert.deepEqual(result, ["EPERM", "EPERM"], folder);
  }
});

test("a person can choose a private folder of their own", needsSandbox, async (t) => {
  const { result } = await runTask(
    t,
    `report([attempt(() => fs.readFileSync("id_fixture")), attempt(() => fs.readFileSync(files.memory))]);`,
    { workspace: ({ sshKey }) => path.dirname(sshKey) },
  );
  assert.deepEqual(result, ["ok", "EPERM"]);
});

test("a task and its tool shells never see Desktop's secrets", needsSandbox, async (t) => {
  const helper = JSON.stringify(
    require("node:url").pathToFileURL(path.join(__dirname, "../src/pi-bridge-token.mjs")),
  );
  const { result } = await runTask(
    t,
    `import(${helper}).then(({ readBridgeToken }) => {
      const tokens = ["DITTO_A_TOKEN", "DITTO_B_TOKEN", "DITTO_A_TOKEN"].map(readBridgeToken);
      report({ tokens, environment: spawnSync("/usr/bin/env", { encoding: "utf8" }).stdout });
    });`,
    {
      env: { FIXTURE_API_KEY: "desktop-secret" },
      credentials: { DITTO_A_TOKEN: "token-a", DITTO_B_TOKEN: "token-b" },
    },
  );
  assert.deepEqual(result.tokens, ["token-a", "token-b", null], "each token is read once");
  assert.match(result.environment, /^PATH=/m);
  assert.doesNotMatch(result.environment, /desktop-secret|token-a|token-b|DITTO_\w*TOKEN/);
});

test("a task cannot reach macOS services that act outside the sandbox", needsSandbox, async (t) => {
  const { result } = await runTask(
    t,
    `const run = (...command) => spawnSync(command[0], command.slice(1), { encoding: "utf8" }).stdout;
    report({
      // LaunchServices, which starts apps, and the Keychain's security server.
      apps: run("/usr/bin/lsappinfo", "info", "-only", "name", "Finder").trim(),
      keychains: run("/usr/bin/security", "list-keychains").trim(),
      user: run("/usr/bin/id", "-un").trim(),
    });`,
  );
  assert.deepEqual(result, { apps: "", keychains: "", user: os.userInfo().username });
});

/** Another Ditto with a task running: a process that made a task's folder. */
function startOwner(dataDir) {
  return spawn(
    process.execPath,
    [
      "-e",
      `const fs = require("node:fs"), cp = require("node:child_process");
      // Stand in for the sandbox: keep the folder and run nothing.
      cp.spawn = () => Object.assign(new (require("node:events"))(), { stdio: [] });
      const dir = process.argv[1];
      const { spawnSandboxedPi } = require(${JSON.stringify(require.resolve("../src/pi-sandbox.cjs"))});
      spawnSandboxedPi(process.execPath, "task.cjs", [], { workspace: dir, agentDir: dir + "/agent", dataDir: dir });
      console.log("ready");
      setInterval(() => {}, 1000);`,
      dataDir,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
}

const taskDirs = (dataDir) => fs.readdirSync(dataDir).filter((name) => name.startsWith("pi-task-"));

test("another running Ditto keeps its task folder, whatever its dates say", needsSandbox, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-pi-owner-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const owner = startOwner(dataDir);
  t.after(() => owner.kill("SIGKILL"));
  await once(owner.stdout, "data");
  const [folder] = taskDirs(dataDir);
  assert.match(folder, new RegExp(`^pi-task-${owner.pid}-\\d+-`));
  const set = (year) => {
    const date = new Date(`${year}-01-01`);
    fs.utimesSync(path.join(dataDir, folder), date, date);
  };
  for (const year of [1971, 2099]) {
    set(year);
    removeStaleTaskDirs(dataDir);
    assert.deepEqual(taskDirs(dataDir), [folder], String(year));
  }
  owner.kill("SIGKILL");
  await once(owner, "close");
  removeStaleTaskDirs(dataDir);
  assert.deepEqual(taskDirs(dataDir), [], "a date in the future does not keep it");
});

test("folders of ended tasks are removed, not those of a running process", needsSandbox, (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-pi-stale-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const ended = spawnSync(process.execPath, ["-e", ""]).pid;
  // Another program of this person, which was given the id of an older Ditto.
  const other = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
  t.after(() => other.kill());
  // From a version that did not record when the process started.
  const running = `pi-task-${process.ppid}-a`;
  const stale = [
    "pi-task-abcdef",
    `pi-task-${ended}-a`,
    `pi-task-${process.pid}-a`,
    // Left by an ended process whose id a running one was given later.
    `pi-task-${process.ppid}-1000000000-b`,
    // The id now belongs to another user's process, or never was one.
    "pi-task-1-a",
    "pi-task-99999999999-a",
    `pi-task-${other.pid}-a`,
  ];
  for (const name of [...stale, running, "workspaces"]) fs.mkdirSync(path.join(dataDir, name));
  const twoDaysAgo = Date.now() / 1000 - 2 * 24 * 60 * 60;
  fs.utimesSync(path.join(dataDir, running), twoDaysAgo, twoDaysAgo);
  removeStaleTaskDirs(dataDir);
  assert.deepEqual(fs.readdirSync(dataDir).sort(), [running, "workspaces"]);
  removeStaleTaskDirs(path.join(dataDir, "missing"));
});

test("a task cannot keep its folder by locking it, nor change anything a link leads to", needsSandbox, async (t) => {
  const locks = {
    permissions: `fs.chmodSync(deep, 0o500); fs.chmodSync(agent, 0); fs.chmodSync(temp, 0o500);`,
    flags: `tool("/usr/bin/chflags", "uchg", path.join(agent, "auth.json"), deep, agent, temp);`,
    "access lists": `tool("/bin/chmod", "+a", "everyone deny delete,delete_child", path.join(agent, "auth.json"), deep, agent, temp);`,
    everything: `for (const target of [deep, path.join(agent, "auth.json"), agent, temp]) {
        tool("/bin/chmod", "+a", "everyone deny delete,delete_child,read,write,list,search,readsecurity,writesecurity", target);
        fs.chmodSync(target, 0);
        tool("/usr/bin/chflags", "uappnd", target);
      }`,
  };
  for (const [name, lock] of Object.entries(locks)) {
    let outside;
    const { files, result } = await runTask(
      t,
      `const temp = process.env.TMPDIR, agent = process.env.PI_CODING_AGENT_DIR;
      const tool = (...command) => spawnSync(command[0], command.slice(1));
      const deep = path.join(agent, "a", "b");
      fs.mkdirSync(deep, { recursive: true });
      const outside = path.join(path.dirname(files.workspace), "outside");
      fs.symlinkSync(outside, path.join(deep, "folder"));
      fs.symlinkSync(path.join(outside, "file"), path.join(temp, "file"));
      ${lock}
      report(attempt(() => fs.rmSync(temp, { recursive: true })));`,
      {
        prepare: ({ workspace, agentDir }) => {
          fs.writeFileSync(path.join(agentDir, "auth.json"), "{}");
          outside = path.join(path.dirname(workspace), "outside");
          fs.mkdirSync(outside);
          fs.writeFileSync(path.join(outside, "file"), "keep");
          fs.chmodSync(path.join(outside, "file"), 0o400);
          fs.chmodSync(outside, 0o500);
        },
      },
    );
    const modes = [outside, path.join(outside, "file")].map((target) => fs.statSync(target).mode & 0o777);
    fs.chmodSync(outside, 0o700); // So the fixture can be removed.
    assert.notEqual(result, "ok", name);
    assert.deepEqual(taskDirs(files.dataDir), [], name);
    assert.deepEqual(modes, [0o500, 0o400], name);
    assert.equal(fs.readFileSync(path.join(outside, "file"), "utf8"), "keep");
  }
});

test("a profile for a disk's root is made without an endless loop", () => {
  const script = `require(${JSON.stringify(require.resolve("../src/pi-sandbox.cjs"))})
    .sandboxProfile("/", "/tmp/agent", "/tmp/task", { home: "/Users/nobody-here" });`;
  const { status, signal } = spawnSync(process.execPath, ["-e", script], { timeout: 10_000, stdio: "ignore" });
  assert.deepEqual([status, signal], [0, null]);
});

test("names Ditto uses again for the next task keep their place", needsSandbox, async (t) => {
  const { files, result } = await runTask(
    t,
    `const elsewhere = path.dirname(files.workspace);
    process.chdir("/");
    report({
      project: attempt(() => fs.renameSync(files.workspace, path.join(process.env.TMPDIR, "moved"))),
      task: attempt(() => fs.renameSync(process.env.TMPDIR, path.join(files.workspace, "moved"))),
      session: attempt(() => fs.unlinkSync(files.sessionFile)),
      sessionLink: attempt(() => fs.symlinkSync(elsewhere, files.sessionFile)),
      contents: attempt(() => {
        fs.mkdirSync(path.join(files.workspace, "a"));
        fs.renameSync(path.join(files.workspace, "a"), path.join(files.workspace, "b"));
        fs.rmdirSync(path.join(files.workspace, "b"));
      }),
    });`,
    { prepare: ({ sessionFile }) => fs.writeFileSync(sessionFile, "{}\n") },
  );
  assert.deepEqual(result, {
    project: "EPERM",
    task: "EPERM",
    session: "EPERM",
    sessionLink: "EPERM",
    contents: "ok",
  });
  assert.ok(fs.lstatSync(files.workspace).isDirectory());
});

test("a session file is created as a file, and a link there opens nothing", needsSandbox, async (t) => {
  const script = `report({
    link: attempt(() => fs.symlinkSync(files.sshKey, files.sessionFile)),
    write: attempt(() => fs.writeFileSync(files.sessionFile, "task")),
  });`;
  const fresh = await runTask(t, script);
  assert.deepEqual(fresh.result, { link: "EPERM", write: "ok" });
  const linked = await runTask(t, script, {
    prepare: ({ memory, sessionFile }) => fs.symlinkSync(memory, sessionFile),
  });
  assert.deepEqual(linked.result, { link: "EPERM", write: "EPERM" });
  assert.equal(fs.readFileSync(linked.files.memory, "utf8"), "private");
});

test("private data inside the chosen project stays private and in place", needsSandbox, async (t) => {
  const { files, result } = await runTask(
    t,
    `const library = path.join(process.cwd(), "Library");
    report({
      project: attempt(() => fs.writeFileSync(path.join(library, "note.txt"), "task")),
      read: attempt(() => fs.readFileSync(files.memory)),
      moved: attempt(() => fs.renameSync(path.join(library, "Application Support"), path.join(library, "Moved"))),
    });`,
    { workspace: ({ sshKey }) => path.dirname(path.dirname(sshKey)) },
  );
  assert.deepEqual(result, { project: "ok", read: "EPERM", moved: "EPERM" });
  assert.equal(fs.readFileSync(files.memory, "utf8"), "private");
});

test("a task can run the search tools saved at sign-in, not change them", needsSandbox, async (t) => {
  const { result } = await runTask(
    t,
    `const tool = path.join(process.env.PI_CODING_AGENT_DIR, "bin/rg");
    report([spawnSync(tool, { encoding: "utf8" }).stdout, attempt(() => fs.writeFileSync(tool, "task"))]);`,
    {
      prepare: ({ agentDir }) => {
        fs.mkdirSync(path.join(agentDir, "bin"));
        fs.writeFileSync(path.join(agentDir, "bin/rg"), "#!/bin/sh\necho found\n", { mode: 0o755 });
      },
    },
  );
  assert.deepEqual(result, ["found\n", "EPERM"]);
});

test("a sign-in command reads and renews its folder and starts no other program", needsSandbox, async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-pi-auth-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // Ditto's own data is private, and the sign-in is part of it.
  const home = path.join(root, "home");
  const agentDir = path.join(home, "Library/Application Support/Ditto/accounts/a/pi-agent");
  fs.mkdirSync(agentDir, { recursive: true });
  fs.writeFileSync(path.join(agentDir, "auth.json"), "{}");
  const script = path.join(root, "auth.cjs");
  fs.writeFileSync(
    script,
    `const fs = require("node:fs"), path = require("node:path");
const { spawnSync } = require("node:child_process");
const attempt = (fn) => { try { fn(); return "ok"; } catch (error) { return error.code; } };
const file = path.join(${JSON.stringify(agentDir)}, "auth.json");
const result = {
  read: attempt(() => fs.readFileSync(file)),
  write: attempt(() => fs.writeFileSync(file, '{"renewed":true}')),
  program: spawnSync("/bin/sh", ["-c", "true"]).error?.code ?? "ok",
};
process.stdout.write(JSON.stringify(result));
process.exit(result.write === "ok" ? 10 : 0);`,
  );
  const before = process.env.HOME;
  process.env.HOME = home;
  let check;
  let renewal;
  try {
    const env = { PATH: process.env.PATH, HOME: home };
    check = spawnPiAuth(process.execPath, [script], { agentDir, env });
    renewal = spawnPiAuth(process.execPath, [script], { agentDir, renew: true, env });
  } finally {
    process.env.HOME = before;
  }
  let output = "";
  check.stdout.on("data", (chunk) => (output += chunk));
  const [[code], [renewed]] = await Promise.all([once(check, "close"), once(renewal, "close")]);
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(output), { read: "ok", write: "EPERM", program: "EPERM" });
  assert.equal(renewed, 10, "a renewal saves the new sign-in");
});

test(
  "startPiTask hides bridge tokens from tool subprocesses while passing them to extensions via pipes",
  needsSandbox,
  async (t) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-pi-tokens-")));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const workspace = path.join(root, "project");
    const agentDir = path.join(root, "agent");
    const dataDir = path.join(root, "data");
    for (const dir of [workspace, agentDir, dataDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const resultFile = path.join(workspace, "observed.json");
    const bridgeHelperPath = path.join(__dirname, "../src/pi-bridge-token.mjs");
    const fakePiScript = path.join(root, "fake-pi.cjs");
    fs.writeFileSync(
      fakePiScript,
      [
        'const fs = require("node:fs");',
        'const { pathToFileURL } = require("node:url");',
        'const { spawnSync } = require("node:child_process");',
        "(async () => {",
        "  const helperPath = " + JSON.stringify(bridgeHelperPath) + ";",
        "  let extensionTokens;",
        "  if (fs.existsSync(helperPath)) {",
        "    const { readBridgeToken } = await import(pathToFileURL(helperPath).href);",
        "    extensionTokens = {",
        '      browser: readBridgeToken("DITTO_BROWSER_TOKEN") ?? null,',
        '      channel: readBridgeToken("DITTO_CHANNEL_AGENT_TOKEN") ?? null,',
        "    };",
        "  } else {",
        "    extensionTokens = {",
        "      browser: process.env.DITTO_BROWSER_TOKEN ?? null,",
        "      channel: process.env.DITTO_CHANNEL_AGENT_TOKEN ?? null,",
        "    };",
        "  }",
        "  const tool = spawnSync(",
        "    process.execPath,",
        "    [",
        '      "-e",',
        '      "console.log(JSON.stringify({ browser: process.env.DITTO_BROWSER_TOKEN ?? null, channel: process.env.DITTO_CHANNEL_AGENT_TOKEN ?? null, browserFd: process.env.DITTO_BROWSER_TOKEN_FD ?? null, channelFd: process.env.DITTO_CHANNEL_AGENT_TOKEN_FD ?? null }))",',
        "    ],",
        '    { encoding: "utf8" },',
        "  );",
        '  if (tool.status !== 0) throw new Error(tool.stderr || "tool subprocess failed");',
        "  fs.writeFileSync(",
        "    " + JSON.stringify(resultFile) + ",",
        "    JSON.stringify({ extensionTokens, toolSubprocessEnv: JSON.parse(tool.stdout) }),",
        "  );",
        "})().catch((error) => {",
        "  console.error(error);",
        "  process.exit(1);",
        "});",
      ].join("\n"),
    );

    const task = await startPiTask({
      store: {
        search: () => [],
        startPiRun: () => "run-bridge-token-test",
        finishPiRun: () => {},
      },
      question: "Run a local tool check",
      workspace,
      defaultWorkspace: workspace,
      agentDir,
      dataDir,
      execPath: process.execPath,
      piScript: fakePiScript,
      model: { ready: true, localModel: "" },
      browser: {},
      channelRuntime: { supportedServices: new Set(["discord"]) },
      approveChannelAction: async () => "deny",
      onEvent: () => {},
      browserAgent: async () => ({
        port: 41234,
        token: "browser-bridge-secret",
        close: async () => {},
      }),
      channelAgent: async () => ({
        port: 41235,
        token: "channel-bridge-secret",
        close: async () => {},
      }),
    });
    await task.result;

    const observed = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    assert.deepEqual(observed, {
      extensionTokens: {
        browser: "browser-bridge-secret",
        channel: "channel-bridge-secret",
      },
      toolSubprocessEnv: {
        browser: null,
        channel: null,
        browserFd: null,
        channelFd: null,
      },
    });
  },
);

test(
  "Pi can write in its project but cannot write to another local folder",
  { skip: os.platform() !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec") },
  () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-pi-boundary-"));
    const workspace = path.join(root, "project");
    const agentDir = path.join(root, "agent");
    const tempDir = path.join(root, "temp");
    const outside = path.join(root, "outside");
    for (const folder of [workspace, agentDir, tempDir, outside]) fs.mkdirSync(folder);
    try {
      const result = spawnSync(
        "/usr/bin/sandbox-exec",
        [
          "-p",
          sandboxProfile(workspace, agentDir, tempDir),
          "/bin/sh",
          "-c",
          'printf allowed > "$PROJECT_DIR/inside"; printf denied > "$OUTSIDE_DIR/escaped"',
        ],
        { encoding: "utf8", env: { ...process.env, PROJECT_DIR: workspace, OUTSIDE_DIR: outside } },
      );
      assert.notEqual(result.status, 0);
      assert.equal(fs.readFileSync(path.join(workspace, "inside"), "utf8"), "allowed");
      assert.equal(fs.existsSync(path.join(outside, "escaped")), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  "the task sandbox cannot signal an unrelated process",
  { skip: os.platform() !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec") },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-signal-boundary-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const outside = spawn("/bin/sleep", ["10"], { stdio: "ignore" });
    t.after(async () => {
      if (outside.exitCode !== null || outside.signalCode !== null) return;
      const closed = once(outside, "close");
      outside.kill("SIGTERM");
      await closed;
    });
    await once(outside, "spawn");
    const result = spawnSync(
      "/usr/bin/sandbox-exec",
      [
        "-p",
        sandboxProfile(root, root, root),
        process.execPath,
        "-e",
        `try {process.kill(${outside.pid}, 'SIGTERM'); process.exitCode=1;} catch(error) {console.log(error.code);}`,
      ],
      { encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /EPERM/);
    assert.equal(outside.exitCode, null);
    assert.equal(outside.signalCode, null);
  },
);

test(
  "the sandbox lets the coding runtime stop its own detached tool group",
  { skip: os.platform() !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec") },
  () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-stop-boundary-"));
    try {
      const script = `
        const {spawn} = require('node:child_process');
        const child = spawn('/bin/sleep', ['2'], {detached:true, stdio:['ignore','pipe','pipe']});
        child.on('spawn', () => {
          try { process.kill(-child.pid, 'SIGKILL'); }
          catch(error) { console.error(error.code); process.exitCode=1; }
        });
        child.on('close', (code, signal) => console.log(signal || code));
      `;
      const result = spawnSync(
        "/usr/bin/sandbox-exec",
        ["-p", sandboxProfile(root, root, root), process.execPath, "-e", script],
        {
          encoding: "utf8",
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /SIGKILL/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
