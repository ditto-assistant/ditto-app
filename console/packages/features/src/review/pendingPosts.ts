import { createSignal } from "solid-js";
import { reviewAPI, type ReviewActor, type ReviewRunDetail } from "@heyditto/api-client";
import { toast } from "@heyditto/console-ui";
import { normalizeFinding } from "./model";

/**
 * Posts of withheld findings Ditto has sent but not confirmed yet (a 202
 * `review_finding_post_pending`, CONTRACT.md "Post a withheld finding"), by
 * `${runId}:${findingId}`. One store, one send and one checker for every
 * surface: a post started from the overview settles whether or not its run
 * page is ever opened, and the run page only displays what this decides.
 */
export interface PendingPost {
  companyId: string;
  runId: string;
  findingId: string;
  /** First seen (the 202, or a view's `postPending`). */
  since: number;
  /** Wall-clock deadline: retryAfterMs × POLLS, at most 3 minutes after `since`. */
  until: number;
  /** A read after the post has shown it `postPending`: only then is "postable" an answer. */
  flagged: boolean;
  message?: string;
  retryMs?: number;
  /** When the checker reads this run next. */
  nextAt: number;
  /** A read is in flight. */
  reading?: boolean;
  /** The pull request, for the "check the PR" action. */
  prUrl?: string;
  title?: string;
}

export const POST_CONFIRM_CAP_MS = 3 * 60_000;
/** Reads of the run while waiting: the deadline is this many retryAfterMs. */
export const POST_CONFIRM_POLLS = 24;
const DEFAULT_RETRY_MS = 5_000;
const MIN_RETRY_MS = 1_000;

const [pending, setPending] = createSignal<Record<string, PendingPost>>({});
/** Wall-clock ticks while anything is pending, so deadlines are checked without data changes. */
const [tick, setTick] = createSignal(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
const settledListeners = new Set<(runId: string, findingId: string) => void>();
/**
 * Posts settled a moment ago: a view fetched before the settle can still say
 * `postPending`, and must not start the wait again.
 */
const recentlySettled = new Map<string, number>();
const RESETTLE_GUARD_MS = 30_000;

export const pendingPosts = pending;
export const pendingTick = tick;
const keyOf = (runId: string, findingId: string) => `${runId}:${findingId}`;

/** Called when a pending post settles (any verdict): views refresh what they show. */
export function onPostSettled(listener: (runId: string, findingId: string) => void): () => void {
  settledListeners.add(listener);
  return () => settledListeners.delete(listener);
}

/** How a read of the run is made; a test replaces it. */
let readRun = (companyId: string, runId: string): Promise<ReviewRunDetail> =>
  reviewAPI.run(companyId, runId);
export function setPendingReader(reader: typeof readRun) {
  readRun = reader;
}

function ensureTicking() {
  if (timer || typeof window === "undefined") return;
  timer = setInterval(() => {
    setTick(Date.now());
    if (!Object.keys(pending()).length) {
      clearInterval(timer);
      timer = undefined;
      return;
    }
    void checkPending(Date.now());
  }, 1_000);
}

export function markPostPending(
  companyId: string,
  runId: string,
  findingId: string,
  options: {
    flagged?: boolean;
    message?: string;
    retryMs?: number;
    prUrl?: string;
    title?: string;
    /** From a view's `postPending`, not a 202: ignored for a post that just settled. */
    fromView?: boolean;
  } = {},
) {
  const key = keyOf(runId, findingId);
  const settledAt = recentlySettled.get(key);
  if (options.fromView && settledAt !== undefined && Date.now() - settledAt < RESETTLE_GUARD_MS)
    return;
  if (!options.fromView) recentlySettled.delete(key);
  setPending((all) => {
    const was = all[key];
    const since = was?.since ?? Date.now();
    const retryMs = Math.max(MIN_RETRY_MS, options.retryMs ?? was?.retryMs ?? DEFAULT_RETRY_MS);
    const window = Math.min(POST_CONFIRM_CAP_MS, retryMs * POST_CONFIRM_POLLS);
    return {
      ...all,
      [key]: {
        companyId,
        runId,
        findingId,
        since,
        until: was?.until ?? since + window,
        flagged: Boolean(options.flagged) || Boolean(was?.flagged),
        message: options.message ?? was?.message,
        retryMs,
        nextAt: was?.nextAt ?? since + retryMs,
        reading: was?.reading,
        prUrl: options.prUrl ?? was?.prUrl,
        title: options.title ?? was?.title,
      },
    };
  });
  ensureTicking();
}

function update(key: string, patch: Partial<PendingPost>) {
  setPending((all) => (all[key] ? { ...all, [key]: { ...all[key]!, ...patch } } : all));
}

export function settlePostPending(key: string) {
  const entry = pending()[key];
  if (entry) recentlySettled.set(key, Date.now());
  setPending((all) => {
    const { [key]: _gone, ...rest } = all;
    return rest;
  });
  if (entry) for (const listener of settledListeners) listener(entry.runId, entry.findingId);
}

/** A post of this finding is pending (the checker hasn't settled it). */
export const isPostPending = (runId: string, findingId: string) =>
  Boolean(pending()[keyOf(runId, findingId)]);

/** Any pending post on this run: the run page keeps its view fresh. */
export const hasPendingPost = (runId: string) =>
  Object.values(pending()).some((entry) => entry.runId === runId);

/** How soon to read the run again while a post is pending: the backend's `retryAfterMs`. */
export const pendingRetryMs = (runId: string) => {
  const waits = Object.values(pending())
    .filter((entry) => entry.runId === runId)
    .map((entry) => entry.retryMs ?? DEFAULT_RETRY_MS);
  return waits.length ? Math.min(...waits) : DEFAULT_RETRY_MS;
};

export type PostOutcome =
  | { kind: "pending"; message: string }
  | {
      kind: "posted";
      commentUrl?: string;
      postedBy?: ReviewActor;
      postedAt?: string;
      alreadyPosted?: boolean;
      summaryUpdated?: boolean;
    };

/**
 * Post one withheld finding. A 202 is recorded as pending (and never shown
 * as posted); anything else that is 2xx is posted. Errors are thrown for the
 * caller to explain.
 */
export async function sendPost(
  companyId: string,
  runId: string,
  findingId: string,
  context: { prUrl?: string; title?: string } = {},
): Promise<PostOutcome> {
  const answer = await reviewAPI.postFinding(companyId, runId, findingId);
  if (answer.code === "review_finding_post_pending" || answer.status === "pending") {
    const extra = answer as { message?: string; retryAfterMs?: number };
    markPostPending(companyId, runId, findingId, {
      message: extra.message,
      retryMs: extra.retryAfterMs,
      ...context,
    });
    // Neutral: the delay can be anywhere (the network, Ditto, GitHub), so the
    // backend's "GitHub did not confirm" is not repeated as the reason.
    return { kind: "pending", message: "Posting… Ditto is still confirming the comment." };
  }
  return {
    kind: "posted",
    commentUrl: answer.commentUrl,
    postedBy: answer.postedBy,
    postedAt: answer.postedAt,
    alreadyPosted: answer.alreadyPosted,
    summaryUpdated: answer.summaryUpdated,
  };
}

/** What the run view says about a pending post once it can be judged. */
export type PendingVerdict = "posted" | "postable" | "unknown" | "waiting";

/**
 * From the run view's finding: posted; withheld and postable again (the
 * backend says so: then, and only then, it was not posted); still pending;
 * or unknown (the backend no longer says pending, and neither posted nor
 * postable, e.g. a newer review now owns the PR).
 */
export function pendingVerdict(
  f: { status: string; canPost: boolean; postPending: boolean } | undefined,
): PendingVerdict {
  if (!f) return "unknown";
  if (f.status === "posted") return "posted";
  if (f.postPending) return "waiting";
  if (f.status === "withheld" && f.canPost) return "postable";
  return "unknown";
}

function announce(entry: PendingPost, verdict: PendingVerdict) {
  const title = entry.title ? `"${entry.title}"` : "the finding";
  if (verdict === "posted") toast.success(`Posted to the pull request: ${title}`);
  else if (verdict === "postable")
    toast.error(`${title} was not posted: Ditto says it can be posted again.`);
  else
    toast.action(`Ditto couldn't confirm whether ${title} was posted. Check the pull request.`, {
      label: "Open the PR",
      run: () => {
        if (entry.prUrl) window.open(entry.prUrl, "_blank", "noopener,noreferrer");
      },
    });
}

/**
 * Read each pending post's run when it is due, and settle it on the
 * backend's word. The finding is looked up by id in the run's CURRENT
 * attempt (the detail's `result`), whatever attempt a page has on view.
 * - posted: settled at any time;
 * - postable or unknown: settled only once a read has shown it pending
 *   (before that, the view is from before the post and still says postable);
 * - past the deadline: one last read, then its verdict ("unknown" unless it
 *   says posted or postable).
 * Exported for tests; the 1 s ticker calls it while anything is pending.
 */
export async function checkPending(now: number) {
  // A stalled read must not keep an expired entry alive forever.
  for (const [key, entry] of Object.entries(pending())) {
    if (entry.reading && now > entry.until) {
      settlePostPending(key);
      announce(entry, "unknown");
    }
  }
  const due = Object.entries(pending()).filter(
    ([, entry]) => !entry.reading && (now >= entry.nextAt || now > entry.until),
  );
  await Promise.all(
    due.map(async ([key, entry]) => {
      update(key, { reading: true });
      let raw: Parameters<typeof normalizeFinding>[0] | undefined;
      let read = false;
      try {
        const detail = await readRun(entry.companyId, entry.runId);
        raw = (detail.result?.findings ?? []).find((f) => f?.id === entry.findingId);
        read = true;
      } catch {
        // A failed read is no answer: try again next time, until the deadline.
      }
      const current = pending()[key];
      if (!current || current.since !== entry.since) return;
      const finding = raw ? normalizeFinding(raw, 0) : undefined;
      const verdict = read ? pendingVerdict(finding) : "waiting";
      const deadline = now > current.until;
      const flagged = current.flagged || verdict === "waiting";
      if (
        read &&
        (verdict === "posted" ||
          (flagged && (verdict === "postable" || verdict === "unknown")) ||
          (deadline && verdict !== "waiting"))
      ) {
        settlePostPending(key);
        announce(current, verdict);
        return;
      }
      if (deadline) {
        // Past the deadline and still pending (or unreadable): stop, and say so.
        settlePostPending(key);
        announce(current, "unknown");
        return;
      }
      update(key, {
        reading: false,
        flagged,
        nextAt: now + (current.retryMs ?? DEFAULT_RETRY_MS),
      });
    }),
  );
}

/** Tests: forget every pending post. */
export function resetPendingPosts() {
  setPending({});
  recentlySettled.clear();
  if (timer) clearInterval(timer);
  timer = undefined;
}
