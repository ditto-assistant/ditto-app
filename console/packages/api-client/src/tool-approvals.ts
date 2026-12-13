import { APIError, fetchDitto } from "@heyditto/console-core";
import type { ToolApproval, ToolApprovalConfirmation } from "./types";

const enc = encodeURIComponent;

/**
 * Tool approvals: gated tool calls held for a human.
 *
 * A destructive, outbound or configuration-changing tool called through an
 * endpoint does not run. It parks, and the caller — usually a coding agent on
 * someone's machine — is told the call was queued and continues without it.
 *
 * **Approving does not resume anything.** The request that parked the call is
 * over, and on a Code Mode endpoint the sandboxed script that made it has
 * finished and its workspace has been discarded. Approving runs that one tool
 * and records the result. Copy implying the agent picks up where it left off is
 * wrong, and this is the surface most likely to get that wrong, because a
 * console operator is watching an endpoint rather than a conversation.
 */

function normalizeApproval(raw: Partial<ToolApproval>): ToolApproval {
  return {
    id: raw.id ?? "",
    ...(raw.requiresPasskey ? { requiresPasskey: true } : {}),
    status: raw.status ?? "pending",
    surface: raw.surface ?? "",
    endpointId: raw.endpointId ?? "",
    companyId: raw.companyId ?? "",
    sessionId: raw.sessionId ?? "",
    requestId: raw.requestId ?? "",
    seq: raw.seq ?? 0,
    toolName: raw.toolName ?? "",
    toolTitle: raw.toolTitle ?? "",
    mcpServerId: raw.mcpServerId ?? "",
    summary: raw.summary ?? "",
    tier: raw.tier ?? "gated",
    tierSource: raw.tierSource ?? "heuristic",
    resolution: raw.resolution ?? "",
    // Both are omitempty on the wire: absent means "the same person as the
    // row's owner" for the caller, and "nobody yet" for the decider.
    calledByUid: raw.calledByUid ?? "",
    decidedByUid: raw.decidedByUid ?? "",
    arguments: raw.arguments,
    result: raw.result,
    error: raw.error ?? "",
    createdAt: raw.createdAt ?? "",
    expiresAt: raw.expiresAt ?? "",
    executedAt: raw.executedAt,
    ...(raw.confirmation ? { confirmation: normalizeConfirmation(raw.confirmation) } : {}),
  };
}

function normalizeConfirmation(raw: Partial<ToolApprovalConfirmation>): ToolApprovalConfirmation {
  return {
    status: raw.status ?? "awaiting_confirmation",
    proposalId: raw.proposalId ?? "",
    confirmerUid: raw.confirmerUid ?? "",
    appName: raw.appName ?? "",
    actionName: raw.actionName ?? "",
    expiresAt: raw.expiresAt ?? "",
    confirmedByUid: raw.confirmedByUid ?? "",
    confirmedAt: raw.confirmedAt ?? "",
    approvePath: raw.approvePath ?? "",
    denyPath: raw.denyPath ?? "",
  };
}

/** Approved, but waiting on a second confirmation before it runs. */
export function isAwaitingConfirmation(approval: ToolApproval): boolean {
  return approval.status === "awaiting_confirmation";
}

/**
 * When this row stops being decidable, if it ever does: the second
 * confirmation's deadline for an approved call still waiting on it, else the
 * organization's expiry on a pending call. Undefined for a row that waits
 * until someone decides.
 */
export function approvalDeadline(approval: ToolApproval): string | undefined {
  if (isAwaitingConfirmation(approval)) return approval.confirmation?.expiresAt || undefined;
  if (approval.status === "pending") return approval.expiresAt || undefined;
  return undefined;
}

/**
 * Whether the server's classification came from the tool itself or from Ditto
 * guessing. An operator deciding whether to allow a delete deserves to know
 * which — "the server says this is destructive" and "this is called delete_*"
 * are not the same evidence.
 */
export function tierSourceLabel(source: string): string {
  switch (source) {
    case "annotations":
      return "the server declared it";
    case "catalog":
      return "a Ditto tool";
    default:
      return "inferred from its name";
  }
}

/**
 * The history's filter chips. Each is a server-side filter, not a client one:
 * the history is paged, and filtering a page would hide matches on the next.
 */
export const APPROVAL_HISTORY_FILTERS = [
  { value: "all", label: "All calls" },
  { value: "sensitive", label: "Sensitive" },
  { value: "approved", label: "Approved" },
  { value: "auto", label: "Auto-ran" },
  { value: "declined", label: "Declined" },
  { value: "failed", label: "Failed" },
] as const;

export type ApprovalHistoryFilter = (typeof APPROVAL_HISTORY_FILTERS)[number]["value"];

function historyFilterQuery(filter: ApprovalHistoryFilter): string {
  switch (filter) {
    case "sensitive":
      return "&sensitive=1";
    case "approved":
      return "&resolution=approved";
    case "auto":
      // Everything that ran without a person: reads, pre-authorized and warn.
      return `&resolution=${enc("auto,auto_allowed,warn")}`;
    case "declined":
      return `&status=${enc("rejected,expired")}`;
    case "failed":
      return "&status=failed";
    default:
      return "";
  }
}

/** What a history row says happened, in the words a person would use. */
export function approvalOutcome(approval: ToolApproval): {
  label: string;
  tone: string;
} {
  switch (approval.status) {
    case "pending":
      return { label: "waiting for you", tone: "coral" };
    case "awaiting_confirmation":
      // Approved, and still not run: never a shade of "done".
      return { label: "needs a second confirmation", tone: "coral" };
    case "applying":
      return { label: "running", tone: "blue" };
    case "rejected":
      return { label: "declined", tone: "paper" };
    case "expired":
      return { label: "expired", tone: "paper" };
    case "failed":
      return { label: "failed", tone: "amber" };
  }
  switch (approval.resolution) {
    case "approved":
      return { label: "approved", tone: "green" };
    case "auto_allowed":
      return { label: "always allowed", tone: "green" };
    case "warn":
      return { label: "ran (warn mode)", tone: "amber" };
    default:
      return { label: "ran", tone: "paper" };
  }
}

/**
 * Group pending calls into the decisions a person actually makes (DITTO-254).
 *
 * One agent turn can queue twelve `jira__edit_issue` calls across several
 * `run_code` scripts; to the person deciding that is one decision, not twelve
 * clicks. The key is deliberately conservative — same session, same endpoint,
 * same tool, same tier — so "Approve all" never sweeps in an unrelated agent's
 * call or a different kind of action. A row with no session falls back to its
 * request, and a row with neither stands alone rather than sharing an ""
 * bucket with every other such row.
 *
 * Groups keep the queue's order (newest first, by each group's newest call);
 * calls within a group read in the order they were made.
 */
export function groupApprovalsForDecision(approvals: ToolApproval[]): ToolApproval[][] {
  const groups = new Map<string, ToolApproval[]>();
  for (const approval of approvals) {
    const key = approvalDecisionKey(approval);
    const existing = groups.get(key);
    if (existing) existing.push(approval);
    else groups.set(key, [approval]);
  }
  return [...groups.values()].map((group) =>
    [...group].sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) ||
        a.requestId.localeCompare(b.requestId) ||
        a.seq - b.seq,
    ),
  );
}

/** The grouping key of one call; stable across refetches, so it can key rendered rows. */
export function approvalDecisionKey(approval: ToolApproval): string {
  const origin = approval.sessionId
    ? `session:${approval.sessionId}`
    : approval.requestId
      ? `request:${approval.requestId}`
      : `solo:${approval.id}`;
  return [origin, approval.endpointId, approval.toolName, approval.tier].join("\u0000");
}

/** One call's outcome inside a batch decision. */
export interface ToolApprovalDecisionResult {
  id: string;
  approval?: ToolApproval;
  /** Why this call was not decided or did not run, in words a person can read. */
  error?: string;
}

/**
 * A queue plus whether this caller may act on it.
 *
 * Reading is wider than deciding on an organization endpoint — an active member
 * may see what is held, only the endpoint's owner and the organization's
 * managers may release it — so the server reports `canDecide` alongside the
 * rows. A client that ignores it renders buttons the API answers 404 to.
 */
export interface ToolApprovalQueue {
  approvals: ToolApproval[];
  canDecide: boolean;
}

export const toolApprovalAPI = {
  /** Pending approvals for an organization (managers), or your own when companyId is "". */
  async list(companyId: string): Promise<ToolApprovalQueue> {
    const query = companyId ? `?company=${enc(companyId)}` : "";
    const res = await fetchDitto<{
      approvals?: Partial<ToolApproval>[];
      canDecide?: boolean;
    }>(`/api/v5/tool-approvals${query}`);
    return {
      approvals: (res.approvals ?? []).map(normalizeApproval),
      // Absent means the server did not say; the safe reading of "I do not know
      // whether you may decide" is that you may not.
      canDecide: res.canDecide ?? false,
    };
  },

  /** Pending approvals from one endpoint, for the badge on its detail page. */
  async listForEndpoint(endpointId: string): Promise<ToolApproval[]> {
    const res = await fetchDitto<{ approvals?: Partial<ToolApproval>[] }>(
      `/api/v5/tool-approvals?endpoint=${enc(endpointId)}`,
    );
    return (res.approvals ?? []).map(normalizeApproval);
  },

  /**
   * Every call made through the endpoints you may decide for — held, approved,
   * declined, auto-run — newest first, with arguments and results. `before` is
   * the previous page's `nextBefore`.
   */
  async history(input: {
    companyId: string;
    filter: ApprovalHistoryFilter;
    before?: string;
  }): Promise<{ approvals: ToolApproval[]; nextBefore: string }> {
    const scope = input.companyId ? `&company=${enc(input.companyId)}` : "";
    const before = input.before ? `&before=${enc(input.before)}` : "";
    const res = await fetchDitto<{
      approvals?: Partial<ToolApproval>[];
      nextBefore?: string;
    }>(
      `/api/v5/tool-approvals/history?limit=50${scope}${historyFilterQuery(input.filter)}${before}`,
    );
    return {
      approvals: (res.approvals ?? []).map(normalizeApproval),
      nextBefore: res.nextBefore ?? "",
    };
  },

  /** One row in any state: the page an approval link opens. */
  async get(id: string): Promise<ToolApproval> {
    return normalizeApproval(
      await fetchDitto<Partial<ToolApproval>>(`/api/v5/tool-approvals/${enc(id)}`),
    );
  },

  /**
   * Run this one tool now. The server claims the row before executing, so a
   * double submit answers 409 rather than sending the side effect twice.
   *
   * `always` also adds the tool to its endpoint's always-allow list, so the next
   * call runs without stopping here. It applies to that endpoint only.
   */
  async approve(id: string, options?: { always?: boolean }): Promise<ToolApproval> {
    return normalizeApproval(
      await fetchDitto<Partial<ToolApproval>>(`/api/v5/tool-approvals/${enc(id)}/approve`, {
        method: "POST",
        ...(options?.always ? { body: { always: true } } : {}),
      }),
    );
  },

  /**
   * Decide a group at once: "Approve all" / "Deny all".
   *
   * The server decides every id exactly as its own approve/reject would — same
   * authorization, same claim, one recorded decision per call — and runs the
   * approved ones concurrently, so the person clicks once and waits once. Each
   * call reports its own outcome: one failed tool does not hide the others.
   *
   * A backend that predates the batch route answers 404; the same decisions are
   * then made one call at a time, concurrently, so the console can ship first.
   */
  async decideMany(
    ids: string[],
    decision: "approve" | "reject",
  ): Promise<ToolApprovalDecisionResult[]> {
    try {
      const res = await fetchDitto<{
        results?: {
          id?: string;
          approval?: Partial<ToolApproval>;
          error?: { message?: string };
        }[];
      }>(`/api/v5/tool-approvals/decide`, {
        method: "POST",
        body: { ids, decision },
      });
      return (res.results ?? []).map((result) => ({
        id: result.id ?? "",
        ...(result.approval ? { approval: normalizeApproval(result.approval) } : {}),
        ...(result.error ? { error: result.error.message || "could not be decided" } : {}),
      }));
    } catch (cause) {
      if (!(cause instanceof APIError) || (cause.status !== 404 && cause.status !== 405)) {
        throw cause;
      }
    }
    const settled = await Promise.allSettled(
      ids.map((id) =>
        decision === "approve" ? toolApprovalAPI.approve(id) : toolApprovalAPI.reject(id),
      ),
    );
    return settled.map((outcome, i) =>
      outcome.status === "fulfilled"
        ? { id: ids[i]!, approval: outcome.value }
        : {
            id: ids[i]!,
            error:
              outcome.reason instanceof Error ? outcome.reason.message : "could not be decided",
          },
    );
  },

  /**
   * Answer the second confirmation an approved call is waiting on, through the
   * existing connected-app action routes the server named. Only its confirmer
   * may; anyone else gets 403/404 from the server.
   */
  async confirmNested(approval: ToolApproval, decision: "approve" | "deny"): Promise<void> {
    const path =
      decision === "approve" ? approval.confirmation?.approvePath : approval.confirmation?.denyPath;
    // Only ever the server's own connected-app action route, never an
    // arbitrary URL that happened to be in a row.
    if (
      !path ||
      !/^\/api\/v2\/users\/[^/]+\/composio\/actions\/[^/]+\/(approve|deny)$/.test(path)
    ) {
      throw new Error("This confirmation can no longer be answered here");
    }
    await fetchDitto<unknown>(path, { method: "POST" });
  },

  /** The tool never runs. */
  async reject(id: string): Promise<ToolApproval> {
    return normalizeApproval(
      await fetchDitto<Partial<ToolApproval>>(`/api/v5/tool-approvals/${enc(id)}/reject`, {
        method: "POST",
      }),
    );
  },
};
