const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  BUILTIN_DENIED_APPS,
  ComputerLocalPolicy,
  sanitizeArgs,
} = require("../src/computer-local-policy.cjs");

test("ComputerLocalPolicy persists local STOP across reload and blocks all actions", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-policy-"));
  try {
    const policy1 = new ComputerLocalPolicy({ userDataDir: dir });
    assert.equal(policy1.status().localStopped, false);
    assert.equal(
      policy1.evaluate("computer_click", { appName: "Notes" }).allowed,
      true,
    );

    policy1.stop("hotkey");
    assert.equal(policy1.status().localStopped, true);
    const blocked = policy1.evaluate("computer_click", { appName: "Notes" });
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.code, "local_stopped");

    // Reload from disk — STOP persists across restarts and cannot be cleared by server.
    const policy2 = new ComputerLocalPolicy({ userDataDir: dir });
    assert.equal(policy2.status().localStopped, true);
    assert.equal(policy2.status().localStoppedReason, "hotkey");
    assert.equal(
      policy2.evaluate("computer_get_desktop_state", {}).allowed,
      false,
    );

    // Explicit local resume re-enables normal actions.
    policy2.resume();
    assert.equal(policy2.status().localStopped, false);
    assert.equal(
      policy2.evaluate("computer_click", { appName: "Notes" }).allowed,
      true,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ComputerLocalPolicy enforces built-in and user denied apps and redacts secrets in log", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-policy-"));
  try {
    const policy = new ComputerLocalPolicy({ userDataDir: dir });
    assert.ok(BUILTIN_DENIED_APPS.length >= 5);

    // Built-in hard-deny (1Password / Keychain Access / System Settings) cannot be bypassed.
    const res1 = policy.evaluate("computer_type_text", {
      appBundleId: "com.1password.1password",
      text: "secret",
    });
    assert.equal(res1.allowed, false);
    assert.equal(res1.code, "denied_locally");

    const res2 = policy.evaluate("computer_click", {
      appName: "System Settings",
    });
    assert.equal(res2.allowed, false);
    assert.equal(res2.code, "denied_locally");

    // User-added denied app is persisted and enforced.
    policy.addDeniedApp("Signal");
    assert.equal(
      policy.evaluate("computer_click", { appName: "signal" }).allowed,
      false,
    );

    // Sanitized local JSONL log never stores secure-field text or passwords.
    policy.appendLog({
      toolName: "computer_type_text",
      decision: "refused_locally",
      outcome: "blocked",
      args: {
        text: "my-bank-password",
        password: "secret-password",
        apiKey: "sk_live_abc",
        isSecureField: true,
        label: "Login",
      },
    });
    const entries = policy.readLog(10);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].args.text, "[REDACTED]");
    assert.equal(entries[0].args.password, "[REDACTED]");
    assert.equal(entries[0].args.apiKey, "[REDACTED]");
    assert.equal(entries[0].args.label, "Login");

    const clean = sanitizeArgs({ text: "hello", token: "tok_123" }, false);
    assert.equal(clean.text, "hello");
    assert.equal(clean.token, "[REDACTED]");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ComputerLocalPolicy fails closed on unreadable or malformed policy files and unverified targets", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-policy-corrupt-"));
  try {
    // 1. Fresh install (ENOENT) starts unlocked.
    const fresh = new ComputerLocalPolicy({ userDataDir: dir });
    assert.equal(fresh.status().localStopped, false);

    // 2. Truncated / malformed JSON after STOP fails closed rather than clearing STOP.
    fs.writeFileSync(path.join(dir, "computer-local-policy.json"), "{truncated", "utf8");
    const corrupt = new ComputerLocalPolicy({ userDataDir: dir });
    assert.equal(corrupt.status().localStopped, true);
    assert.equal(corrupt.status().localStoppedReason, "policy_file_unreadable");
    const blocked = corrupt.evaluate("computer_click", { appName: "Notes" });
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.code, "local_stopped");

    // 3. Invalid JSON shape (array) also fails closed.
    fs.writeFileSync(path.join(dir, "computer-local-policy.json"), "[]", "utf8");
    const badShape = new ComputerLocalPolicy({ userDataDir: dir });
    assert.equal(badShape.status().localStopped, true);

    // 4. Non-file (directory) at policy path also fails closed.
    fs.rmSync(path.join(dir, "computer-local-policy.json"));
    fs.mkdirSync(path.join(dir, "computer-local-policy.json"));
    const nonFile = new ComputerLocalPolicy({ userDataDir: dir });
    assert.equal(nonFile.status().localStopped, true);

    // 5. requireVerifiedTarget refuses caller-supplied appName when trusted target is unverified.
    fs.rmSync(path.join(dir, "computer-local-policy.json"), { recursive: true, force: true });
    const policy = new ComputerLocalPolicy({ userDataDir: dir });
    const unverified = policy.evaluate(
      "computer_click",
      { pid: 999, appName: "Notes" },
      { verified: false },
      { requireVerifiedTarget: true },
    );
    assert.equal(unverified.allowed, false);
    assert.equal(unverified.code, "denied_locally");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("terminals, sign-in prompts, System Settings links and the helper itself stay off limits", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-policy-surfaces-"));
  try {
    const policy = new ComputerLocalPolicy({ userDataDir: dir });
    const allowed = (args, target) => policy.evaluate("computer_click", args, target).allowed;
    for (const target of [
      { appBundleId: "com.apple.Terminal", appName: "Terminal" },
      { appBundleId: "com.googlecode.iterm2" },
      { appBundleId: "dev.warp.Warp-Stable", appName: "Warp" },
      { appBundleId: "com.apple.SecurityAgent" },
      { appName: "loginwindow" },
      { appBundleId: "com.apple.LocalAuthentication.UIAgent" },
      { appBundleId: "com.apple.systempreferences", appName: "Systemeinstellungen" },
      { appBundleId: "ai.heyditto.computer-use" },
    ])
      assert.equal(allowed({}, target), false, JSON.stringify(target));
    for (const args of [
      { name: "Terminal" },
      { name: "/System/Applications/Utilities/Terminal.app" },
      { urls: ["x-apple.systempreferences:com.apple.preference.security"] },
      { urls: ["file:///System/Applications/System%20Settings.app"] },
    ])
      assert.equal(allowed(args), false, JSON.stringify(args));
    for (const args of [
      { name: "Notes" },
      { name: "Terminalfour" },
      { urls: ["https://example.com/terminal"] },
    ])
      assert.equal(allowed(args), true, JSON.stringify(args));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
