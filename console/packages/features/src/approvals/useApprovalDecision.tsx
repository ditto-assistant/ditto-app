import { createSignal } from "solid-js";
import { createMutation } from "@tanstack/solid-query";
import {
  type ToolApproval,
  type ToolApprovalDecisionResult,
  toolApprovalAPI,
} from "@heyditto/api-client";
import { formatDateTime } from "@heyditto/console-core";
import { confirm, errorMessage, toast } from "@heyditto/console-ui";

// One decision at a time for the whole page. The queue and an approval link can
// show the same call, and a per-instance guard would let both send it. (The
// server claims atomically and answers the second with a 409; this keeps the
// second request from being made at all.)
const [decidingId, setDecidingId] = createSignal<string | null>(null);

export function canAlwaysApprove(call: ToolApproval): boolean {
  return (
    call.status === "pending" &&
    !!call.endpointId &&
    !call.requiresPasskey &&
    call.surface !== "computer" &&
    call.toolName !== "personal_github_submit_review" &&
    /^[a-z0-9_.-]{1,128}$/i.test(call.toolName) &&
    !/^mcp__ditto__/i.test(call.toolName)
  );
}

export function approvalLabel(approval: ToolApproval): string {
  return approval.toolTitle || approval.toolName;
}

/**
 * Deciding one held call, shared by the queue and by the page an approval link
 * opens, so the two cannot drift on what "Allow" promises.
 *
 * Nothing here resumes the run that held the call: by the time a person is
 * deciding, that request is over. Approving runs this one tool.
 */
export function useApprovalDecision(onSettled: () => void) {
  const decide = createMutation(() => ({
    mutationFn: (input: { id: string; allow: boolean; always: boolean }) =>
      !input.allow
        ? toolApprovalAPI.reject(input.id)
        : input.always
          ? toolApprovalAPI.approve(input.id, { always: true })
          : toolApprovalAPI.approve(input.id),
    onSuccess: (approval: ToolApproval, input: { id: string; allow: boolean; always: boolean }) => {
      const label = approvalLabel(approval);
      if (approval.status === "failed") {
        // Allowed, and it still failed. Deliberately not retried: a write whose
        // outcome is unknown is how one approval becomes two side effects.
        toast.error(approval.error ? `${label} failed: ${approval.error}` : `${label} failed`);
      } else if (approval.status === "rejected") {
        toast.success(`${label} was not run`);
      } else if (approval.status === "awaiting_confirmation") {
        // Approved, and the app still refused to run it unconfirmed
        // (DITTO-1337). Saying "ran" here is the bug this branch exists for.
        toast.error(
          `${label} has not run yet: it needs a second confirmation${confirmationDeadline(approval)}`,
        );
      } else if (approval.status === "applying") {
        toast.success(`${label} is still running`);
      } else if (approval.status !== "applied") {
        toast.error(`${label} is now ${approval.status}`);
      } else if (input.always) {
        toast.success(`${label} ran, and will run without asking on this endpoint`);
      } else {
        toast.success(`${label} ran`);
      }
      onSettled();
    },
    onError: (cause: unknown) => {
      toast.error(errorMessage(cause));
      onSettled();
    },
  }));

  const run = async (approval: ToolApproval, allow: boolean, always = false) => {
    if (decidingId()) {
      // Never drop a confirmed decision silently: the person pressed a button
      // and is owed an answer.
      const message = "Another approval decision is still in progress — try again in a moment";
      if (allow) throw new Error(message);
      toast.error(message);
      return;
    }
    setDecidingId(approval.id);
    await decide
      .mutateAsync({ id: approval.id, allow, always })
      .catch((cause: unknown) => {
        if (allow) throw new Error(errorMessage(cause));
      })
      .finally(() => setDecidingId(null));
  };

  const confirmAllow = (approval: ToolApproval, always = false): void => {
    void confirm({
      title: always
        ? `Always approve ${approvalLabel(approval)}?`
        : `Run ${approvalLabel(approval)}?`,
      danger: true,
      confirmLabel: always ? "Confirm always approve" : "Run it",
      body: (
        <div class="stack-sm">
          <p class="mono tiny">{approval.summary || approval.toolName}</p>
          <p>
            This runs the tool now, on its own. It does not resume whatever the agent was doing —
            that run has already finished.
          </p>
          {always ? (
            <p>
              Future calls to <strong>{approval.toolName}</strong> on{" "}
              {approval.companyId ? "organization" : "personal"} endpoint{" "}
              <code>{approval.endpointId}</code> skip this approval for every caller, even with
              different arguments. Other tools and endpoints keep their policies. Required
              confirmations still apply. Review or remove the rule in the endpoint’s Tools settings.
            </p>
          ) : null}
        </div>
      ),
      onConfirm: async () => {
        await run(approval, true, always);
      },
    });
  };

  /**
   * Decide a whole group with one click (DITTO-254). Each call is still its
   * own decision on the server; the toast reports how many ran, failed or were
   * not run, so a partial outcome is never presented as a clean one.
   */
  const runAll = async (groupKey: string, group: ToolApproval[], allow: boolean) => {
    if (decidingId()) {
      const message = "Another approval decision is still in progress — try again in a moment";
      if (allow) throw new Error(message);
      toast.error(message);
      return;
    }
    setDecidingId(groupKey);
    await toolApprovalAPI
      .decideMany(
        group.map((approval) => approval.id),
        allow ? "approve" : "reject",
      )
      .then((results) => reportBatch(group, results, allow))
      .catch((cause: unknown) => {
        if (allow) throw new Error(errorMessage(cause));
        toast.error(errorMessage(cause));
      })
      .finally(() => {
        setDecidingId(null);
        onSettled();
      });
  };

  const confirmAllowAll = (groupKey: string, group: ToolApproval[]): void => {
    const shown = group.slice(0, 5);
    void confirm({
      title: `Run all ${group.length} ${approvalLabel(group[0]!)} calls?`,
      danger: true,
      confirmLabel: `Run all ${group.length}`,
      body: (
        <div class="stack-sm">
          <ul class="stack-sm">
            {shown.map((approval) => (
              <li class="mono tiny">{approval.summary || approval.toolName}</li>
            ))}
          </ul>
          {group.length > shown.length ? (
            <p class="tiny muted">and {group.length - shown.length} more with the same tool</p>
          ) : null}
          <p>
            Each call runs now, on its own, with the arguments shown above. This does not resume
            whatever the agent was doing — that run has already finished.
          </p>
        </div>
      ),
      onConfirm: async () => {
        await runAll(groupKey, group, true);
      },
    });
  };

  return { decidingId, run, confirmAllow, runAll, confirmAllowAll };
}

function reportBatch(group: ToolApproval[], results: ToolApprovalDecisionResult[], allow: boolean) {
  const label = approvalLabel(group[0]!);
  // Only the terminal status the decision asked for counts as done.
  const settled = allow ? "applied" : "rejected";
  let done = 0;
  const notDecided: string[] = [];
  const unconfirmed: string[] = [];
  let awaiting = 0;
  for (const result of results) {
    const status = result.approval?.status;
    if (result.error || !result.approval) {
      notDecided.push(result.error || "could not be decided");
    } else if (status === "awaiting_confirmation") {
      // Approved, not run: the app wants a second confirmation first.
      awaiting++;
    } else if (status === "failed") {
      // Allowed, and the tool errored. Its effect is unknown, so say so rather
      // than "did not run"; it is never retried, for the same reason as one call.
      unconfirmed.push(result.approval.error || "failed");
    } else if (status === settled) {
      done++;
    } else {
      notDecided.push(status === "applying" ? "still running" : `now ${status}`);
    }
  }
  // Every id sent must come back with an outcome; a short or empty response is
  // not a success.
  const missing = group.length - results.length;
  for (let i = 0; i < missing; i++) notDecided.push(`${missing} returned no outcome`);

  const verb = allow ? "ran" : "were not run";
  if (notDecided.length === 0 && unconfirmed.length === 0 && awaiting === 0 && done > 0) {
    toast.success(
      done === 1 ? `${label} ${allow ? "ran" : "was not run"}` : `${done} ${label} calls ${verb}`,
    );
    return;
  }
  const parts = [`${done} of ${group.length} ${label} calls ${verb}`];
  if (awaiting > 0)
    parts.push(
      `${awaiting} approved but not run yet — each needs a second confirmation${confirmationDeadline(
        results.find((r) => r.approval?.status === "awaiting_confirmation")!.approval!,
      )}`,
    );
  if (unconfirmed.length > 0)
    parts.push(`${unconfirmed.length} failed and may have partly run — ${unconfirmed[0]}`);
  if (notDecided.length > 0) parts.push(`${notDecided.length} not decided — ${notDecided[0]}`);
  toast.error(parts.join("; "));
}

function confirmationDeadline(approval: ToolApproval): string {
  const expiresAt = approval.confirmation?.expiresAt;
  return expiresAt ? ` before ${formatDateTime(expiresAt)}` : "";
}
