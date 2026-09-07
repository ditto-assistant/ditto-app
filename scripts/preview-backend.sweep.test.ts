import { describe, expect, test } from "vitest"
import { buildSweepRequest, describeSweep } from "./preview-backend"

describe("buildSweepRequest", () => {
  test("parses the workflow environment into the coordinator contract", () => {
    expect(
      buildSweepRequest({
        SWEEP_OPEN_PRS: "[2547, 2591]",
        SWEEP_OPEN_BACKEND_PRS: "null",
        SWEEP_DRY_RUN: "false",
        SWEEP_TTL_DAYS: "7",
        SWEEP_MAX_DESTROY: "3",
      })
    ).toEqual({
      action: "sweep",
      open: { pr: [2547, 2591], be: null },
      dry_run: false,
      ttl_days: 7,
      max_destroy: 3,
    })
  })

  test("defaults to a dry run with the documented limits", () => {
    expect(buildSweepRequest({ SWEEP_OPEN_PRS: "[]" })).toEqual({
      action: "sweep",
      open: { pr: [], be: null },
      dry_run: true,
      ttl_days: 14,
      max_destroy: 10,
    })
  })

  test("refuses to sweep without the frontend open-PR list", () => {
    expect(() => buildSweepRequest({})).toThrow(/SWEEP_OPEN_PRS/)
    expect(() => buildSweepRequest({ SWEEP_OPEN_PRS: "nope" })).toThrow()
    expect(() => buildSweepRequest({ SWEEP_OPEN_PRS: '["1"]' })).toThrow()
  })

  test("rejects out-of-range knobs before they reach the host", () => {
    expect(() =>
      buildSweepRequest({ SWEEP_OPEN_PRS: "[]", SWEEP_TTL_DAYS: "0" })
    ).toThrow(/ttl/)
    expect(() =>
      buildSweepRequest({ SWEEP_OPEN_PRS: "[]", SWEEP_MAX_DESTROY: "99" })
    ).toThrow(/max_destroy/)
    expect(() =>
      buildSweepRequest({ SWEEP_OPEN_PRS: "[]", SWEEP_DRY_RUN: "maybe" })
    ).toThrow(/dry_run/)
  })
})

describe("describeSweep", () => {
  test("renders a job summary and flags failures", () => {
    const report = describeSweep({
      status: "swept",
      dry_run: true,
      planned: [
        { name: "pr-11", reason: "closed", age_days: 3.2, sha: "abc123def456" },
      ],
      destroyed: [],
      failed: [],
      attention: [{ name: "pr-13", reason: "status cleanup-required" }],
      orphan_databases: ["ditto_preview_pr_99_deadbeef"],
      over_limit: false,
      disk_free_after: 70 * 1024 ** 3,
      disk_min_free: 35 * 1024 ** 3,
    })
    expect(report.ok).toBe(true)
    expect(report.text).toContain("dry run")
    expect(report.text).toContain("pr-11")
    expect(report.text).toContain("closed")
    expect(report.text).toContain("pr-13")
    expect(report.text).toContain("ditto_preview_pr_99_deadbeef")
    expect(report.text).toContain("70 GiB free")
  })

  test("a failed retirement or an over-limit plan is not ok", () => {
    expect(
      describeSweep({
        status: "swept",
        dry_run: false,
        planned: [],
        destroyed: [],
        failed: [{ name: "pr-12", reason: "closed", error: "RuntimeError" }],
        attention: [],
        orphan_databases: [],
        over_limit: false,
      }).ok
    ).toBe(false)
    expect(
      describeSweep({
        status: "swept",
        dry_run: true,
        planned: [],
        destroyed: [],
        failed: [],
        attention: [],
        orphan_databases: [],
        over_limit: true,
      }).ok
    ).toBe(false)
  })
})
