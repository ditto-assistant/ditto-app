import { For } from "solid-js";

/**
 * Who can see and do what in Ditto Review: a static matrix of backend
 * main's checks (read at ce514a9, #3080), cited by file and function so the
 * citations survive edits. Not a claim about unreleased features.
 *
 * - View runs, spend and findings: `Service.reviewScope(…, manage=false)` in
 *   pkg/api/v5/review.go (ListReview, GetReviewRun).
 * - Code in findings: managers only; members' views go through
 *   `hideFindingCode` (pkg/api/v5/review.go) and `HideCode`
 *   (pkg/services/codereview/render.go).
 * - Start, retry, cancel reviews and change settings: `reviewScope(…,
 *   manage=true)` in SaveReviewRepository, DeleteReviewRepository,
 *   RetryReviewRun, CancelReviewRun, ListReviewPulls and ReviewPullNow
 *   (pkg/api/v5/review.go).
 * - `@ditto review` / `@ditto fix` on GitHub: `Webhook.queueCommand` asks
 *   GitHub's collaborator permission API and `canRequestReview` admits
 *   admin, maintain or write; `Webhook.queueFix` also needs the repository's
 *   AllowFixCommand (pkg/services/codereview/webhook.go).
 * - Endpoint sessions: the endpoint's creator, or an admin of the Ditto it
 *   records into (`Service.resolveManagedEndpoint`,
 *   pkg/api/v5/inference_endpoints.go).
 * - Traces: only the session's own user (`Service.ListInferenceTraces`,
 *   pkg/api/v5/inference_endpoints.go, reads by the caller's user id).
 * Posting withheld findings, dismissing and feedback are not on main (#3082,
 * #3084): said as "where Ditto offers it".
 */
const ROWS: { action: string; member: string; manager: string }[] = [
  { action: "See reviews, findings and review spend", member: "Yes", manager: "Yes" },
  {
    action: "See the code in findings (lines, suggested fixes, diffs)",
    member: "No: code blocks are hidden",
    manager: "Yes",
  },
  { action: "Start, retry or cancel a review", member: "No", manager: "Yes (it spends money)" },
  { action: "Change review settings, add or remove repositories", member: "No", manager: "Yes" },
  {
    action: "Post a finding that's not on GitHub, dismiss a finding",
    member: "No",
    manager: "Yes, where Ditto offers it (not on every backend yet)",
  },
  {
    action: "Comment @ditto review or @ditto fix on GitHub",
    member: "Anyone with write access to the repository on GitHub, in Ditto or not",
    manager:
      "The same: GitHub's write permission decides. @ditto fix also needs the repository's @ditto fix switch on (off for a new repository)",
  },
];

export function RolesAccess(props: { endpointId?: string }) {
  return (
    <details class="rv-subpanel rv-roles" data-testid="roles-access">
      <summary>
        <strong>Roles and access</strong>{" "}
        <span class="tiny muted">who can see code, spend money, or make Ditto push</span>
      </summary>
      <div class="table-wrap rv-compare-wrap">
        <table class="table rv-roles-table rv-stack-table">
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">Member</th>
              <th scope="col">Owner or admin (a manager)</th>
            </tr>
          </thead>
          <tbody>
            <For each={ROWS}>
              {(row) => (
                <tr>
                  <th scope="row">{row.action}</th>
                  <td data-label="Member">{row.member}</td>
                  <td data-label="Owner or admin">{row.manager}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <ul class="tiny rv-roles-notes">
        <li>
          Pushing commits: Ditto pushes only in Autofix mode, or when someone with write access
          comments <code>@ditto fix</code> while that switch is on (Triggers).
        </li>
        <li>
          Recorded review sessions are visible only to the review endpoint's creator or an admin of
          the Ditto it records into; a session's traces only to its own user. How long they are kept
          is the endpoint's trace retention setting
          {props.endpointId ? (
            <>
              {": "}
              <a
                class="text-link"
                href={`/endpoints/${encodeURIComponent(props.endpointId)}?tab=access&section=privacy#endpoint-settings-privacy`}
              >
                see it on the endpoint
              </a>
            </>
          ) : null}
          .
        </li>
        <li>A log of who changed these settings is not available yet.</li>
      </ul>
    </details>
  );
}
