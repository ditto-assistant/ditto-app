import { createSignal, For, Show } from "solid-js";
import { reviewAPI, type ReviewFeedbackVerdict } from "@heyditto/api-client";
import { Pill, Textarea, confirm, toast } from "@heyditto/console-ui";
import { useReviewAccess } from "./context";
import {
  FEEDBACK_LABEL,
  FEEDBACK_VERDICTS,
  mailtoUrl,
  reviewSaveProblem,
  type NormalizedFinding,
} from "./model";

const NOTE_MAX = 1000;

/** Bidirectional controls (LRE…RLO, LRI…PDI, marks) that could reverse surrounding text. */
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** Someone's text shown as it was typed, minus direction overrides. */
export const cleanText = (text: string) => text.replace(BIDI, "");
const REASON_MAX = 500;

/** "2 said wrong · 1 useful" (zero parts left out), or "". */
export function feedbackCountsLine(counts?: Record<ReviewFeedbackVerdict, number>): string {
  if (!counts) return "";
  return FEEDBACK_VERDICTS.filter((v) => counts[v] > 0)
    .map((v) =>
      v === "useful"
        ? `${counts[v]} found it useful`
        : `${counts[v]} said ${FEEDBACK_LABEL[v].toLowerCase()}`,
    )
    .join(" · ");
}

/**
 * Pushing back on a finding. With the backend's feedback (feature-detected:
 * `canFeedback`/`feedback`), anyone who can see the run says whether it was
 * right, and a manager can dismiss it on the PR with a reason. Without it,
 * the honest route: reply on the GitHub thread, or ask a manager.
 */
export function FindingFeedback(props: {
  finding: NormalizedFinding;
  runId: string;
  companyId: string;
  /** owner/repo, the PR and the finding's console link: for the "ask a manager" email. */
  repository?: string;
  prNumber?: number;
  findingUrl?: string;
  /** An earlier attempt is on view: feedback goes on the current one. */
  readOnly?: boolean;
  onChanged?: () => Promise<unknown> | unknown;
}) {
  const access = useReviewAccess();
  const f = () => props.finding;
  const [choosing, setChoosing] = createSignal<ReviewFeedbackVerdict | null>(null);
  const [note, setNote] = createSignal("");
  const [sending, setSending] = createSignal(false);
  const [problem, setProblem] = createSignal("");
  const [undoing, setUndoing] = createSignal(false);
  /** The open dismiss dialog's reason (its body owns the signal). */
  let dismissReason: () => string = () => "";
  let dismissDraftKey = "";

  const send = async (verdict: ReviewFeedbackVerdict, text = "") => {
    if (sending()) return;
    setSending(true);
    setProblem("");
    try {
      await reviewAPI.findingFeedback(props.companyId, props.runId, f().id, {
        verdict,
        ...(text.trim() ? { note: text.trim() } : {}),
      });
      setChoosing(null);
      setNote("");
      toast.success(
        verdict === "useful"
          ? "Thanks: marked useful."
          : `Thanks: marked ${FEEDBACK_LABEL[verdict].toLowerCase()}. Managers see it; GitHub doesn't change.`,
      );
      try {
        await props.onChanged?.();
      } catch {
        setProblem("Feedback saved. Reload to see updated counts.");
      }
    } catch (cause) {
      setProblem(reviewSaveProblem(cause));
    } finally {
      setSending(false);
    }
  };

  const dismiss = () => {
    // Read now: the reply goes to GitHub only when the finding has a thread.
    const onGitHub = Boolean(f().commentUrl);
    const title = f().title;
    const id = f().id;
    confirm({
      managerOnly: true,
      title: `Dismiss "${title}"?`,
      // A function: its signals and Show live in the dialog's own owner.
      body: () => {
        // An unsent reason survives a reload (lead D11), in this tab only.
        const draftKey = `ditto:review:dismiss-draft:${props.runId}:${id}`;
        const saved = (() => {
          try {
            return sessionStorage.getItem(draftKey) ?? "";
          } catch {
            return "";
          }
        })();
        const [reason, setReasonSignal] = createSignal(saved);
        const setReason = (value: string) => {
          setReasonSignal(value);
          try {
            if (value) sessionStorage.setItem(draftKey, value);
            else sessionStorage.removeItem(draftKey);
          } catch {
            // storage unavailable: the draft lives until the dialog closes
          }
        };
        dismissDraftKey = draftKey;
        dismissReason = reason;
        const length = () => [...reason()].length;
        return (
          <div class="stack-sm">
            <p>
              {onGitHub
                ? "Ditto replies on its GitHub thread with your reason and resolves it, and later reviews of this pull request keep the issue off. You can undo it here; Ditto doesn't reopen the thread (unresolve it on GitHub if you want it open), and its reply stays."
                : "This finding isn't on GitHub, so nothing is posted there: Ditto just hides it from future reviews of this pull request. You can undo it here."}
            </p>
            <label class="stack-sm">
              <span class="tiny">
                Why (required
                {onGitHub ? ", shown on GitHub as plain text: an @mention notifies nobody" : ""})
              </span>
              <Show when={saved}>
                <span class="tiny muted" data-testid="dismiss-draft-restored">
                  Your unsent reason from earlier is back.
                </span>
              </Show>
              <Textarea
                rows={3}
                value={saved}
                onInput={(event) => setReason(event.currentTarget.value)}
                aria-describedby={`dismiss-count-${id}`}
                data-testid="dismiss-reason"
              />
            </label>
            <span
              id={`dismiss-count-${id}`}
              class="tiny"
              classList={{ "rv-warn-inline": length() > REASON_MAX }}
              data-testid="dismiss-count"
            >
              {length()} / {REASON_MAX} characters
              {length() > REASON_MAX ? ": shorten it to dismiss" : ""}
            </span>
          </div>
        );
      },
      confirmLabel: "Dismiss finding",
      danger: true,
      onConfirm: async () => {
        const why = dismissReason().trim();
        if (!why) throw new Error("Say why you are dismissing this finding.");
        // Never cut a reason short: over the limit, nothing is sent.
        if ([...why].length > REASON_MAX)
          throw new Error(`Keep the reason to ${REASON_MAX} characters or fewer.`);
        let answer;
        try {
          answer = await reviewAPI.dismissFinding(props.companyId, props.runId, id, why);
        } catch (cause) {
          throw new Error(reviewSaveProblem(cause));
        }
        if (answer?.alreadyDismissed) {
          // Another tab or manager got there first: theirs stands, mine wasn't saved.
          const by = answer.dismissal?.dismissedBy?.name?.trim() || "another manager";
          const their = answer.dismissal?.reason?.trim();
          toast.error(
            `Already dismissed by ${by}${their ? `: "${cleanText(their)}"` : ""}. Your reason wasn't saved.`,
          );
          await props.onChanged?.();
          return;
        }
        try {
          sessionStorage.removeItem(dismissDraftKey);
        } catch {
          // storage unavailable
        }
        const status = answer?.githubStatus ?? "";
        toast.success(
          status === "updated"
            ? answer?.threadResolved
              ? "Dismissed. Ditto replied on the GitHub thread and resolved it."
              : "Dismissed. Ditto replied on the GitHub thread."
            : status === "no_thread"
              ? "Dismissed. It had no GitHub thread, so only Ditto records it."
              : status === "failed"
                ? `Dismissed in Ditto. ${answer?.githubReason || "GitHub wasn't updated."}`
                : "Dismissed. Ditto is updating the GitHub thread.",
        );
        // The dismissal is saved: close with the toast, and refresh behind it
        // (a slow refetch never leaves the dialog spinning under a success).
        void props.onChanged?.();
      },
    });
  };

  const undo = async () => {
    if (undoing()) return;
    setUndoing(true);
    try {
      const answer = await reviewAPI.undismissFinding(props.companyId, props.runId, f().id);
      // Main's note says what happens on GitHub (the thread is not reopened).
      toast.success(`Dismissal undone.${answer?.githubNote ? ` ${answer.githubNote}` : ""}`);
      await props.onChanged?.();
    } catch (cause) {
      toast.error(reviewSaveProblem(cause));
    } finally {
      setUndoing(false);
    }
  };

  const askLink = () => {
    const emails = access
      .contacts()
      .map((c) => c.email)
      .filter((e): e is string => Boolean(e));
    if (!emails.length) return "";
    const where =
      f().anchor === "file"
        ? f().path
        : `${f().path}:${f().startLine && f().startLine !== f().line ? `${f().startLine}-${f().line}` : f().line}`;
    // Everything a manager needs to find it and act: where, which PR, a link.
    return mailtoUrl(
      emails,
      `Please dismiss a Ditto Review finding: ${props.repository ?? ""}#${props.prNumber ?? ""}`,
      [
        "Please dismiss this Ditto Review finding; I think it is wrong or not useful.",
        "",
        `Finding: ${f().title}`,
        `Where: ${props.repository ?? ""}#${props.prNumber ?? ""}, ${where}`,
        ...(props.findingUrl ? [`In Ditto: ${props.findingUrl}`] : []),
        ...(f().commentUrl ? [`On GitHub: ${f().commentUrl}`] : []),
        "",
        "Please dismiss: <reason>",
      ].join("\n"),
    );
  };

  return (
    <div class="rv-feedback stack-sm" data-testid="finding-feedback">
      <Show when={f().dismissed}>
        {(d) => (
          <p class="tiny" data-testid="finding-dismissed">
            <strong>Dismissed by {d().by}</strong>
            {/* Plain text, with direction overrides stripped and isolated: a
                reason can't reverse or spoof the text around it. */}
            {d().reason ? (
              <>
                : "
                <bdi class="rv-user-text" dir="auto">
                  {cleanText(d().reason)}
                </bdi>
                "
              </>
            ) : (
              ""
            )}
            <Show when={access.canManage() && !props.readOnly}>
              {" "}
              <button
                type="button"
                class="text-link"
                disabled={undoing()}
                aria-busy={undoing() ? "true" : undefined}
                onClick={() => void undo()}
                data-testid="undo-dismiss"
              >
                {undoing() ? "Undoing…" : "Undo dismissal"}
              </button>
            </Show>
          </p>
        )}
      </Show>
      <Show
        when={f().feedback}
        fallback={
          <p class="tiny muted" data-testid="feedback-honest">
            {/* No feedback or dismissal on this backend: say what can be done
                instead, and never tell a manager to ask someone else. */}
            <Show
              when={access.canManage()}
              fallback={
                <>
                  Disagree?{" "}
                  <Show when={f().commentUrl}>
                    {(url) => (
                      <>
                        <a class="text-link" href={url()} target="_blank" rel="noopener noreferrer">
                          Reply on the GitHub thread
                        </a>
                        {", or "}
                      </>
                    )}
                  </Show>
                  <Show
                    when={askLink()}
                    fallback={
                      <>
                        {f().commentUrl ? "ask " : "Ask "}
                        {access.askWho().replace(/^Ask /, "")}
                      </>
                    }
                  >
                    {(href) => (
                      <a class="text-link" href={href()}>
                        {f().commentUrl ? "ask " : "Ask "}
                        {access.askWho().replace(/^Ask /, "")}
                      </a>
                    )}
                  </Show>
                  {" to dismiss it"}.
                </>
              }
            >
              Dismissing a finding isn't available on this backend yet.{" "}
              <Show
                when={f().commentUrl}
                fallback="This finding isn't on GitHub, so nobody sees it there."
              >
                {(url) => (
                  <>
                    If it's wrong,{" "}
                    <a class="text-link" href={url()} target="_blank" rel="noopener noreferrer">
                      reply on its GitHub thread
                    </a>{" "}
                    and resolve it there.
                  </>
                )}
              </Show>
            </Show>{" "}
            Ditto doesn't read replies on GitHub yet.
          </p>
        }
      >
        {(feedback) => (
          <>
            <div class="rv-feedback-row">
              <span class="tiny muted">How was this finding?</span>
              <div
                class="rv-feedback-choices"
                role="group"
                aria-label="Your feedback on this finding"
              >
                <For each={FEEDBACK_VERDICTS}>
                  {(verdict) => (
                    <Pill
                      size="sm"
                      tone="ghost"
                      aria-pressed={feedback().mine === verdict || choosing() === verdict}
                      disabled={sending() || props.readOnly}
                      onClick={() =>
                        verdict === "useful" ? void send(verdict) : setChoosing(verdict)
                      }
                      data-testid={`feedback-${verdict}`}
                    >
                      {FEEDBACK_LABEL[verdict]}
                    </Pill>
                  )}
                </For>
              </div>
              <Show when={feedbackCountsLine(feedback().counts)}>
                {(line) => (
                  <span class="tiny muted" data-testid="feedback-counts">
                    {line()}
                  </span>
                )}
              </Show>
            </div>
            <Show when={choosing()}>
              {(verdict) => (
                <div class="stack-sm" data-testid="feedback-note">
                  <label class="stack-sm">
                    <span class="tiny">
                      What's {verdict() === "wrong" ? "wrong with it" : "not useful about it"}?
                      Optional; managers of this workspace see it, GitHub doesn't.
                    </span>
                    <Textarea
                      rows={2}
                      value={note()}
                      onInput={(event) => setNote(event.currentTarget.value)}
                    />
                  </label>
                  <span
                    class="tiny"
                    classList={{ "rv-warn-inline": [...note()].length > NOTE_MAX }}
                    data-testid="feedback-count"
                  >
                    {[...note()].length} / {NOTE_MAX} characters
                  </span>
                  <div class="rv-feedback-row">
                    <Pill
                      size="sm"
                      tone="coral"
                      busy={sending()}
                      // Over the limit nothing is sent (never cut short).
                      disabled={[...note()].length > NOTE_MAX}
                      onClick={() => void send(verdict(), note())}
                      data-testid="feedback-send"
                    >
                      Send
                    </Pill>
                    <Pill size="sm" tone="ghost" onClick={() => setChoosing(null)}>
                      Cancel
                    </Pill>
                  </div>
                </div>
              )}
            </Show>
            <Show when={feedback().mine && !choosing()}>
              <p class="tiny muted" data-testid="feedback-mine">
                You said {FEEDBACK_LABEL[feedback().mine!].toLowerCase()}. Choose again to change
                it.
              </p>
            </Show>
            <Show when={feedback().entries.length}>
              <details class="rv-feedback-entries" data-testid="feedback-entries">
                <summary class="tiny">
                  Feedback from {feedback().entries.length}{" "}
                  {feedback().entries.length === 1 ? "person" : "people"}
                </summary>
                <ul class="tiny">
                  <For each={feedback().entries}>
                    {(entry) => (
                      <li>
                        <strong>{entry.name}</strong>: {FEEDBACK_LABEL[entry.verdict]}
                        {entry.note ? (
                          <>
                            {" · "}"
                            <bdi class="rv-user-text" dir="auto">
                              {cleanText(entry.note)}
                            </bdi>
                            "
                          </>
                        ) : (
                          ""
                        )}
                      </li>
                    )}
                  </For>
                </ul>
              </details>
            </Show>
          </>
        )}
      </Show>
      <Show when={problem()}>
        <p class="rv-warn tiny" role="alert">
          {problem()}
        </p>
      </Show>
      <Show when={f().canDismiss && access.canManage() && !props.readOnly}>
        <div>
          <Pill size="sm" tone="ghost" onClick={dismiss} data-testid="dismiss-finding">
            Dismiss…
          </Pill>
        </div>
      </Show>
      {/* Round 16 manager L: a member is told why there's no Dismiss, as the
          other manager-only actions say. */}
      <Show when={!access.canManage() && !f().dismissed && !props.readOnly}>
        <p class="tiny muted" data-testid="dismiss-why">
          {access.why("dismiss a finding")}
        </p>
      </Show>
    </div>
  );
}
