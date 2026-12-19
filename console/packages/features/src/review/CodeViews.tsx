import { createMemo, createSignal, For, type JSX, onCleanup, onMount, Show } from "solid-js";
import { type DiffRow, lineDiff, parseDiffHunk } from "./model";

/**
 * A horizontally scrolling code region that shows it scrolls: a fade on the
 * side with more code, and a thin always-visible scrollbar. On a phone a
 * clipped line with no hint reads as the end of the code.
 */
export function ScrollArea(props: { label: string; children: JSX.Element }) {
  let el: HTMLDivElement | undefined;
  const [more, setMore] = createSignal({ left: false, right: false });
  const measure = () => {
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setMore({ left: el.scrollLeft > 2, right: max - el.scrollLeft > 2 });
  };
  onMount(() => {
    measure();
    if (typeof ResizeObserver === "undefined" || !el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const changes = new MutationObserver(measure);
    changes.observe(el, { subtree: true, childList: true, characterData: true });
    onCleanup(() => {
      observer.disconnect();
      changes.disconnect();
    });
  });
  return (
    <div
      class="rv-scroll-wrap"
      data-more-left={more().left ? "true" : undefined}
      data-more-right={more().right ? "true" : undefined}
    >
      <div
        ref={(node) => (el = node)}
        class="rv-code-scroll"
        tabindex="0"
        role="region"
        aria-label={props.label}
        onScroll={measure}
      >
        {props.children}
      </div>
      <Show when={more().right}>
        <span class="rv-scroll-hint" aria-hidden="true" data-testid="scroll-hint">
          scroll →
        </span>
      </Show>
    </div>
  );
}

/**
 * Which file each number column counts lines in. The two views number
 * different files: the hunk compares base with head, a suggestion compares
 * head with head-after-the-fix, so a removed line shows its line in the file
 * it is removed from.
 */
// Past this many characters a line is generated or minified, not read across:
// it wraps inside its row rather than widening the whole snippet.
const LONG_LINE = 240;

/**
 * The phone's pinned number columns, sized to the widest line number in the
 * table: a fixed 30px let a five-digit number widen its column under the
 * next pinned cell. 10px mono digits are ~6.2px wide, plus 4px padding.
 */
const gutterStyle = (rows: { oldNo?: number; newNo?: number }[]) => {
  // A loop, not Math.max(...rows): a huge suggestion would pass more
  // arguments than the engine allows.
  let digits = 2;
  for (const row of rows)
    digits = Math.max(digits, String(row.oldNo ?? "").length, String(row.newNo ?? "").length);
  return { "--rv-no": `${Math.ceil(digits * 6.2) + 6}px` };
};
const isLongLine = (text: string) => text.length > LONG_LINE;

function NumberHeads(props: { left: [string, string]; right: [string, string] }) {
  return (
    <thead class="rv-lines-head">
      <tr>
        <th scope="col" class="rv-no" title={props.left[1]} data-testid="line-col-left">
          <span class="rv-no-label">{props.left[0]}</span>
        </th>
        <th scope="col" class="rv-no" title={props.right[1]} data-testid="line-col-right">
          <span class="rv-no-label">{props.right[0]}</span>
        </th>
        <th scope="col" class="rv-mark">
          <span class="sr-only">Change</span>
        </th>
        <th scope="col" class="rv-text">
          <span class="sr-only">Code</span>
        </th>
      </tr>
    </thead>
  );
}

function Segments(props: { row: DiffRow }) {
  return (
    <Show when={props.row.segments} fallback={props.row.text || " "}>
      {(segments) => (
        <For each={segments()}>
          {(segment) => (segment.changed ? <mark>{segment.text}</mark> : segment.text)}
        </For>
      )}
    </Show>
  );
}

/**
 * The diff hunk the finding sits in, with the finding's head-side range
 * highlighted. Rows are a table so screen readers get line numbers per row.
 */
export function HunkView(props: {
  hunk: string;
  path: string;
  startLine: number;
  line: number;
  actions?: JSX.Element;
}) {
  const lines = createMemo(() => parseDiffHunk(props.hunk));
  const flagged = (newNo: number | undefined) =>
    newNo !== undefined && newNo >= props.startLine && newNo <= props.line;
  return (
    <figure class="rv-code" data-testid="finding-hunk">
      <figcaption class="rv-code-head">
        <span class="mono rv-code-file" title={props.path}>
          <span class="rv-code-dir">{props.path.slice(0, props.path.lastIndexOf("/") + 1)}</span>
          <span class="rv-code-base">{props.path.slice(props.path.lastIndexOf("/") + 1)}</span>
        </span>
        <span class="rv-code-meta">
          {props.line < 1
            ? "context"
            : props.startLine === props.line
              ? `line ${props.line}`
              : `lines ${props.startLine}–${props.line}`}
        </span>
        {props.actions}
      </figcaption>
      <ScrollArea label={`Diff of ${props.path}`}>
        <table class="rv-lines" style={gutterStyle(lines())}>
          <NumberHeads
            left={["base", "Line number in the base commit (removed lines)"]}
            right={["head", "Line number in the pull request's head commit"]}
          />
          <tbody>
            <For each={lines()}>
              {(row) => (
                <tr
                  class={`rv-l ${row.kind}`}
                  classList={{ flagged: row.kind !== "del" && flagged(row.newNo) }}
                  data-flagged={row.kind !== "del" && flagged(row.newNo) ? "true" : undefined}
                >
                  <Show
                    when={row.kind !== "meta"}
                    fallback={
                      <td class="rv-meta" colSpan={4}>
                        {row.text}
                      </td>
                    }
                  >
                    <td class="rv-no" aria-label={row.oldNo ? `base line ${row.oldNo}` : undefined}>
                      {row.oldNo ?? ""}
                    </td>
                    <td class="rv-no" aria-label={row.newNo ? `head line ${row.newNo}` : undefined}>
                      {row.newNo ?? ""}
                    </td>
                    <td class="rv-mark" aria-hidden="true">
                      {row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}
                    </td>
                    <td class="rv-text" classList={{ "rv-long": isLongLine(row.text) }}>
                      <span class="sr-only">
                        {row.kind === "add" ? "Added: " : row.kind === "del" ? "Removed: " : ""}
                      </span>
                      {row.text || " "}
                    </td>
                  </Show>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </ScrollArea>
    </figure>
  );
}

/**
 * The finding's fix as a real diff: the head lines it replaces against the
 * suggestion, line-matched, with word emphasis inside edited lines. This is
 * what GitHub will apply when someone commits the suggestion.
 */
export function SuggestionDiff(props: {
  before: string;
  after: string;
  startLine: number;
  /** Withheld, but listed in the summary review (Additional findings). */
  inSummary?: boolean;
  /** False when GitHub cannot apply it (posted as a code block instead). */
  applicable?: boolean;
  /** Autofix already committed it: shown for reference. */
  appliedIn?: string;
  /** The finding's comment on GitHub, where the suggestion is accepted. */
  commentUrl?: string;
  /**
   * Where the finding is: `posted` (this review's comment carries the
   * suggestion), `duplicate` (an earlier review's comment does), `merged`
   * (collapsed into another finding of this review, whose comment does) or
   * `withheld` (never posted: nothing to accept on GitHub).
   */
  status?: string;
}) {
  const rows = createMemo(() => lineDiff(props.before, props.after, props.startLine));
  const stats = () => ({
    added: rows().filter((r) => r.kind === "add").length,
    removed: rows().filter((r) => r.kind === "del").length,
  });
  return (
    <figure
      class="rv-code rv-suggestion"
      data-testid="suggestion-diff"
      data-applicable={props.applicable === false ? "false" : "true"}
    >
      <figcaption class="rv-code-head">
        <span>
          {props.appliedIn
            ? `Applied by Autofix in ${props.appliedIn.slice(0, 7)} · shown for reference`
            : props.status === "withheld" && props.inSummary
              ? "Suggested change · the summary review lists this finding, but not as a comment you can accept: copy the fix or the patch below"
              : props.status === "withheld"
                ? "Suggested change · not on GitHub (this finding was not posted): copy the fix or the patch below"
                : props.applicable === false
                  ? "Proposed fix · posted as a code block (not every line is in the diff)"
                  : props.status === "merged"
                    ? "Suggested change · on GitHub in the comment of the finding it merged into"
                    : props.status === "duplicate"
                      ? "Suggested change · on GitHub in an earlier review's comment (Commit suggestion)"
                      : "Suggested change · accept it on GitHub (Commit suggestion)"}
          <Show
            when={
              !props.appliedIn &&
              props.status !== "withheld" &&
              props.applicable !== false &&
              props.commentUrl
            }
          >
            {(url) => (
              <>
                {" · "}
                <a class="text-link" href={url()} target="_blank" rel="noopener noreferrer">
                  open the thread
                </a>
              </>
            )}
          </Show>
        </span>
        <span class="rv-code-meta" data-testid="suggestion-stats">
          <span class="rv-add-count">+{stats().added}</span>{" "}
          <span class="rv-del-count">−{stats().removed}</span>
        </span>
      </figcaption>
      <Show when={!props.before.trim()}>
        <p class="rv-code-note">
          The engine did not return the original lines for this finding, so only the replacement is
          shown.
        </p>
      </Show>
      <ScrollArea label="Suggested change">
        <table class="rv-lines" style={gutterStyle(rows())}>
          <NumberHeads
            left={["head", "Line number in the head commit, before the fix (removed lines)"]}
            right={["fixed", "Line number after the fix is applied (added lines)"]}
          />
          <tbody>
            <For each={rows()}>
              {(row) => (
                <tr class={`rv-l ${row.kind}`} data-kind={row.kind}>
                  <td
                    class="rv-no"
                    aria-label={row.oldNo ? `head line ${row.oldNo}` : undefined}
                    data-col="head"
                  >
                    {row.oldNo ?? ""}
                  </td>
                  <td
                    class="rv-no"
                    aria-label={row.newNo ? `fixed line ${row.newNo}` : undefined}
                    data-col="fixed"
                  >
                    {row.newNo ?? ""}
                  </td>
                  <td class="rv-mark" aria-hidden="true">
                    {row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}
                  </td>
                  <td class="rv-text" classList={{ "rv-long": isLongLine(row.text) }}>
                    <span class="sr-only">
                      {row.kind === "add" ? "Added: " : row.kind === "del" ? "Removed: " : ""}
                    </span>
                    <Segments row={row} />
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </ScrollArea>
    </figure>
  );
}
