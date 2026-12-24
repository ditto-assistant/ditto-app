"use strict";

const { URL } = require("node:url");
const { normalizeTargetSpec } = require("./browser-codemode-client.cjs");

function normalizeAuthOrigin(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  try {
    const u = new URL(raw.trim());
    if (u.protocol === "https:") {
      return `${u.protocol}//${u.host.toLowerCase()}`;
    }
    if (
      u.protocol === "http:" &&
      (u.hostname.toLowerCase() === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]")
    ) {
      return `${u.protocol}//${u.host.toLowerCase()}`;
    }
    return "";
  } catch {
    return "";
  }
}

function isOriginAllowedForCredential(expectedOrigin, credential) {
  if (!expectedOrigin || !credential || typeof credential !== "object") return false;
  const allowed = [];
  if (typeof credential.origin === "string" && credential.origin.trim()) {
    allowed.push(credential.origin);
  }
  if (Array.isArray(credential.allowedOrigins)) {
    for (const item of credential.allowedOrigins) {
      if (typeof item === "string" && item.trim()) allowed.push(item);
    }
  }
  if (allowed.length === 0) return false;
  return allowed.some((entry) => normalizeAuthOrigin(entry) === expectedOrigin);
}

/**
 * Secure native credential handoff (`browserAuth`).
 *
 * Security invariants:
 * - Models reference credentials ONLY by opaque `credentialId` and target
 *   fields by ref/locator; raw secrets never enter model prompts, tool outputs,
 *   error messages, or logs.
 * - Requires explicit Mac-local user confirmation (`confirmFill`) before
 *   reading the local credential vault.
 * - Enforces strict HTTPS (or localhost) origin binding on both the credential
 *   record and the live browser tab.
 * - Re-checks the live tab's origin immediately before EVERY field injection
 *   (TOCTOU protection against mid-confirmation redirects).
 * - Injects via `Input.insertText` after focusing the element; never interpolates
 *   secrets into JavaScript `Runtime.evaluate` strings.
 */
class BrowserAuthHandoff {
  constructor({
    getLiveOrigin,
    focusField,
    insertText,
    clickSubmit = null,
    confirmFill,
    resolveCredential,
    logEvent = () => {},
  } = {}) {
    if (typeof getLiveOrigin !== "function") {
      throw new Error("BrowserAuthHandoff requires getLiveOrigin(targetId).");
    }
    if (typeof focusField !== "function") {
      throw new Error("BrowserAuthHandoff requires focusField(targetSpec, targetId).");
    }
    if (typeof insertText !== "function") {
      throw new Error("BrowserAuthHandoff requires insertText(text, targetId).");
    }
    if (typeof confirmFill !== "function") {
      throw new Error("BrowserAuthHandoff requires a Mac-local confirmFill callback.");
    }
    if (typeof resolveCredential !== "function") {
      throw new Error("BrowserAuthHandoff requires a local resolveCredential callback.");
    }
    this.getLiveOrigin = getLiveOrigin;
    this.focusField = focusField;
    this.insertText = insertText;
    this.clickSubmit = typeof clickSubmit === "function" ? clickSubmit : null;
    this.confirmFill = confirmFill;
    this.resolveCredential = resolveCredential;
    this.logEvent = typeof logEvent === "function" ? logEvent : () => {};
  }

  async _assertLiveOrigin(expectedOrigin, targetId) {
    const rawLive = await this.getLiveOrigin(targetId);
    const liveOrigin = normalizeAuthOrigin(rawLive);
    if (!liveOrigin || liveOrigin !== expectedOrigin) {
      const err = new Error(
        `Credential handoff aborted: live page origin (${liveOrigin || "unknown"}) does not match expected origin (${expectedOrigin}).`,
      );
      err.code = "auth_origin_mismatch";
      throw err;
    }
    return liveOrigin;
  }

  async fillCredential({
    targetId = "",
    expectedOrigin = "",
    credentialId = "",
    usernameTarget = null,
    passwordTarget = null,
    totpTarget = null,
    submitTarget = null,
    submit = false,
  } = {}) {
    const cleanOrigin = normalizeAuthOrigin(expectedOrigin);
    if (!cleanOrigin) {
      const err = new Error("Credential handoff requires a valid https:// (or localhost) expectedOrigin.");
      err.code = "invalid_auth_origin";
      throw err;
    }
    const cleanCredId = typeof credentialId === "string" ? credentialId.trim() : "";
    if (!cleanCredId) {
      const err = new Error("Credential handoff requires an opaque credentialId.");
      err.code = "invalid_credential_id";
      throw err;
    }

    const requestedFields = [];
    const normalizedTargets = {};
    if (usernameTarget) {
      normalizedTargets.username = normalizeTargetSpec(usernameTarget);
      requestedFields.push("username");
    }
    if (passwordTarget) {
      normalizedTargets.password = normalizeTargetSpec(passwordTarget);
      requestedFields.push("password");
    }
    if (totpTarget) {
      normalizedTargets.totp = normalizeTargetSpec(totpTarget);
      requestedFields.push("totp");
    }
    if (requestedFields.length === 0) {
      const err = new Error("Credential handoff requires at least one target field (username, password, or totp).");
      err.code = "no_auth_targets";
      throw err;
    }
    const normalizedSubmit = submit && submitTarget ? normalizeTargetSpec(submitTarget) : null;

    // Step 1: Verify live tab origin BEFORE prompting the user.
    await this._assertLiveOrigin(cleanOrigin, targetId);

    // Step 2: Explicit Mac-local user confirmation (fails closed).
    const approved = await this.confirmFill({
      origin: cleanOrigin,
      credentialId: cleanCredId,
      fields: [...requestedFields],
      submit: Boolean(normalizedSubmit),
      targetId: String(targetId || ""),
    });
    if (approved !== true) {
      this.logEvent("auth_handoff_denied", {
        origin: cleanOrigin,
        credentialId: cleanCredId,
        fields: requestedFields,
      });
      const err = new Error("Credential handoff declined by user.");
      err.code = "auth_handoff_declined";
      throw err;
    }

    // Step 3: Resolve credential locally and verify origin binding.
    let cred = await this.resolveCredential({
      origin: cleanOrigin,
      credentialId: cleanCredId,
    });
    if (!cred || typeof cred !== "object") {
      const err = new Error("Requested credential was not found in local vault.");
      err.code = "credential_not_found";
      throw err;
    }
    if (!isOriginAllowedForCredential(cleanOrigin, cred)) {
      cred = null;
      const err = new Error("Credential is not bound to the active origin.");
      err.code = "credential_origin_mismatch";
      throw err;
    }

    const filledFields = [];
    let submitted = false;
    try {
      const pairs = [
        ["username", normalizedTargets.username, cred.username],
        ["password", normalizedTargets.password, cred.password],
        ["totp", normalizedTargets.totp, cred.totp],
      ];
      for (const [fieldName, targetSpec, secretValue] of pairs) {
        if (!targetSpec) continue;
        if (typeof secretValue !== "string" || secretValue.length === 0) {
          continue;
        }
        // Step 4: TOCTOU re-check immediately before EVERY field injection.
        await this._assertLiveOrigin(cleanOrigin, targetId);
        await this.focusField(targetSpec, targetId);
        await this._assertLiveOrigin(cleanOrigin, targetId);
        await this.insertText(secretValue, targetId);
        filledFields.push(fieldName);
      }

      if (normalizedSubmit && this.clickSubmit && filledFields.length > 0) {
        await this._assertLiveOrigin(cleanOrigin, targetId);
        await this.clickSubmit(normalizedSubmit, targetId);
        submitted = true;
      }
    } finally {
      // Drop local reference promptly.
      cred = null;
    }

    this.logEvent("auth_handoff_completed", {
      origin: cleanOrigin,
      credentialId: cleanCredId,
      filledFields: [...filledFields],
      submitted,
    });

    // Strictly redacted result: NEVER return secret values or lengths.
    return {
      ok: true,
      origin: cleanOrigin,
      credentialId: cleanCredId,
      filledFields,
      submitted,
    };
  }
}

module.exports = {
  BrowserAuthHandoff,
  isOriginAllowedForCredential,
  normalizeAuthOrigin,
};
