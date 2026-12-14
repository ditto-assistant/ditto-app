import { Show } from "solid-js";
import {
  approvalDecisionKey,
  groupApprovalsForDecision,
  inferenceAPI,
  isAwaitingConfirmation,
  queryKeys,
  toolApprovalAPI,
  tierSourceLabel,
} from "@heyditto/api-client";
import {
  Chip,
  EmptyState,
  KeyedFor,
  LoadingRows,
  Notice,
  Pill,
  QueryView,
} from "@heyditto/console-ui";
import { ShieldCheck } from "lucide-solid";
import { useInvalidate } from "../hooks";
import { createRetainedQuery, useQuery, useAuth } from "@heyditto/console-core";
import { ApprovalDetails, DeadlineChip } from "./ApprovalHistory";
import { AwaitingConfirmation } from "./AwaitingConfirmation";
import {
  canAlwaysApprove,
  approvalLabel as label,
  useApprovalDecision,
} from "./useApprovalDecision";

/**
 * Calls waiting on a person.
 *
 * A parked call is not an error and not a notification — it is a decision
 * somebody owes. This page exists because the person who can make it is often
 * not the person who triggered it: an agent on a laptop called a tool, and an
 * owner somewhere else has to say yes.
 *
 * The one thing this page must not imply: approving does NOT resume the run. By
 * the time anyone reads this, the request that parked the call is over, and on
 * a Code Mode endpoint the sandboxed script that made it has finished and its
 * workspace has been discarded. Approving runs that one tool.
 */
export function ApprovalsPanel(props: { companyId: string; companyName: string }) {
  const invalidate = useInvalidate();

  const scope = () => props.companyId || "personal";

  const approvals = useQuery(() => ({
    queryKey: queryKeys.toolApprovals(scope()),
    queryFn: () => toolApprovalAPI.list(props.companyId),
    // Somebody is waiting on the other side of this. A stale queue is a caller
    // sitting on a queued result for no reason.
    refetchInterval: 30_000,
  }));

  const auth = useAuth();
  const endpoints = useQuery(() => ({
    queryKey: [...queryKeys.endpoints(props.companyId), auth.user()?.userID ?? ""],
    queryFn: () => inferenceAPI.list(props.companyId),
    staleTime: 30_000,
  }));
  const endpointLabels = createRetainedQuery({
    query: endpoints,
    scope: () => props.companyId,
  });
  const endpointName = (id: string) => {
    if (!id) return "Not provided";
    return (
      endpointLabels.data()?.endpoints.find((endpoint) => endpoint.id === id)?.name ||
      (endpointLabels.isPending() ? "Loading endpoint name…" : id)
    );
  };

  // A decision settles a call rather than erasing it: the pending queue, the
  // history and the approval link's own card all change, so all of them reload.
  const refresh = () => invalidate(["tool-approvals"]);

  const { decidingId, run, confirmAllow, runAll, confirmAllowAll } = useApprovalDecision(
    () => void refresh(),
  );

  return (
    <QueryView query={approvals} scope={scope} loading={<LoadingRows rows={3} />}>
      {(data) => {
        // Approved calls still waiting on a second confirmation have not run
        // either, but they are not this queue's decision to make again: one
        // more "Approve" would only 409. They get their own section.
        const held = () => data().approvals.filter((approval) => !isAwaitingConfirmation(approval));
        const awaiting = () => data().approvals.filter(isAwaitingConfirmation);
        return (
          <Show
            when={data().approvals.length > 0}
            fallback={
              <EmptyState
                icon={<ShieldCheck />}
                title="Nothing waiting"
                description="When a tool that changes or deletes something is called through one of these endpoints, it stops here for a decision."
              />
            }
          >
            <div class="stack-sm">
              <Show when={awaiting().length > 0}>
                <AwaitingConfirmation
                  approvals={awaiting()}
                  endpointName={endpointName}
                  onSettled={() => void refresh()}
                />
              </Show>
              <Show when={held().length > 0}>
                <div class="stack-sm" data-testid="approvals-list">
                  <Notice title="Nothing here has run">
                    Each of these was held instead of executed. The caller was told the call was
                    queued and carried on without it. Approving any call here runs only that tool on
                    its own; it does not resume the agent.
                  </Notice>
                  {/* Reading an organization's queue is wider than deciding it: an
                active member may see what is held, only the endpoint's owner and
                the organization's managers may release it. Without this the
                panel offered buttons the API answers 404 to. */}
                  <Show when={!data().canDecide}>
                    <Notice title="Read-only">
                      You can see what these endpoints are holding. An owner or admin of this
                      organization decides whether they run.
                    </Notice>
                  </Show>
                  {/* Grouped by decision: the same tool, called through the same
                endpoint in the same session. One agent turn can queue a dozen
                identical edits across several scripts, and to the person
                deciding that is one decision with one click, not a dozen. */}
                  <KeyedFor
                    each={groupApprovalsForDecision(held())}
                    by={(group) => approvalDecisionKey(group[0]!)}
                  >
                    {(group) => {
                      const groupKey = () => `group:${approvalDecisionKey(group()[0]!)}`;
                      return (
                        <div class="panel stack-sm" data-testid="approval-group">
                          <div class="between approval-group-head">
                            <div class="stack-sm">
                              <span class="field-label">
                                {group().length === 1
                                  ? "One call"
                                  : `${group().length} calls to ${label(group()[0]!)}`}
                              </span>
                              <span class="tiny muted mono">
                                {group()[0]!.sessionId || "no session"}
                              </span>
                            </div>
                            {/* Approve all / Deny all. Each call is still decided on
                        its own on the server; per-call buttons stay below for
                        the one whose arguments are wrong. */}
                            <Show when={data().canDecide && group().length > 1}>
                              <div class="cluster">
                                <Pill
                                  size="sm"
                                  disabled={!!decidingId()}
                                  busy={decidingId() === groupKey()}
                                  onClick={() => confirmAllowAll(groupKey(), group())}
                                >
                                  Approve all {group().length}
                                </Pill>
                                <Pill
                                  size="sm"
                                  tone="ghost"
                                  disabled={!!decidingId()}
                                  onClick={() => runAll(groupKey(), group(), false)}
                                >
                                  Deny all {group().length}
                                </Pill>
                              </div>
                            </Show>
                          </div>
                          <KeyedFor each={group()} by={(approval) => approval.id}>
                            {(approval) => (
                              <div class="row approval-row">
                                {/* .row is a three-column grid (icon / lead / trail)
                            and only the middle column shrinks. Without this
                            spacer the lead lands in the fixed icon column and
                            a long summary pushes the row past the viewport —
                            44px of horizontal overflow at 390px, which the QA
                            harness catches. */}
                                <span aria-hidden="true" />
                                <div class="lead stack-sm">
                                  <strong>{label(approval())}</strong>
                                  <span class="tiny muted">
                                    Endpoint: {endpointName(approval().endpointId)}
                                  </span>
                                  <span class="tiny mono approval-summary">
                                    {approval().summary || approval().toolName}
                                  </span>
                                  <div class="cluster">
                                    <Chip tone="coral">needs approval</Chip>
                                    <DeadlineChip approval={approval()} />
                                    <Chip
                                      title={`Classification: ${tierSourceLabel(approval().tierSource)}`}
                                    >
                                      {tierSourceLabel(approval().tierSource)}
                                    </Chip>
                                    <Show when={approval().mcpServerId}>
                                      <Chip>{approval().mcpServerId}</Chip>
                                    </Show>
                                    {/* Whose agent tripped the gate. Shown only when it
                                is somebody other than the endpoint's owner,
                                which is exactly when an operator wants it:
                                a member can call an org endpoint with their own
                                key, and they are not allowed to answer for it. */}
                                    <Show when={approval().calledByUid}>
                                      <Chip title="The call was made with this person's key. Triggering a call is not standing to release it — the endpoint's owner or an organization manager decides.">
                                        called by {approval().calledByUid}
                                      </Chip>
                                    </Show>
                                  </div>
                                  <details class="approval-inspection">
                                    <summary>View call details</summary>
                                    <ApprovalDetails
                                      approval={approval()}
                                      endpointName={endpointName(approval().endpointId)}
                                    />
                                  </details>
                                </div>
                                <Show when={data().canDecide}>
                                  <div class="trail cluster">
                                    <Pill
                                      size="sm"
                                      disabled={!!decidingId()}
                                      busy={decidingId() === approval().id}
                                      onClick={() => confirmAllow(approval())}
                                    >
                                      Approve once
                                    </Pill>
                                    {/* Only a call made through an endpoint has a
                                list to add the tool to. */}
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
                              </div>
                            )}
                          </KeyedFor>
                        </div>
                      );
                    }}
                  </KeyedFor>
                </div>
              </Show>
            </div>
          </Show>
        );
      }}
    </QueryView>
  );
}

/**
 * How many calls one endpoint is holding, for a badge on its detail page. An
 * operator watching a single endpoint should not have to visit another page to
 * find out that it is stuck.
 */
export function useEndpointApprovalCount(endpointId: () => string) {
  return useQuery(() => ({
    queryKey: [...queryKeys.toolApprovals("endpoint"), endpointId()],
    queryFn: () => toolApprovalAPI.listForEndpoint(endpointId()),
    enabled: !!endpointId(),
    refetchInterval: 60_000,
  }));
}
