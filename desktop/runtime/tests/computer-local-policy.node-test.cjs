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
