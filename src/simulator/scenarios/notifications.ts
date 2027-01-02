/**
 * Notifications, served by the scenario simulator instead of the legacy
 * if-chain: the first ditto-app resource ported to @omniaura/scenario-sim.
 * State lives in the run's Store (collections "notifications" and
 * "notificationPreferences"), so `scenario.state`, `scenario.events` and
 * `scenario.reset` see and control it, and every mutation is logged.
 */

import { simulatorScenario } from "../simulatorScenario"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import {
  planQuestionNotificationFrame,
  seedPlanQuestionChat,
} from "./workflowQuestions"
import {
  json,
  route,
  type Route,
  type SetupContext,
} from "@omniaura/scenario-sim"

export type SimulatorNotification = {
  id: string
  type: string
  title: string
  body: string
  resourceType: string
  resourceId: string
  actionable?: boolean
  stepRunId?: string
  agentId: string
  kgId: string
  readAt: string
  createdAt: string
  read: boolean
  metadata: Record<string, string>
}

export const simulatorNotificationSeed = (): SimulatorNotification[] => {
  // Offsets from NOW, not from the fixed simulatorTimestamp: the panel renders
  // "3m"/"2h" relative to the real clock, so a fixed base makes every row read
  // "121d" and the relative-time formatting can't actually be reviewed.
  const base = Date.now()
  const at = (minutesAgo: number) =>
    new Date(base - minutesAgo * 60_000).toISOString()
  return [
    {
      id: "sim-notif-1",
      type: "agent_job_completed",
      title: "Refactor the parser",
      body: "Your task finished.",
      resourceType: "agent_job",
      resourceId: "sim-job-001",
      agentId: "",
      kgId: "",
      readAt: "",
      createdAt: at(3),
      read: false,
      metadata: {
        kind: "agent_job_completed",
        severity: "info",
        href: "/agents?job=sim-job-001",
      },
    },
    {
      id: "sim-notif-turn",
      type: "turn_completed",
      title: "Ditto replied",
      body: "what's the weather in Tokyo",
      resourceType: "agent_chat_message",
      resourceId: "sim-msg-1",
      agentId: "main",
      kgId: "",
      readAt: "",
      createdAt: at(1),
      read: false,
      metadata: {
        kind: "turn_completed",
        severity: "info",
      },
    },
    {
      // Its agent was deleted: the row must keep the agent's old name.
      id: "sim-notif-turn-deleted-agent",
      type: "turn_completed",
      title: "Ditto replied",
      body: "where could we hold the offsite?",
      resourceType: "agent_chat_message",
      resourceId: "sim-msg-deleted-agent",
      agentId: "sim-deleted-agent",
      kgId: "",
      readAt: "",
      createdAt: at(1.2),
      read: false,
      metadata: {
        kind: "turn_completed",
        severity: "info",
      },
    },
    {
      // A reply in ANOTHER space: opening it from Personal Space must switch
      // to Research first, or the request waits for a graph never selected.
      id: "sim-notif-turn-research",
      type: "turn_completed",
      title: "Ditto replied",
      body: "summarize this week's research notes",
      resourceType: "agent_chat_message",
      resourceId: "sim-msg-research",
      agentId: "main",
      kgId: "app_sim_research",
      readAt: "",
      createdAt: at(1.5),
      read: false,
      metadata: {
        kind: "turn_completed",
        severity: "info",
      },
    },
    {
      // A reply preview that quotes TeX: the panel and toast must read it as
      // text, not show the source (DITTO-1792).
      id: "sim-notif-turn-math",
      type: "turn_completed",
      title: "Ditto replied",
      body: "Render this: $$\\int_0^1 x^2 dx = \\frac{1}{3}$$ and inline \\(e^{i\\pi}+1=0\\)",
      resourceType: "agent_chat_message",
      resourceId: "sim-msg-2",
      agentId: "main",
      kgId: "",
      readAt: "",
      createdAt: at(2),
      read: false,
      metadata: {
        kind: "turn_completed",
        severity: "info",
      },
    },
    {
      id: "sim-notif-2",
      type: "friend_request",
      title: "alex sent you a friend request",
      body: "Accept to start sharing memories.",
      resourceType: "friendship",
      resourceId: "88",
      agentId: "",
      kgId: "",
      readAt: "",
      createdAt: at(42),
      read: false,
      metadata: {
        kind: "friend_request",
        severity: "info",
        href: "/settings/friends",
        actorName: "alex",
      },
    },
    {
      id: "sim-notif-3",
      type: "agent_job_failed",
      title: "Nightly dependency bump",
      body: "The runner exited before the build finished.",
      resourceType: "agent_job",
      resourceId: "sim-job-002",
      agentId: "",
      kgId: "",
      readAt: "",
      createdAt: at(190),
      read: false,
      metadata: {
        kind: "agent_job_failed",
        severity: "warning",
        href: "/agents?job=sim-job-002",
      },
    },
    {
      id: "sim-notif-4",
      type: "folder_merge_suggested",
      title: "File organization suggestions ready",
      body: "Ditto found 2 ways to tidy your files.",
      resourceType: "",
      resourceId: "",
      agentId: "",
      kgId: "",
      readAt: "",
      createdAt: at(1500),
      read: false,
      metadata: {
        kind: "folder_merge_suggested",
        severity: "info",
        href: "/files",
      },
    },
    {
      id: "sim-notif-5",
      type: "file_shared",
      title: "launch-plan.md",
      body: '📎 sam shared "launch-plan.md" with you.',
      resourceType: "agent_artifact",
      resourceId: "sim-artifact-1",
      agentId: "sim-agent-1",
      kgId: "",
      // Already read: proves a row read elsewhere does not light the badge.
      readAt: at(2800),
      createdAt: at(2880),
      read: true,
      metadata: {
        kind: "file_shared",
        severity: "info",
        actorName: "sam",
      },
    },
  ]
}

const COLLECTION = "notifications"
const PREFS = "notificationPreferences"

export function seedNotifications({ state }: Pick<SetupContext, "state">) {
  if (simulatorScenario() === "workflow-questions") {
    seedPlanQuestionChat(SIMULATOR_USER_ID)
    persistSocketNotification(
      state,
      planQuestionNotificationFrame(SIMULATOR_USER_ID)
    )
  } else {
    for (const item of simulatorNotificationSeed())
      state.insert(COLLECTION, item)
  }
  state.insert(PREFS, { id: "me", preferences: {} })
}

/** A synthetic socket frame has the same durable inbox row the real backend
 * writes before publishing it. Keep simulator refetches faithful to that pair. */
export function persistSocketNotification(
  state: SetupContext["state"],
  frame: Record<string, unknown>
): void {
  if (frame.type !== "notification") return
  const data = frame.data
  if (!data || typeof data !== "object" || Array.isArray(data)) return
  const fields = data as Record<string, unknown>
  if (
    typeof fields.notificationId !== "string" ||
    !fields.notificationId ||
    typeof fields.title !== "string" ||
    !fields.title
  )
    return
  const id = fields.notificationId
  const existing = state.get<SimulatorNotification>(COLLECTION, id)
  const str = (value: unknown) => (typeof value === "string" ? value : "")
  const kind = str(fields.kind) || str(fields.type) || "system"
  const metadata = { ...existing?.metadata }
  const sourceMetadata =
    fields.metadata &&
    typeof fields.metadata === "object" &&
    !Array.isArray(fields.metadata)
      ? fields.metadata
      : {}
  for (const [key, value] of Object.entries(sourceMetadata)) {
    if (typeof value === "string") metadata[key] = value
  }
  metadata.kind = kind
  metadata.severity = str(fields.severity) || "info"
  if (typeof fields.href === "string") metadata.href = fields.href
  state.upsert(COLLECTION, {
    id,
    type: str(fields.type) || kind,
    title: fields.title,
    body: str(fields.body),
    resourceType: str(fields.resourceType),
    resourceId: str(fields.resourceId),
    // The server leaves the field out unless a decision is open. `false` here
    // reads as a settled decision and takes the notice off the screen.
    actionable:
      existing?.actionable ?? (fields.actionable === true || undefined),
    stepRunId: str(fields.stepRunId) || existing?.stepRunId,
    agentId: str(fields.agentId),
    kgId: str(fields.kgId) || str(frame.graphID),
    readAt: existing?.readAt ?? "",
    createdAt:
      str(fields.createdAt) || str(frame.createdAt) || new Date().toISOString(),
    read: existing?.read ?? false,
    metadata,
  } satisfies SimulatorNotification)
}

const list = (ctx: { state: SetupContext["state"] }) =>
  ctx.state.list<SimulatorNotification & { id: string }>(COLLECTION, {
    sort: (a, b) => b.createdAt.localeCompare(a.createdAt),
  })

export function notificationRoutes(): Route[] {
  return [
    route.get("/api/v5/notifications/unread-count", (ctx) =>
      json({ count: list(ctx).filter((item) => !item.read).length })
    ),
    route.get("/api/v5/notifications/preferences", (ctx) =>
      json({
        preferences: {
          ...((ctx.state.get(PREFS, "me")?.preferences as Record<
            string,
            boolean
          >) ?? {}),
        },
      })
    ),
    route.put("/api/v5/notifications/preferences", async (ctx) => {
      const next = await ctx.body<{ preferences?: Record<string, boolean> }>()
      ctx.state.update(PREFS, "me", (cur) => ({
        ...cur,
        preferences: {
          ...((cur.preferences as Record<string, boolean>) ?? {}),
          ...(next.preferences ?? {}),
        },
      }))
      return json({ ok: true })
    }),
    // The drawer copy of an error toast (backend notifications_errors.go):
    // one entry per ref, and a minted ref for an error raised in the app.
    route.post("/api/v5/notifications/errors", async (ctx) => {
      const report = await ctx.body<{
        ref?: string
        title?: string
        message?: string
        code?: string
        action?: string
        where?: string
        status?: number
        reportable?: boolean
        retryable?: boolean
      }>()
      if (!report.title) {
        return json(
          { error: "That error report could not be read." },
          { status: 400 }
        )
      }
      const ref =
        report.ref || `sim${Date.now().toString(36)}${list(ctx).length}`
      const id = `sim-error-${ref}`
      const existing = ctx.state.get<SimulatorNotification & { id: string }>(
        COLLECTION,
        id
      )
      if (existing) {
        return json({ notification: existing, ref, recorded: false })
      }
      const metadata: Record<string, string> = {
        kind: "error",
        severity: report.reportable ? "critical" : "warning",
        ref,
        source: report.ref ? "server" : "client",
        reportable: String(!!report.reportable),
        retryable: String(!!report.retryable),
      }
      if (report.code) metadata.code = report.code
      if (report.action) metadata.action = report.action
      if (report.where) metadata.where = report.where
      if (report.status) metadata.status = String(report.status)
      const notification: SimulatorNotification = {
        id,
        type: "error",
        title: report.title,
        body: report.message ?? "",
        resourceType: "error_ref",
        resourceId: ref,
        agentId: "",
        kgId: "",
        readAt: "",
        createdAt: ctx.clock.iso(),
        read: false,
        metadata,
      }
      ctx.state.insert(COLLECTION, notification)
      return json({ notification, ref, recorded: !report.ref })
    }),
    route.post("/api/v5/notifications/read-all", (ctx) => {
      for (const item of list(ctx)) {
        if (!item.read)
          ctx.state.update(COLLECTION, item.id, {
            read: true,
            readAt: item.readAt || ctx.clock.iso(),
          })
      }
      return json({ ok: true })
    }),
    route.post("/api/v5/notifications/:id/read", (ctx) => {
      const id = ctx.params.id!
      const current = ctx.state.get<SimulatorNotification & { id: string }>(
        COLLECTION,
        id
      )
      if (current)
        ctx.state.update(COLLECTION, id, {
          read: true,
          readAt: current.readAt || ctx.clock.iso(),
        })
      return json({ id, read: true })
    }),
    route.delete("/api/v5/notifications", (ctx) => {
      const through = ctx.query.get("through") ?? ""
      for (const item of list(ctx)) {
        if (!item.actionable && item.createdAt <= through)
          ctx.state.remove(COLLECTION, item.id)
      }
      return json({ ok: true })
    }),
    route.delete("/api/v5/notifications/:id", (ctx) =>
      ctx.state.remove(COLLECTION, ctx.params.id!)
        ? json({ ok: true })
        : json({ error: "not found" }, { status: 404 })
    ),
    route.get("/api/v5/notifications", (ctx) => {
      const unreadOnly = /^true$/i.test(ctx.query.get("unreadOnly") ?? "")
      const limit = Number(ctx.query.get("limit")) || 50
      const before = ctx.query.get("before") ?? ""
      const items = list(ctx)
        .filter((item) => !unreadOnly || !item.read)
        .filter((item) => !before || item.createdAt < before)
        .slice(0, limit)
      return json({
        items,
        nextBefore: items.length === limit ? items.at(-1)?.createdAt : "",
      })
    }),
  ]
}
