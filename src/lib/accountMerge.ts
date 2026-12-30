/**
 * Pure rules for the account merge wizard (DITTO-2670): the per-Space plan
 * and its defaults, the typed confirmation, which step may continue, and the
 * create-then-approve run. Kept free of Solid and fetch so the decisions that
 * protect someone's data are tested on their own.
 */
import type {
  AccountMergePreview,
  AccountMergeRequest,
  MergeAccount,
  MergePlan,
  MergeSourceSpace,
} from "@/api/accountMerge"
import { MERGE_INTO_MAIN } from "@/api/spaceMerge"
import type { Result } from "@/types/common"

/** The backend's limit on a moved personal Space's new name. */
export const MERGE_SPACE_NAME_MAX = 120

/** One source Space's choice, as the wizard edits it. */
export interface SpaceChoice {
  action: "move" | "merge"
  /** "main" or one of the target's own Space app ids (merge only). */
  into: string
  /** The new Space's name when the personal Space moves. */
  name: string
}

/** Keyed by the source Space's `source` ("main" or its app id). */
export type SpaceChoices = Record<string, SpaceChoice>

/** What the personal Space is called when it arrives as a Space of its own. */
export function personalSpaceDefaultName(
  account: Pick<MergeAccount, "displayName" | "email">
): string {
  const who = account.displayName.trim() || account.email.trim()
  return who ? `${who}'s personal Space` : "Personal Space"
}

/**
 * The defaults: the personal Space combines with the target's personal
 * Space, every other Space arrives whole and keeps its name. The backend's
 * `defaultPlan` wins where it says something, so both sides agree.
 */
export function defaultSpaceChoices(
  preview: Pick<AccountMergePreview, "spaces" | "defaultPlan" | "account">
): SpaceChoices {
  const planned = new Map(preview.defaultPlan.spaces.map((p) => [p.source, p]))
  const fallbackName = personalSpaceDefaultName(preview.account)
  const choices: SpaceChoices = {}
  for (const space of preview.spaces) {
    const plan = planned.get(space.source)
    if (space.main) {
      choices[space.source] = {
        action: plan?.action ?? "merge",
        into: plan?.into || MERGE_INTO_MAIN,
        name: plan?.name?.trim() || fallbackName,
      }
    } else {
      choices[space.source] = {
        action: plan?.action ?? "move",
        into: plan?.into || MERGE_INTO_MAIN,
        name: "",
      }
    }
  }
  return choices
}

export type PlanIssue = "name_required" | "name_too_long"

/** Problems that keep the plan from being sent, per source Space. */
export function planIssues(
  spaces: readonly MergeSourceSpace[],
  choices: SpaceChoices
): Record<string, PlanIssue> {
  const issues: Record<string, PlanIssue> = {}
  for (const space of spaces) {
    const choice = choices[space.source]
    if (!space.main || choice?.action !== "move") continue
    const name = choice.name.trim()
    if (!name) issues[space.source] = "name_required"
    else if (name.length > MERGE_SPACE_NAME_MAX)
      issues[space.source] = "name_too_long"
  }
  return issues
}

/**
 * The plan the backend receives. Every source Space is decided exactly once.
 * A merge into a Space the target does not own (or that this device cannot
 * see) falls back to the target's personal Space, the one destination that
 * always exists.
 */
export function buildMergePlan(
  spaces: readonly MergeSourceSpace[],
  choices: SpaceChoices,
  targetSpaceIDs: readonly string[]
): MergePlan {
  const allowed = new Set([MERGE_INTO_MAIN, ...targetSpaceIDs])
  return {
    spaces: spaces.map((space) => {
      const choice = choices[space.source]
      const action = choice?.action ?? (space.main ? "merge" : "move")
      if (action === "merge") {
        const into = choice?.into && allowed.has(choice.into) ? choice.into : ""
        return {
          source: space.source,
          action,
          into: into || MERGE_INTO_MAIN,
        }
      }
      if (space.main) {
        return {
          source: space.source,
          action,
          name: choice?.name.trim() || undefined,
        }
      }
      return { source: space.source, action }
    }),
  }
}

/**
 * The typed confirmation string required before merging/deleting an account:
 * the account's email when present, otherwise its display name, otherwise
 * "DELETE" (matches backend `accountMergeConfirmTarget`).
 */
export function confirmTargetForMergeAccount(
  account:
    | { email?: string | null; displayName?: string | null }
    | null
    | undefined
): string {
  const email = account?.email?.trim()
  if (email) return email
  const displayName = account?.displayName?.trim()
  if (displayName) return displayName
  return "DELETE"
}

/** The typed confirmation: the source account's confirmation target, any letter case. */
export function emailsMatch(typed: string, target: string): boolean {
  const want = target.trim().toLowerCase()
  return want !== "" && typed.trim().toLowerCase() === want
}

/** A Space name typed to confirm a Space merge, in any letter case. */
export function spaceNameMatches(typed: string, name: string): boolean {
  const want = name.trim().toLowerCase()
  return want !== "" && typed.trim().toLowerCase() === want
}

export type WizardStep = "accounts" | "spaces" | "review"

export interface WizardGate {
  /** The other account is chosen (a signed-in account or a typed email). */
  hasOtherAccount: boolean
  /** The source's preview loaded. */
  previewReady: boolean
  /** The source has blockers. */
  blocked: boolean
  /** Every Space choice is valid. */
  planValid: boolean
  /** The typed email matches the source account. */
  confirmed: boolean
  /** Private chats would be deleted and the person hasn't agreed to it. */
  privateChatsUnconfirmed?: boolean
  /** A create or approve call is in flight. */
  running: boolean
}

/** Whether the step's primary button may go on. */
export function canContinue(step: WizardStep, gate: WizardGate): boolean {
  switch (step) {
    case "accounts":
      return gate.hasOtherAccount
    // Every later step still needs the other account: a restored draft can
    // come back after its sign-in on this device ended.
    case "spaces":
      return (
        gate.hasOtherAccount &&
        gate.previewReady &&
        !gate.blocked &&
        gate.planValid
      )
    case "review":
      return (
        gate.hasOtherAccount &&
        gate.previewReady &&
        !gate.blocked &&
        gate.planValid &&
        gate.confirmed &&
        !gate.privateChatsUnconfirmed &&
        !gate.running
      )
  }
}

/**
 * Why the last step can't run yet, or undefined when it can. The wizard says
 * this rather than ignoring a submit: a disabled-looking button that does
 * nothing on click (or Enter) left people with no reason (DITTO-2957).
 */
export type ReviewBlockReason =
  | "other_account"
  | "preview"
  | "blocked"
  | "plan"
  | "private_chats"
  | "confirm"
  | "running"

export function reviewBlockReason(
  gate: WizardGate
): ReviewBlockReason | undefined {
  if (gate.running) return "running"
  if (!gate.hasOtherAccount) return "other_account"
  if (!gate.previewReady) return "preview"
  if (gate.blocked) return "blocked"
  if (!gate.planValid) return "plan"
  if (gate.privateChatsUnconfirmed) return "private_chats"
  if (!gate.confirmed) return "confirm"
  return undefined
}

/**
 * Both accounts signed in on this device: the app approves for the target
 * right after the source asks, so the person does it once. Otherwise the
 * request waits for the target to approve from its own Settings.
 */
export type MergeRunMode = "both_on_device" | "source_only"

export function mergeRunMode(targetSignedIn: boolean): MergeRunMode {
  return targetSignedIn ? "both_on_device" : "source_only"
}

export type MergeRunOutcome =
  | { ok: true; outcome: "merged"; request: AccountMergeRequest }
  | {
      ok: true
      outcome: "awaiting_target"
      requestId: string
      /** Absent when an earlier attempt created the request. */
      request?: AccountMergeRequest
    }
  | {
      ok: false
      phase: "create" | "approve"
      error: Error
      /** Set when the request exists and only its approval failed. */
      requestId?: string
    }

/**
 * Creates the request as the source (unless an earlier attempt already did),
 * then approves it as the target when the target is signed in here. Nothing
 * is moved until approve succeeds, and the backend does that in one
 * transaction, so a failure at either step leaves both accounts as they were.
 */
export async function runAccountMerge(options: {
  existingRequestId?: string
  create: () => Promise<Result<AccountMergeRequest>>
  approve: ((id: string) => Promise<Result<AccountMergeRequest>>) | null
}): Promise<MergeRunOutcome> {
  let requestId = options.existingRequestId
  let created: AccountMergeRequest | undefined
  if (!requestId) {
    const result = await options.create()
    if (result.err) return { ok: false, phase: "create", error: result.err }
    created = result.ok as AccountMergeRequest
    requestId = created.id
  }
  // The other account isn't signed in here (any more): the request waits
  // for it to approve from its own Settings, whichever attempt created it.
  if (!options.approve)
    return { ok: true, outcome: "awaiting_target", requestId, request: created }
  const approved = await options.approve(requestId)
  if (approved.err)
    return { ok: false, phase: "approve", error: approved.err, requestId }
  return {
    ok: true,
    outcome: "merged",
    request: approved.ok as AccountMergeRequest,
  }
}

/** Requests worth showing: live ones, and ones that finished in the last week. */
export function visibleMergeRequests(
  requests: readonly AccountMergeRequest[],
  now = Date.now()
): AccountMergeRequest[] {
  const week = 7 * 24 * 60 * 60 * 1000
  return requests.filter((request) => {
    if (request.status === "pending") return Date.parse(request.expiresAt) > now
    if (request.status === "running") return true
    if (request.status === "failed") {
      const done = Date.parse(request.completedAt ?? "")
      return Number.isNaN(done) || now - done < week
    }
    return false
  })
}

/** Finished merges, newest first: the account's record of what came into it. */
export function mergeHistory(
  requests: readonly AccountMergeRequest[]
): AccountMergeRequest[] {
  return requests
    .filter((request) => request.status === "completed")
    .sort(
      (a, b) =>
        (Date.parse(b.completedAt ?? "") || 0) -
        (Date.parse(a.completedAt ?? "") || 0)
    )
}

/** Incoming pending requests, newest first. */
export function incomingPendingMergeRequests(
  requests: readonly AccountMergeRequest[],
  now = Date.now()
): AccountMergeRequest[] {
  return visibleMergeRequests(requests, now)
    .filter((r) => r.role === "target" && r.status === "pending")
    .sort((a, b) => {
      const timeB =
        Date.parse(b.sourceApprovedAt ?? "") || Date.parse(b.expiresAt) || 0
      const timeA =
        Date.parse(a.sourceApprovedAt ?? "") || Date.parse(a.expiresAt) || 0
      return timeB - timeA
    })
}

/**
 * What an open request locks: another account merge can't start while this
 * account has an outgoing pending request, a running merge, or one waiting to
 * finish again. Incoming pending requests from other accounts never lock
 * starting your own merge, and Spaces shouldn't be rearranged while an account
 * merge is running.
 */
export function mergeLocks(
  requests: readonly AccountMergeRequest[],
  now = Date.now()
): {
  accountMergeOpen: boolean
  accountMergeRunning: boolean
} {
  return {
    accountMergeOpen: requests.some(
      (r) =>
        // Only this account's own outgoing pending request locks starting
        // another; an incoming pending request never blocks your own merge.
        // An expired request is hidden (visibleMergeRequests), so it must
        // not lock anything the person can't see to cancel.
        (r.role === "source" &&
          r.status === "pending" &&
          Date.parse(r.expiresAt) > now) ||
        r.status === "running" ||
        // As long as it is shown (visibleMergeRequests), with its retry.
        (r.status === "failed" &&
          r.errorCode === "finish_failed" &&
          visibleMergeRequests([r], now).length > 0)
    ),
    accountMergeRunning: requests.some((r) => r.status === "running"),
  }
}
