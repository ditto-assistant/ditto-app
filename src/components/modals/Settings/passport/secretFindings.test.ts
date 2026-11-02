import { describe, expect, it } from "vitest"
import { PassportJobSchema, PassportVendorIDSchema } from "@/api/passport"
import { VENDOR_DETAILS } from "./vendorDetails"

const baseJob = {
  id: "job-1",
  vendor: "claude_code",
  status: "preview_ready",
  imported: 0,
  errors: 0,
  created_at: "2026-07-01T10:00:00Z",
  updated_at: "2026-07-01T10:00:00Z",
}

describe("passport secret findings", () => {
  // The scanner is newer than the job schema. A backend that predates it emits
  // counts without `flagged`, and a hard requirement there would break the
  // whole preview rather than just hiding one notice.
  it("defaults flagged to 0 when the backend omits it", () => {
    const job = PassportJobSchema.parse({
      ...baseJob,
      counts: { memories: 12, subjects: 3, subject_links: 4, sessions: 2 },
    })
    expect(job.counts.flagged).toBe(0)
  })

  it("carries the flagged count through when present", () => {
    const job = PassportJobSchema.parse({
      ...baseJob,
      counts: {
        memories: 12,
        subjects: 3,
        subject_links: 4,
        sessions: 2,
        flagged: 5,
      },
    })
    expect(job.counts.flagged).toBe(5)
  })

  // After the redaction change, flagged means "this many were rewritten", so
  // the notice reads as a report rather than a question. Nothing about the
  // schema changes, but the count is now load-bearing for that copy.
  it("rejects a negative flagged count rather than rendering nonsense", () => {
    expect(() =>
      PassportJobSchema.parse({
        ...baseJob,
        counts: {
          memories: 1,
          subjects: 0,
          subject_links: 0,
          sessions: 1,
          flagged: -1,
        },
      })
    ).toThrow()
  })
})

describe("claude_code vendor", () => {
  it("is a known vendor id", () => {
    expect(PassportVendorIDSchema.options).toContain("claude_code")
  })

  // Distinct from the claude.ai data export: different format, different
  // adapter. Selecting the wrong one silently yields zero memories.
  it("is distinct from the claude.ai export vendor", () => {
    expect(VENDOR_DETAILS.claude_code).not.toEqual(VENDOR_DETAILS.claude)
  })

  // A user's natural unit is a project folder, not one session file.
  it("accepts both a bare .jsonl transcript and a zip of them", () => {
    const accept = VENDOR_DETAILS.claude_code.accept
    expect(accept).toContain(".jsonl")
    expect(accept).toContain(".zip")
  })
})
