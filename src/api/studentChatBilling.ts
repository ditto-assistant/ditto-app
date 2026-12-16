import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Who pays for student chat in a company-owned course Space (DITTO-4055).
 * The org sets a default; each Space may override it.
 */
export const STUDENT_CHAT_BILLING_MODES = [
  "org_pays",
  "student_pays",
  "org_then_student",
] as const
export type StudentChatBillingMode = (typeof STUDENT_CHAT_BILLING_MODES)[number]

/** Backend credit units per US dollar ($0.01 = 10,000,000 units). */
export const COURSE_CREDIT_UNITS_PER_USD = 1_000_000_000

const mode = z.enum(STUDENT_CHAT_BILLING_MODES)
const units = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

export const StudentChatBillingSettingsSchema = z.object({
  mode: mode.nullable().optional(),
  studentLimitCreditUnits: units.nullable().optional(),
  effectiveMode: mode,
  effectiveStudentLimitCreditUnits: units,
  defaultStudentLimitCreditUnits: units,
  orgMode: mode.optional(),
  orgStudentLimitCreditUnits: units.optional(),
})
export type StudentChatBillingSettings = z.infer<
  typeof StudentChatBillingSettingsSchema
>

export const CourseStudentUsageSchema = z.object({
  userUID: z.string(),
  orgPaidCreditUnits: units,
  studentPaidCreditUnits: units,
  limitCreditUnits: units,
  atLimit: z.boolean(),
})
export type CourseStudentUsage = z.infer<typeof CourseStudentUsageSchema>

/** GET /graphs/{appId}/student-chat-billing: managers and students differ. */
export const SpaceStudentChatBillingSchema = z.union([
  z.object({
    role: z.literal("manager"),
    appId: z.string(),
    settings: StudentChatBillingSettingsSchema,
    students: z.array(CourseStudentUsageSchema),
  }),
  z.object({
    role: z.string().refine((value) => value !== "manager", {
      message: "manager responses must include settings and students",
    }),
    appId: z.string(),
    mode: z.union([mode, z.literal("")]).default(""),
    leg: z.string().default(""),
    limitCreditUnits: units.default(0),
    usedCreditUnits: units.default(0),
    studentPays: z.boolean().default(false),
    periodEnd: z.string().optional(),
  }),
])
export type SpaceStudentChatBilling = z.infer<
  typeof SpaceStudentChatBillingSchema
>

export type StudentChatBillingChange = {
  mode?: StudentChatBillingMode
  studentLimitCreditUnits?: number
  clearMode?: boolean
  clearStudentLimit?: boolean
}

export function spaceStudentChatBillingURL(appId: string) {
  return `/api/v5/graphs/${encodeURIComponent(appId)}/student-chat-billing`
}

export function companyStudentChatBillingURL(companyId: string) {
  return `/api/v5/companies/${encodeURIComponent(companyId)}/student-chat-billing`
}

export function updateSpaceStudentChatBilling(
  appId: string,
  change: StudentChatBillingChange
) {
  return fetchDittoAPIOrThrow(
    (_userId) => spaceStudentChatBillingURL(appId),
    StudentChatBillingSettingsSchema,
    { method: "PATCH", body: change }
  )
}

export function updateCompanyStudentChatBilling(
  companyId: string,
  change: StudentChatBillingChange
) {
  return fetchDittoAPIOrThrow(
    (_userId) => companyStudentChatBillingURL(companyId),
    StudentChatBillingSettingsSchema,
    { method: "PATCH", body: change }
  )
}

/** The Space app id inside a `app_<appId>_<ownerUid>` KG id, or "". */
export function appIdFromSpaceKgID(kgID: string | undefined): string {
  const value = (kgID ?? "").trim()
  if (!value.startsWith("app_")) return ""
  const rest = value.slice(4)
  const sep = rest.lastIndexOf("_")
  if (sep <= 0 || sep >= rest.length - 1) return ""
  return rest.slice(0, sep).trim()
}

export function formatCreditUnitsUSD(value: number): string {
  return `$${(value / COURSE_CREDIT_UNITS_PER_USD).toFixed(2)}`
}
