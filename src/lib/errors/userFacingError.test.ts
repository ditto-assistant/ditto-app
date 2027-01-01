import { describe, expect, it, vi } from "vitest"
import {
  AuthRequiredError,
  DittoBackendError,
  DittoHTTPError,
  ResponseValidationError,
} from "@/types/errors"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { buildErrorFeedbackPrompt } from "./errorFeedback"
import { errorActionLabel } from "./notifyError"
import {
  formatErrorDetails,
  handleRefusalMessage,
  isConnectionError,
  isRequestCancelledError,
  toUserFacingError,
  workflowInvalidReason,
} from "./userFacingError"
import { CancelledError } from "@tanstack/solid-query"

const RAW =
  'pq: relation "billing_ledger" does not exist; POST "https://openrouter.ai/api/v1/chat/completions": 503 {"org":"org_9f2x"}'

function response(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): [Response, string] {
  return [
    { status, headers: new Headers(headers) } as unknown as Response,
    typeof body === "string" ? body : JSON.stringify(body),
  ]
}

describe("toUserFacingError", () => {
  // DITTO-2321: the vault and Discord bot token refusals each get fixed copy.
  // A wrong passphrase is a 403, and must not read as "ask for access".
  it.each([
    ["secret_name_taken", 409, "already uses that name", "fix_input", false],
    [
      "bad_passphrase",
      403,
      "That isn't your vault passphrase",
      "fix_input",
      false,
    ],
    [
      "bad_recovery_code",
      403,
      "That recovery code doesn't open this vault",
      "fix_input",
      false,
    ],
    [
      "recovery_kit_changed",
      409,
      "Another window or device issued a newer recovery kit",
      "retry",
      false,
    ],
    ["vault_locked", 429, "Too many wrong passphrases", "wait", false],
    [
      "discord_token_rejected",
      422,
      "Discord rejected this bot token — check it and try again.",
      "fix_input",
      false,
    ],
    ["discord_token_not_bot", 422, "not a bot", "fix_input", false],
    [
      "discord_bot_mismatch",
      409,
      "Add the new bot under its own name",
      "fix_input",
      false,
    ],
    [
      "secret_provider_conflict",
      409,
      "already uses that name",
      "fix_input",
      false,
    ],
    ["discord_rate_limited", 429, "Wait a minute", "wait", false],
    ["discord_unavailable", 502, "Nothing was saved", "retry", true],
  ] as const)(
    "gives the %s secrets refusal its own copy",
    (code, status, copy, action, reportable) => {
      const ue = toUserFacingError(
        new DittoBackendError({ status, message: RAW, code, action })
      )
      expect(ue.message).toContain(copy)
      expect(ue.action).toBe(action)
      expect(ue.reportable).toBe(reportable)
      expect(`${ue.title} ${ue.message}`).not.toContain("org_9f2x")
    }
  )

  it("explains a teammate's queued message without offering feedback (DITTO-944)", () => {
    const ue = toUserFacingError({
      code: "turn_not_owned",
      status: 409,
      message: "you can't change a message someone else sent",
    })
    expect(ue.title).toBe("That message isn't yours to change")
    expect(ue.message).toContain("A teammate sent it")
    expect(ue.reportable).toBe(false)
  })

  it("explains org funding policy without showing financial database details", () => {
    const refusal = toUserFacingError({
      code: "organization_funding_reconciliation_required",
      status: 409,
      ref: "org-funding-ref",
      message: RAW,
    })
    expect(refusal.message).toContain("Your credits have not changed")
    expect(refusal.message).not.toContain("billing_ledger")
    expect(refusal.action).toBe("update_settings")
    expect(refusal.referenceId).toBe("org-funding-ref")
    expect(refusal.reportable).toBe(false)
    const pro = toUserFacingError({
      code: "organization_funding_required",
      status: 402,
      message: RAW,
    })
    expect(pro.action).toBe("upgrade")
    expect(pro.title).toContain("Pro")
    expect(pro.message).not.toMatch(/out of credits|billing_ledger/)
    const capacity = toUserFacingError({
      code: "organization_funding_limit_reached",
      status: 409,
      message: RAW,
    })
    expect(capacity.action).toBe("update_settings")
    expect(capacity.title).toContain("Pro org slot")
    expect(capacity.message).not.toContain("billing_ledger")
    const refill = toUserFacingError({
      code: "organization_uses_owner_funding",
      status: 409,
      message: RAW,
    })
    expect(refill.action).toBe("update_settings")
    expect(refill.message).toContain("owner's billing settings")
    expect(refill.message).not.toContain("billing_ledger")
  })

  it("explains a stopped Live connection without guessing whether funds are reserved or exhausted", () => {
    const ue = toUserFacingError({
      code: "live_connection_failed",
      message: RAW,
    })
    expect(ue.message).toContain("Automatic retries have stopped")
    expect(ue.message).not.toMatch(/out of credits|exhausted|billing_ledger/)
    expect(ue.action).toBe("retry")
    expect(ue.technical).toContain("billing_ledger")
    expect(
      toUserFacingError({ code: "live_connection_failed", status: 402 }).action
    ).toBe("add_credits")
  })
  // FB-75: a Live setup too large to start says what to shorten, keeps the
  // ref and offers a retry instead of the generic "disconnected" copy.
  it("explains a Live setup that is too large to start", () => {
    const ue = toUserFacingError({
      type: "error",
      code: "live_setup_too_large",
      action: "retry",
      status: 422,
      ref: "d4ref0000000000000000",
      message: RAW,
    })
    expect(ue.title).toBe("Live Mode couldn't start")
    expect(ue.message).toContain("custom instructions")
    expect(ue.message).not.toContain("Automatic retries have stopped")
    expect(ue.action).toBe("retry")
    expect(ue.retryable).toBe(true)
    expect(ue.referenceId).toBe("d4ref0000000000000000")
  })
  // DITTO-1912: the Live Mode websocket frame names which wallet state
  // refused the call; the copy must not send a held wallet to billing.
  it("explains a refused model as a plan limit, not missing credits (DITTO-5270)", () => {
    const [res, body] = response(402, {
      status: 402,
      message: "model requires plan upgrade",
      code: "model_upgrade_required",
      action: "upgrade",
      ref: "model-ref",
    })
    const ue = toUserFacingError(parseDittoErrorResponse(res, body))
    expect(ue.title).toBe("Your plan doesn't include this model")
    expect(ue.message).not.toMatch(/credits/i)
    expect(ue.action).toBe("upgrade")
  })
  it("explains a Space limit as a plan limit, not missing credits", () => {
    // The backend's errs.Public wire shape.
    const [res, body] = response(402, {
      status: 402,
      message: "You've reached your plan's space limit. (Free: Main uses it.)",
      code: "space_limit_reached",
      action: "upgrade",
      ref: "space-limit-ref",
      params: { limit: 2, used: 2, resource: "space" },
    })
    const ue = toUserFacingError(parseDittoErrorResponse(res, body))
    expect(ue.title).toBe("You've reached your Space limit")
    expect(ue.message).toContain("archive a Space")
    expect(ue.message).not.toMatch(/credits/i)
    expect(ue.action).toBe("upgrade")
    expect(ue.reportable).toBe(false)
    expect(ue.referenceId).toBe("space-limit-ref")
    expect(errorActionLabel("upgrade", (m) => m)).toBe("See plans")
    expect(errorActionLabel("add_credits", (m) => m)).toBe("Add credits")
  })

  it("explains an archived Space as read-only, not as lost access", () => {
    const [res, body] = response(409, {
      status: 409,
      message: RAW,
      code: "space_archived",
      ref: "archived-ref",
    })
    const ue = toUserFacingError(
      parseDittoErrorResponse(res, body),
      undefined,
      {
        operation: "Couldn't send the message",
      }
    )
    expect(ue.title).toBe("Couldn't send the message")
    expect(ue.message).toContain("read-only")
    // Not everyone who hits it can restore it.
    expect(ue.message).toContain("owner or an organization admin")
    expect(ue.message).not.toContain("billing_ledger")
    expect(ue.action).toBe("update_settings")
    expect(ue.reportable).toBe(false)
    const plain = toUserFacingError({ code: "space_archived", status: 409 })
    expect(plain.title).toBe("This Space is archived")
  })

  // DITTO-2772: a model with no provider meeting Ditto's privacy requirements
  // points at the model picker, never at OpenRouter's settings page.
  it("sends a privacy-unavailable model to Settings without provider text", () => {
    const [res, body] = response(422, {
      status: 422,
      message: RAW,
      code: "model_privacy_unavailable",
      action: "update_settings",
      ref: "privacy-ref",
    })
    const ue = toUserFacingError(parseDittoErrorResponse(res, body))
    expect(ue.title).toBe("This model isn't available privately right now")
    expect(ue.message).toContain("Choose a different model")
    expect(ue.message).not.toContain("openrouter")
    expect(ue.action).toBe("update_settings")
    expect(ue.retryable).toBe(false)
    expect(ue.reportable).toBe(false)
  })

  // DITTO-4667: a 403 here is about the model, not about somebody else's access.
  it("sends a model that isn't offered in the region to Settings", () => {
    const [res, body] = response(403, {
      status: 403,
      message: RAW,
      code: "model_region_unavailable",
      action: "update_settings",
      ref: "region-ref",
    })
    const ue = toUserFacingError(parseDittoErrorResponse(res, body))
    expect(ue.title).toBe("This model isn't available in your region")
    expect(ue.message).toBe("Choose a different model in Settings.")
    expect(ue.action).toBe("update_settings")
    expect(ue.retryable).toBe(false)
    expect(ue.reportable).toBe(false)
  })

  it("says that the backup model can't read an attachment, and what to do", () => {
    const [res, body] = response(503, {
      status: 503,
      message: RAW,
      code: "fallback_attachment_unsupported",
      action: "retry",
      ref: "attachment-ref",
    })
    const ue = toUserFacingError(parseDittoErrorResponse(res, body))
    expect(ue.title).toBe("The AI model isn't available right now")
    expect(ue.message).toContain("can't read what you attached")
    expect(ue.message).toContain("choose another model")
    expect(ue.action).toBe("retry")
    expect(ue.retryable).toBe(true)
    expect(ue.reportable).toBe(false)
  })

  it("says who can raise a reached spending limit, and for which organization", () => {
    const ue = toUserFacingError({
      type: "error",
      code: "resource_spend_limit_reached",
      status: 402,
      action: "update_settings",
      retryable: true,
      ref: "ref-cap",
      message: RAW,
      params: { companyId: "org-1" },
    })
    expect(ue.spendLimitCompanyId).toBe("org-1")
    expect(ue.title).toBe("Monthly spending limit reached")
    expect(ue.message).toContain("Only the owner who funds the organization")
    expect(ue.message).not.toMatch(/admin can|Usage settings/)
    expect(ue.message).not.toMatch(/out of credits|add credits/i)
    expect(ue.action).toBe("update_settings")
    expect(ue.reportable).toBe(false)
    expect(ue.referenceId).toBe("ref-cap")
  })

  it("tells a held wallet to wait and an empty one to add credits", () => {
    const reserved = toUserFacingError({
      type: "error",
      code: "wallet_funds_reserved",
      status: 409,
      action: "wait",
      retryable: true,
      retryAfterMs: 30000,
      ref: "ref-held",
      message: RAW,
    })
    expect(reserved.action).toBe("wait")
    expect(reserved.message).toContain("Try again in a moment")
    expect(reserved.message).not.toMatch(/out of credits|add credits/i)
    expect(reserved.reportable).toBe(false)
    expect(reserved.referenceId).toBe("ref-held")
    expect(
      toUserFacingError({
        code: "wallet_funds_reserved",
        action: "add_credits",
      }).action
    ).toBe("wait")
    // "Try again in a moment" must not ride on a non-retryable error.
    expect(
      toUserFacingError({
        code: "wallet_funds_reserved",
        action: "wait",
        retryable: false,
      }).retryable
    ).toBe(true)

    const exhausted = toUserFacingError({
      type: "error",
      code: "wallet_funds_exhausted",
      status: 402,
      action: "add_credits",
      ref: "ref-empty",
      message: RAW,
    })
    expect(exhausted.action).toBe("add_credits")
    expect(exhausted.title).toBe("You're out of credits")
    expect(exhausted.message).not.toContain("billing_ledger")

    // Resource funds exhaustion over WebSocket (no HTTP status) classifies the same way.
    const resourceExhausted = toUserFacingError({
      code: "resource_funds_exhausted",
      ref: "ref-budget",
    })
    expect(resourceExhausted.action).toBe("add_credits")
    expect(resourceExhausted.title).toBe("You're out of credits")
    expect(resourceExhausted.reportable).toBe(false)
  })

  it("offers retry when the provider URL lookup is temporarily unavailable", () => {
    const ue = toUserFacingError(
      new DittoBackendError({
        status: 503,
        code: "provider_base_url_lookup_unavailable",
        message: RAW,
      })
    )
    expect(ue.action).toBe("retry")
    expect(ue.message).toContain("Try saving again")
    expect(ue.message).not.toContain("billing_ledger")
    expect(ue.retryable).toBe(true)
    expect(ue.reportable).toBe(false)
  })

  it("explains provider URL rejection without exposing backend detail", () => {
    const ue = toUserFacingError(
      new DittoBackendError({
        status: 400,
        code: "provider_base_url_invalid",
        message: RAW,
      })
    )
    expect(ue.action).toBe("fix_input")
    expect(ue.message).toContain("public HTTP or HTTPS")
    expect(ue.message).not.toContain("billing_ledger")
    expect(ue.reportable).toBe(false)
    expect(ue.retryable).toBe(false)
  })
  it("never puts backend or provider text in the title or message", () => {
    const errors = [
      new Error(RAW),
      new DittoHTTPError(500, `HTTP 500: ${RAW}`, { bodyText: RAW }),
      new DittoBackendError({ status: 502, message: RAW }),
      new ResponseValidationError(`Invalid response: ${RAW}`),
    ]
    for (const error of errors) {
      const ue = toUserFacingError(error)
      for (const leak of ["billing_ledger", "openrouter", "org_9f2x"]) {
        expect(ue.title).not.toContain(leak)
        expect(ue.message).not.toContain(leak)
      }
    }
  })

  it("keeps a server response's text out of the technical detail", () => {
    const errors = [
      new DittoHTTPError(500, `HTTP 500: ${RAW}`, {
        bodyText: RAW,
        payload: { code: "secret_save_failed", message: RAW },
      }),
      new DittoBackendError(
        { status: 500, message: RAW, code: "secret_save_failed" },
        { bodyText: RAW }
      ),
    ]
    for (const error of errors) {
      const { technical, code, status } = toUserFacingError(error)
      expect(technical).toBe(`${error.name} · 500 · secret_save_failed`)
      expect({ code, status }).toEqual({
        code: "secret_save_failed",
        status: 500,
      })
    }
    // An error raised in the app is not a response, so its detail stays.
    expect(toUserFacingError(new Error(RAW)).technical).toContain(
      "billing_ledger"
    )
  })

  it("blames the connection only when nobody answered", () => {
    const noNetwork = Object.assign(new Error("raw"), {
      code: "auth/network-request-failed",
    })
    expect(toUserFacingError(noNetwork).title).toBe("You're offline")
    expect(isConnectionError(noNetwork)).toBe(true)
    const connection = vi
      .spyOn(navigator, "onLine", "get")
      .mockReturnValue(false)
    try {
      expect(isConnectionError(new Error("anything"))).toBe(true)
      const answered = new DittoHTTPError(429, "slow down")
      expect(isConnectionError(answered)).toBe(false)
      expect(toUserFacingError(answered).title).toBe(
        "Too many requests right now"
      )
    } finally {
      connection.mockRestore()
    }
  })

  it("puts what the user can do first", () => {
    expect(toUserFacingError(new AuthRequiredError()).action).toBe("sign_in")
    for (const code of [
      "auth/user-token-expired",
      "auth/user-not-found",
      "auth/invalid-user-token",
      "auth/invalid-refresh-token",
    ]) {
      const ended = toUserFacingError(Object.assign(new Error("raw"), { code }))
      expect(ended.action, code).toBe("sign_in")
      expect(ended.message, code).toBe("Sign in again to continue.")
    }
    expect(toUserFacingError(new DittoHTTPError(403, "no")).action).not.toBe(
      "sign_in"
    )
    expect(
      toUserFacingError(
        new DittoBackendError({ status: 402, message: "payment required" })
      ).action
    ).toBe("add_credits")
    expect(
      toUserFacingError(
        new DittoBackendError({
          status: 422,
          message: "x",
          code: "provider_key_undecryptable",
        })
      ).action
    ).toBe("update_settings")
  })

  it("sends a missing Ditto handle to Settings instead of asking for access", () => {
    const ue = toUserFacingError(
      new DittoBackendError({
        status: 403,
        message: "Claim a Ditto handle in Settings to create links.",
        code: "handle_required",
        action: "update_settings",
      })
    )
    expect(ue.action).toBe("update_settings")
    expect(ue.title).toBe("Claim a Ditto handle first")
    expect(ue.reportable).toBe(false)
  })

  it("offers feedback only when the user cannot fix it", () => {
    expect(toUserFacingError(new Error("boom")).reportable).toBe(true)
    expect(toUserFacingError(new AuthRequiredError()).reportable).toBe(false)
  })

  it("prefers the backend's action over the inferred one", () => {
    const ue = toUserFacingError(
      new DittoBackendError({
        status: 422,
        message: "Reconnect Slack",
        code: "connector_action_required",
        action: "reconnect",
      })
    )
    expect(ue.action).toBe("reconnect")
    expect(ue.reportable).toBe(false)
  })

  it("maps chat failure codes without reading the stored error text", () => {
    const ue = toUserFacingError({
      code: "provider_unavailable",
      ref: "d3k1q8a0p8m2hs2k3l0g",
      error: RAW,
    })
    expect(ue.message).not.toContain("openrouter")
    expect(ue.retryable).toBe(true)
    expect(ue.referenceId).toBe("d3k1q8a0p8m2hs2k3l0g")
  })

  it("uses the operation as the title", () => {
    const ue = toUserFacingError(new Error("x"), undefined, {
      operation: "Couldn't rename the chat",
    })
    expect(ue.title).toBe("Couldn't rename the chat")
  })
})

// Every Apply on a parked workflow action used to toast "HTTP 500: failed to
// run recipe" (prod, 2026-09-27) and say nothing about the action.
describe("workflow approval errors", () => {
  it("says the action is still waiting when it could not run", () => {
    const ue = toUserFacingError(
      parseDittoErrorResponse(
        ...response(503, {
          message: "The approved action couldn't be run right now.",
          code: "workflow_action_not_run",
          action: "retry",
          ref: "dasi86vrfp5quv5q7rt0",
          status: 503,
        })
      ),
      undefined,
      { operation: "Couldn't apply this action" }
    )
    expect(ue.title).toBe("Couldn't apply this action")
    expect(ue.message).toContain("still waiting for your approval")
    expect(ue.action).toBe("retry")
    expect(ue.referenceId).toBe("dasi86vrfp5quv5q7rt0")
  })

  it("tells the user a run that ended cannot take the action", () => {
    const ue = toUserFacingError(
      parseDittoErrorResponse(
        ...response(409, {
          message: "This workflow run has already ended.",
          code: "workflow_run_ended",
          status: 409,
        })
      )
    )
    expect(ue.title).toBe("This workflow run already ended")
    expect(ue.message).toContain("Reject it to clear it")
    expect(ue.reportable).toBe(false)
  })

  it("tells the user an expired one-time schedule needs a new time", () => {
    const ue = toUserFacingError(
      parseDittoErrorResponse(
        ...response(409, {
          message:
            "This one-time run's time has already passed. Set a new time to schedule it again.",
          code: "schedule_expired",
          action: "fix_input",
          status: 409,
        })
      )
    )
    expect(ue.title).toBe("This one-time run's time has passed")
    expect(ue.message).toContain("Set a new time")
    expect(ue.action).toBe("fix_input")
    expect(ue.reportable).toBe(false)
  })
})

// Create/update answer 400 workflow_invalid with a sentence written for the
// person; the editor shows it next to Create. Nothing else is ever shown raw.
describe("workflow validation errors", () => {
  const invalid = (body: Record<string, unknown>) =>
    parseDittoErrorResponse(
      ...response(400, { code: "workflow_invalid", status: 400, ...body })
    )
  const reason = "Step 2 reads web pages without asking. Allow it on that step."

  it("gives the editor the backend's readable reason", () => {
    expect(workflowInvalidReason(invalid({ message: reason }))).toBe(reason)
  })

  it("never offers raw text for any other code", () => {
    for (const code of ["invalid_request", "internal_error", undefined]) {
      const err = parseDittoErrorResponse(
        ...response(400, { message: RAW, code, status: 400 })
      )
      expect(workflowInvalidReason(err)).toBeUndefined()
    }
    expect(workflowInvalidReason(new Error(RAW))).toBeUndefined()
  })

  it("offers nothing when the message is empty or a dump", () => {
    expect(workflowInvalidReason(invalid({ message: "  " }))).toBeUndefined()
    expect(
      workflowInvalidReason(invalid({ message: `${RAW}\n  at stack` }))
    ).toBeUndefined()
  })

  it("elsewhere, says the workflow needs a change without the backend text", () => {
    const ue = toUserFacingError(invalid({ message: reason }))
    expect(ue.title).toBe("This workflow needs a change")
    expect(ue.message).not.toContain("Step 2")
    expect(ue.action).toBe("fix_input")
    expect(ue.reportable).toBe(false)
  })
})

describe("error references", () => {
  it("reads the ref from the body", () => {
    const err = parseDittoErrorResponse(
      ...response(500, {
        message: "unknown error",
        code: "internal_error",
        ref: "d3k1q8a0p8m2hs2k3l0g",
        status: 500,
      })
    )
    expect(toUserFacingError(err).referenceId).toBe("d3k1q8a0p8m2hs2k3l0g")
  })

  it("falls back to the Request-Id header", () => {
    const err = parseDittoErrorResponse(
      ...response(503, "<html>bad gateway</html>", {
        "Request-Id": "hdr0ref0000000000000",
        "Content-Type": "text/html",
      })
    )
    const ue = toUserFacingError(err)
    expect(ue.referenceId).toBe("hdr0ref0000000000000")
    expect(ue.action).toBe("retry")
  })

  it("copies the reference, not the raw error", () => {
    const ue = toUserFacingError(
      new DittoBackendError({
        status: 500,
        message: RAW,
        code: "internal_error",
        ref: "d3k1q8a0p8m2hs2k3l0g",
      })
    )
    const details = formatErrorDetails(ue, { where: "Settings" })
    expect(details.split("\n")[0]).toBe("Reference: d3k1q8a0p8m2hs2k3l0g")
    expect(details).not.toContain("billing_ledger")

    const prompt = buildErrorFeedbackPrompt(ue, "Settings")
    expect(prompt).toContain("file_feedback_for_team")
    expect(prompt).toContain("Reference: d3k1q8a0p8m2hs2k3l0g")
    expect(prompt).not.toContain("billing_ledger")
  })
})

describe("handle refusals (DITTO-1774)", () => {
  const refusal = (status: number, code: string, message: string) =>
    new DittoBackendError({ status, code, action: "fix_input", message })

  it.each([
    [400, "username_reserved", "That handle is reserved. Try another one."],
    [409, "username_taken", "That handle is already taken. Try another one."],
    [400, "username_invalid", "Use 3-20 letters, numbers, or underscores."],
    [
      409,
      "username_cooldown",
      "You can change your handle once every 30 days.",
    ],
  ])("maps %i %s to the app's own copy", (status, code, copy) => {
    const error = refusal(status, code, `${RAW} username is reserved`)
    const ue = toUserFacingError(error)
    expect(ue.message).toBe(copy)
    expect(ue.reportable).toBe(false)
    expect(`${ue.title} ${ue.message}`).not.toContain("HTTP")
    expect(`${ue.title} ${ue.message}`).not.toContain("billing_ledger")
    expect(handleRefusalMessage(error)).toBe(copy)
  })

  it.each([
    [
      422,
      "public_handle_invalid",
      "Use 3-30 lowercase letters, numbers, or hyphens.",
    ],
    [
      422,
      "public_handle_reserved",
      "That handle is reserved. Try another one.",
    ],
    [
      409,
      "public_handle_taken",
      "That handle is already taken. Try another one.",
    ],
    [
      403,
      "public_handle_denied",
      "Only a Space owner or company manager can change its public handle.",
    ],
  ])(
    "maps a Space's %i %s to the app's own copy (DITTO-2028)",
    (status, code, copy) => {
      const error = refusal(status, code, "invalid public handle")
      const ue = toUserFacingError(error)
      expect(ue.message).toBe(copy)
      expect(ue.reportable).toBe(false)
      expect(`${ue.title} ${ue.message}`).not.toContain("invalid public handle")
      expect(handleRefusalMessage(error)).toBe(copy)
    }
  )

  it("a taken handle is not read as an edit conflict", () => {
    const ue = toUserFacingError(refusal(409, "username_taken", "taken"))
    expect(ue.title).toBe("Choose a different handle")
    expect(ue.action).toBe("fix_input")
  })

  it("leaves faults and uncoded refusals to notifyError", () => {
    expect(
      handleRefusalMessage(
        new DittoBackendError({
          status: 400,
          code: "bad_request",
          message: "username is reserved",
        })
      )
    ).toBeUndefined()
    expect(
      handleRefusalMessage(new DittoBackendError({ status: 500, message: RAW }))
    ).toBeUndefined()
    expect(handleRefusalMessage(new Error("Failed to fetch"))).toBeUndefined()
  })
})

// DITTO-1965: a Telegram connect refusal used to toast "Couldn't connect
// telegram: HTTP 422: ...". Each one now says what to do, picked from the code.
describe("chat app connect refusals", () => {
  const refusal = (
    status: number,
    body: Record<string, unknown>,
    ref = "req-ditto-1965"
  ) =>
    parseDittoErrorResponse(
      ...response(status, { status, ref, ...body }, { "request-id": ref })
    )

  it("asks for the country code when Telegram rejects the number", () => {
    const ue = toUserFacingError(
      refusal(422, {
        code: "telegram_phone_invalid",
        action: "fix_input",
        message: "PHONE_NUMBER_INVALID private-provider-sentinel",
      }),
      undefined,
      { operation: "Couldn't connect Telegram" }
    )
    expect(ue.title).toBe("Couldn't connect Telegram")
    expect(ue.message).toContain("including the country code")
    expect(ue.action).toBe("fix_input")
    expect(ue.reportable).toBe(false)
    expect(ue.referenceId).toBe("req-ditto-1965")
    expect(`${ue.title} ${ue.message}`).not.toMatch(
      /HTTP 422|PHONE_NUMBER_INVALID|sentinel/
    )
  })

  it("doesn't ask for a retry when the app's sign-in isn't set up", () => {
    const ue = toUserFacingError(
      refusal(503, {
        code: "connector_oauth_not_configured",
        message: "Signing in to this app is not set up yet.",
      })
    )
    expect(ue.message).toBe("This app can't be connected right now.")
    expect(ue.retryable).toBe(false)
    expect(ue.reportable).toBe(true)
    expect(ue.referenceId).toBe("req-ditto-1965")
  })

  it("says how many minutes Telegram wants the person to wait", () => {
    const ue = toUserFacingError(
      refusal(429, {
        code: "telegram_rate_limited",
        action: "wait",
        retryAfterMs: 12 * 60_000 - 500,
        message: "x",
      })
    )
    expect(ue.title).toBe("Telegram is limiting login attempts")
    expect(ue.message).toBe("Try again in 12 minutes.")
    expect(ue.action).toBe("wait")
    expect(ue.message).not.toMatch(/HTTP 429|a few seconds/)
  })

  it("falls back to a plain wait when Telegram gave no duration", () => {
    const ue = toUserFacingError(
      refusal(429, { code: "telegram_rate_limited", message: "x" })
    )
    expect(ue.message).toBe("Wait a while, then try again.")
  })

  it.each([
    ["telegram_phone_banned", /Telegram support/],
    ["telegram_code_invalid", /Check the code Telegram sent/],
    ["telegram_code_expired", /get a new code/],
    ["telegram_password_invalid", /two-step verification password/],
    ["telegram_no_account", /Create an account in the Telegram app/],
    ["connect_session_expired", /Start connecting again/],
  ])("explains %s", (code, copy) => {
    const ue = toUserFacingError(refusal(422, { code, message: "raw" }))
    expect(ue.message).toMatch(copy)
    expect(ue.reportable).toBe(false)
    expect(ue.message).not.toMatch(/HTTP 422|raw/)
  })

  it("shows the backend's own copy for a sanctioned connector action", () => {
    const copy =
      "Telegram wants this account to add a login email before it sends a code. Add one in Telegram's settings (Privacy and Security), then start over."
    const ue = toUserFacingError(
      refusal(422, {
        code: "connector_action_required",
        action: "fix_input",
        message: copy,
      })
    )
    expect(ue.message).toBe(copy)
    expect(ue.title).not.toMatch(/HTTP/)
  })

  it("keeps an unclassified connector failure reportable with its reference", () => {
    const ue = toUserFacingError(
      refusal(422, {
        code: "connector_failed",
        message:
          "The connection couldn't complete that request. Try again, or send feedback if it keeps happening.",
      })
    )
    expect(ue.reportable).toBe(true)
    expect(ue.referenceId).toBe("req-ditto-1965")
    expect(ue.message).not.toMatch(/HTTP 422/)
  })
})

// DITTO-1228: the 409s a connected chat or a conversation move hits on
// purpose say what is happening and to wait, carry the ref, and are not
// offered as a bug report. An unexpected 409 keeps the generic copy.
describe("expected conflicts", () => {
  const conflict = (code: string | undefined, message: string) =>
    parseDittoErrorResponse(
      ...response(
        409,
        {
          message,
          ...(code ? { code, action: "wait" } : {}),
          status: 409,
          ref: `ref-${code ?? "none"}`,
        },
        { "Request-Id": `ref-${code ?? "none"}` }
      )
    )

  it.each([
    [
      "account_deletion_waits",
      "The account with this address will be deleted",
      "take the deletion back in Settings",
    ],
    [
      "account_being_deleted",
      "The account with this address is being deleted",
      "once that is done",
    ],
    [
      "privacy_request_not_waiting",
      "The deletion can't be taken back any more",
      "already started",
    ],
  ])("explains %s, and offers no retry", (code, title, message) => {
    const ue = toUserFacingError(
      new DittoHTTPError(409, "HTTP 409", { payload: { code } }),
      (text) => text
    )
    expect(ue.title).toBe(title)
    expect(ue.message).toContain(message)
    expect(ue.retryable).toBe(false)
  })

  it.each([
    [
      "connection_sync_running",
      "This connection is already syncing",
      "once the sync finishes",
    ],
    [
      "connection_busy",
      "This connection is reconnecting or disconnecting",
      "Wait for it to finish",
    ],
    ["send_in_progress", "Still sending your message", "Wait a moment"],
    [
      "send_receipt_pending",
      "Your message may already be sent",
      "confirmation hasn't arrived",
    ],
    ["move_busy", "Ditto is still replying", "once the reply has finished"],
  ])("%s explains the wait", (code, title, text) => {
    const ue = toUserFacingError(conflict(code, "chatconnect: " + RAW))
    expect(ue.title).toBe(title)
    expect(ue.message).toContain(text)
    expect(ue.message).not.toContain("chatconnect")
    expect(ue.action).toBe("wait")
    expect(ue.retryable).toBe(true)
    expect(ue.reportable).toBe(false)
    expect(ue.referenceId).toBe(`ref-${code}`)
  })

  it("keeps the generic copy for a 409 without a known code", () => {
    const ue = toUserFacingError(conflict(undefined, RAW))
    expect(ue.title).toBe("That changed while you were working")
    expect(ue.message).toBe("Refresh and try again.")
    expect(ue.referenceId).toBe("ref-none")
  })
})

describe("a blocked account", () => {
  it("names the contact and offers no retry", () => {
    const err = parseDittoErrorResponse(
      ...response(403, {
        code: "account_blocked",
        message: "This account is blocked.",
      })
    )
    const ue = toUserFacingError(err)
    expect(ue.title).toBe("This account is blocked")
    expect(ue.message).toContain("support@heyditto.ai")
    expect(ue.retryable).toBe(false)
    expect(ue.reportable).toBe(false)
  })

  it("still says so under a caller's own title, also for Firebase's answer", () => {
    const ue = toUserFacingError(
      Object.assign(new Error("disabled"), { code: "auth/user-disabled" }),
      undefined,
      { operation: "Couldn't sign in with ChatGPT" }
    )
    expect(ue.title).toBe("Couldn't sign in with ChatGPT")
    expect(ue.message).toBe(
      "This account is blocked. If you think this is a mistake, write to support@heyditto.ai."
    )
    expect(ue.retryable).toBe(false)
  })
})

describe("region blocks (backend#1702)", () => {
  const blocked = {
    type: "https://heyditto.ai/problems/region-blocked",
    title: "Region Blocked",
    detail:
      "Ditto is not available in your region due to regulatory restrictions.",
    country: "IR",
    status: 451,
  }

  it("explains the block and carries the ref from the backend body", () => {
    const err = parseDittoErrorResponse(
      ...response(
        451,
        { ...blocked, code: "region_blocked", ref: "geo0ref0000000000000" },
        { "Content-Type": "application/problem+json" }
      )
    )
    const ue = toUserFacingError(err)
    expect(ue.title).toBe("Ditto isn't available in your region")
    expect(ue.message).toContain("regulatory restrictions")
    expect(ue.reportable).toBe(false)
    expect(ue.retryable).toBe(false)
    expect(ue.referenceId).toBe("geo0ref0000000000000")
  })

  it("recognises an older backend's block by its problem type", () => {
    const err = parseDittoErrorResponse(
      ...response(451, blocked, {
        "Content-Type": "application/problem+json",
        "Request-Id": "hdr0geo0000000000000",
      })
    )
    const ue = toUserFacingError(err)
    expect(ue.title).toBe("Ditto isn't available in your region")
    expect(ue.referenceId).toBe("hdr0geo0000000000000")
  })
})

describe("artifact_not_found (backend#4607)", () => {
  it("says the file is missing or the link is broken, with nothing to retry", () => {
    const verdict = toUserFacingError(
      new DittoHTTPError(404, "HTTP 404", {
        payload: { code: "artifact_not_found", status: 404 },
      })
    )
    expect(verdict.title).toBe("This file doesn't exist")
    expect(verdict.message).toBe(
      "It may have been deleted, or the link to it is broken."
    )
    expect(verdict.retryable).toBe(false)
    expect(verdict.reportable).toBe(true)
  })
})

describe("TEE-only mode errors", () => {
  it("routes tee_inference_client_update to update_app and tee_only_model_required to update_settings", () => {
    const updateErr = toUserFacingError(
      new DittoBackendError({
        status: 426,
        code: "tee_inference_client_update",
        message: "update required",
      })
    )
    expect(updateErr.action).toBe("update_app")
    expect(updateErr.retryable).toBe(false)
    expect(updateErr.reportable).toBe(false)

    const modelErr = toUserFacingError(
      new DittoBackendError({
        status: 400,
        code: "tee_only_model_required",
        message: "tee model required",
      })
    )
    expect(modelErr.action).toBe("update_settings")
    expect(modelErr.retryable).toBe(false)
    expect(modelErr.reportable).toBe(false)
  })
})

describe("chat failure classification codes", () => {
  it.each([
    [
      "response_not_saved",
      "Ditto couldn't save the response",
      "retry",
      true,
      true,
    ],
    ["turn_interrupted", "Ditto was interrupted", "retry", true, true],
    [
      "moderation_unavailable",
      "Safety checks are temporarily unavailable",
      "retry",
      true,
      true,
    ],
    [
      "turn_setup_failed",
      "Ditto couldn't start this response",
      "retry",
      true,
      true,
    ],
    [
      "provider_stream_incomplete",
      "The response was cut off",
      "retry",
      true,
      true,
    ],
    [
      "inference_provider_unavailable",
      "The AI provider is temporarily unavailable",
      "retry",
      true,
      true,
    ],
    ["worker_timeout", "Ditto stopped before finishing", "retry", true, true],
    [
      "resource_access_denied",
      "Organization license required",
      "request_access",
      true,
      false,
    ],
    [
      "resource_subscription_required",
      "Organization funding requires a Pro plan",
      "upgrade",
      true,
      false,
    ],
    [
      "provider_insufficient_credits",
      "Provider credits needed",
      "update_settings",
      true,
      false,
    ],
    [
      "provider_key_limit_reached",
      "Your API key reached its spending limit",
      "update_settings",
      true,
      false,
    ],
    [
      "saved_workflow_limit_reached",
      "You've reached your saved workflow limit",
      "upgrade",
      false,
      false,
    ],
    [
      "active_workflow_limit_reached",
      "You've reached your active workflow limit",
      "upgrade",
      false,
      false,
    ],
    [
      "workflow_capacity_unavailable",
      "Couldn't check your workflow allowance",
      "retry",
      true,
      true,
    ],
    [
      "resource_subscription_expired",
      "Subscription expired",
      "upgrade",
      false,
      false,
    ],
    [
      "resource_payment_hold",
      "Billing needs attention",
      "update_settings",
      false,
      false,
    ],
  ] as const)(
    "maps %s to accurate copy without leaking raw backend detail",
    (code, title, action, retryable, reportable) => {
      const ue = toUserFacingError({
        code,
        ref: "ref-chat-code",
        error: RAW,
      })
      expect(ue.title).toBe(title)
      expect(ue.action).toBe(action)
      expect(ue.retryable).toBe(retryable)
      expect(ue.reportable).toBe(reportable)
      expect(ue.referenceId).toBe("ref-chat-code")
      expect(`${ue.title} ${ue.message}`).not.toContain("billing_ledger")
      expect(`${ue.title} ${ue.message}`).not.toContain("openrouter")
      expect(`${ue.title} ${ue.message}`).not.toContain("\u2014")
    }
  )
})

describe("chat history pagination errors and cancellations", () => {
  it("recognizes TanStack CancelledError, AbortError, and wrapped causes as cancellations", () => {
    expect(isRequestCancelledError(new CancelledError())).toBe(true)
    expect(
      isRequestCancelledError(
        new DOMException("The user aborted a request.", "AbortError")
      )
    ).toBe(true)

    const namedAbort = new Error("aborted")
    namedAbort.name = "AbortError"
    expect(isRequestCancelledError(namedAbort)).toBe(true)

    const wrapped = new Error("fetch failed", { cause: new CancelledError() })
    expect(isRequestCancelledError(wrapped)).toBe(true)

    expect(isRequestCancelledError(new Error("Internal server error"))).toBe(
      false
    )
    expect(isRequestCancelledError(null)).toBe(false)
  })

  it("pins conversation_feed_invalid to a retryable stale-cursor message even when backend sends fix_input", () => {
    const verdict = toUserFacingError(
      new DittoHTTPError(400, "HTTP 400", {
        payload: {
          code: "conversation_feed_invalid",
          status: 400,
          action: "fix_input",
          retryable: false,
          message: RAW,
        },
      }),
      undefined,
      { operation: "Couldn't load older messages" }
    )
    expect(verdict.title).toBe("Couldn't load older messages")
    expect(verdict.message).toContain("out of date")
    expect(verdict.action).toBe("retry")
    expect(verdict.retryable).toBe(true)
    expect(verdict.reportable).toBe(true)
    expect(`${verdict.title} ${verdict.message}`).not.toContain("org_9f2x")
  })

  it("maps conversation_feed_unavailable to a retryable plain-language message", () => {
    const verdict = toUserFacingError(
      new DittoHTTPError(503, "HTTP 503", {
        payload: {
          code: "conversation_feed_unavailable",
          status: 503,
          message: RAW,
        },
      }),
      undefined,
      { operation: "Couldn't load older messages" }
    )
    expect(verdict.title).toBe("Couldn't load older messages")
    expect(verdict.message).toContain("couldn't be reached")
    expect(verdict.action).toBe("retry")
    expect(verdict.retryable).toBe(true)
    expect(verdict.reportable).toBe(true)
    expect(`${verdict.title} ${verdict.message}`).not.toContain(
      "billing_ledger"
    )
  })
})

describe("an account that can't be deleted yet", () => {
  it.each([
    ["account_delete_owns_organization", /only owner/],
    ["account_delete_manages_organization", /manage access/],
  ])("%s says what to do first", (code, message) => {
    const ue = toUserFacingError(
      new DittoHTTPError(409, "HTTP 409", { payload: { code, message: RAW } })
    )
    expect(ue.message).toMatch(message)
    expect(ue.message).toMatch(/delete the organization first/)
    // Refreshing or trying again doesn't change it.
    expect(ue.retryable).toBe(false)
    expect(ue.action).toBeUndefined()
  })
})

describe("the AI help in a document has no model to ask", () => {
  it("says that nothing was changed, and names no setting or number", () => {
    const ue = toUserFacingError(
      new DittoHTTPError(503, "HTTP 503", {
        payload: { code: "prompt_unavailable", message: RAW },
      })
    )
    expect(ue.message).toBe(
      "The AI help isn't available right now. Your document wasn't changed. Please try again in a few minutes."
    )
    expect(`${ue.title} ${ue.message}`).not.toMatch(/settings|model|\d/i)
    expect(ue.retryable).toBe(true)
  })
})
