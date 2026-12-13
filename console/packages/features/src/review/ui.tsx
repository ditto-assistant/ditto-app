import {
  createContext,
  createSignal,
  For,
  type JSX,
  Match,
  Show,
  Switch as Branch,
  useContext,
} from "solid-js";
import { formatRelative, isSimulator } from "@heyditto/console-core";
import { Chip, type ChipTone } from "@heyditto/console-ui";
import type { ReviewSeverity } from "@heyditto/api-client";
import { parseMarkdown, type Block, type Inline } from "./markdown";
import { RUN_STATUS_HELP, SEVERITY_LABEL } from "./model";

/**
 * "Now" for time windows and relative times on the review screens. In a
 * simulator build the mock's fixtures follow the scenario's virtual clock
 * (which starts at 2026-01-01), not the browser's, so read it from the mock;
 * production builds fold `isSimulator()` to false and use the real clock.
 */
const [clockOffset, setClockOffset] = createSignal(0);
/** The simulator's clock has been read (always true outside the simulator). */
const [clockKnown, setClockKnown] = createSignal(!isSimulator());
/**
 * Whether time-window figures can be shown yet: in the simulator they wait
 * for the scenario clock, so a slow first load never shows real-clock
 * numbers ("Reviews · 7 days 0") that correct themselves seconds later.
 */
export const reviewClockReady = () => {
  reviewNow();
  return clockKnown();
};
let clockRequested = false;
export function reviewNow(): number {
  if (isSimulator() && !clockRequested && typeof window !== "undefined") {
    clockRequested = true;
    const sim = (window as { __sim?: { state(): Promise<Record<string, unknown>> } }).__sim;
    void sim
      ?.state()
      .then((state) => {
        const wall = Date.parse(String(state.now ?? ""));
        if (Number.isFinite(wall)) setClockOffset(wall - Date.now());
        setClockKnown(true);
      })
      // Unreadable: the real clock, rather than waiting forever.
      .catch(() => setClockKnown(true));
    if (!sim) setClockKnown(true);
  }
  if (!ticking && typeof window !== "undefined") {
    ticking = true;
    // Relative times ("2 minutes ago") re-read this every 15 s, so they tick.
    setInterval(() => setTick(tick() + 1), 15_000);
  }
  tick();
  return Date.now() + clockOffset();
}
const [tick, setTick] = createSignal(0);
let ticking = false;

/**
 * The one time format of the review pages: the reader's local time, with the
 * year and the zone ("Jan 1, 2026, 1:00 AM GMT+1"), so an event never reads
 * as two different dates. UTC is in the tooltip (`reviewUtcTime`) and in
 * every CSV; spend windows are UTC days and months, and say so.
 */
export function reviewTime(value: string | null | undefined, fallback = "—"): string {
  if (!value) return fallback;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return fallback;
  return at.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/** The same moment in UTC, for tooltips: "Dec 31, 2025, 23:43 UTC". */
export function reviewUtcTime(value: string | null | undefined, fallback = "—"): string {
  if (!value) return fallback;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return fallback;
  return `${at.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  })} UTC`;
}

/** Hand a text file to the browser (patches). */
export function downloadText(filename: string, text: string, type = "text/x-diff") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * In-app navigation for the review screens. The route files provide the
 * router's navigate; tests and anything outside a router fall back to a plain
 * link, which still works (it just reloads).
 */
const NavigateContext = createContext<((to: string) => void) | undefined>(undefined);
export const ReviewNavigation = NavigateContext.Provider;
export const useReviewNavigate = () => {
  const navigate = useContext(NavigateContext);
  return (to: string) => (navigate ? navigate(to) : window.location.assign(to));
};

export function AppLink(
  props: JSX.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: JSX.Element },
) {
  const navigate = useContext(NavigateContext);
  return (
    <a
      {...props}
      onClick={(event) => {
        // The caller's own handler runs first (a scroll request, say).
        if (typeof props.onClick === "function")
          (props.onClick as (event: MouseEvent) => void)(event);
        // A same-page #fragment is the browser's: it fires hashchange, which
        // opens a finding hidden behind "Show all" (round 31).
        if (
          !navigate ||
          props.href.startsWith("#") ||
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        navigate(props.href);
      }}
    />
  );
}

export const ExternalLink = (props: {
  href: string;
  children: JSX.Element;
  class?: string;
  "data-testid"?: string;
}) => (
  <a
    href={props.href}
    target="_blank"
    rel="noopener noreferrer"
    class={props.class}
    data-testid={props["data-testid"]}
  >
    {props.children}
  </a>
);

/**
 * A long list grows by a step at a time, with a way back. "Show all" opened
 * ninety rows at once, or a box that scrolled inside the page and cut its
 * last row in half.
 */
export function createSteps(first: number | (() => number), step = 20) {
  const start = () => (typeof first === "function" ? first() : first);
  // Grown past the first page, or null: the first page follows `first` (a
  // phone/desktop limit that changes when the window crosses its breakpoint).
  const [grown, setGrown] = createSignal<number | null>(null);
  const count = () => grown() ?? start();
  return {
    count,
    more: () => setGrown(count() + step),
    reset: () => setGrown(null),
    get first() {
      return start();
    },
    step,
  };
}

/**
 * Whether a media query matches, tracked: crossing the breakpoint (a resize
 * or a rotation) updates every limit read from it. One listener per query.
 */
const mediaSignals = new Map<string, () => boolean>();
export function mediaMatches(query: string): () => boolean {
  const known = mediaSignals.get(query);
  if (known) return known;
  const media =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query)
      : undefined;
  const [matches, setMatches] = createSignal(media?.matches ?? false);
  media?.addEventListener?.("change", (event) => setMatches(event.matches));
  mediaSignals.set(query, matches);
  return matches;
}
/** The review pages' phone layout (`max-width: 760px` in review.css). */
export const isPhone = () => mediaMatches("(max-width: 760px)")();

export function StepButtons(props: {
  total: number;
  steps: ReturnType<typeof createSteps>;
  noun: string;
}) {
  const left = () => props.total - props.steps.count();
  return (
    <Show when={props.total > props.steps.first}>
      <div class="rv-steps">
        <Show when={left() > 0}>
          <button type="button" class="text-link tiny" onClick={props.steps.more}>
            Show {Math.min(props.steps.step, left())} more {props.noun}
          </button>
        </Show>
        <Show when={props.steps.count() > props.steps.first}>
          <button type="button" class="text-link tiny" onClick={props.steps.reset}>
            Show fewer
          </button>
        </Show>
      </div>
    </Show>
  );
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** A path as its directory (elides at its end) and file name (kept whole). */
export function PathParts(props: { path: string; class?: string; shared?: string }) {
  const cut = () => props.path.lastIndexOf("/") + 1;
  // Folders this row shares with the one above, shown as "…/" (round 26:
  // generated files repeated a long build prefix on every line). The whole
  // path stays in the title and is read out in full.
  const shared = () => (props.shared && props.path.startsWith(props.shared) ? props.shared : "");
  return (
    <span class={`rv-path-row ${props.class ?? ""}`} title={props.path}>
      <span class="rv-path-dir">
        <Show when={shared()}>
          <span class="rv-path-same" aria-hidden="true">
            …/
          </span>
          <span class="sr-only">{shared()}</span>
        </Show>
        <Breakable text={props.path.slice(shared().length, cut())} />
      </span>
      <span class="rv-path-base">{props.path.slice(cut())}</span>
    </span>
  );
}

/**
 * The leading folders two paths share, whole segments only ("a/b/" of
 * "a/b/c/x.ts" and "a/b/d/y.ts"), when there are at least two of them.
 */
export function sharedFolders(a: string, b: string): string {
  const left = a.split("/").slice(0, -1);
  const right = b.split("/").slice(0, -1);
  let n = 0;
  while (n < left.length && n < right.length && left[n] === right[n]) n++;
  return n >= 2 ? `${left.slice(0, n).join("/")}/` : "";
}

/**
 * A path that may break after any "/" or ",". Cut to one line, paths under
 * one long shared directory all read the same; whole, every one is legible.
 */
export function Breakable(props: { text: string }) {
  // Each segment is one unit: a line breaks between folders, never inside a
  // build hash like "efda5cd1fff5-ba235b6e78" (unless the segment alone is
  // wider than the line).
  return (
    <For each={props.text.match(/[^/,]*[/,]|[^/,]+$/g) ?? []}>
      {(part) => <span class="rv-seg">{part}</span>}
    </For>
  );
}

/**
 * File paths, each whole: a long one wraps at its slashes, the directory in
 * a lighter tone than the file name. Six, then more on request.
 */
export function PathList(props: { paths: string[]; limit?: number }) {
  const steps = createSteps(props.limit ?? 6);
  // A long directory every path shares is said once, above the list: ninety
  // rows each opening with the same sixty characters hid the file names.
  const shared = () => {
    if (props.paths.length < 2) return "";
    let prefix = props.paths[0]!.slice(0, props.paths[0]!.lastIndexOf("/") + 1);
    for (const path of props.paths) {
      while (prefix && !path.startsWith(prefix)) {
        prefix =
          prefix.length === 1
            ? ""
            : prefix.slice(0, prefix.lastIndexOf("/", prefix.length - 2) + 1);
      }
    }
    return prefix.length >= 16 ? prefix : "";
  };
  // Files under one directory share one line naming it (round 14 desktop): a
  // build directory repeated on every row buried the file names.
  const groups = () => {
    const out: { dir: string; files: string[] }[] = [];
    const at = new Map<string, number>();
    for (const full of props.paths.slice(0, steps.count())) {
      const path = full.slice(shared().length);
      const dir = path.slice(0, path.lastIndexOf("/") + 1);
      let i = at.get(dir);
      if (i === undefined) {
        i = out.length;
        at.set(dir, i);
        out.push({ dir, files: [] });
      }
      out[i]!.files.push(full);
    }
    return out;
  };
  return (
    <>
      <Show when={shared()}>
        <p class="tiny muted rv-path-shared">
          All in{" "}
          <span class="mono">
            <Breakable text={shared()} />
          </span>
        </p>
      </Show>
      <ul class="rv-skipped-list rv-path-list" classList={{ "rv-path-cols": steps.count() > 12 }}>
        <For each={groups()}>
          {(group) =>
            group.files.length === 1 ? (
              <li class="mono tiny" title={group.files[0]}>
                <span class="rv-path-dir">
                  <Breakable text={group.dir} />
                </span>
                <span class="rv-path-base">
                  <Breakable text={baseName(group.files[0]!)} />
                </span>
              </li>
            ) : (
              <li class="mono tiny rv-path-group" title={`${shared()}${group.dir}`}>
                <span class="rv-path-dir">
                  <Breakable text={group.dir || "./"} />
                </span>
                <ul class="rv-path-files">
                  <For each={group.files}>
                    {(full) => (
                      <li class="rv-path-base" title={full}>
                        <Breakable text={baseName(full)} />
                      </li>
                    )}
                  </For>
                </ul>
              </li>
            )
          }
        </For>
      </ul>
      <StepButtons total={props.paths.length} steps={steps} noun="files" />
    </>
  );
}

/**
 * Explanatory text that a phone folds under a one-line summary and wider
 * screens show in full (round 24 phone: the budget section's notes pushed
 * its fields a screen apart).
 */
export function PhoneFold(props: { summary: string; children: JSX.Element }) {
  return (
    <Show when={isPhone()} fallback={props.children}>
      <details class="rv-phone-fold tiny">
        <summary>{props.summary}</summary>
        {props.children}
      </details>
    </Show>
  );
}

// No lookbehind anywhere here: Safari before 16.4 rejects it at parse time and
// the whole review module would fail to load.
/** Text that ends in an abbreviation ("e.g", "Mr"), so its period is not a sentence end. */
const ABBREVIATION_END = /\b(?:e\.g|i\.e|etc|vs|cf|approx|Mr|Mrs|Ms|Dr|St|No|Inc|Ltd|U\.S|Fig)$/;
function firstSentenceMark(text: string, mark: RegExp): { index: number; length: number } | null {
  const re = new RegExp(mark.source, "g");
  for (let m = re.exec(text); m; m = re.exec(text))
    if (!ABBREVIATION_END.test(text.slice(0, m.index)))
      return { index: m.index, length: m[0].length };
  return null;
}
/** ". " before a capital or digit, not after an abbreviation. */
export const sentenceBreak = (text: string) => firstSentenceMark(text, /\.\s+(?=["'“‘]?[A-Z0-9])/);
/** Index of the first sentence's ".", "!" or "?" (before whitespace or the end), or -1. */
export const sentenceEnd = (text: string) => firstSentenceMark(text, /[.!?](?=\s|$)/)?.index ?? -1;

/**
 * Long help text, first sentence first: the rest opens with "More". A
 * settings section that led with a nine-line paragraph read as a wall.
 */
export function Brief(props: { text: string }) {
  const [open, setOpen] = createSignal(false);
  const parts = () => {
    if (props.text.length <= 160) return null;
    // A sentence ends at ". " before a capital or digit (not "e.g. the" or
    // "e.g. AWS"); a short one ("No cost.") still leads.
    const match = sentenceBreak(props.text);
    if (!match) return null;
    return [props.text.slice(0, match.index + 1), props.text.slice(match.index + match.length)];
  };
  return (
    <Show when={parts()} fallback={props.text}>
      {(p) => (
        <>
          {p()[0]} <Show when={open()}>{p()[1]} </Show>
          <button
            type="button"
            class="text-link tiny"
            aria-expanded={open()}
            onClick={() => setOpen(!open())}
          >
            {open() ? "Less" : "More"}
          </button>
        </>
      )}
    </Show>
  );
}

export function SeverityBadge(props: { severity: ReviewSeverity | "" }) {
  const severity = () => (props.severity === "" ? undefined : props.severity);
  return (
    <Show when={severity()} fallback={<span class="rv-sev none">None</span>}>
      {(severity) => (
        <span class="rv-sev" data-severity={severity()}>
          <i aria-hidden="true" />
          {SEVERITY_LABEL[severity()]}
        </span>
      )}
    </Show>
  );
}

const RUN_TONE: Record<string, ChipTone> = {
  queued: "paper",
  running: "blue",
  publishing: "blue",
  completed: "green",
  partial: "amber",
  failed: "coral",
  superseded: "paper",
  cancelled: "paper",
  skipped: "amber",
};

/**
 * A run's status chip, from displayStatus (one name for a state on every
 * surface): the backend's status, stuck, or cancelling.
 */
export function RunStatusChip(props: { display: { key: string; label: string } }) {
  const stuck = () => props.display.key === "stuck_queued" || props.display.key === "stuck_running";
  const key = () => props.display.key;
  return (
    <Chip
      tone={stuck() || key() === "cancelling" ? "amber" : (RUN_TONE[key()] ?? "paper")}
      dot
      live={key() === "running" || key() === "publishing" || key() === "cancelling"}
      title={
        stuck()
          ? "Past its time limit (or the usual wait to start) with no result."
          : key() === "cancelling"
            ? "Cancel requested: the review stops within about a minute."
            : RUN_STATUS_HELP[key()]
      }
    >
      {props.display.label}
    </Chip>
  );
}

/**
 * An explanation a touch screen can reach: a small "?" button that shows the
 * text in place (a `title` tooltip never appears on a tap).
 */
export function InfoTip(props: { label: string; text: string }) {
  const [open, setOpen] = createSignal(false);
  return (
    <span class="rv-info">
      <button
        type="button"
        class="rv-info-btn"
        aria-expanded={open()}
        aria-label={`About ${props.label}`}
        onClick={() => setOpen(!open())}
        data-testid="info-tip"
      >
        ?
      </button>
      <Show when={open()}>
        <span class="rv-info-text tiny" role="note">
          {props.text}
        </span>
      </Show>
    </span>
  );
}

/**
 * The words the review console uses, one term per concept, defined once
 * (round 13 copy D28). Every screen uses these and no synonyms.
 */
export const REVIEW_GLOSSARY: readonly [term: string, meaning: string][] = [
  ["Inline on the PR", "A comment of its own on a changed line (or the file) of the pull request."],
  [
    "In the PR summary",
    "Named in Ditto's one summary review on the pull request, not a comment of its own: over the comment limit, off the changed lines, or refused inline by GitHub.",
  ],
  [
    "Already on the PR",
    "An earlier review's comment for the same issue is still on the pull request; this review didn't post it again.",
  ],
  [
    "Not on GitHub",
    "Kept off the pull request by a threshold, the verifier, a path filter or the comment limit. It's recorded here, with its reason.",
  ],
  [
    "Skipped",
    "A review that never started because a spend limit or the monthly budget had no room for it. Nothing was sent to a model or charged; Ditto starts it once there is room.",
  ],
  [
    "Superseded",
    "A newer commit (or a closed or changed pull request) came first, so it published nothing.",
  ],
  [
    "Dismissed",
    "An owner or admin marked it as not worth acting on, with a reason. Its comment stays on GitHub.",
  ],
  [
    "Confidence",
    "How sure the independent verifier is that a finding is real, from 0 to 100. It is re-scored on every review, so the same finding can read 82% on one review and 83% on the next.",
  ],
  [
    "Issues fixed by autofix",
    "Issues on GitHub whose newest review says an autofix commit fixed them: each issue once per pull request.",
  ],
  [
    "Fixes committed",
    "The fixes in autofix's commits, one per finding in each commit. An issue fixed twice (two pushes) counts twice, so this can differ from issues fixed.",
  ],
  [
    "Dismissal undone",
    "An owner or admin undid a dismissal. The finding is back to how the review left it: not on GitHub if the dismissal kept it off, and it can be posted.",
  ],
  [
    "Ditto Router, endpoint, Router key",
    "Ditto Router is Ditto's inference service. An endpoint is a workspace's Router setup (model, credits, spending limit) that reviews bill to. Each review runs on its own Router key, capped at the budget per run.",
  ],
  [
    "Owner or admin",
    "A workspace manager: they can start, retry and cancel reviews, change settings, post and dismiss findings.",
  ],
];

export function GlossaryTip() {
  const [open, setOpen] = createSignal(false);
  return (
    <span class="rv-info">
      <button
        type="button"
        class="text-link tiny"
        aria-expanded={open()}
        onClick={() => setOpen(!open())}
        data-testid="glossary"
      >
        What these terms mean
      </button>
      <Show when={open()}>
        <dl class="rv-info-text rv-glossary tiny" role="note">
          <For each={REVIEW_GLOSSARY}>
            {([term, meaning]) => (
              <>
                <dt>{term}</dt>
                <dd>{meaning}</dd>
              </>
            )}
          </For>
        </dl>
      </Show>
    </span>
  );
}

/**
 * "12 days ago", never "2 weeks ago" for 12 days: the weekly panel buckets
 * by 7-day windows, and a row labelled "2 weeks ago" counted in "the 7 days
 * before" read as a contradiction (round 13 copy D17). Under two weeks it
 * counts days; beyond, the console's usual relative time.
 */
export function reviewRelative(
  value: string | null | undefined,
  fallback: string,
  now: number,
): string {
  const at = Date.parse(value ?? "");
  if (!Number.isFinite(at)) return fallback;
  const days = (now - at) / 86_400_000;
  if (days >= 7 && days < 14) return `${Math.floor(days)} days ago`;
  return formatRelative(value, fallback, now);
}

/** A 0–100 meter that also reads as text, so the value never rests on colour alone. */
export function ConfidenceMeter(props: {
  value: number | null;
  threshold?: number;
  /** The mark is today's threshold, not the one the review ran with. */
  current?: boolean;
}) {
  return (
    <Show
      when={props.value !== null}
      fallback={<span class="rv-confidence none">No confidence score</span>}
    >
      <span
        class="rv-confidence"
        classList={{ low: props.threshold !== undefined && (props.value ?? 0) < props.threshold }}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={props.value ?? 0}
        aria-label="Verifier confidence"
        title={
          props.threshold !== undefined
            ? `Verifier confidence ${props.value}%. The mark is ${props.current ? "this repository's current" : "this review's"} ${props.threshold}% threshold for posting.`
            : `Verifier confidence ${props.value}%`
        }
      >
        <span class="bar" aria-hidden="true">
          <i style={{ width: `${props.value}%` }} />
          <Show when={props.threshold !== undefined}>
            <b style={{ left: `${props.threshold}%` }} />
          </Show>
        </span>
        <span class="num">{props.value}%</span>
        <span class="rv-confidence-k">confidence</span>
      </span>
      <Show when={props.threshold !== undefined}>
        <InfoTip
          label="the confidence score"
          text={`How sure the independent verifier is (0–100%). The mark on the bar is ${props.current ? "this repository's current" : "this review's"} ${props.threshold}% threshold: findings below it aren't posted inline.`}
        />
      </Show>
    </Show>
  );
}

function InlineNodes(props: { nodes: Inline[] }) {
  return (
    <For each={props.nodes}>
      {(node) => (
        <Branch>
          <Match when={node.type === "text" && node}>{(n) => n().text}</Match>
          <Match when={node.type === "code" && node}>
            {/* One unit per path segment: "--construction-highlight" broke
                after its "--" mid-sentence (round 32, 1024px). */}
            {(n) => (
              <code>
                <Breakable text={n().text} />
              </code>
            )}
          </Match>
          <Match when={node.type === "strong" && node}>
            {(n) => (
              <strong>
                <InlineNodes nodes={n().children} />
              </strong>
            )}
          </Match>
          <Match when={node.type === "em" && node}>
            {(n) => (
              <em>
                <InlineNodes nodes={n().children} />
              </em>
            )}
          </Match>
          <Match when={node.type === "link" && node}>
            {(n) => (
              <a href={n().href} target="_blank" rel="noopener noreferrer">
                <InlineNodes nodes={n().children} />
              </a>
            )}
          </Match>
        </Branch>
      )}
    </For>
  );
}

function BlockNode(props: { block: Block }) {
  return (
    <Branch>
      <Match when={props.block.type === "p" && props.block}>
        {(b) => (
          <p>
            <InlineNodes nodes={b().children} />
          </p>
        )}
      </Match>
      <Match when={props.block.type === "h" && props.block}>
        {(b) => (
          <p class="rv-md-h">
            <strong>
              <InlineNodes nodes={b().children} />
            </strong>
          </p>
        )}
      </Match>
      <Match when={props.block.type === "quote" && props.block}>
        {(b) => (
          <blockquote>
            <InlineNodes nodes={b().children} />
          </blockquote>
        )}
      </Match>
      <Match when={props.block.type === "ul" && props.block}>
        {(b) => (
          <ul>
            <For each={b().items}>
              {(item) => (
                <li>
                  <InlineNodes nodes={item} />
                </li>
              )}
            </For>
          </ul>
        )}
      </Match>
      <Match when={props.block.type === "ol" && props.block}>
        {(b) => (
          <ol>
            <For each={b().items}>
              {(item) => (
                <li>
                  <InlineNodes nodes={item} />
                </li>
              )}
            </For>
          </ol>
        )}
      </Match>
      <Match when={props.block.type === "code" && props.block}>
        {(b) => (
          <pre class="rv-md-code">
            <code>{b().text}</code>
          </pre>
        )}
      </Match>
    </Branch>
  );
}

/**
 * A one-line finding title with its `code` spans set as code: printed raw,
 * the backticks made generated titles read like debug output (round 32).
 * An unpaired backtick stays as text.
 */
export function InlineCode(props: { text: string; prose?: boolean }) {
  return (
    <For each={props.text.split(/(`[^`]+`)/)}>
      {(part) =>
        part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
          // Running prose breaks a path between its segments, as Markdown
          // does. Inside a line clamp an inline-block segment is squeezed to
          // a sliver, so there a short identifier just does not wrap.
          <code
            class="rv-inline-code"
            classList={{ "rv-nowrap": !props.prose && part.length <= 30 }}
          >
            {props.prose ? <Breakable text={part.slice(1, -1)} /> : part.slice(1, -1)}
          </code>
        ) : (
          part
        )
      }
    </For>
  );
}

export function Markdown(props: { source: string; class?: string }) {
  const blocks = () => parseMarkdown(props.source);
  return (
    <div class={`rv-md ${props.class ?? ""}`}>
      <For each={blocks()}>{(block) => <BlockNode block={block} />}</For>
    </div>
  );
}

/** A labelled figure for stat strips inside the review screens. */
export function Figure(props: {
  label: string;
  value: JSX.Element;
  sub?: JSX.Element;
  testid?: string;
}) {
  return (
    <div class="rv-figure" data-testid={props.testid}>
      <span class="k">{props.label}</span>
      <span class="v">{props.value}</span>
      <Show when={props.sub}>
        <span class="s">{props.sub}</span>
      </Show>
    </div>
  );
}
