import { describe, expect, it } from "vitest"
import { DittoBackendError } from "@/types/errors"
import { toUserFacingError } from "./userFacingError"

const backend = (
  status: number,
  code: string,
  extra: Record<string, unknown> = {}
) =>
  new DittoBackendError({
    status,
    code,
    message: `internal ${code} detail sk-live-123`,
    ref: `ref-${code}`,
    ...extra,
  })

describe("space template error copy", () => {
  it.each([
    [404, "template_not_found", "This template isn't available"],
    [409, "template_retired", "This template is no longer offered"],
    [
      409,
      "template_source_archived",
      "The Space behind this template is archived",
    ],
    [
      409,
      "template_source_encrypted",
      "Encrypted Spaces can't become templates",
    ],
    [
      409,
      "template_company_visibility_unavailable",
      "Only organization Spaces can be shared with one",
    ],
    [
      422,
      "template_contains_secret",
      "This Space contains something that looks like a secret",
    ],
    [422, "template_too_large", "This Space is too large for a template"],
    [409, "idempotency_conflict", "This request changed since you sent it"],
    [
      403,
      "organization_manager_required",
      "Only organization owners and admins can do this",
    ],
    [402, "space_limit_reached", "You've reached your Space limit"],
  ])("%i %s gets its own copy", (status, code, title) => {
    const ue = toUserFacingError(backend(status, code))
    expect(ue.title).toBe(title)
    expect(ue.code).toBe(code)
    expect(ue.referenceId).toBe(`ref-${code}`)
    // Backend text stays in `technical`, never in what is shown.
    expect(`${ue.title} ${ue.message}`).not.toContain("internal")
    expect(`${ue.title} ${ue.message}`).not.toContain("sk-live")
  })

  it("keeps the operation as the title when one is given", () => {
    const ue = toUserFacingError(backend(409, "template_retired"), undefined, {
      operation: "Couldn't create the Space",
    })
    expect(ue.title).toBe("Couldn't create the Space")
    expect(ue.message).toContain("stopped offering it")
  })

  it("calls a Space limit an upgrade, not missing credits", () => {
    const ue = toUserFacingError(
      backend(402, "space_limit_reached", { action: "upgrade" })
    )
    expect(ue.action).toBe("upgrade")
    expect(ue.message).not.toMatch(/credits/i)
    expect(ue.reportable).toBe(false)
  })

  it("names the workflow a template can't copy, from params only", () => {
    const ue = toUserFacingError(
      backend(422, "template_workflow_unsupported", {
        params: { workflow: "Weekly digest" },
      })
    )
    expect(ue.message).toContain("“Weekly digest”")
    const unnamed = toUserFacingError(
      backend(422, "template_workflow_unsupported", {
        params: { workflow: "line one\nline two" },
      })
    )
    expect(unnamed.message).not.toContain("line one")
  })

  it("lets an organization-manager refusal be fixed, not reported", () => {
    const ue = toUserFacingError(backend(403, "organization_manager_required"))
    expect(ue.action).toBe("fix_input")
    expect(ue.reportable).toBe(false)
  })
})
