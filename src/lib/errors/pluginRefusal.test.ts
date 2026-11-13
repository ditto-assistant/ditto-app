import { describe, expect, it } from "vitest"
import { DittoBackendError } from "@/types/errors"
import { toUserFacingError } from "./userFacingError"

const backend = (status: number, code: string, action?: string) =>
  new DittoBackendError({
    status,
    code,
    action,
    message: `internal ${code} detail from upstream`,
    ref: `ref-${code}`,
  })

describe("plugin import error copy", () => {
  it.each([
    [400, "plugin_source_invalid", "Check the repository link"],
    [404, "plugin_source_not_found", "Repository not found"],
    [400, "plugin_source_empty", "Nothing to import there"],
    [422, "plugin_source_too_large", "That repository is too large"],
    [502, "plugin_source_unavailable", "GitHub couldn't be read"],
    [400, "plugin_unknown", "That plugin isn't listed there"],
    [422, "plugin_not_importable", "No skills Ditto can import yet"],
    [409, "plugin_already_installed", "Already installed"],
    [409, "plugin_limit", "Plugin limit reached"],
    [409, "plugin_reinstall_required", "Review this update as a new install"],
    [409, "plugin_changed", "The plugin changed since you reviewed it"],
  ])("%s %s reads as %s", (status, code, title) => {
    const ue = toUserFacingError(backend(status, code))
    expect(ue.title).toBe(title)
    expect(ue.code).toBe(code)
    expect(ue.referenceId).toBe(`ref-${code}`)
    // The backend's own wording never reaches the screen.
    expect(`${ue.title} ${ue.message}`).not.toContain("internal")
  })

  it("asks for another link when GitHub has no such repository", () => {
    const ue = toUserFacingError(
      backend(404, "plugin_source_not_found", "fix_input")
    )
    expect(ue.action).toBe("fix_input")
    expect(ue.reportable).toBe(false)
  })

  it("offers a retry, not feedback, when GitHub is unavailable", () => {
    const ue = toUserFacingError(
      backend(502, "plugin_source_unavailable", "retry")
    )
    expect(ue.retryable).toBe(true)
    expect(ue.reportable).toBe(false)
    expect(ue.action).toBe("retry")
  })

  it("lets the operation name the failure", () => {
    const ue = toUserFacingError(backend(409, "plugin_limit"), undefined, {
      operation: "Couldn't install netlify-skills",
    })
    expect(ue.title).toBe("Couldn't install netlify-skills")
    expect(ue.message).toBe(
      "Up to 32 plugins can be installed here. Remove one first."
    )
  })

  it("keeps the shared copy for a rate limit", () => {
    const ue = toUserFacingError(
      new DittoBackendError({
        status: 429,
        message: "Too many plugin previews in a row.",
        action: "wait",
      })
    )
    expect(ue.title).toBe("Too many requests right now")
    expect(ue.action).toBe("wait")
  })
})
