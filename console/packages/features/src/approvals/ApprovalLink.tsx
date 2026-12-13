import { For, Show } from "solid-js";
import { approvalOutcome, queryKeys, toolApprovalAPI } from "@heyditto/api-client";
import { APIError, useAuth, useQuery } from "@heyditto/console-core";
import { Chip, type ChipTone, LoadingRows, Pill, QueryView } from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";
import { ApprovalDetails } from "./ApprovalHistory";
import { canAlwaysApprove, approvalLabel, useApprovalDecision } from "./useApprovalDecision";

/**
 * The call an approval link points at.
 *
 * An agent that hit the gate hands its user `…/approvals?id=<id>`; this is what
 * they land on. It works for a call in any state — a link read an hour later
 * should say "already approved" with the result, not 404 — and the server only
 * returns it to someone who could have decided it.
 */
export function ApprovalLink(props: { id: string }) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const call = useQuery(() => ({
    queryKey: [...queryKeys.toolApproval(props.id), auth.user()?.userID],
    queryFn: () => toolApprovalAPI.get(props.id),
    // Only a held call can change under the reader; a settled one is final.
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 15_000 : false),
  }));
  const { decidingId, run, confirmAllow } = useApprovalDecision(
    () => void invalidate(["tool-approvals"]),
  );

  return (
    <QueryView
      query={call}
      scope={() => JSON.stringify([auth.user()?.userID, props.id])}
      loading={<LoadingRows rows={2} />}
      errorTitle="Couldn’t open this approval"
      errorBack={
        <Show when={call.error instanceof APIError && call.error.status === 404}>
          <div class="stack-sm">
            <p>
              Signed in as {auth.user()?.email}. This link may be invalid or belong to another
              account. Use the personal endpoint owner’s account or an active organization owner or
              admin account. Changing workspaces won’t switch accounts.
            </p>
            <For each={auth.accounts().filter((account) => !account.active)}>
              {(account) => (
                <Pill size="sm" onClick={() => void auth.switchAccount(account.userID)}>
                  Switch to {account.email}
                </Pill>
              )}
            </For>
            <p>
              To sign in with another account, choose Add account in the account menu. This link
              will stay open.
            </p>
          </div>
        </Show>
      }
    >
      {(data) => {
        const approval = () => data();
        const outcome = () => approvalOutcome(approval());
        return (
          <div class="panel stack-sm" data-testid="approval-link">
            <div class="between">
              <strong>{approvalLabel(approval())}</strong>
              <Chip tone={outcome().tone as ChipTone}>{outcome().label}</Chip>
            </div>
            <span class="tiny mono approval-summary">
              {approval().summary || approval().toolName}
            </span>
            <Show when={approval().status === "pending"}>
              <p class="tiny muted">
                This was held and has not run. Approving runs just this tool — it does not resume
                the agent that asked.
              </p>
              <div class="cluster">
                <Pill
                  size="sm"
                  disabled={!!decidingId()}
                  busy={decidingId() === approval().id}
                  onClick={() => confirmAllow(approval())}
                >
                  Approve once
                </Pill>
                <Show when={canAlwaysApprove(approval())}>
                  <Pill
                    size="sm"
                    tone="ghost"
                    disabled={!!decidingId()}
                    onClick={() => confirmAllow(approval(), true)}
                  >
                    Always approve
                  </Pill>
                </Show>
                <Pill
                  size="sm"
                  tone="ghost"
                  disabled={!!decidingId()}
                  onClick={() => run(approval(), false)}
                >
                  Don't run
                </Pill>
              </div>
            </Show>
            <ApprovalDetails approval={approval()} />
          </div>
        );
      }}
    </QueryView>
  );
}
