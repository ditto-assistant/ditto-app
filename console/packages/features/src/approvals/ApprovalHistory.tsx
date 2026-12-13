import { createSignal, Show } from "solid-js";
import {
  APPROVAL_HISTORY_FILTERS,
  type ApprovalHistoryFilter,
  approvalDeadline,
  approvalOutcome,
  queryKeys,
  type ToolApproval,
  toolApprovalAPI,
  tierSourceLabel,
} from "@heyditto/api-client";
import { formatDateTime, formatRelative, useQuery } from "@heyditto/console-core";
import {
  Chip,
  type ChipTone,
  CodeBlock,
  EmptyState,
  errorMessage,
  KeyedFor,
  LoadingRows,
  Pill,
  QueryView,
  Segmented,
  toast,
} from "@heyditto/console-ui";
import { History } from "lucide-solid";

function pretty(value: unknown): string {
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/**
 * One call's arguments, its result and its provenance.
 *
 * The result is the point. A tool a person approved ran somewhere they cannot
 * see — a Jira issue, a commit — and this is the only place its JSON answer is
 * kept, so it is shown whole and copyable rather than summarized.
 */
export function ApprovalDetails(props: { approval: ToolApproval; endpointName?: string }) {
  const a = () => props.approval;
  return (
    <div class="stack-sm approval-details" data-testid="approval-details">
      <Show when={a().error}>
        <p class="tiny danger-text">Error: {a().error}</p>
      </Show>
      <Show when={a().result !== undefined && a().result !== null}>
        <CodeBlock title="Result" code={pretty(a().result)} />
      </Show>
      <Show when={a().status === "pending" || a().status === "awaiting_confirmation"}>
        <p class="tiny muted">It has not run, so there is no result yet.</p>
      </Show>
      <CodeBlock title="Arguments" code={pretty(a().arguments) || "{}"} />
      <dl class="approval-facts tiny">
        <Show when={props.endpointName}>
          <dt>Endpoint</dt>
          <dd>{props.endpointName}</dd>
        </Show>
        <Show when={a().status === "pending"}>
          <dt>On approval</dt>
          <dd>This tool runs on its own. The agent is not resumed.</dd>
        </Show>
        <Show when={a().confirmation}>
          {(c) => (
            <>
              <dt>Second confirmation</dt>
              <dd>{confirmationStateLabel(c().status)}</dd>
              <Show
                when={c().confirmedByUid}
                fallback={
                  <Show when={c().confirmerUid}>
                    <dt>Confirmed by</dt>
                    <dd class="mono">{c().confirmerUid} only</dd>
                  </Show>
                }
              >
                <dt>Confirmed by</dt>
                <dd>
                  <span class="mono">{c().confirmedByUid}</span>'s own approval
                  <Show when={c().confirmedAt}> at {formatDateTime(c().confirmedAt)}</Show>
                </dd>
              </Show>
              <Show when={c().expiresAt}>
                <dt>{c().status === "expired" ? "Expired" : "Confirm before"}</dt>
                <dd>{formatDateTime(c().expiresAt)}</dd>
              </Show>
            </>
          )}
        </Show>
        <Show when={!a().confirmation && a().status === "pending" && a().expiresAt}>
          <dt>Expires</dt>
          <dd>{formatDateTime(a().expiresAt)}</dd>
        </Show>
        <dt>Called</dt>
        <dd>{formatDateTime(a().createdAt)}</dd>
        <Show when={a().executedAt}>
          <dt>Ran</dt>
          <dd>{formatDateTime(a().executedAt)}</dd>
        </Show>
        <Show when={a().decidedByUid}>
          <dt>Decided by</dt>
          <dd class="mono">{a().decidedByUid}</dd>
        </Show>
        <Show when={a().calledByUid}>
          <dt>Called by</dt>
          <dd class="mono">{a().calledByUid}</dd>
        </Show>
        <dt>Classified</dt>
        <dd>{tierSourceLabel(a().tierSource)}</dd>
        <dt>Session</dt>
        <dd class="mono">{a().sessionId || "none"}</dd>
      </dl>
    </div>
  );
}

function confirmationStateLabel(status: string): string {
  switch (status) {
    case "awaiting_confirmation":
      return "waiting — the action has not run";
    case "approved":
      return "confirmed, and the action ran";
    case "denied":
      return "declined — it did not run";
    case "expired":
      return "expired unconfirmed — it did not run";
    case "failed":
      return "confirmed, but the action failed";
    default:
      return "could not be filed — it did not run";
  }
}

/**
 * When a row stops being decidable, on the row itself (DITTO-1337): a deadline
 * shown only inside "View call details" is one an owner batch-approving a
 * queue never sees.
 */
export function DeadlineChip(props: { approval: ToolApproval }) {
  return (
    <Show when={approvalDeadline(props.approval)}>
      {(deadline) => (
        <Chip
          tone={new Date(deadline()).getTime() <= Date.now() ? "paper" : "amber"}
          title={formatDateTime(deadline())}
        >
          {new Date(deadline()).getTime() <= Date.now()
            ? "expired"
            : `expires ${formatRelative(deadline())}`}
        </Chip>
      )}
    </Show>
  );
}

function HistoryRow(props: { approval: ToolApproval }) {
  const a = () => props.approval;
  const outcome = () => approvalOutcome(a());
  return (
    <details class="history-row" data-testid="history-row">
      <summary>
        <span class="history-tool">
          <strong>{a().toolTitle || a().toolName}</strong>
          <span class="tiny mono approval-summary">{a().summary || a().toolName}</span>
        </span>
        <span class="cluster">
          <Chip tone={outcome().tone as ChipTone}>{outcome().label}</Chip>
          <DeadlineChip approval={a()} />
          <Show when={a().tier === "gated"}>
            <Chip tone="coral" title="This tool can change or delete something">
              sensitive
            </Chip>
          </Show>
          <span class="tiny muted" title={formatDateTime(a().createdAt)}>
            {formatRelative(a().createdAt)}
          </span>
        </span>
      </summary>
      <ApprovalDetails approval={a()} />
    </details>
  );
}

/**
 * Every call that went through the endpoints you decide for — held, approved,
 * declined and auto-run — with what each returned.
 *
 * Approving a call used to make it disappear from the only page that listed it.
 * This is the record that stays.
 */
export function ApprovalHistory(props: { companyId: string }) {
  const [filter, setFilter] = createSignal<ApprovalHistoryFilter>("all");
  // Older pages belong to ONE (company, filter) scope. Tagging them with it,
  // instead of clearing on each control, means no switch — filter, company, or a
  // workspace change from elsewhere — can show another scope's rows or cursor.
  //
  // They are also tied to the first page they were loaded after (`base`, its
  // cursor). Page one refetches; when new calls arrive it advances, and the rows
  // it pushed off the top belong to neither it nor the older page already loaded.
  // Keeping the stale older page would hide them, so it is dropped instead and
  // "Older calls" starts again from the refreshed first page.
  const [paged, setPaged] = createSignal<{
    scope: string;
    base: string;
    rows: ToolApproval[];
    cursor: string;
  } | null>(null);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const scope = () => `${props.companyId || "personal"}:${filter()}`;
  const olderFor = (base: string) => {
    const current = paged();
    return current?.scope === scope() && current.base === base ? current : null;
  };

  const history = useQuery(() => ({
    queryKey: queryKeys.toolApprovalHistory(props.companyId || "personal", filter()),
    queryFn: () => toolApprovalAPI.history({ companyId: props.companyId, filter: filter() }),
    refetchInterval: 30_000,
  }));

  const more = async (firstCursor: string) => {
    // The scope can change while this request is in flight; its answer then
    // belongs to a list that is no longer on screen.
    const started = scope();
    const startedFilter = filter();
    const startedCompany = props.companyId;
    setLoadingMore(true);
    try {
      const page = await toolApprovalAPI.history({
        companyId: startedCompany,
        filter: startedFilter,
        before: olderFor(firstCursor)?.cursor ?? firstCursor,
      });
      if (scope() !== started) return;
      setPaged((current) => ({
        scope: started,
        base: firstCursor,
        rows: [
          ...(current?.scope === started && current.base === firstCursor ? current.rows : []),
          ...page.approvals,
        ],
        cursor: page.nextBefore,
      }));
    } catch (cause) {
      toast.error(errorMessage(cause));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div class="stack-sm" data-testid="approval-history">
      <Segmented
        label="Filter history"
        value={filter()}
        options={APPROVAL_HISTORY_FILTERS}
        onChange={setFilter}
      />
      <QueryView query={history} scope={scope} loading={<LoadingRows rows={4} />}>
        {(data) => {
          // A refetch of page one can surface rows that already moved onto a
          // later page; keyed rows must be unique.
          const rows = () => {
            const seen = new Set<string>();
            return [...data().approvals, ...(olderFor(data().nextBefore)?.rows ?? [])].filter(
              (row) => {
                if (seen.has(row.id)) return false;
                seen.add(row.id);
                return true;
              },
            );
          };
          const next = () => olderFor(data().nextBefore)?.cursor ?? data().nextBefore;
          return (
            <Show
              when={rows().length > 0}
              fallback={
                <EmptyState
                  icon={<History />}
                  title="No calls yet"
                  description="Every tool an agent calls through one of these endpoints is recorded here — what was called, what it returned, and whether it ran on its own or with your approval."
                />
              }
            >
              <div class="panel stack-sm">
                <KeyedFor each={rows()} by={(approval) => approval.id}>
                  {(approval) => <HistoryRow approval={approval()} />}
                </KeyedFor>
                <Show when={next()}>
                  <div>
                    <Pill
                      size="sm"
                      tone="ghost"
                      busy={loadingMore()}
                      onClick={() => void more(data().nextBefore)}
                    >
                      Older calls
                    </Pill>
                  </div>
                </Show>
              </div>
            </Show>
          );
        }}
      </QueryView>
    </div>
  );
}
