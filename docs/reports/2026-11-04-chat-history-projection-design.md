# Chat history projection: exploration

Status: proposed; no storage migration or production behavior is implemented.

## Goal and observed constraints

Prioritize opening the newest turns on mobile. Request older pages as the reader
approaches them, and defer bulky tool details until requested. The lightweight
feed is a presentation view: canonical history, agent context, memory retrieval,
exports, and full detail access must retain the complete data.

The conversations endpoint currently returns `input` and `output` arrays in
five-turn pages. The output array mixes assistant text, tool activity, images,
and interactive cards. A `tool_result` can be the actual answer or a card, not
just an expandable log. Code Mode can emit multiple separate approval results
with synthetic IDs, and the client depends on backend-authored provenance;
inferring approval safety from a script or tool name is insufficient. The
renderer also accepts nested or encoded structured results and older shapes.

The endpoint currently opens the whole encrypted output column before
constructing the response. Filtering after that point can reduce transferred
bytes and client work, but does not eliminate the full database read or
decryption. A genuinely cheaper backend read requires independently readable
storage or a maintained projection. Quantify those costs before choosing it.

## Versioned feed and full details

- Add explicit ordered UI items for visible cards and approvals, alongside the
  original tool events. Preserve the original event IDs, call and result
  relationship, backend-authored origin, graph, part order, and all fields needed
  for rendering and actions. Multiple Code Mode approvals must remain multiple
  independently actionable cards.
- Use an opt-in versioned feed projection for new clients. It may send those UI
  items, normal text and media, plus small tool-activity summaries and stable
  references, while deferring verbose tool payloads. Old clients continue to
  receive their existing representation. Keep the canonical tool events intact
  and ensure new clients do not render both an original card and its projection.
- Fetch full details on expansion through an authorized graph-scoped endpoint;
  investigate reusing `GET /api/v2/users/{user_id}/conversations/{pair_id}`.
  Cache by account, graph, item and content revision, and reauthorize after
  access changes. Preserve order, loading and retry state, and behavior across
  reopen, navigation, reconnect, and live streaming.
- For new writes, derive explicit items at the trusted dispatcher that already
  emits the card, rather than trying to statically analyze a Code Mode script.
  Unknown, ambiguous, unsupported or legacy shapes retain their original data;
  never omit a result solely because its wrapper is unfamiliar.

## Safe migration

First define and test the versioned schema and the authoritative relationship
between a source event and its derived UI item. Dual-write new records and
retain old reads. Backfill existing rows in bounded, restartable batches with a
dry run, counts by type and byte size, checkpoints, and failure reporting that
does not log user content. Derive and store data under the source graph's
encryption regime; mixed encryption versions and graph key availability must
be handled per row. Re-read authorization for shared graphs.

Approval decisions currently compare-and-swap the stored output, including
encrypted rows. A backfill must not overwrite a concurrent approval, edit, or
deletion: use the canonical content revision or an equivalent atomic guard and
retry against the updated source. The derived item must reflect current
authoritative approval status. Invalidate or delete projections and caches when
their source is edited, deleted, transferred, revoked or rekeyed. Verify parity
and rollback on a representative non-production corpus before considering any
production backfill or removal of old reads. No destructive migration is
authorized by this document.

## Reusing finalized Markdown

The client already lexes and sanitizes Markdown into cached blocks. Explore
persisting a finalized representation generated on a client, rather than
rendering it again on the server. A cache key must bind the source content
revision, renderer and sanitizer versions, math mode, and all other inputs that
change the result. Treat client-supplied markup as untrusted on every reader:
the receiving client still needs an appropriate security boundary and parity
tests. A source hash alone does not prove submitted HTML represents that
source: define cache-write authorization and content-integrity validation so
a reader cannot poison another reader's displayed content. Never persist
ephemeral signed URLs as durable output. Apply the graph's
encryption, ownership, retention and deletion rules to any stored derivative;
do not create plaintext caches for encrypted content.

Measure parsing, sanitization, transfer, and DOM creation separately. Reusing
rendered blocks does not eliminate DOM construction, layout, or the work of
mounting a single enormous visible answer. Streaming continues on the client;
only finalized content is a candidate for persistent reuse.

An instrumented warm-reopen experiment used the same five-answer, 81,325
character-per-answer synthetic fixture on a 412 x 915 emulated phone at 4x
CPU. Across three runs with all five answers mounted, median accumulated time
inside the renderer was 121 ms lexing, 243 ms parsing cache misses, 2,281 ms
sanitizing cache misses, and 227 ms patching Markdown blocks. The median
injected-key event duration was 5,880 ms. With mount-on-approach enabled, only
one answer mounted and its blocks were all cache hits: parsing and sanitizing
misses took 0 ms, while the median event duration remained 712 ms. The stage
instrumentation adds overhead, does not account for all application and browser
work, and is not a real-device or production measurement. These results support
testing cache reuse and fewer mounted turns together; they do not prove how much
an untrusted cross-device cache can avoid after its security checks.

## Follow-up on the current paging implementation

On main `5215ef22` (including automatic history paging), the same five-answer
fixture produced Event Timing durations of 5,328, 5,168 and 5,128 ms with all
five turns mounted, and 648, 664 and 640 ms with this simulator-only experiment
enabled. The visible answer's rendered HTML matched the corresponding control
answer and the draft survived. One independent synthetic card check ran while
these comparisons were in progress, so they are directional, not isolated
benchmark results. A separate, isolated alternating comparison of this
experiment alone versus the experiment combined with the draft session-local
Markdown cache gave 616/608/600 ms versus 616/600/576 ms. The cache did not
materially change this warm case. Each run used an emulated 412 x 915 phone,
4x CPU throttling, five 81,325-character answers, a synthetic key event during
reopen, and the Event Timing self-test. These are not device or production
measurements.

A sampled Chrome CPU profile charged most of the remaining long task to the
composer's synchronous geometry read in `publishComposerGrowth`; the read can
force layout of the newly mounted content. That read protects the mobile feed
from an intermediate size change, so the sample is a lead for further tracing,
not evidence that removing the read would preserve responsiveness or scroll
stability. An exploratory `content-visibility` rule shifted some work out of
input dispatch but still had hundreds of milliseconds of event-to-paint delay;
its scroll, height estimation, and browser compatibility are unproven.

Eight focused mobile simulator scenarios passed with lazy turns enabled,
covering surface return, streaming, automatic paging, and two approval-card
layouts. A rich-card check also retained a selected generative card and image
node while scrolling away and back. A scrollbar-drag test sometimes stopped
outside its intended prefetch range on both variants, more often with estimated
heights, so its initial failure cannot establish a product regression. When a
separate drag actually reached the two-screen range, automatic paging loaded
the expected rows and retained the reading anchor. These checks do not prove
all cards, variable-height restoration, fast flings, native accessibility, or
bounded memory. In particular, visited turns remain mounted.

## Retention measurement and eviction requirements

At draft head `09f49a3b`, a separate Boat run visited synthetic history on a
412 x 915 emulated Chromium phone at 4x CPU. The fixture had 105 turns: ordinary
turns had 20 Markdown paragraphs each, and four turns contained a generative
card, a tool approval, a workflow card, and an image. The probe checked all
four rendered. `Memory.getDOMCounters` counts the browser document's nodes,
not only the transcript; `Runtime.getHeapUsage` reports V8 used heap after an
explicit GC, not total browser or device memory.

| Loaded turns | Mounted turns | Document DOM nodes | V8 used heap |
| ---: | ---: | ---: | ---: |
| 5 | 2 | 2,795 | 64.0 MB |
| 25 | 25 | 12,821 | 76.5 MB |
| 50 | 50 | 23,670 | 87.8 MB |
| 75 | 75 | 34,503 | 99.5 MB |
| 100 | 100 | 45,283 | 111.7 MB |

The table is one of two similar synthetic runs, not a production distribution
or a total-memory benchmark. Programmatic scrolling visits each row and
user-wheel input requests subsequent pages; it is not a fling-latency
measurement. The probe uses a
disposable simulator browser. Native `window.find` did not find a sentinel in
an as-yet-unloaded page and did find it after visiting. This shows the existing
paging limitation; it does not isolate an additional virtualization regression.
Selecting the rendered sentinel and pressing Copy put the expected text on the
simulator clipboard. As a deliberate negative control, removing its row then
cleared the selection. The probe destroys that synthetic page afterward.

A separate component-level remount control entered a workflow approval input,
unmounted `RecipeApprovalCard`, and rendered the same proposal and idempotency
key again. The input returned empty (one targeted Vitest case passed; five
unrelated cases were skipped). This is evidence against evicting the whole card,
not an end-to-end device test. Gen UI's selected answers use a separate draft
store, but recipe inputs and other card action state still live in component
signals. Preserving one card type does not prove parity for the others.

A candidate bounded design should first make each evictable card's editable
and in-flight state restorable using the authenticated account, graph, thread,
source pair and stable tool-result identity. Unknown or unsupported card
shapes must fail open. Keep plaintext derivatives on the client under the
graph's security and retention rules; do not send them to a server-side search
index that cannot respect encryption. Explicit deletion, account changes,
access revocation, rekeying and concurrent approval decisions need their own
invalidation and authoritative-server handling.

Then measure turn heights per width, retain a bounded window around the reader,
and preserve the existing single scroll controller's message-and-offset anchor
through eviction, remount, prepends, media resize, streaming and viewport
changes. Pin focused rows, live selections, open interactions and in-flight
actions until they are safe to release. Those pins are intentional exceptions:
they mean a strict upper bound cannot be promised for arbitrarily large active
selections or unsupported interactive cards. A separate block-level approach is
still needed for one huge visible answer.

The user has said an app-owned Find command is acceptable. Such a command must
search paged, decrypted content on the client within a bounded cache, materialize
and navigate to the correct result, and handle cancellation and results not yet
fetched. Browser
native Find cannot search DOM that has been unmounted; do not present the
app-owned command as preserving every browser or operating-system Find entry
point. Keep copy and selection working for mounted/pinned ranges and prove the
negative controls fail before claiming the protections work. None of this
eviction or Find design is enabled by this draft.

## Required validation

The simulator renderer inventory currently contains 67 synthetic fixtures,
including 22 with tool results, one non-array output, and unknown future part
types. It includes direct and orphaned approvals, generative cards, browser
sessions, tool errors and malformed envelopes. This is a useful parity corpus,
not a production distribution or an estimate of real byte savings.

Compare bytes, server read/decrypt time, client parse and render time,
keystroke-to-paint, scrolling, and memory before and after on mobile-sized
fixtures and actual devices. Include direct and Code Mode calls, multiple
simultaneous approvals, feedback, gen UI, nested and malformed payloads,
images, question/answer cards, unknown types, mixed encrypted and plaintext
rows, shared graphs, failed requests, stale updates, and older clients. Verify
against the original full output and exercise card actions after reload. Test
streaming, backfill races, access revocation and rekeying without relying on
production account data.
