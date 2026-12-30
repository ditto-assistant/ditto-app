/**
 * Space merge (DITTO-2669) and account merge (DITTO-2670) for the simulator.
 *
 * Space merge works on the simulator account's own Spaces in workspaceState:
 * merging deletes the source Space, so it leaves the Space switcher.
 *
 * Account merge has three accounts to work with (see simulatorAccounts.ts):
 * the simulator account, a Gmail account with a Work Space and credits, and a
 * studio account with only its personal Space. A request acts as the account
 * named by SIMULATOR_UID_HEADER (the simulator account when absent), so the
 * wizard's "both accounts on this device" path creates as one account and
 * approves as the other. An approved request finishes (files copied, source
 * deleted) a few seconds later.
 */
import {
  SIM_GMAIL_ACCOUNT,
  SIM_PRIMARY_ACCOUNT,
  SIM_REMOTE_ACCOUNT,
  SIM_STUDIO_ACCOUNT,
  SIMULATOR_UID_HEADER,
  type SimulatorAccount,
  simulatorAccountByUid,
  type SimulatorMergeFlag,
  simulatorMergeFlag,
} from "../simulatorAccounts"
import { reply, route, type RouteContext, type SimulatorRoute } from "./router"
import { personalGraphs, removeApp, workspace } from "./workspaceState"

const USD = 1_000_000_000
const FINISH_AFTER_MS = 6000

interface SimSummary {
  memories: number
  subjects: number
  threads: number
  files: number
  agents: number
  sharedSubjects: number
  encrypted: boolean
}

interface SimSourceSpace {
  source: string
  appId?: string
  name: string
  main: boolean
  summary: SimSummary
}

interface SimNotice {
  code: string
  count?: number
  detail: string
}

interface SimPlanSpace {
  source: string
  action: "move" | "merge"
  into?: string
  name?: string
}

interface SimRequestSummary {
  spaces: SimSourceSpace[]
  credits: number
  notMoved: SimNotice[]
}

interface SimRequest {
  id: string
  sourceUid: string
  targetUid: string
  targetEmail: string
  plan: { spaces: SimPlanSpace[] }
  status:
    | "pending"
    | "running"
    | "completed"
    | "failed"
    | "cancelled"
    | "expired"
  stage: string
  errorCode?: string
  summary: SimRequestSummary
  sourceApprovedAt: string
  targetApprovedAt?: string
  approvedAtMs?: number
  expiresAt: string
  completedAt?: string
  result: unknown
}

const summary = (
  memories: number,
  threads: number,
  files: number,
  agents = 0,
  sharedSubjects = 0
): SimSummary => ({
  memories,
  subjects: Math.round(memories / 6),
  threads,
  files,
  agents,
  sharedSubjects,
  encrypted: false,
})

/** Counts for the simulator account's own Spaces, by app id. */
const SPACE_SUMMARIES: Record<string, SimSummary> = {
  "sim-research": summary(214, 38, 6, 2, 5),
  "sim-writing": summary(96, 11, 3, 1, 2),
}
const spaceSummary = (appID: string): SimSummary =>
  SPACE_SUMMARIES[appID] ?? summary(24, 3, 0)

const coded = (status: number, code: string, message: string) =>
  reply({ message, code, status, ref: `sim-${code}` }, status)

const actingUid = (ctx: RouteContext): string =>
  ctx.headers?.[SIMULATOR_UID_HEADER] || SIM_PRIMARY_ACCOUNT.uid

const accountJSON = (account: SimulatorAccount) => ({
  uid: account.uid,
  email: account.email,
  displayName: account.displayName,
})

// --------------------------------------------------------------------------
// Per-account fixtures
// --------------------------------------------------------------------------

/** The Spaces each simulated account owns outright. */
/** One of the person's Spaces, unless it was deleted (as the lists show). */
function liveSpace(appID: string) {
  return personalGraphs().find(
    (g) => g.appID === appID && !workspace.deletedKnowledgeGraphs.has(g.appID)
  )
}

/** The name a Space merge confirms, as on the backend: a Space without a
 * name is confirmed by its id. */
function spaceConfirmName(space: { appID: string; name?: string }) {
  return space.name?.trim() || space.appID
}

export function simulatorAccountSpaces(uid: string): SimSourceSpace[] {
  const personal = (s: SimSummary): SimSourceSpace => ({
    source: "main",
    name: "Personal Space",
    main: true,
    summary: s,
  })
  switch (uid) {
    case SIM_GMAIL_ACCOUNT.uid:
      return [
        personal(summary(842, 57, 23, 1, 31)),
        {
          source: "sim-gmail-work",
          appId: "sim-gmail-work",
          name: "Work",
          main: false,
          summary: summary(318, 12, 9, 2),
        },
      ]
    case SIM_STUDIO_ACCOUNT.uid:
      return [personal(summary(126, 4, 0))]
    case SIM_REMOTE_ACCOUNT.uid:
      return [
        personal(summary(412, 19, 7)),
        {
          source: "sim-agency-clients",
          appId: "sim-agency-clients",
          name: "Clients",
          main: false,
          summary: summary(150, 6, 12),
        },
      ]
    case SIM_PRIMARY_ACCOUNT.uid:
      return [
        personal(summary(1204, 86, 41, 3, 0)),
        ...personalGraphs()
          .filter((g) => !workspace.deletedKnowledgeGraphs.has(g.appID))
          .map((g) => ({
            source: g.appID,
            appId: g.appID,
            name: g.name,
            main: false,
            summary: spaceSummary(g.appID),
          })),
      ]
    default:
      // An account the simulator doesn't know has only an empty personal
      // Space, never another account's.
      return [personal(summary(0, 0, 0))]
  }
}

/** Spaces the Gmail account owns, as /api/v5/knowledge-graphs lists them. */
export function simulatorSecondaryKnowledgeGraphs(uid: string) {
  if (simulatorMergeFlag("target-error")) return null
  const main = {
    alias: "main",
    kgID: `user_memories_${uid}`,
    // Thread operations on these graphs act in this account's namespace.
    threadOwnerUID: uid,
    isMain: true,
    isCompanyMain: false,
    appID: "",
    graphSlug: "",
    graphPath: "",
    mode: "personal" as const,
    role: "owner" as const,
    owned: true,
    canRead: true,
    canWrite: true,
  }
  const own = simulatorAccountSpaces(uid)
    .filter(
      (space) =>
        !space.main &&
        !workspace.deletedKnowledgeGraphs.has(space.appId ?? space.source)
    )
    .map((space) => ({
      ...main,
      alias: space.appId ?? space.source,
      kgID: `app_${space.appId}_${uid}`,
      isMain: false,
      appID: space.appId ?? space.source,
      name: space.name,
    }))
  return [...own, main]
}

const credits = (uid: string): number => {
  switch (uid) {
    case SIM_GMAIL_ACCOUNT.uid:
      return 42.5 * USD
    case SIM_STUDIO_ACCOUNT.uid:
      return 0
    default:
      return 12.3 * USD
  }
}

const blockers = (uid: string): SimNotice[] =>
  uid === SIM_GMAIL_ACCOUNT.uid && simulatorMergeFlag("blocked")
    ? [
        {
          code: "retained_traffic_encrypted",
          detail:
            "This account encrypts its retained AI traffic and stored files with a key of its own, which can't move to another account yet. Contact support before merging it.",
        },
      ]
    : []

const notMoved = (uid: string): SimNotice[] => {
  switch (uid) {
    case SIM_GMAIL_ACCOUNT.uid:
      return [
        {
          code: "connected_apps",
          count: 2,
          detail:
            "Ditto disconnects connected apps like Telegram or Gmail. Reconnect them on the other account.",
        },
        ...(simulatorMergeFlag("private-chats")
          ? [
              {
                code: "own_private_chats",
                count: 2,
                detail:
                  "Your private chats in other people's Spaces, and what Ditto remembers from them, will be deleted. This can't be undone.",
              },
            ]
          : []),
      ]
    case SIM_STUDIO_ACCOUNT.uid:
      return []
    default:
      return [
        {
          code: "api_keys",
          count: 1,
          detail:
            "API and MCP keys stop working. Create new keys on the other account.",
        },
        {
          code: "subscription",
          detail:
            "Ditto cancels this account's plan. Purchased credits move; plan allowances don't.",
        },
      ]
  }
}

const personalSpaceName = (account: SimulatorAccount) =>
  `${account.displayName}'s personal Space`

// --------------------------------------------------------------------------
// Requests
// --------------------------------------------------------------------------

let requests: SimRequest[] = []
let requestCounter = 0
interface SimDecline {
  id: string
  targetUid: string
  sourceUid: string
  createdAt: string
}
let declines: SimDecline[] = []
let declineCounter = 0

const isoIn = (ms: number) => new Date(Date.now() + ms).toISOString()

const summaryFor = (uid: string): SimRequestSummary => ({
  spaces: simulatorAccountSpaces(uid),
  credits: credits(uid),
  notMoved: notMoved(uid),
})

const remotePlan = () => ({
  spaces: [
    { source: "main", action: "merge" as const, into: "main" },
    { source: "sim-agency-clients", action: "move" as const },
  ],
})

function seedRequests(
  extraFlags?: ReadonlySet<SimulatorMergeFlag>
): SimRequest[] {
  const hasFlag = (flag: SimulatorMergeFlag) =>
    simulatorMergeFlag(flag) || Boolean(extraFlags?.has(flag))
  const seeds: SimRequest[] = []
  if (hasFlag("incoming"))
    seeds.push({
      id: "sim-merge-incoming",
      sourceUid: SIM_REMOTE_ACCOUNT.uid,
      targetUid: SIM_PRIMARY_ACCOUNT.uid,
      targetEmail: SIM_PRIMARY_ACCOUNT.email,
      plan: remotePlan(),
      status: "pending",
      stage: "requested",
      sourceApprovedAt: isoIn(-20 * 60 * 1000),
      expiresAt: isoIn(23 * 60 * 60 * 1000),
      result: {},
      summary: summaryFor(SIM_REMOTE_ACCOUNT.uid),
    })
  if (hasFlag("failed")) {
    const request: SimRequest = {
      id: "sim-merge-failed",
      sourceUid: SIM_REMOTE_ACCOUNT.uid,
      targetUid: SIM_PRIMARY_ACCOUNT.uid,
      targetEmail: SIM_PRIMARY_ACCOUNT.email,
      plan: remotePlan(),
      status: "failed",
      stage: "data_moved",
      errorCode: "finish_failed",
      sourceApprovedAt: isoIn(-3 * 60 * 60 * 1000),
      targetApprovedAt: isoIn(-2 * 60 * 60 * 1000),
      expiresAt: isoIn(21 * 60 * 60 * 1000),
      completedAt: isoIn(-90 * 60 * 1000),
      result: {},
      summary: summaryFor(SIM_REMOTE_ACCOUNT.uid),
    }
    request.result = mergeResult(request)
    seeds.push(request)
  }
  if (hasFlag("pre-move-failed")) {
    seeds.push({
      id: "sim-merge-pre-move-failed",
      sourceUid: SIM_REMOTE_ACCOUNT.uid,
      targetUid: SIM_PRIMARY_ACCOUNT.uid,
      targetEmail: SIM_PRIMARY_ACCOUNT.email,
      plan: remotePlan(),
      status: "failed",
      stage: "",
      errorCode: "account_merge_failed",
      sourceApprovedAt: isoIn(-3 * 60 * 60 * 1000),
      targetApprovedAt: isoIn(-2 * 60 * 60 * 1000),
      expiresAt: isoIn(21 * 60 * 60 * 1000),
      completedAt: isoIn(-90 * 60 * 1000),
      result: {},
      summary: summaryFor(SIM_REMOTE_ACCOUNT.uid),
    })
  }
  return seeds
}

/** Restore the seeds (tests). */
export function resetAccountMergeSimulatorState(
  extraFlags?: readonly SimulatorMergeFlag[]
): void {
  requests = seedRequests(extraFlags ? new Set(extraFlags) : undefined)
  requestCounter = 0
  declines = []
  declineCounter = 0
}
resetAccountMergeSimulatorState()

/** Moves a request along as time passes, like the finish job would. */
function advance(request: SimRequest): SimRequest {
  if (
    request.status === "pending" &&
    Date.parse(request.expiresAt) <= Date.now()
  )
    request.status = "expired"
  if (
    request.status === "running" &&
    request.approvedAtMs !== undefined &&
    Date.now() - request.approvedAtMs >= FINISH_AFTER_MS
  ) {
    request.status = "completed"
    request.stage = "deletion_requested"
    request.completedAt = new Date().toISOString()
  }
  return request
}

const accountFor = (uid: string, email = ""): SimulatorAccount =>
  simulatorAccountByUid(uid) ?? {
    id: "",
    uid,
    email,
    displayName: email.split("@")[0] ?? "",
  }

function requestJSON(request: SimRequest, caller: string) {
  advance(request)
  return {
    id: request.id,
    source: accountJSON(accountFor(request.sourceUid)),
    target: accountJSON(accountFor(request.targetUid, request.targetEmail)),
    plan: request.plan,
    status: request.status,
    stage: request.stage,
    role: caller === request.sourceUid ? "source" : "target",
    sourceApprovedAt: request.sourceApprovedAt,
    targetApprovedAt: request.targetApprovedAt,
    expiresAt: request.expiresAt,
    completedAt: request.completedAt,
    result: request.result,
    errorCode: request.errorCode,
    summary: request.summary,
  }
}

function normalizePlan(
  uid: string,
  targetUid: string,
  plan: unknown
): { spaces: SimPlanSpace[] } | null {
  // A merge lands in the target's personal Space or one of its own live
  // Spaces.
  const intoOK = (into: string) =>
    into === "main" ||
    simulatorAccountSpaces(targetUid).some(
      (s) =>
        !s.main &&
        s.appId === into &&
        !workspace.deletedKnowledgeGraphs.has(s.appId)
    )
  const given = new Map<string, SimPlanSpace>()
  const raw =
    plan && typeof plan === "object"
      ? (plan as { spaces?: unknown }).spaces
      : undefined
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object") return null
      const space = item as SimPlanSpace
      if (given.has(space.source)) return null
      given.set(space.source, space)
    }
  }
  const account = accountFor(uid)
  const out: SimPlanSpace[] = []
  for (const space of simulatorAccountSpaces(uid)) {
    const choice = given.get(space.source)
    given.delete(space.source)
    const action = choice?.action ?? (space.main ? "merge" : "move")
    if (action === "merge") {
      const into = choice?.into?.trim() || "main"
      if (!intoOK(into)) return null
      out.push({ source: space.source, action, into })
    } else if (action === "move")
      out.push({
        source: space.source,
        action,
        ...(space.main
          ? { name: choice?.name?.trim() || personalSpaceName(account) }
          : {}),
      })
    else return null
  }
  return given.size > 0 ? null : { spaces: out }
}

function mergeResult(request: SimRequest) {
  const spaces = simulatorAccountSpaces(request.sourceUid)
  return {
    spaces: request.plan.spaces.map((plan) => {
      const space = spaces.find((s) => s.source === plan.source)
      const s = space?.summary ?? summary(0, 0, 0)
      return {
        source: plan.source,
        into: plan.action === "merge" ? (plan.into ?? "main") : "",
        name: plan.name ?? space?.name ?? "",
        moved: {
          memories: s.memories,
          subjects: s.subjects - s.sharedSubjects,
          subjectsCombined: s.sharedSubjects,
          duplicatesSkipped: 0,
          threads: s.threads,
          agents: s.agents,
          files: s.files,
        },
      }
    }),
    credits: credits(request.sourceUid),
    idsRenamed: 0,
    accountItems: 3,
  }
}

const sameEmail = (a: unknown, b: string) =>
  typeof a === "string" &&
  a.trim() !== "" &&
  a.trim().toLowerCase() === b.trim().toLowerCase()

const hasRunningOrFinishFailed = (uid: string) =>
  requests.some(
    (r) =>
      (r.sourceUid === uid || r.targetUid === uid) &&
      (advance(r).status === "running" ||
        // A merge whose last step needs finishing still holds both accounts.
        (r.status === "failed" && r.errorCode === "finish_failed"))
  )

const hasOutgoingPending = (uid: string) =>
  requests.some((r) => r.sourceUid === uid && advance(r).status === "pending")

export const accountMergeRoutes: SimulatorRoute[] = [
  // ----- Space merge -----
  route("GET", "/api/v5/graphs/:appId/merge", ({ params, query }) => {
    const source = liveSpace(params.appId)
    const into = query.get("into") || "main"
    if (!source) return coded(404, "space_merge_not_found", "Not found")
    if (into === source.appID)
      return coded(400, "space_merge_same_space", "Same Space")
    const target = into === "main" ? undefined : liveSpace(into)
    if (into !== "main" && !target)
      return coded(404, "space_merge_not_found", "Not found")
    return {
      source: {
        appId: source.appID,
        kgId: source.kgID,
        name: spaceConfirmName(source),
        main: false,
      },
      target: target
        ? {
            appId: target.appID,
            kgId: target.kgID,
            name: target.name,
            main: false,
          }
        : {
            kgId: "user_memories_simulator",
            name: "Personal Space",
            main: true,
          },
      summary: spaceSummary(source.appID),
    }
  }),
  route("POST", "/api/v5/graphs/:appId/merge", ({ params, body }) => {
    const source = liveSpace(params.appId)
    const into = typeof body.into === "string" ? body.into : ""
    if (!source) return coded(404, "space_merge_not_found", "Not found")
    if (!into) return coded(400, "space_merge_invalid", "Choose a Space")
    if (into === source.appID)
      return coded(400, "space_merge_same_space", "Same Space")
    const target = into === "main" ? undefined : liveSpace(into)
    if (into !== "main" && !target)
      return coded(404, "space_merge_not_found", "Not found")
    // Case doesn't matter, as on the backend.
    if (
      typeof body.confirmName !== "string" ||
      body.confirmName.trim().toLowerCase() !==
        spaceConfirmName(source).toLowerCase()
    )
      return coded(400, "space_merge_confirm_mismatch", "Name mismatch")
    const s = spaceSummary(source.appID)
    removeApp(source.appID)
    return {
      target: target
        ? {
            appId: target.appID,
            kgId: target.kgID,
            name: target.name,
            main: false,
          }
        : {
            kgId: "user_memories_simulator",
            name: "Personal Space",
            main: true,
          },
      moved: {
        memories: s.memories,
        subjects: s.subjects - s.sharedSubjects,
        subjectsCombined: s.sharedSubjects,
        duplicatesSkipped: 0,
        threads: s.threads,
        agents: s.agents,
        files: s.files,
      },
    }
  }),

  // ----- Account merge -----
  route("GET", "/api/v5/account-merge/preview", (ctx) => {
    const uid = actingUid(ctx)
    const account = accountFor(uid)
    const spaces = simulatorAccountSpaces(uid)
    return {
      account: accountJSON(account),
      spaces,
      credits: credits(uid),
      blockers: blockers(uid),
      notMoved: notMoved(uid),
      defaultPlan: {
        spaces: spaces.map((space) =>
          space.main
            ? {
                source: space.source,
                action: "merge",
                into: "main",
                name: personalSpaceName(account),
              }
            : { source: space.source, action: "move" }
        ),
      },
    }
  }),
  route("GET", "/api/v5/account-merge", (ctx) => {
    if (simulatorMergeFlag("requests-error"))
      return coded(500, "account_merge_failed", "Simulated failure")
    const uid = actingUid(ctx)
    const visible = requests
      .filter((r) => r.sourceUid === uid || r.targetUid === uid)
      .map((r) => requestJSON(r, uid))
      .reverse()
    const pendingIncomingCount = visible.filter(
      (r) => r.role === "target" && r.status === "pending"
    ).length
    return {
      requests: visible,
      pendingIncomingCount,
    }
  }),
  route("POST", "/api/v5/account-merge", (ctx) => {
    const uid = actingUid(ctx)
    const source = accountFor(uid)
    const { body } = ctx
    if (!sameEmail(body.confirmEmail, source.email))
      return coded(400, "account_merge_confirm_mismatch", "Confirm mismatch")
    const byUid =
      typeof body.targetUid === "string" ? body.targetUid.trim() : ""
    const byEmail =
      typeof body.targetEmail === "string" ? body.targetEmail.trim() : ""
    const known = byEmail
      ? [
          SIM_PRIMARY_ACCOUNT,
          SIM_GMAIL_ACCOUNT,
          SIM_STUDIO_ACCOUNT,
          SIM_REMOTE_ACCOUNT,
        ].find((a) => sameEmail(byEmail, a.email))
      : undefined
    if (!byUid && !byEmail)
      return coded(400, "account_merge_invalid", "No target")
    if (byEmail.toLowerCase().endsWith("@example.invalid"))
      return coded(404, "account_merge_target_not_found", "No account")
    const targetUid = byUid || known?.uid || `sim-user-${byEmail}`
    if (targetUid === uid)
      return coded(400, "account_merge_same_account", "Same account")
    if (blockers(uid).length > 0)
      return coded(409, "account_merge_blocked", "Blocked")
    if (
      notMoved(uid).some((n) => n.code === "own_private_chats") &&
      body.confirmDeletesPrivateChats !== true
    )
      return coded(
        409,
        body.confirmDeletesPrivateChats === undefined
          ? "account_merge_blocked"
          : "account_merge_confirm_private_chats",
        "Not confirmed"
      )
    if (hasOutgoingPending(uid) || hasRunningOrFinishFailed(uid))
      return coded(409, "account_merge_in_progress", "In progress")
    const plan = normalizePlan(uid, targetUid, body.plan)
    if (!plan) return coded(400, "account_merge_invalid", "Invalid plan")
    // Match production blind-start behavior: when the target declined this
    // sender for good, return a normal 200 pending row to the starter with
    // targetUid cleared so the request is never delivered to the target.
    const declinedForGood = declines.some(
      (d) => d.targetUid === targetUid && d.sourceUid === uid
    )
    requestCounter += 1
    const request: SimRequest = {
      id: `sim-merge-${requestCounter}`,
      sourceUid: uid,
      targetUid: declinedForGood ? "" : targetUid,
      targetEmail: declinedForGood ? byEmail : (known?.email ?? byEmail),
      plan,
      status: "pending",
      stage: "requested",
      sourceApprovedAt: new Date().toISOString(),
      expiresAt: isoIn(24 * 60 * 60 * 1000),
      result: {},
      summary: summaryFor(uid),
    }
    requests.push(request)
    return requestJSON(request, uid)
  }),
  route("POST", "/api/v5/account-merge/:id/approve", (ctx) => {
    const uid = actingUid(ctx)
    const request = requests.find(
      (r) => r.id === ctx.params.id && r.targetUid === uid
    )
    if (!request || advance(request).status !== "pending")
      return coded(404, "account_merge_not_found", "Not found")
    if (!sameEmail(ctx.body.confirmEmail, accountFor(request.sourceUid).email))
      return coded(400, "account_merge_confirm_mismatch", "Confirm mismatch")
    // The target may have deleted a destination Space since the request.
    if (!normalizePlan(request.sourceUid, request.targetUid, request.plan))
      return coded(400, "account_merge_invalid", "Invalid plan")
    if (blockers(request.sourceUid).length > 0)
      return coded(409, "account_merge_blocked", "Blocked")
    if (
      hasRunningOrFinishFailed(request.sourceUid) ||
      hasRunningOrFinishFailed(request.targetUid)
    )
      return coded(409, "account_merge_in_progress", "In progress")
    request.status = "running"
    request.stage = "data_moved"
    request.targetApprovedAt = new Date().toISOString()
    request.approvedAtMs = Date.now()
    request.result = mergeResult(request)
    return requestJSON(request, uid)
  }),
  route("POST", "/api/v5/account-merge/:id/retry", (ctx) => {
    const uid = actingUid(ctx)
    const request = requests.find(
      (r) =>
        r.id === ctx.params.id && (r.sourceUid === uid || r.targetUid === uid)
    )
    const retryableFinish =
      request?.status === "failed" && request.errorCode === "finish_failed"
    const retryablePreMove =
      request?.status === "failed" &&
      request.stage === "" &&
      (request.errorCode === "account_merge_failed" ||
        request.errorCode === "account_merge_encryption_unavailable")
    if (!request || (!retryableFinish && !retryablePreMove))
      return coded(404, "account_merge_not_found", "Not found")
    request.status = "running"
    request.errorCode = undefined
    request.completedAt = undefined
    if (retryablePreMove) {
      request.stage = "data_moved"
      request.result = mergeResult(request)
    }
    request.approvedAtMs = Date.now()
    return requestJSON(request, uid)
  }),
  route("POST", "/api/v5/account-merge/:id/cancel", (ctx) => {
    const uid = actingUid(ctx)
    const request = requests.find(
      (r) =>
        r.id === ctx.params.id && (r.sourceUid === uid || r.targetUid === uid)
    )
    if (!request || advance(request).status !== "pending")
      return coded(404, "account_merge_not_found", "Not found")
    request.status = "cancelled"
    if (
      uid === request.targetUid &&
      ctx.body &&
      ctx.body.forGood === true &&
      !declines.some(
        (d) => d.targetUid === uid && d.sourceUid === request.sourceUid
      )
    ) {
      declineCounter += 1
      declines.push({
        id: `sim-decline-${declineCounter}`,
        targetUid: uid,
        sourceUid: request.sourceUid,
        createdAt: new Date().toISOString(),
      })
    }
    return { ok: true }
  }),
  route("POST", "/api/v5/account-merge/decline-all", (ctx) => {
    const uid = actingUid(ctx)
    let count = 0
    for (const r of requests) {
      if (r.targetUid === uid && advance(r).status === "pending") {
        r.status = "cancelled"
        count += 1
        if (
          ctx.body &&
          ctx.body.forGood === true &&
          !declines.some(
            (d) => d.targetUid === uid && d.sourceUid === r.sourceUid
          )
        ) {
          declineCounter += 1
          declines.push({
            id: `sim-decline-${declineCounter}`,
            targetUid: uid,
            sourceUid: r.sourceUid,
            createdAt: new Date().toISOString(),
          })
        }
      }
    }
    return { ok: true, declined: count }
  }),
  route("GET", "/api/v5/account-merge/declines", (ctx) => {
    const uid = actingUid(ctx)
    return {
      declines: declines
        .filter((d) => d.targetUid === uid)
        .map((d) => {
          const src = accountFor(d.sourceUid)
          return {
            id: d.id,
            email: src.email,
            displayName: src.displayName,
            createdAt: d.createdAt,
          }
        })
        .reverse(),
    }
  }),
  route("DELETE", "/api/v5/account-merge/declines/:id", (ctx) => {
    const uid = actingUid(ctx)
    const idx = declines.findIndex(
      (d) => d.id === ctx.params.id && d.targetUid === uid
    )
    if (idx < 0) return coded(404, "account_merge_not_found", "Not found")
    declines.splice(idx, 1)
    return { ok: true }
  }),
]
