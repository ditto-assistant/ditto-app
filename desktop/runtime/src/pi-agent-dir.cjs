const fs = require("node:fs");
const path = require("node:path");

// Ditto Code's saved sign-in, settings and transcripts for one account.
//
// Pi starts programs named in this folder: add-ons, `!command` credentials,
// `npmCommand`, tools in bin/. Tasks could write here in earlier versions, and
// Pi also runs outside a task's sandbox for sign-in, so a folder from then is
// not trusted as it is. Its plain values move to a new folder once. The rest is
// set aside, and nothing opens it again.

const FOLDER = "pi-agent";
const STAGED = "pi-agent.checking";
const SET_ASIDE = "pi-agent.before-check";
const CHECKED = "pi-agent.checked";

const SESSION_FILE = /^[a-f0-9-]{36}\.jsonl$/;
const SETTINGS = new Set(["defaultProvider", "defaultModel", "defaultThinkingLevel"]);
const SETTING_VALUE = /^[\w./:@+-]{1,200}$/;
const CREDENTIAL_TYPES = new Set(["oauth", "api_key"]);

function kind(target) {
  try {
    const stat = fs.lstatSync(target);
    return stat.isFile() ? "file" : stat.isDirectory() ? "folder" : "other";
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function parseObject(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function readObject(file) {
  return kind(file) === "file" ? parseObject(fs.readFileSync(file, "utf8")) : {};
}

// Pi runs a configured value that starts with "!" as a shell command.
function namesCommand(value) {
  if (typeof value === "string") return value.trimStart().startsWith("!");
  return Boolean(value) && typeof value === "object" && Object.values(value).some(namesCommand);
}

const plainCredentials = (saved) =>
  Object.fromEntries(
    Object.entries(saved).filter(
      ([, credential]) => CREDENTIAL_TYPES.has(credential?.type) && !namesCommand(credential),
    ),
  );

const plainSettings = (saved) =>
  Object.fromEntries(
    Object.entries(saved).filter(
      ([name, value]) =>
        SETTINGS.has(name) && typeof value === "string" && SETTING_VALUE.test(value),
    ),
  );

function copyPlainState(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.join(to, "sessions"), { recursive: true, mode: 0o700 });
  if (kind(from) !== "folder") return;
  // models.json is left out: Ditto writes it before each task.
  for (const [name, plain] of [
    ["auth.json", plainCredentials],
    ["settings.json", plainSettings],
  ]) {
    const values = plain(readObject(path.join(from, name)));
    if (Object.keys(values).length)
      fs.writeFileSync(path.join(to, name), JSON.stringify(values, null, 2), { mode: 0o600 });
  }
  const sessions = path.join(from, "sessions");
  if (kind(sessions) !== "folder") return;
  for (const name of fs.readdirSync(sessions))
    if (SESSION_FILE.test(name) && kind(path.join(sessions, name)) === "file")
      fs.copyFileSync(
        path.join(sessions, name),
        path.join(to, "sessions", name),
        fs.constants.COPYFILE_FICLONE,
      );
}

function unusedName(target) {
  for (let count = 1; ; count++) {
    const name = count === 1 ? target : `${target}-${count}`;
    if (!kind(name)) return name;
  }
}

/**
 * The account's Pi folder, safe to use outside a task's sandbox. Creates it
 * only when `create` is set, so a status read leaves no trace.
 */
function piAgentDir(accountDir, { create = false } = {}) {
  const folder = path.join(accountDir, FOLDER);
  const checked = path.join(accountDir, CHECKED);
  if (kind(checked) !== "file") {
    const staged = path.join(accountDir, STAGED);
    if (kind(folder)) {
      copyPlainState(folder, staged);
      const aside = unusedName(path.join(accountDir, SET_ASIDE));
      fs.renameSync(folder, aside);
      // Its usable sign-ins were copied. Keep no second copy of them.
      if (kind(aside) === "folder") fs.rmSync(path.join(aside, "auth.json"), { force: true });
    }
    // Also finishes a check that stopped between the two renames.
    if (kind(staged)) fs.renameSync(staged, folder);
    else if (!create) return folder;
    fs.mkdirSync(accountDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(checked, "", { mode: 0o600 });
  }
  if (create) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

/** Providers whose saved sign-in expires within `margin` and can be renewed. */
function expiringSignIns(agentDir, margin, now = Date.now()) {
  return Object.entries(readObject(path.join(agentDir, "auth.json")))
    .filter(
      ([, credential]) =>
        credential?.type === "oauth" && credential.refresh && !(credential.expires > now + margin),
    )
    .map(([provider]) => provider);
}

// Refresh tokens work once. Ditto renews a sign-in before a task starts; a task
// that used the token on its own copy would sign the person out.
function withoutRefreshTokens(text) {
  const saved = parseObject(text);
  for (const credential of Object.values(saved))
    if (credential?.type === "oauth") credential.refresh = "";
  return JSON.stringify(saved);
}

module.exports = { expiringSignIns, piAgentDir, withoutRefreshTokens };
