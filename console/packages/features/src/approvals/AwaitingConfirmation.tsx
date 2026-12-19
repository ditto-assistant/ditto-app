import { createSignal, Show } from "solid-js";
import { type ToolApproval, toolApprovalAPI } from "@heyditto/api-client";
import { formatDateTime, useAuth } from "@heyditto/console-core";
import { Chip, confirm, errorMessage, KeyedFor, Notice, Pill, toast } from "@heyditto/console-ui";
import { ApprovalDetails, DeadlineChip } from "./ApprovalHistory";
import { approvalLabel as label } from "./useApprovalDecision";

/**
 * Approved calls that have still not run (DITTO-1337).
 *
 * Approving a held call runs it again on its own. When the app it belongs to
 * marks the action destructive — Jira's Delete Issue, say — that run does not
 * execute it either: the app files a second confirmation that lapses after a
 * while. Those calls used to read as done. They stay here, with the deadline
 * and the one button that actually runs them, until they settle.
 *
 * The second confirmation belongs to the account the action runs as, which is
 * the call's caller, so only that person is offered the buttons; the server
 * enforces the same thing.
 */
export function AwaitingConfirmation(props: {
  approvals: ToolApproval[];
  endpointName: (id: string) => string;
  onSettled: () => void;
}) {
  const auth = useAuth();
  const [busy, setBusy] = createSignal("");

  const answer = (approval: ToolApproval, decision: "approve" | "deny") => {
    if (busy()) return;
    setBusy(approval.id);
    void toolApprovalAPI
      .confirmNested(approval, decision)
      .then(() =>
        toast.success(
          decision === "approve"
            ? `${label(approval)} confirmed — it runs now`
            : `${label(approval)} was not run`,
        ),
      )
      .catch((cause: unknown) => toast.error(errorMessage(cause)))
      .finally(() => {
        setBusy("");
        props.onSettled();
      });
  };

  const confirmRun = (approval: ToolApproval) => {
    const c = approval.confirmation;
    void confirm({
      title: `Run ${label(approval)} now?`,
      danger: true,
      confirmLabel: "Confirm and run",
      body: (
        <div class="stack-sm">
          <p class="mono tiny">{approval.summary || approval.toolName}</p>
          <p>
            {c?.appName || "The app"} marks "{c?.actionName || approval.toolName}" as destructive,
            so it did not run when this call was approved. Confirming runs it now, once, with the
            arguments shown, on your connected account.
          </p>
        </div>
      ),
      onConfirm: async () => answer(approval, "approve"),
    });
  };

  return (
    <div class="stack-sm" data-testid="awaiting-confirmation">
      <Notice title="Approved, but not run yet">
        These were approved, but the app marks each action destructive and would not run it without
        a second confirmation. Nothing has happened yet. Each one expires unconfirmed at the time
        shown.
      </Notice>
      <div class="panel stack-sm">
        <KeyedFor each={props.approvals} by={(approval) => approval.id}>
          {(approval) => {
            const mine = () =>
              !!approval().confirmation?.confirmerUid &&
              approval().confirmation?.confirmerUid === auth.user()?.userID;
            return (
              <div class="row approval-row" data-testid="awaiting-confirmation-row">
                <span aria-hidden="true" />
                <div class="lead stack-sm">
                  <strong>{label(approval())}</strong>
                  <span class="tiny muted">
                    Endpoint: {props.endpointName(approval().endpointId)}
                  </span>
                  <span class="tiny mono approval-summary">
                    {approval().summary || approval().toolName}
                  </span>
                  <div class="cluster">
                    <Chip tone="coral">approved — not run yet</Chip>
                    <DeadlineChip approval={approval()} />
                  </div>
                  <Show when={approval().error}>
                    <p class="tiny">{approval().error}</p>
                  </Show>
                  <Show when={!mine()}>
                    <p class="tiny muted">
                      Only {approval().confirmation?.confirmerUid || "the caller"} can confirm this:
                      it runs on their connected account.
                    </p>
                  </Show>
                  <details class="approval-inspection">
                    <summary>View call details</summary>
                    <ApprovalDetails
                      approval={approval()}
                      endpointName={props.endpointName(approval().endpointId)}
                    />
                  </details>
                </div>
                <Show when={mine()}>
                  <div class="trail cluster">
                    <Pill
                      size="sm"
                      disabled={!!busy()}
                      busy={busy() === approval().id}
                      title={
                        approval().confirmation?.expiresAt
                          ? `Confirm before ${formatDateTime(approval().confirmation!.expiresAt)}`
                          : undefined
                      }
                      onClick={() => confirmRun(approval())}
                    >
                      Confirm and run
                    </Pill>
                    <Pill
                      size="sm"
                      tone="ghost"
                      disabled={!!busy()}
                      onClick={() => answer(approval(), "deny")}
                    >
                      Don't run
                    </Pill>
                  </div>
                </Show>
              </div>
            );
          }}
        </KeyedFor>
      </div>
    </div>
  );
}
