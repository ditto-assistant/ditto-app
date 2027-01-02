const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { spawnLocalTask } = require("./local-task.cjs");
const { withoutRefreshTokens } = require("./pi-agent-dir.cjs");
const { isInside, realPath } = require("./workspace.cjs");

const SANDBOX = "/usr/bin/sandbox-exec";

// What name lookup, TLS trust, file watching and logging need. Services that start other
// programs (LaunchServices, AppleEvents, launchd jobs) would run them outside
// this sandbox, and the pasteboard and Keychain hold the person's secrets, so
// none of those belong here.
const MACH_SERVICES = [
  "com.apple.FSEvents",
  "com.apple.TrustEvaluationAgent",
  "com.apple.SystemConfiguration.DNSConfiguration",
  "com.apple.SystemConfiguration.configd",
  "com.apple.bsd.dirhelper",
  "com.apple.dnssd.service",
  "com.apple.logd",
  "com.apple.networkd",
  "com.apple.system.logger",
  "com.apple.system.notification_center",
  "com.apple.system.opendirectoryd.libinfo",
  "com.apple.system.opendirectoryd.membership",
  "com.apple.trustd",
  "com.apple.trustd.agent",
];

const MACH_RULE = `(allow mach-lookup ${MACH_SERVICES.map((name) => `(global-name "${name}")`).join(" ")})`;

// Ditto Desktop's data, also that of another installed version.
const DITTO_HOME_PATHS = ["Ditto", "ditto-pwa"].map((name) => `Library/Application Support/${name}`);

// Credentials and private app data a coding task has no reason to open.
const PRIVATE_HOME_PATHS = [
  ".aws",
  ".azure",
  ".bash_history",
  ".bittensor/wallets",
  ".claude/.credentials.json",
  ".cli-proxy-api",
  ".codex/auth.json",
  ".config/gcloud",
  ".config/gh",
  ".config/op",
  ".docker",
  ".git-credentials",
  ".gnupg",
  ".kube",
  ".netrc",
  ".password-store",
  ".pypirc",
  ".ssh",
  ".zsh_history",
  ...[
    "1Password",
    "Arc",
    "Bitwarden",
    "BraveSoftware",
    "Chromium",
    "Firefox",
    "Google",
    "Microsoft Edge",
    "OmniSynth",
    "Signal",
    "Slack",
    "Telegram Desktop",
    "Vivaldi",
    "com.operasoftware.Opera",
    "discord",
  ].map((name) => `Library/Application Support/${name}`),
  "Library/Containers",
  "Library/Cookies",
  "Library/Group Containers",
  "Library/Keychains",
  "Library/Mail",
  "Library/Messages",
  "Library/Safari",
];

const TASK_ENV = new Set([
  "HOME",
  "LANG",
  "LOGNAME",
  "NODE_EXTRA_CA_CERTS",
  "PATH",
  "SHELL",
  "SSL_CERT_DIR",
  "SSL_CERT_FILE",
  "TERM",
  "TZ",
  "USER",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
]);

/** Desktop's environment without the secrets a launch shell may have put in it. */
function taskEnvironment(env = process.env) {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) => TASK_ENV.has(name.toUpperCase()) || name.startsWith("LC_"),
    ),
  );
}

// Seatbelt compares real paths, in the case they have on disk, as realPath gives them.

/** Where `name` lives, without following `name` itself: a task may have replaced it. */
function realLocation(target) {
  return path.join(realPath(path.dirname(target)), path.basename(target));
}

const quoted = (target) => JSON.stringify(target);
const subpath = (folder) => `(subpath ${quoted(folder)})`;
const literal = (file) => `(literal ${quoted(file)})`;

// The folders from `folder` down to, but not including, `target`.
function foldersAbove(folder, target) {
  const found = [];
  let at = target;
  while (path.dirname(at) !== at && isInside(folder, path.dirname(at))) {
    at = path.dirname(at);
    found.push(at);
  }
  return found;
}

function sandboxProfile(
  workspace,
  agentDir,
  tempDir,
  { sessionFile = null, privateDirs = [], projectsDir = null, home = os.homedir() } = {},
) {
  const project = realPath(workspace);
  const temp = realPath(tempDir);
  const session = sessionFile ? realLocation(sessionFile) : null;
  const tools = path.join(realPath(agentDir), "bin");
  const inHome = (name) => path.join(home, name);
  const dittoData = [agentDir, ...privateDirs, ...DITTO_HOME_PATHS.map(inHome)].map(realPath);
  const hidden = [...dittoData, ...PRIVATE_HOME_PATHS.map(inHome).map(realPath)];
  const holdsProject = (folder) => isInside(folder, project);
  // A person may choose a private folder of their own as the project. Of Ditto's
  // data, only the folder for its default projects can be one.
  const reopened =
    hidden.some(holdsProject) &&
    (!dittoData.some(holdsProject) ||
      Boolean(projectsDir && isInside(realPath(projectsDir), project)));
  const inProject = hidden.filter((folder) => folder !== project && isInside(project, folder));
  // Ditto resolves these names again for the next task. Moving one away and
  // leaving a link in its place would give that task the link's target.
  // The task's own folder is found and removed by its name.
  const pinned = [project, temp, ...inProject.flatMap((folder) => foldersAbove(project, folder))];
  const rules = [
    "(version 1)",
    "(deny default)",
    "(allow file-read*)",
    `(allow file-write* ${subpath(project)} ${subpath(temp)})`,
    // The last matching rule wins, as long as both name the same operation.
    `(deny file-read-data file-write* ${hidden.map(subpath).join(" ")})`,
    ...(reopened ? [`(allow file-read-data file-write* ${subpath(project)})`] : []),
    ...(reopened && inProject.length
      ? [`(deny file-read-data file-write* ${inProject.map(subpath).join(" ")})`]
      : []),
    `(allow file-read-data file-write* ${subpath(temp)})`,
    `(allow file-read-data ${subpath(tools)})`,
    ...(session
      ? [
          `(allow file-read-data file-write-data ${literal(session)})`,
          `(allow file-write-create (require-all ${literal(session)} (vnode-type REGULAR-FILE)))`,
        ]
      : []),
    `(deny file-write-unlink ${[...new Set(pinned)].map(literal).join(" ")})`,
    // An access list can shut even its owner out, so the task's folder could stay.
    "(deny file-write-acl)",
    "(allow process*)",
    // Tool shells create their own groups; the runtime may stop only peers
    // inheriting this task's sandbox, while filesystem write boundaries stay intact.
    "(allow signal (target same-sandbox))",
    "(allow sysctl-read)",
    MACH_RULE,
    "(allow network*)",
    // Local sockets reach programs outside the sandbox, such as Docker and ssh-agent.
    "(deny network-outbound (remote unix-socket))",
    `(allow network-outbound ${literal("/private/var/run/mDNSResponder")} ${literal("/private/var/run/syslog")} ${subpath(project)} ${subpath(temp)})`,
  ];
  return rules.join("\n");
}

// Pi locks and rewrites its settings while it runs. The task gets a copy, so
// nothing it writes there is ever read by Ditto or by Pi outside the sandbox.
function copyAgentState(agentDir, target) {
  fs.mkdirSync(target, { mode: 0o700 });
  for (const name of ["models.json", "settings.json", "auth.json"]) {
    let text;
    try {
      text = fs.readFileSync(path.join(agentDir, name), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (name === "auth.json") text = withoutRefreshTokens(text);
    fs.writeFileSync(path.join(target, name), text, { mode: 0o600 });
  }
  // Search tools Pi downloaded at sign-in. A task may run them, not change them.
  const tools = path.join(agentDir, "bin");
  if (fs.existsSync(tools)) fs.symlinkSync(realPath(tools), path.join(target, "bin"));
}

const TASK_DIR = "pi-task-";

/** Copies of the sign-in left by a task that ended with Ditto itself. */
function removeStaleTaskDirs(dataDir) {
  let names = [];
  try {
    names = fs.readdirSync(dataDir);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const name of names)
    if (name.startsWith(TASK_DIR) && !belongsToOtherProcess(path.join(dataDir, name)))
      removeTaskDir(path.join(dataDir, name));
}

/** When a process started, in seconds, whose it is and its program; null when it cannot be told. */
function processInfo(pid) {
  const { stdout } = spawnSync("/bin/ps", ["-o", "uid=,lstart=,comm=", "-p", String(pid)], {
    encoding: "utf8",
    // The same process must give the same answer in every time zone and language.
    env: { LC_ALL: "C", TZ: "UTC" },
    timeout: 5_000,
  });
  const [, uid, date, program] =
    /^\s*(\d+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d+)\s+(.*\S)/.exec(stdout ?? "") ?? [];
  const started = Date.parse(`${date} UTC`) / 1000;
  return Number.isFinite(started) ? { uid: Number(uid), started, program } : null;
}

let ownStart;

// "pi-task-<process>-<its start>-". Ids are given out again, a start time with
// it is not. A task can change its folder's dates, so those say nothing.
function taskDirPrefix() {
  ownStart ??= processInfo(process.pid)?.started;
  return `${TASK_DIR}${process.pid}-${ownStart ? `${ownStart}-` : ""}`;
}

// The name holds the process that made the folder.
function belongsToOtherProcess(folder) {
  const [, id, start] = /^pi-task-(\d+)-(?:(\d+)-)?/.exec(path.basename(folder)) ?? [];
  const pid = Number(id);
  if (!pid || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false; // Ended, or another user's: Ditto's own always answer.
  }
  const info = processInfo(pid);
  if (!info) return true;
  if (info.uid !== process.getuid?.()) return false;
  if (start) return info.started === Number(start);
  // Earlier versions did not record the start, so the program has to tell.
  const program = path.basename(info.program);
  return program === path.basename(process.execPath) || /^(Ditto|Electron)\b/.test(program);
}

const run = (program, ...args) => spawnSync(program, args, { stdio: "ignore", timeout: 20_000 });

const ENDED = ".ended";

/**
 * Makes a folder removable again after its task changed permissions or file
 * flags. Returns its new name.
 */
function reclaimTaskDir(folder) {
  let ended = folder;
  if (!folder.endsWith(ENDED)) {
    // The sandbox does not let a task replace the folder itself. Under another
    // name nothing of the task can write in it, so no link can appear below.
    run("/usr/bin/chflags", "-h", "nouchg,nouappnd", folder);
    run("/bin/chmod", "-h", "u+rwx", folder);
    ended = `${folder}${ENDED}`;
    fs.renameSync(folder, ended);
  }
  const fix = (test, ...command) => ["(", ...test, "-exec", ...command, "{}", ";", "-o", "-true", ")"];
  // find opens each folder after it is fixed, and -P and -h never follow a link.
  run(
    "/usr/bin/find",
    "-Px",
    ended,
    ...fix(["(", "-flags", "+uchg", "-o", "-flags", "+uappnd", ")"], "/usr/bin/chflags", "-h", "nouchg,nouappnd"),
    ...fix(["-type", "d", "!", "-perm", "-u+rwx"], "/bin/chmod", "-h", "u+rwx"),
  );
  return ended;
}

function removeTaskDir(folder) {
  const remove = (target) => fs.rmSync(target, { recursive: true, force: true });
  try {
    remove(folder);
  } catch {
    try {
      remove(reclaimTaskDir(folder));
    } catch {
      /* Temporary files are cleaned before the next task. */
    }
  }
}

function requireSandbox() {
  if (os.platform() !== "darwin" || !fs.existsSync(SANDBOX)) {
    throw new Error("The local Ditto Code filesystem sandbox is unavailable on this Mac.");
  }
}

// A renewal that hangs must not keep the task from starting.
const AUTH_TIMEOUT_MS = 20_000;

/**
 * Runs Pi's own sign-in commands for Ditto. They need no project, no tools and
 * no other program, so an altered settings file cannot make them start one.
 */
function spawnPiAuth(executable, args, { agentDir, renew = false, env }) {
  const options = {
    env,
    stdio: ["ignore", renew ? "ignore" : "pipe", "ignore"],
    timeout: AUTH_TIMEOUT_MS,
    killSignal: "SIGKILL",
  };
  if (os.platform() !== "darwin") return spawn(executable, args, options);
  requireSandbox();
  const hidden = [...DITTO_HOME_PATHS, ...PRIVATE_HOME_PATHS].map((name) =>
    realPath(path.join(os.homedir(), name)),
  );
  const profile = `(version 1)
(deny default)
(allow file-read*)
(deny file-read-data ${hidden.map(subpath).join(" ")})
(allow file-read-data ${subpath(realPath(agentDir))})
(allow process-exec ${literal(realPath(executable))})
(allow sysctl-read)
${MACH_RULE}
${renew ? `(allow file-write* ${subpath(realPath(agentDir))})\n(allow network*)` : ""}`;
  return spawn(SANDBOX, ["-p", profile, executable, ...args], options);
}

function spawnSandboxedPi(
  executable,
  script,
  args,
  {
    workspace,
    agentDir,
    dataDir,
    sessionFile = null,
    privateDirs = [],
    extraEnv = {},
    credentials = {},
  },
) {
  requireSandbox();
  fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
  const tempDir = fs.mkdtempSync(path.join(dataDir, taskDirPrefix()));
  const removeTempDir = () => removeTaskDir(tempDir);
  // Each secret goes through its own pipe, read once at startup. Tool shells
  // inherit the environment, and other processes can list it.
  const secrets = Object.entries(credentials);
  const firstSecretFd = 3;
  let child;
  try {
    const taskAgentDir = path.join(tempDir, "agent");
    copyAgentState(agentDir, taskAgentDir);
    const profile = sandboxProfile(workspace, agentDir, tempDir, {
      sessionFile,
      privateDirs,
      projectsDir: path.join(dataDir, "workspaces"),
    });
    child = spawnLocalTask(SANDBOX, ["-p", profile, executable, script, ...args], {
      cwd: workspace,
      env: {
        ...taskEnvironment(),
        ELECTRON_RUN_AS_NODE: "1",
        PI_CODING_AGENT_DIR: taskAgentDir,
        DITTO_CODING_AGENT_DIR: taskAgentDir,
        ...extraEnv,
        ...Object.fromEntries(
          secrets.map(([name], index) => [`${name}_FD`, String(firstSecretFd + index)]),
        ),
        TMPDIR: tempDir,
        TMP: tempDir,
        TEMP: tempDir,
        XDG_CACHE_HOME: tempDir,
        npm_config_cache: tempDir,
      },
      stdio: ["ignore", "pipe", "pipe", ...secrets.map(() => "pipe")],
    });
  } catch (error) {
    removeTempDir();
    throw error;
  }
  secrets.forEach(([, value], index) => {
    const pipe = child.stdio[firstSecretFd + index];
    // A task that exits before reading closes its end; its exit is reported.
    pipe?.on("error", () => {});
    pipe?.end(value);
  });
  child.once("close", removeTempDir);
  return child;
}

module.exports = { removeStaleTaskDirs, sandboxProfile, spawnPiAuth, spawnSandboxedPi };
