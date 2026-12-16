import { describe, expect, it } from "vitest"
import { toUserFacingError } from "@/lib/errors/userFacingError"
import {
  appIdFromSpaceKgID,
  formatCreditUnitsUSD,
  SpaceStudentChatBillingSchema,
} from "./studentChatBilling"

describe("student chat billing (DITTO-4055)", () => {
  it("reads the Space app id from a KG id", () => {
    expect(appIdFromSpaceKgID("app_course-1_owneruid")).toBe("course-1")
    expect(appIdFromSpaceKgID("app_my_course_owner123")).toBe("my_course")
    expect(appIdFromSpaceKgID("user_memories_x")).toBe("")
    expect(appIdFromSpaceKgID(undefined)).toBe("")
  })

  it("formats credit units as dollars", () => {
    expect(formatCreditUnitsUSD(2_000_000_000)).toBe("$2.00")
  })

  it("parses manager and student views", () => {
    const manager = SpaceStudentChatBillingSchema.parse({
      role: "manager",
      appId: "course-1",
      settings: {
        mode: null,
        studentLimitCreditUnits: null,
        effectiveMode: "org_pays",
        effectiveStudentLimitCreditUnits: 2_000_000_000,
        defaultStudentLimitCreditUnits: 2_000_000_000,
        orgMode: "org_pays",
      },
      students: [
        {
          userUID: "s1",
          orgPaidCreditUnits: 5,
          studentPaidCreditUnits: 0,
          limitCreditUnits: 10,
          atLimit: false,
        },
      ],
    })
    expect(manager.role).toBe("manager")
    const student = SpaceStudentChatBillingSchema.parse({
      role: "student",
      appId: "course-1",
      mode: "student_pays",
      leg: "student",
      limitCreditUnits: 10,
      usedCreditUnits: 0,
      studentPays: true,
    })
    expect(student.role).toBe("student")
    expect("leg" in student && student.leg).toBe("student")
    expect(() =>
      SpaceStudentChatBillingSchema.parse({
        role: "manager",
        appId: "course-1",
      })
    ).toThrow()
  })

  it("gives students course copy, never a license error", () => {
    const limit = toUserFacingError({
      type: "error",
      code: "course_coach_limit_reached",
      status: 402,
      retryable: true,
    })
    expect(limit.title).toBe("Course coach limit reached")
    expect(limit.message).toContain("Ask your instructor")
    expect(limit.message).not.toMatch(/license/i)
    expect(limit.action).toBe("request_access")

    const credits = toUserFacingError({
      type: "error",
      code: "course_coach_credits_required",
      status: 402,
      retryable: true,
    })
    expect(credits.message).toContain("Add credits to keep using the coach")
    expect(credits.action).toBe("add_credits")
  })
})
