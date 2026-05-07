import type { z } from "zod"

export function logZodValidationError(
  label: string,
  path: string | ((userId: string) => string),
  error: z.ZodError,
  responseBody: unknown
): void {
  console.error(
    `[fetchDittoAPI] Zod validation failed: for ${label} ${String(path)}\n${formatZodIssues(error)}`,
    {
      issues: error.issues.map(formatZodIssueForConsole),
      responseBody,
    }
  )
}

function formatZodIssues(error: z.ZodError): string {
  if (error.issues.length === 0) {
    return "  No issues reported by Zod."
  }

  return error.issues
    .map((issue, index) => {
      const path = formatZodPath(issue.path)
      const details = formatZodIssueDetails(issue)
      return `  ${index + 1}. ${path}: ${issue.message}${details}`
    })
    .join("\n")
}

function formatZodIssueForConsole(issue: z.ZodIssue): Record<string, unknown> {
  return {
    path: formatZodPath(issue.path),
    message: issue.message,
    code: issue.code,
    ...getZodIssueExtraDetails(issue),
  }
}

function formatZodPath(path: z.ZodIssue["path"]): string {
  if (path.length === 0) return "(root)"
  return path
    .map((segment) =>
      typeof segment === "number" ? `[${segment}]` : String(segment)
    )
    .join(".")
    .replaceAll(".[", "[")
}

function formatZodIssueDetails(issue: z.ZodIssue): string {
  const entries = Object.entries(getZodIssueExtraDetails(issue))
  if (entries.length === 0) return ""

  const details = entries
    .map(([key, value]) => `${key}: ${formatZodDetailValue(value)}`)
    .join(", ")

  return ` (${details})`
}

function getZodIssueExtraDetails(issue: z.ZodIssue): Record<string, unknown> {
  const record = issue as unknown as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(record).filter(
      ([key]) => !["code", "message", "path"].includes(key)
    )
  )
}

function formatZodDetailValue(value: unknown): string {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }
  if (value === null) return "null"
  if (value === undefined) return "undefined"

  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
