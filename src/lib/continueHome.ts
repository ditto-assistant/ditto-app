import type { AgentJob } from "@/api/agentJobs"
import type { Session } from "@/api/sessions"

export type HomeActivity = "attention" | "finished" | "working"

/** A recorded terminal result is different from silence or an MCP connection. */
export function homeActivity(status: AgentJob["status"]): HomeActivity | null {
  if (status === "awaiting_approval" || status === "failed") return "attention"
  if (status === "completed") return "finished"
  if (status === "running" || status === "pending") return "working"
  return null
}

export function homeThreads(
  sessions: readonly Session[],
  kgID: string
): Session[] {
  return sessions
    .filter(
      (session) =>
        session.status !== "archived" &&
        (session.kgID === kgID ||
          (kgID === "" && session.kgID === undefined)) &&
        !!session.title.trim()
    )
    .slice()
    .sort(
      (a, b) =>
        homeTimestamp(b.lastActivityAt || b.updatedAt) -
        homeTimestamp(a.lastActivityAt || a.updatedAt)
    )
    .slice(0, 5)
}

export function homeTimestamp(value?: string | null): number {
  return value ? Date.parse(value) || 0 : 0
}

/** Plain excerpts only. Never turn model output into executable home markup. */
export function homeExcerpt(value: string, limit = 180): string {
  const text = value
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text
}

export function homeImageURL(url: string): string | undefined {
  if (url.startsWith("/") && !url.startsWith("//")) return url
  try {
    return new URL(url).protocol === "https:" ? url : undefined
  } catch {
    return undefined
  }
}
