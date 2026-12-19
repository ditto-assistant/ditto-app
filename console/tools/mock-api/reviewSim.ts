import { markerOf } from "../../packages/features/src/review/model";
import type {
  ReviewAutofix,
  ReviewFinding,
  ReviewRepository,
  ReviewResult,
  ReviewRun,
  ReviewSeverity,
} from "../../packages/api-client/src";
import {
  pathIncluded,
  severityForPath,
  severityRank,
} from "../../packages/features/src/review/model";
import { FIXTURE_REVIEWS, priced, VERIFY_MODEL } from "./review";

/**
 * What the simulator's review engine returns for a console-started run or a
 * retry. It has to be faithful, because blind testers read every oddity as a
 * product bug:
 *
 * - the review is of THAT pull request: a PR with an earlier review keeps its
 *   issues (minus what autofix already committed, and anything already on
 *   GitHub comes back as a duplicate); every other open PR has its own
 *   finding in its own language and files;
 * - the repository's current thresholds and path rules decide what is posted,
 *   exactly as the engine and publication apply them;
 * - cost follows the review and verifier models' catalog prices, and a review
 *   that would pass 90% of the budget stops there, as the Router does.
 */

type Draft = {
  path: string;
  line: number;
  startLine?: number;
  severity: ReviewSeverity;
  category: string;
  confidence: number;
  title: string;
  body: string;
  existingCode: string;
  suggestion: string;
  diffHunk: string;
  reason: string;
  issueKey: string;
};

type PrReview = {
  overview: string;
  risk: "low" | "medium" | "high";
  walkthrough: Array<[string, string]>;
  symbols: Array<[string, string, string, number, number]>;
  findings: Draft[];
  /** [reviewIn, reviewOut, verifyIn, verifyOut] */
  usage: [number, number, number, number];
};

const hunk = (...rows: string[]) => rows.join("\n");

export const REVIEWS: Record<string, PrReview> = {
  "pat-lee/router-api#474": {
    overview:
      "Emails a key's owner when its spend crosses a threshold. The threshold comparison mixes cents and dollars, so alerts fire at 1% of the configured limit.",
    risk: "medium",
    walkthrough: [["pkg/alerts/spend.go", "Threshold check and alert emails."]],
    symbols: [["CheckSpend", "func", "pkg/alerts/spend.go", 49, 3]],
    findings: [
      {
        path: "pkg/alerts/spend.go",
        line: 54,
        severity: "high",
        category: "bug",
        confidence: 91,
        title: "Alert threshold compares cents to dollars",
        body: "`spentCents` is in cents and `limitDollars` in dollars, so the alert fires at 1% of the configured limit and every key with any real spend emails its owner on each check.",
        existingCode: "\tif spentCents >= limitDollars {",
        suggestion: "\tif spentCents >= limitDollars*100 {",
        diffHunk: hunk(
          "@@ -51,3 +51,6 @@ func CheckSpend(ctx context.Context, k Key) error {",
          " \tspentCents := k.SpentCents()",
          " \tlimitDollars := k.AlertLimitUSD",
          " ",
          "+\tif spentCents >= limitDollars {",
          "+\t\treturn notify(ctx, k.Owner, spentCents)",
          "+\t}",
        ),
        reason:
          "`SpentCents()` returns cents (pkg/keys/key.go:88) while `AlertLimitUSD` is whole dollars (pkg/keys/key.go:31); spend.go:54 compares them directly.",
        issueKey: "spend_alert_units",
      },
    ],
    usage: [14_000, 900, 4_000, 250],
  },
  "pat-lee/console-web#1301": {
    overview:
      "Swaps the third-party date picker for a headless calendar built on the design system. Changing the month drops keyboard focus.",
    risk: "medium",
    walkthrough: [["src/components/DatePicker.tsx", "New picker shell and keyboard handling."]],
    symbols: [["DatePicker", "component", "src/components/DatePicker.tsx", 30, 3]],
    findings: [
      {
        path: "src/components/DatePicker.tsx",
        line: 39,
        severity: "medium",
        category: "maintainability",
        confidence: 82,
        title: "Keyboard focus is lost when the month changes",
        body: "Changing the month re-renders the grid with new day buttons, and nothing moves focus onto the new month, so a keyboard user's focus drops to `document.body` and the next Tab starts from the top of the page.",
        existingCode: "    setMonth(addMonths(month(), delta));",
        suggestion:
          '    setMonth(addMonths(month(), delta));\n    queueMicrotask(() => grid?.querySelector<HTMLElement>("[data-focus]")?.focus());',
        diffHunk: hunk(
          "@@ -36,3 +36,7 @@ export function DatePicker(props: DatePickerProps) {",
          "   let grid: HTMLDivElement | undefined;",
          " ",
          "+  const step = (delta: number) => {",
          "+    setMonth(addMonths(month(), delta));",
          "+  };",
          "+",
          "   return (",
        ),
        reason:
          "`step` (DatePicker.tsx:38-40) replaces every day button through `<For each={days()}>`, and nothing after it calls `focus()`.",
        issueKey: "datepicker_focus_lost",
      },
    ],
    usage: [60_000, 3_000, 9_000, 400],
  },
  "omniaura/billing-service#57": {
    overview:
      "Charges or credits seat changes for the rest of the cycle. Removing seats charges the customer instead of crediting them.",
    risk: "high",
    walkthrough: [["internal/proration/seats.go", "Per-seat proration and the invoice line."]],
    symbols: [
      ["prorateSeats", "func", "internal/proration/seats.go", 38, 4],
      ["invoiceLine", "func", "internal/proration/seats.go", 66, 2],
    ],
    findings: [
      {
        path: "internal/proration/seats.go",
        line: 68,
        severity: "high",
        category: "data",
        confidence: 91,
        title: "Removing seats mid-cycle charges the customer instead of crediting them",
        body: "When seats are removed mid-cycle, `fraction` is negative, but `invoiceLine` passes `math.Abs(amount)` to the invoice, so every seat reduction is billed as a charge. Keep the sign.",
        existingCode:
          "\tline := stripe.InvoiceLine{Amount: int64(math.Abs(amount)), Description: desc}",
        suggestion: "\tline := stripe.InvoiceLine{Amount: int64(amount), Description: desc}",
        diffHunk: hunk(
          "@@ -66,3 +66,5 @@ func invoiceLine(amount float64, desc string) stripe.InvoiceLine {",
          " func invoiceLine(amount float64, desc string) stripe.InvoiceLine {",
          " \t// amount is negative for a credit.",
          "+\tline := stripe.InvoiceLine{Amount: int64(math.Abs(amount)), Description: desc}",
          "+\treturn line",
          " }",
        ),
        reason:
          "`prorateSeats` (seats.go:38) returns a negative amount when seats go down, and `invoiceLine` (seats.go:68) drops the sign with `math.Abs`.",
        issueKey: "proration_credit_sign",
      },
    ],
    usage: [24_000, 1_600, 9_000, 500],
  },
  "pat-lee/router-api#479": {
    overview:
      "Streams usage events to the ledger from the request path. While the ledger is unreachable the send loop never gives up, so every request that emits an event blocks.",
    risk: "high",
    walkthrough: [
      ["pkg/ledger/stream.go", "New streaming sender with a retry loop."],
      ["pkg/api/v5/usage.go", "Emits a usage event after each metered call."],
    ],
    symbols: [
      ["Send", "func", "pkg/ledger/stream.go", 26, 3],
      ["Streamer", "type", "pkg/ledger/stream.go", 14, 5],
    ],
    findings: [
      {
        path: "pkg/ledger/stream.go",
        line: 34,
        severity: "high",
        category: "bug",
        confidence: 88,
        title: "The send loop retries forever when the ledger is down",
        body: "`for attempt := 0; ; attempt++` has no exit but success, so while the ledger is unreachable every request goroutine that emits an event blocks for good. Bound it by `maxAttempts`; the `return err` after the loop then reports the last error.",
        existingCode: "\tfor attempt := 0; ; attempt++ {",
        suggestion: "\tfor attempt := 0; attempt < maxAttempts; attempt++ {",
        diffHunk: hunk(
          "@@ -30,4 +30,8 @@ func (s *Streamer) Send(ctx context.Context, ev Event) error {",
          " \tbody, err := json.Marshal(ev)",
          " \tif err != nil {",
          " \t\treturn err",
          " \t}",
          "+\tfor attempt := 0; ; attempt++ {",
          "+\t\tif err = s.post(ctx, body); err == nil {",
          "+\t\t\treturn nil",
          "+\t\t}",
        ),
        reason:
          "`Send` is called synchronously from the request path (pkg/api/v5/usage.go:58), and `maxAttempts` is declared in this package (stream.go:12) but unused.",
        issueKey: "unbounded_send_retry",
      },
    ],
    usage: [52_000, 2_300, 14_000, 700],
  },
  "pat-lee/router-api#476": {
    overview:
      "Moves sessions from the in-memory store to Postgres. The lookup query is built by string concatenation from the session cookie, which is an SQL injection.",
    risk: "high",
    walkthrough: [
      ["pkg/session/store.go", "Postgres-backed session store."],
      ["pkg/database/migrations/0042_sessions.sql", "Creates the sessions table."],
    ],
    symbols: [
      ["Load", "func", "pkg/session/store.go", 47, 4],
      ["Store", "type", "pkg/session/store.go", 12, 6],
    ],
    findings: [
      {
        path: "pkg/session/store.go",
        line: 52,
        severity: "critical",
        category: "security",
        confidence: 93,
        title: "Session lookup builds SQL from the session cookie",
        body: "The session id comes straight from the `session` cookie and is concatenated into the query, so a crafted cookie can read or change any row in the database. Pass it as a parameter.",
        existingCode:
          '\trows, err := s.db.Query(ctx, "SELECT data FROM sessions WHERE id = \'" + id + "\'")',
        suggestion: '\trows, err := s.db.Query(ctx, "SELECT data FROM sessions WHERE id = $1", id)',
        diffHunk: hunk(
          "@@ -48,3 +48,7 @@ func (s *Store) Load(ctx context.Context, id string) (*Session, error) {",
          ' \tif id == "" {',
          " \t\treturn nil, ErrNotFound",
          " \t}",
          "+",
          '+\trows, err := s.db.Query(ctx, "SELECT data FROM sessions WHERE id = \'" + id + "\'")',
          "+\tif err != nil {",
          "+\t\treturn nil, err",
        ),
        reason:
          "`Load` receives the raw `session` cookie value (pkg/api/middleware.go:27) and nothing validates its format first; `s.db` is the primary database pool (pkg/session/store.go:14), so the query can reach every table.",
        issueKey: "session_sql_injection",
      },
    ],
    usage: [61_000, 2_900, 18_000, 900],
  },
  "pat-lee/router-api#477": {
    overview:
      "Removes the legacy /v0 routes and their handlers. `/healthz` still points at the deleted legacy status handler, so the package no longer builds.",
    risk: "medium",
    walkthrough: [
      ["cmd/api/routes.go", "Unregisters /v0 and /v0/status."],
      ["cmd/api/v0.go", "Deleted: the legacy handlers."],
    ],
    symbols: [["routes", "func", "cmd/api/routes.go", 16, 1]],
    findings: [
      {
        path: "cmd/api/routes.go",
        line: 19,
        severity: "high",
        category: "bug",
        confidence: 97,
        title: "/healthz still calls the deleted legacy status handler",
        body: "This PR deletes `cmd/api/v0.go`, which defined `legacyStatus`, but `/healthz` is still wired to it, so `go build ./cmd/api` fails. Point it at `status`.",
        existingCode: '\tmux.HandleFunc("/healthz", legacyStatus)',
        suggestion: '\tmux.HandleFunc("/healthz", status)',
        diffHunk: hunk(
          "@@ -18,5 +18,3 @@ func routes(mux *http.ServeMux) {",
          ' \tmux.HandleFunc("/v1/", v1)',
          '-\tmux.HandleFunc("/v0/", v0)',
          '-\tmux.HandleFunc("/v0/status", legacyStatus)',
          ' \tmux.HandleFunc("/healthz", legacyStatus)',
          ' \tmux.HandleFunc("/metrics", metrics)',
        ),
        reason:
          "The code index finds no definition of `legacyStatus` at head (its only definition was cmd/api/v0.go:31, deleted here); `status` is defined in cmd/api/status.go:9 with the same signature.",
        issueKey: "healthz_undefined_handler",
      },
    ],
    usage: [24_000, 1_200, 6_000, 300],
  },
  "pat-lee/console-web#1305": {
    overview:
      "Adds a keyboard shortcuts panel to Settings. The panel's key listener is never removed, so every visit adds another one.",
    risk: "low",
    walkthrough: [
      ["src/settings/Shortcuts.tsx", "The shortcuts panel and key capture."],
      ["src/settings/index.tsx", "Adds the panel to the settings tabs."],
    ],
    symbols: [["ShortcutsPanel", "component", "src/settings/Shortcuts.tsx", 20, 1]],
    findings: [
      {
        path: "src/settings/Shortcuts.tsx",
        line: 27,
        severity: "medium",
        category: "performance",
        confidence: 86,
        title: "The key listener is never removed",
        body: "`ShortcutsPanel` adds a window `keydown` listener on every mount and never removes it, so each visit to Settings adds another listener that keeps recording keys after the panel is gone.",
        existingCode: '  window.addEventListener("keydown", onKey);',
        suggestion:
          '  window.addEventListener("keydown", onKey);\n  onCleanup(() => window.removeEventListener("keydown", onKey));',
        diffHunk: hunk(
          "@@ -22,3 +22,8 @@ export function ShortcutsPanel() {",
          "   const [capturing, setCapturing] = createSignal(false);",
          " ",
          "+  const onKey = (event: KeyboardEvent) => {",
          "+    if (capturing()) record(event);",
          "+  };",
          '+  window.addEventListener("keydown", onKey);',
          "+",
          "   return (",
        ),
        reason:
          "The panel is mounted by a `<Show>` on the active tab (src/settings/index.tsx:41), so it unmounts and remounts on every tab switch; nothing in Shortcuts.tsx calls `removeEventListener`.",
        issueKey: "shortcut_listener_leak",
      },
    ],
    usage: [21_000, 1_100, 5_000, 250],
  },
  // A wide PR: sixteen files, so a review of it fans out to dozens of agents.
  "pat-lee/console-web#1310": {
    overview:
      "Moves the inbox to a server-driven feed: a new sync client, paged queries, an optimistic composer and the settings that tune them. The sync client retries without a cap, and a page boundary can drop a message.",
    risk: "high",
    walkthrough: [
      ["src/sync/client.ts", "Long-poll sync client with retry and resume."],
      ["src/sync/cursor.ts", "Cursor encoding for paged reads."],
      ["src/sync/queue.ts", "Outgoing message queue."],
      ["src/api/inbox.ts", "Paged inbox endpoint client."],
      ["src/api/auth.ts", "Token refresh before sync."],
      ["src/inbox/Inbox.tsx", "Feed-driven inbox screen."],
      ["src/inbox/ThreadRow.tsx", "Row with unread and draft state."],
      ["src/inbox/useFeed.ts", "Hook that merges pages into one list."],
      ["src/composer/Composer.tsx", "Optimistic send."],
      ["src/composer/drafts.ts", "Draft persistence."],
      ["src/settings/SyncSettings.tsx", "Sync interval and page size settings."],
      ["src/lib/backoff.ts", "Exponential backoff helper."],
      ["src/lib/storage.ts", "IndexedDB wrapper for drafts."],
      ["src/sync/client.test.ts", "Sync client tests."],
      ["src/inbox/useFeed.test.ts", "Page merge tests."],
      ["docs/sync.md", "How sync works."],
    ],
    symbols: [
      ["SyncClient", "class", "src/sync/client.ts", 18, 6],
      ["encodeCursor", "func", "src/sync/cursor.ts", 9, 3],
      ["useFeed", "hook", "src/inbox/useFeed.ts", 14, 4],
      ["backoff", "func", "src/lib/backoff.ts", 5, 5],
      ["refreshToken", "func", "src/api/auth.ts", 22, 3],
    ],
    findings: [
      {
        path: "src/sync/client.ts",
        line: 64,
        severity: "high",
        category: "reliability",
        confidence: 90,
        title: "Sync retries forever with no cap",
        body: "`poll` calls itself after `backoff(attempt)` on every failure and never stops, so a revoked token keeps the tab hammering the API every 30 seconds for as long as it stays open.",
        existingCode: "    setTimeout(() => this.poll(attempt + 1), backoff(attempt));",
        suggestion: "",
        diffHunk: hunk(
          "@@ -60,3 +60,6 @@ export class SyncClient {",
          "     } catch (error) {",
          "+      this.failures += 1;",
          '       this.emit("error", error);',
          "+      const attempt = this.failures;",
          "+    setTimeout(() => this.poll(attempt + 1), backoff(attempt));",
          "     }",
        ),
        reason:
          "`backoff` (src/lib/backoff.ts:5-12) caps the delay at 30 s but nothing caps `attempt`, and a 401 is caught like any other error.",
        issueKey: "sync_retry_unbounded",
      },
      {
        path: "src/inbox/useFeed.ts",
        line: 41,
        severity: "medium",
        category: "bug",
        confidence: 84,
        title: "A message on a page boundary is dropped",
        body: "Pages are merged with `slice(1)` to skip the cursor row, but the API's cursor is exclusive, so the first message of every page after the first is lost.",
        existingCode: "      setItems((items) => [...items, ...page.items.slice(1)]);",
        suggestion: "      setItems((items) => [...items, ...page.items]);",
        diffHunk: hunk(
          "@@ -38,2 +38,6 @@ export function useFeed(query: FeedQuery) {",
          "   const load = async (cursor?: string) => {",
          "+    const page = await inbox.page({ ...query, cursor });",
          "+    batch(() => {",
          "+      setItems((items) => [...items, ...page.items.slice(1)]);",
          "+    });",
          "   };",
        ),
        reason:
          "`inbox.page` documents `cursor` as exclusive (src/api/inbox.ts:12), so the first item of a page is new.",
        issueKey: "feed_page_boundary",
      },
      {
        path: "src/api/auth.ts",
        line: 30,
        severity: "medium",
        category: "security",
        confidence: 64,
        title: "The refreshed token is logged",
        body: "`refreshToken` logs the whole response at debug level, which includes the new access token.",
        existingCode: '  log.debug("refreshed", response);',
        suggestion: '  log.debug("refreshed", { expiresAt: response.expiresAt });',
        diffHunk: hunk(
          "@@ -27,3 +27,5 @@ export async function refreshToken() {",
          " export async function refreshToken() {",
          '   const response = await post("/auth/refresh");',
          "+  if (!response.ok) throw new AuthError(response.status);",
          '+  log.debug("refreshed", response);',
          "   return response.token;",
        ),
        reason: "Debug logs ship to the browser console in production builds (src/lib/log.ts:4).",
        issueKey: "token_logged",
      },
    ],
    usage: [180_000, 9_000, 24_000, 1_200],
  },
  "pat-lee/console-web#1302": {
    overview:
      "Adds dark-mode colours for code blocks. Inline code in dark mode hard-codes white instead of the theme token.",
    risk: "low",
    walkthrough: [["src/styles/code.css", "Dark-theme rules for code and pre."]],
    symbols: [],
    findings: [
      {
        path: "src/styles/code.css",
        line: 14,
        severity: "low",
        category: "maintainability",
        confidence: 78,
        title: "Dark inline code hard-codes #fff instead of the theme token",
        body: "Every other dark rule reads a token; `color: #fff` ignores the high-contrast theme, which sets `--code-fg` to yellow.",
        existingCode: "  color: #fff;",
        suggestion: "  color: var(--code-fg);",
        diffHunk: hunk(
          "@@ -10,2 +10,6 @@",
          " }",
          " ",
          '+[data-theme="dark"] code {',
          "+  background: var(--code-bg);",
          "+  color: #fff;",
          "+}",
        ),
        reason:
          "`--code-fg` is defined for dark and high-contrast themes in src/styles/tokens.css:88 and :131; code.css:14 is the only literal colour in the file.",
        issueKey: "hardcoded_code_color",
      },
    ],
    usage: [9_000, 600, 2_500, 150],
  },
  "pat-lee/console-web#1303": {
    overview:
      "Experiments with inline thread previews. The preview renders the message's HTML without sanitising it.",
    risk: "high",
    walkthrough: [["src/components/ThreadPreview.tsx", "New preview card."]],
    symbols: [["ThreadPreview", "component", "src/components/ThreadPreview.tsx", 12, 2]],
    findings: [
      {
        path: "src/components/ThreadPreview.tsx",
        line: 18,
        severity: "high",
        category: "security",
        confidence: 90,
        title: "The preview renders message HTML without sanitising it",
        body: "`innerHTML={props.message.html}` puts message HTML, which other people write, straight into the page: a message with an `<img onerror>` runs script in the reader's session. Sanitise it as the message view does.",
        existingCode: "        innerHTML={props.message.html}",
        suggestion: "        innerHTML={sanitize(props.message.html)}",
        diffHunk: hunk(
          "@@ -14,3 +14,7 @@ export function ThreadPreview(props: ThreadPreviewProps) {",
          "   return (",
          '     <div class="thread-preview">',
          "+      <div",
          '+        class="preview-body"',
          "+        innerHTML={props.message.html}",
          "+      />",
          "     </div>",
        ),
        reason:
          "`message.html` comes from the API unmodified (src/api/messages.ts:30); the full message view passes it through `sanitize` (src/components/Message.tsx:44), the preview does not.",
        issueKey: "preview_unsanitised_html",
      },
    ],
    usage: [16_000, 900, 4_000, 200],
  },
  "pat-lee/docs-site#91": {
    overview:
      "Rewrites the quickstart around the CLI. One example shows a live-key prefix where a placeholder belongs.",
    risk: "low",
    walkthrough: [["docs/quickstart.md", "New quickstart."]],
    symbols: [],
    findings: [
      {
        path: "docs/quickstart.md",
        line: 32,
        severity: "low",
        category: "security",
        confidence: 80,
        title: "The quickstart shows a live-key prefix",
        body: "Readers copy examples verbatim; a `sk_live_` prefix teaches them to paste production keys into shells. Use a placeholder.",
        existingCode: "export DITTO_API_KEY=sk_live_your_key",
        suggestion: "export DITTO_API_KEY=<your API key>",
        diffHunk: hunk(
          "@@ -28,2 +28,6 @@ ## Authenticate",
          " ",
          " Create a key under Settings → API keys, then:",
          "+",
          "+```sh",
          "+export DITTO_API_KEY=sk_live_your_key",
          "+```",
        ),
        reason:
          "docs/quickstart.md:32 is the only example with a live prefix; the rest use `<your API key>`.",
        issueKey: "live_key_in_docs",
      },
    ],
    usage: [7_000, 400, 1_500, 100],
  },
  "omniaura/billing-service#58": {
    overview:
      "Adds tax IDs to invoices and validates them. The check rejects every VAT number that is not exactly 9 characters, which is most of them.",
    risk: "medium",
    walkthrough: [
      ["internal/invoice/tax.go", "Tax ID normalisation and validation."],
      ["internal/invoice/render.go", "Prints the tax ID on the invoice."],
    ],
    symbols: [["ValidateTaxID", "func", "internal/invoice/tax.go", 21, 3]],
    findings: [
      {
        path: "internal/invoice/tax.go",
        line: 27,
        severity: "high",
        category: "bug",
        confidence: 89,
        title: "VAT numbers are rejected unless they are exactly 9 characters",
        body: "EU VAT numbers are 8–14 characters with a country prefix (`DE123456789` is 11), so customers in most EU countries cannot save a tax ID and are invoiced without reverse charge.",
        existingCode: "\tif len(id) != 9 {",
        suggestion: "\tif !vatPattern.MatchString(id) {",
        diffHunk: hunk(
          "@@ -23,3 +23,7 @@ func ValidateTaxID(country, id string) error {",
          ' \tif id == "" {',
          " \t\treturn nil",
          " \t}",
          '+\tid = strings.ToUpper(strings.ReplaceAll(id, " ", ""))',
          "+\tif len(id) != 9 {",
          "+\t\treturn ErrInvalidTaxID",
          "+\t}",
        ),
        reason:
          "`ValidateTaxID` guards the only tax-ID write path (internal/api/customers.go:73); `vatPattern` already exists with the per-country formats (internal/invoice/vat.go:12).",
        issueKey: "vat_length_check",
      },
    ],
    usage: [38_000, 1_900, 9_000, 450],
  },
  "omniaura/billing-service#54": {
    overview:
      "Emails customers when a renewal payment fails. It also emails customers whose subscription was already cancelled, and sends one email per failed attempt instead of one per invoice.",
    risk: "high",
    walkthrough: [
      ["internal/dunning/schedule.go", "Daily dunning job."],
      ["internal/dunning/email.go", "The dunning email template."],
    ],
    symbols: [
      ["Run", "func", "internal/dunning/schedule.go", 30, 2],
      ["dunningEmail", "func", "internal/dunning/email.go", 11, 2],
    ],
    findings: [
      {
        path: "internal/dunning/schedule.go",
        line: 36,
        severity: "high",
        category: "bug",
        confidence: 90,
        title: "Dunning emails go to customers who already cancelled",
        body: "`Overdue` returns every unpaid invoice, including those of cancelled subscriptions, so customers who cancelled are told to update their card for a plan they no longer have.",
        existingCode: "\toverdue := j.store.Overdue(ctx)",
        suggestion: "\toverdue := j.store.Overdue(ctx, store.ActiveOnly)",
        diffHunk: hunk(
          "@@ -33,3 +33,10 @@ func (j *Job) Run(ctx context.Context) error {",
          " \tif !j.enabled {",
          " \t\treturn nil",
          " \t}",
          "+\toverdue := j.store.Overdue(ctx)",
          "+\tfor _, inv := range overdue {",
          "+\t\tfor _, attempt := range inv.FailedAttempts {",
          "+\t\t\tj.mail.Send(ctx, dunningEmail(inv, attempt))",
          "+\t\t}",
          "+\t}",
          "+\treturn nil",
        ),
        reason:
          "`Store.Overdue` (internal/store/invoices.go:52) filters on `paid_at IS NULL` only; `ActiveOnly` exists for the renewal job (internal/store/invoices.go:17).",
        issueKey: "dunning_cancelled_subscriptions",
      },
      {
        path: "internal/dunning/schedule.go",
        line: 40,
        startLine: 38,
        severity: "medium",
        category: "bug",
        confidence: 83,
        title: "One email per failed attempt instead of one per invoice",
        body: "The inner loop sends an email for every failed payment attempt, so an invoice retried three times produces three emails on the same day.",
        existingCode:
          "\t\tfor _, attempt := range inv.FailedAttempts {\n\t\t\tj.mail.Send(ctx, dunningEmail(inv, attempt))\n\t\t}",
        suggestion: "\t\tj.mail.Send(ctx, dunningEmail(inv, inv.LastAttempt()))",
        diffHunk: hunk(
          "@@ -33,3 +33,10 @@ func (j *Job) Run(ctx context.Context) error {",
          " \tif !j.enabled {",
          " \t\treturn nil",
          " \t}",
          "+\toverdue := j.store.Overdue(ctx)",
          "+\tfor _, inv := range overdue {",
          "+\t\tfor _, attempt := range inv.FailedAttempts {",
          "+\t\t\tj.mail.Send(ctx, dunningEmail(inv, attempt))",
          "+\t\t}",
          "+\t}",
          "+\treturn nil",
        ),
        reason:
          "Invoices keep every attempt in `FailedAttempts` (internal/store/invoices.go:30), and Stripe retries up to 4 times (internal/billing/stripe.go:61).",
        issueKey: "dunning_email_per_attempt",
      },
    ],
    // A large PR: close to a $1.00 budget with Sonnet 5.
    usage: [430_000, 7_500, 11_000, 600],
  },
  "omniaura/example-api#12": {
    overview:
      "Adds /healthz with a database check. The check can hang forever on a stuck database because it ignores the request's deadline.",
    risk: "low",
    walkthrough: [["internal/health/health.go", "The health check handler."]],
    symbols: [["Handler", "func", "internal/health/health.go", 11, 1]],
    findings: [
      {
        path: "internal/health/health.go",
        line: 13,
        severity: "medium",
        category: "performance",
        confidence: 84,
        title: "The health check can hang on a stuck database",
        body: "`db.Ping()` ignores the request context, so a load balancer's probe waits forever when the database stops answering, and probes pile up. Use `PingContext(r.Context())`.",
        existingCode: "\t\tif err := db.Ping(); err != nil {",
        suggestion: "\t\tif err := db.PingContext(r.Context()); err != nil {",
        diffHunk: hunk(
          "@@ -12,2 +12,6 @@ func Handler(db *sql.DB) http.HandlerFunc {",
          " \treturn func(w http.ResponseWriter, r *http.Request) {",
          "+\t\tif err := db.Ping(); err != nil {",
          '+\t\t\thttp.Error(w, "db down", http.StatusServiceUnavailable)',
          "+\t\t\treturn",
          "+\t\t}",
          " \t\tw.WriteHeader(http.StatusOK)",
        ),
        reason:
          "The server sets a 5 s ReadHeaderTimeout but no handler timeout (cmd/api/main.go:40), so nothing bounds the ping.",
        issueKey: "health_ping_no_context",
      },
    ],
    usage: [11_000, 700, 2_500, 150],
  },
  "omniaura/example-api#11": {
    overview:
      "Validates request bodies with zod. `parse` throws on invalid input, which the router turns into a 500 instead of a 400.",
    risk: "low",
    walkthrough: [["src/routes/users.ts", "Validates the create-user body."]],
    symbols: [["createUser", "func", "src/routes/users.ts", 14, 2]],
    findings: [
      {
        path: "src/routes/users.ts",
        line: 20,
        severity: "medium",
        category: "api",
        confidence: 87,
        title: "Invalid bodies return 500 instead of 400",
        body: "`UserSchema.parse` throws a `ZodError`, which the error middleware reports as a 500 with no detail. Use `safeParse` and return 400 with the issues.",
        existingCode: "  const body = UserSchema.parse(await req.json());",
        suggestion:
          "  const parsed = UserSchema.safeParse(await req.json());\n  if (!parsed.success) return badRequest(parsed.error.issues);\n  const body = parsed.data;",
        diffHunk: hunk(
          "@@ -17,3 +17,6 @@ export async function createUser(req: Request) {",
          '   if (req.method !== "POST") {',
          "     return methodNotAllowed();",
          "   }",
          "+  const body = UserSchema.parse(await req.json());",
          "+  const user = await users.insert(body);",
          "+  return json(user, 201);",
        ),
        reason:
          "The error middleware maps every unknown error to 500 (src/middleware/errors.ts:12) and has no case for ZodError.",
        issueKey: "zod_parse_500",
      },
    ],
    usage: [9_000, 600, 2_000, 120],
  },
  "omniaura/mobile-app#203": {
    overview:
      "Queues chat messages while offline and flushes them on reconnect. Two sends in quick succession can overwrite each other's queued message.",
    risk: "medium",
    walkthrough: [["src/queue/outbox.ts", "Offline outbox and flush."]],
    symbols: [["enqueue", "func", "src/queue/outbox.ts", 27, 3]],
    findings: [
      {
        path: "src/queue/outbox.ts",
        line: 32,
        severity: "high",
        category: "concurrency",
        confidence: 85,
        title: "Two sends can overwrite each other's queued messages",
        body: "`enqueue` reads the outbox, appends and writes it back without a lock; two messages sent while offline both read the same queue and the second write drops the first message.",
        existingCode: '  await AsyncStorage.setItem("outbox", JSON.stringify(queue));',
        suggestion:
          '  await outboxLock.run(() => AsyncStorage.setItem("outbox", JSON.stringify(queue)));',
        diffHunk: hunk(
          "@@ -29,3 +29,6 @@ export async function enqueue(message: Message) {",
          "   const queue = await readOutbox();",
          "   queue.push(message);",
          " ",
          '+  await AsyncStorage.setItem("outbox", JSON.stringify(queue));',
          "+  scheduleFlush();",
          "+}",
        ),
        reason:
          "`enqueue` is called from the composer's send handler without awaiting the previous send (src/chat/Composer.tsx:88); `outboxLock` exists for `flush` (src/queue/outbox.ts:9).",
        issueKey: "outbox_lost_write",
      },
    ],
    usage: [18_000, 1_000, 4_500, 250],
  },
};

/** Any other pull request: a TypeScript handler review, titled after the PR. */
function fallback(title: string): PrReview {
  return {
    overview: `Reviews "${title}". Adds an input guard to \`handle\` that rejects a missing value but lets an empty string through to \`save()\`.`,
    risk: "low",
    walkthrough: [["src/handler.ts", "Adds an early return for missing input."]],
    symbols: [["handle", "func", "src/handler.ts", 18, 4]],
    findings: [
      {
        path: "src/handler.ts",
        line: 21,
        severity: "medium",
        category: "bug",
        confidence: 81,
        title: "Empty input is treated as valid",
        body: "`handle` accepts an empty or whitespace-only string and `save()` writes a blank record. Reject it with `badRequest()` before saving.",
        existingCode: "  if (input === undefined) return badRequest();",
        suggestion: '  if (input === undefined || input.trim() === "") return badRequest();',
        diffHunk: hunk(
          "@@ -18,4 +18,5 @@ export function handle(input?: string) {",
          " export function handle(input?: string) {",
          "   const body = parse(input);",
          "   if (!body) return badRequest();",
          "+  if (input === undefined) return badRequest();",
          "   save(input);",
        ),
        reason:
          "`save()` (src/store.ts:12) writes its argument without validation, and this handler is its only caller with user input.",
        issueKey: "empty_input_accepted",
      },
    ],
    usage: [18_200, 1_140, 6_400, 380],
  };
}

const findingOf = (draft: Draft, runId: string, index: number): ReviewFinding => ({
  id: `f_sim_${runId.slice(-6)}_${index}`,
  path: draft.path,
  line: draft.line,
  startLine: draft.startLine ?? draft.line,
  severity: draft.severity,
  category: draft.category,
  confidence: draft.confidence,
  title: draft.title,
  body: draft.body,
  existingCode: draft.existingCode,
  suggestion: draft.suggestion,
  diffHunk: draft.diffHunk,
  agentPrompt: "",
  verification: { kind: "verified", reason: draft.reason },
  status: "posted",
  withheldReason: "",
  anchor: "line",
  suggestionAnchored: true,
  issueKey: draft.issueKey,
  commentUrl: "",
});

/**
 * The engine's triage and publication's enforcement, on the repository's
 * current settings: path filters, the per-path minimum severity, the
 * confidence threshold and the comment limit, in that order.
 */
export function applyRepositorySettings(
  findings: ReviewFinding[],
  repo: ReviewRepository,
): ReviewFinding[] {
  let posted = 0;
  const limit = repo.maxComments ?? 15;
  const ordered = [...findings].sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      (b.confidence ?? 0) - (a.confidence ?? 0),
  );
  for (const f of ordered) {
    if (f.status !== "posted") continue;
    const min = severityForPath(
      f.path,
      repo.pathInstructions ?? [],
      (repo.minSeverity ?? "medium") as ReviewSeverity,
    ).severity;
    const reason = !pathIncluded(f.path, repo.pathFilters ?? [])
      ? "path_filtered"
      : severityRank(f.severity) > severityRank(min)
        ? "below_severity"
        : (f.confidence ?? 0) < (repo.minConfidence ?? 70)
          ? "below_confidence"
          : posted >= limit
            ? "comment_limit"
            : "";
    if (reason) {
      f.status = "withheld";
      f.withheldReason = reason;
      f.commentUrl = "";
    } else posted += 1;
  }
  return findings;
}

type SimWorld = {
  reviewRuns: ReviewRun[];
  /** Ditto's comments on GitHub by `owner/repo#pr`: they outlive removed runs. */
  reviewGithubMarkers?: Record<string, Record<string, string>>;
  reviewRepositories?: ReviewRepository[];
  reviewRemovedRepositories?: ReviewRepository[];
  /** Backend features (fixtures `reviewFeatures`). */
  reviewFeatures?: { postFinding?: boolean; runSettings?: boolean; findingFeedback?: boolean };
  /** Dismissed issues by `owner/repo#pr` → marker (#3084). */
  reviewDismissals?: Record<string, Record<string, unknown>>;
};

/**
 * Runs of the same pull request on GitHub: of this repository, or of an
 * earlier entry for the same GitHub repository (removed, then added again).
 * Ditto's comments and markers live on GitHub, so they outlast the removal.
 */
function samePullRequest(state: SimWorld, run: ReviewRun, fullName: string) {
  const nameOf = (id: string) =>
    (
      state.reviewRepositories?.find((r) => r.id === id) ??
      state.reviewRemovedRepositories?.find((r) => r.id === id)
    )?.fullName.toLowerCase();
  return (other: ReviewRun) =>
    other.id !== run.id &&
    other.prNumber === run.prNumber &&
    (other.repositoryId === run.repositoryId ||
      nameOf(other.repositoryId) === fullName.toLowerCase());
}

/** A PR's earlier v2 review in this world, newest first, other than `run` itself. */
function earlierReview(state: SimWorld, run: ReviewRun, fullName: string) {
  const same = samePullRequest(state, run, fullName);
  return state.reviewRuns
    .filter(
      (r) =>
        same(r) &&
        r.result?.engineVersion &&
        (r.result.findings?.length || r.result.summary?.overview),
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
}

export type SimOutcome = {
  result: ReviewResult;
  status: ReviewRun["status"];
  error: string;
  autofix: ReviewAutofix | Record<string, never>;
};

/**
 * Evidence names the commits it ran on: point a reused review's evidence at
 * this run's own base and head, never at the commit an earlier review saw.
 */
function ownCommits(f: ReviewFinding, run: ReviewRun): ReviewFinding {
  if (typeof f.verification !== "object" || !f.verification) return f;
  const base = (run.baseSha ?? "").slice(0, 7);
  const head = run.headSha.slice(0, 7);
  const swap = (text = "") =>
    text
      .replace(/\bbase [0-9a-f]{7}\b/g, base ? `base ${base}` : "base")
      .replace(/\bhead [0-9a-f]{7}\b/g, `head ${head}`);
  return {
    ...f,
    verification: {
      ...f.verification,
      evidence: swap(f.verification.evidence),
      reason: swap(f.verification.reason),
    },
  };
}

/**
 * The walkthrough an engine writes at a head that already has Ditto's fixes:
 * the change as it now stands (see simulatedReview).
 */
const HEAD_OVERVIEWS: Record<string, string> = {
  "pat-lee/router-api#482":
    "Introduces a token-bucket limiter (`pkg/ratelimit`) and mounts it as middleware in front of `/v1/*`. `Allow` holds the limiter's lock for the whole bucket update, requests are keyed by the last X-Forwarded-For hop (the one the trusted proxy appends), falling back to the connection's remote address, and buckets refill per minute as `RATE_LIMIT_RPM` says.\n\nLook closely at the 429 path and at how the burst size is chosen.",
};

export function simulatedReview(
  run: ReviewRun,
  model: string,
  repo: ReviewRepository,
  state: SimWorld,
): SimOutcome {
  const reviewModel = model || "anthropic/claude-sonnet-5";
  // The same PR's earlier review: this run's own last attempt with findings,
  // another run of the PR, or the fixture review of that PR.
  const ownAttempt = [...(Array.isArray(run.attempts) ? run.attempts : [])]
    .reverse()
    .find((a) => a.result?.findings?.length);
  const other = earlierReview(state, run, repo.fullName);
  const fixture = FIXTURE_REVIEWS[`${repo.fullName}#${run.prNumber}`];
  const prior = ownAttempt?.result
    ? { result: ownAttempt.result, autofix: undefined as ReviewRun["autofix"] | undefined }
    : other
      ? { result: other.result, autofix: other.autofix }
      : fixture
        ? { result: fixture, autofix: undefined }
        : undefined;
  const template = REVIEWS[`${repo.fullName}#${run.prNumber}`];
  const commentBase = `https://github.com/${repo.fullName}/pull/${run.prNumber}#discussion_r`;
  let findings: ReviewFinding[];
  let summary: ReviewResult["summary"];
  let context: ReviewResult["context"];
  let usage: [number, number, number, number];
  /** An incremental review of Ditto's own fix commit: its base, and the files it changed. */
  let incremental: { from: string; files: string[] } | undefined;
  if (prior) {
    // The same PR again: its issues, minus what autofix already committed on
    // the branch; anything already on GitHub is a duplicate, not a new post.
    const applied = new Set<string>();
    for (const commit of (prior.autofix as ReviewAutofix | undefined)?.commits ?? [])
      if (Array.isArray(commit.findings)) for (const id of commit.findings) applied.add(id);
    findings = (prior.result.findings ?? [])
      .filter((f) => !applied.has(f.id ?? ""))
      .map((f, i) => {
        // The engine's own verdicts stand; thresholds are re-applied below.
        const engine =
          f.withheldReason === "rejected_by_verifier" || f.withheldReason === "not_on_changed_line";
        return {
          ...ownCommits(f, run),
          // The same issue keeps its identity across attempts and heads
          // (its marker matched): no new id, so links to it keep working.
          id: f.id || `f_sim_${run.id.slice(-6)}_${i}`,
          status: engine ? ("withheld" as const) : ("posted" as const),
          withheldReason: engine ? f.withheldReason : "",
          commentUrl: "",
        };
      });
    // Ditto's own fix commit is reviewed incrementally (main: the poll
    // reviews the new head from the previous one): only the files the
    // commit changed, so a finding elsewhere is not found again, and the
    // console says it wasn't re-checked (round 13 flow D7).
    if (run.trigger === "autofix" && applied.size) {
      const files = [
        ...new Set(
          (prior.result.findings ?? [])
            .filter((f) => applied.has(f.id ?? ""))
            .map((f) => f.path)
            .filter(Boolean),
        ),
      ];
      incremental = { from: (other?.headSha ?? "").slice(0, 12), files };
      findings = findings.filter((f) => files.includes(f.path));
    }
    // The engine writes the walkthrough from the PR's whole diff at this head
    // (ditto-review internal/hosted/summary.go: files and title only, no
    // findings). After Ditto's fix commit that diff contains the fixes, so
    // the walkthrough describes the fixed code, never the issues it fixed.
    summary =
      applied.size && prior.result.summary
        ? {
            ...prior.result.summary,
            overview:
              HEAD_OVERVIEWS[`${repo.fullName}#${run.prNumber}`] ??
              (prior.result.summary.overview ?? "").split(/(?<=\.)\s/)[0] ??
              "",
          }
        : prior.result.summary;
    context = prior.result.context;
    // The same work again, a little smaller (incremental context), on
    // both models: the verifier is billed too.
    const was = prior.result.usage;
    usage = [
      Math.round((was?.review?.inputTokens ?? prior.result.inputTokens ?? 40_000) * 0.7),
      Math.round((was?.review?.outputTokens ?? prior.result.outputTokens ?? 2_500) * 0.7),
      Math.round((was?.verify?.inputTokens ?? 6_000) * 0.7),
      Math.round((was?.verify?.outputTokens ?? 400) * 0.7),
    ];
  } else {
    const review = template ?? fallback(run.prTitle || `Pull request #${run.prNumber}`);
    findings = review.findings.map((draft, i) => findingOf(draft, run.id, i));
    summary = {
      title: run.prTitle || `Pull request #${run.prNumber}`,
      overview: review.overview,
      risk: review.risk,
      walkthrough: review.walkthrough.map(([path, change]) => ({ path, change })),
    };
    context = {
      filesIndexed: 240 + review.walkthrough.length * 37,
      changedSymbols: review.symbols.length,
      references: review.symbols.reduce((sum, s) => sum + s[4], 0),
      symbols: review.symbols.map(([name, kind, path, line, references]) => ({
        name,
        kind,
        path,
        line,
        references,
      })),
    };
    usage = review.usage;
  }
  findings.forEach((f, i) => {
    if (f.status === "posted")
      f.commentUrl = `${commentBase}${1_806_000_000 + run.prNumber * 10 + i}`;
  });
  // The settings the run started with (its snapshot, when recorded), not
  // whatever the repository says by the time it finishes.
  const settings = (run as { settings?: Partial<ReviewRepository> }).settings;
  applyRepositorySettings(
    findings,
    settings ? ({ ...repo, ...settings } as ReviewRepository) : repo,
  );
  // Already on GitHub from an earlier review of this PR: a duplicate.
  const onGitHub = new Map<string, string>();
  // GitHub's side: every earlier review of this PR left its markers there,
  // including reviews under a repository entry that was removed since.
  const same = samePullRequest(state, run, repo.fullName);
  // Matched by the backend's marker (path + issue key, or path + body), as
  // Ditto's comments carry it; a comment without its own link is found in
  // that review's GitHub review.
  const earlierRuns = [
    ...state.reviewRuns.filter(same).flatMap((r) => [
      { result: r.result, url: r.reviewUrl },
      ...(Array.isArray(r.attempts) ? r.attempts : []).map((a) => ({
        result: a.result,
        url: a.reviewUrl ?? "",
      })),
    ]),
    ...(Array.isArray(run.attempts) ? run.attempts : []).map((a) => ({
      result: a.result,
      url: a.reviewUrl ?? "",
    })),
  ];
  for (const earlier of earlierRuns)
    for (const f of earlier.result?.findings ?? [])
      if ((f.status === "posted" || f.status === "duplicate") && (f.commentUrl || earlier.url))
        if (!onGitHub.has(markerOf(f))) onGitHub.set(markerOf(f), f.commentUrl || earlier.url);
  // …and the comments of reviews whose runs are gone (a removed repository).
  for (const [issueKey, url] of Object.entries(
    state.reviewGithubMarkers?.[`${repo.fullName.toLowerCase()}#${run.prNumber}`] ?? {},
  ))
    if (!onGitHub.has(issueKey)) onGitHub.set(issueKey, url);
  for (const f of findings)
    if (f.status === "posted" && onGitHub.has(markerOf(f))) {
      f.status = "duplicate";
      f.commentUrl = onGitHub.get(markerOf(f))!;
    } else if (
      // CONTRACT.md "Findings already on the PR" (#3082, main): a
      // re-find withheld only by a threshold, whose comment still stands, is
      // `already_on_pr` and keeps its threshold reason (codereview/publish.go:210-219).
      state.reviewFeatures?.postFinding &&
      f.status === "withheld" &&
      ["below_severity", "below_confidence", "comment_limit"].includes(f.withheldReason ?? "") &&
      onGitHub.has(markerOf(f))
    ) {
      (f as { status: string }).status = "already_on_pr";
      f.commentUrl = onGitHub.get(markerOf(f))!;
    }
  // #3084 suppression, LAST, after every other status: a finding a manager
  // dismissed on this PR is withheld as `dismissed`, with no comment link,
  // and links its dismissal (the list carries this; the detail overlays it).
  const dismissed =
    state.reviewDismissals?.[`${repo.fullName.toLowerCase()}#${run.prNumber}`] ?? {};
  for (const f of findings) {
    const d = dismissed[markerOf(f)] as
      | {
          id?: string;
          runId?: string;
          findingId?: string;
          by: { userId?: string; name: string };
          at: string;
          reason: string;
        }
      | undefined;
    if (!d) continue;
    // backend#3094 (withholdDismissed): what publication gave it, so an undo
    // restores it (undismissForView).
    f.beforeDismissal = {
      status: String(f.status ?? "posted"),
      ...(f.withheldReason ? { withheldReason: f.withheldReason } : {}),
      ...(f.commentUrl ? { commentUrl: f.commentUrl } : {}),
    };
    (f as { status: string }).status = "withheld";
    f.withheldReason = "dismissed";
    delete f.commentUrl;
    f.dismissal = {
      id: d.id ?? "",
      runId: d.runId ?? "",
      findingId: d.findingId ?? "",
      dismissedBy: d.by,
      dismissedAt: d.at,
      reason: d.reason,
    };
  }
  const cost = priced(reviewModel, usage, VERIFY_MODEL);
  const budget = (settings?.budgetCents ?? repo.budgetCents ?? 100) / 100;
  if ((cost.costUsd ?? 0) >= budget * 0.9) {
    // Ditto stops starting work at 90% of the budget; the calls already
    // running finish, inside the key's cap (the budget): never above it.
    const stoppedAt = Math.round(Math.min(budget, budget * 0.9 + 0.02) * 1e6) / 1e6;
    // The tokens it had used by then, priced like any other: tokens × prices
    // equals the charge.
    const share = stoppedAt / (cost.costUsd || 1);
    const used = priced(
      reviewModel,
      usage.map((n) => Math.round(n * share)) as unknown as typeof usage,
      VERIFY_MODEL,
    );
    return {
      status: "failed",
      error: `The review reached 90% of its ${`$${budget.toFixed(2)}`} budget before any finding was verified. Nothing was posted.`,
      autofix: {},
      result: {
        complete: false,
        error: "budget exhausted",
        engineVersion: "v2.0.0",
        models: { review: reviewModel, verify: VERIFY_MODEL },
        passes: 1,
        findings: [],
        ...used,
        verificationSeconds: 0,
      },
    };
  }
  // A complete attempt after a partial one reviews every file: its summary
  // and coverage are its own, never the partial attempt's ("the budget ran
  // out before…").
  const partialBefore = prior?.result?.complete === false ? prior.result : undefined;
  const coverage = partialBefore?.coverage?.coverage;
  if (partialBefore && summary) {
    const files = [
      ...new Set([
        ...(summary.walkthrough ?? []).map((w) => w.path),
        ...((coverage?.selected ?? []) as unknown[]).map(String),
      ]),
    ];
    summary = {
      ...summary,
      overview: (summary.overview ?? "")
        .split(/(?<=\.)\s/)
        .filter((sentence) => !/budget|ran out|could not be reviewed/i.test(sentence))
        .join(" "),
      walkthrough: files.map(
        (path) =>
          (summary!.walkthrough ?? []).find((w) => w.path === path) ?? {
            path,
            change: "Reviewed in this attempt.",
          },
      ),
    };
  }
  const result: ReviewResult = {
    complete: true,
    // main publish.go: every comment the simulator posts is taken inline.
    publishMode: "inline",
    error: "",
    incrementalFrom: incremental?.from ?? "",
    engineVersion: "v2.0.0",
    models: { review: reviewModel, verify: VERIFY_MODEL },
    passes: 2,
    summary,
    context,
    // What the engine finished (RunManifest): after a partial, every file it
    // selected; otherwise the files it reported on.
    coverage: incremental
      ? {
          coverage: {
            selected: incremental.files,
            completed: incremental.files,
            failed: [],
            waived: [],
          },
        }
      : coverage
        ? {
            ...partialBefore!.coverage,
            coverage: { ...coverage, completed: coverage.selected ?? [], failed: [] },
          }
        : (() => {
            const files = [
              ...new Set(
                [
                  ...findings.map((f) => f.path),
                  ...(summary?.walkthrough ?? []).map((w) => w.path),
                ].filter(Boolean),
              ),
            ];
            return { coverage: { selected: files, completed: files, failed: [], waived: [] } };
          })(),
    findings,
    ...verdictFor(
      findings,
      settings ? ({ ...repo, ...settings } as ReviewRepository) : repo,
      true,
      `https://github.com/${repo.fullName}/pull/${run.prNumber}#pullrequestreview-${2_400_000_000 + run.prNumber}`,
    ),
    suppressedFindings: findings.filter((f) => f.status !== "posted").length,
    suppressedReasons: {},
    ...cost,
    verificationSeconds: 9,
  };
  // Autofix commits the posted fixes GitHub can apply after a review that
  // was not started from the console ("Review now" never pushes by itself).
  let autofix: SimOutcome["autofix"] = {};
  const applicable = findings.filter(
    (f) =>
      f.status === "posted" && f.suggestion && f.existingCode && f.suggestionAnchored !== false,
  );
  if (repo.mode === "autofix" && run.trigger !== "manual" && applicable.length)
    autofix = {
      state: repo.autofixCi ? "ci_green" : "pushed",
      commits: [
        {
          sha: `${run.id
            .replace(/[^0-9a-f]/g, "")
            .padEnd(12, "a")
            .slice(0, 12)}0d1770`,
          findings: applicable.map((f) => f.id ?? ""),
          reason: "fix: apply Ditto Review suggestions",
        },
      ],
      blockedReason: "",
    };
  return { status: "completed", error: "", autofix, result };
}

/**
 * backend#3094 undismissForView (codereview/dismiss.go:435): a finding
 * withheld as `dismissed` whose dismissal was undone reads as publication
 * left it (`beforeDismissal`); one publication would have posted is withheld
 * as `undismissed` (nothing is on the PR, and a manager may post it). With no
 * `beforeDismissal` it stays withheld as `dismissed`.
 */
export function undismissForView(f: ReviewFinding): void {
  if (f.withheldReason !== "dismissed" || !f.beforeDismissal) return;
  const before = f.beforeDismissal;
  if (f.status === "withheld") {
    if (before.status === "posted") delete f.commentUrl;
    else if (before.status === "withheld") {
      if (before.commentUrl) f.commentUrl = before.commentUrl;
    } else {
      (f as { status: string }).status = before.status;
      if (before.commentUrl) f.commentUrl = before.commentUrl;
    }
  }
  f.withheldReason = before.status === "posted" ? "undismissed" : (before.withheldReason ?? "");
}

type ActiveDismissal = {
  id?: string;
  runId?: string;
  findingId?: string;
  by: { userId?: string; name: string };
  at: string;
  reason: string;
};

/**
 * backend main OverlayDismissals (codereview/dismiss.go:471), applied to every
 * result it serves (the list, review_finding_feedback.go:882; the detail and
 * attempts, api/v5/review.go:1356): the active dismissals are the truth. A
 * covered finding is dismissed, with who, when and why; any other has no
 * dismissal fields, and one withheld as `dismissed` reads as publication left
 * it (undismissForView). Returns a copy.
 */
export function overlayDismissals<R extends ReviewResult | undefined>(
  result: R,
  active: Record<string, ActiveDismissal>,
): R {
  if (!result || !Array.isArray(result.findings)) return result;
  return {
    ...result,
    findings: result.findings.map((original) => {
      const f = { ...original } as ReviewFinding & Record<string, unknown>;
      const d = active[markerOf(f)];
      if (!d) {
        for (const key of ["dismissed", "dismissedBy", "dismissedAt", "dismissReason", "dismissal"])
          delete f[key];
        undismissForView(f);
        return f;
      }
      const link = {
        id: d.id ?? "",
        runId: d.runId ?? "",
        findingId: d.findingId ?? "",
        dismissedBy: d.by,
        dismissedAt: d.at,
        reason: d.reason,
      };
      Object.assign(f, {
        dismissed: true,
        dismissedBy: d.by,
        dismissedAt: d.at,
        dismissReason: d.reason,
        dismissal: link,
      });
      delete f.undismissedAt;
      return f;
    }),
  } as R;
}

const SEVERITY_ORDER = ["critical", "high", "medium", "low"];
const atOrAbove = (severity: string, threshold: string) =>
  SEVERITY_ORDER.indexOf(severity) >= 0 &&
  SEVERITY_ORDER.indexOf(severity) <= SEVERITY_ORDER.indexOf(threshold);

/**
 * backend#3118 verdict (codereview/verdict.go:20-40), only with the setting
 * on: REQUEST_CHANGES when a finding posted on this head is at or above the
 * blocking severity; APPROVE only after a complete review with nothing at or
 * above it posted, open or held back; COMMENT (no review) otherwise.
 */
export function verdictFor(
  findings: readonly ReviewFinding[],
  settings: Partial<ReviewRepository>,
  complete: boolean,
  reviewUrl: string,
): { verdict?: NonNullable<ReviewResult["verdict"]> } {
  if (!settings.reviewVerdicts) return {};
  const threshold = (settings.blockingSeverity ?? "high") as NonNullable<
    ReviewResult["verdict"]
  >["blockingSeverity"];
  const blocking = findings.filter(
    (f) => (f.status ?? "posted") === "posted" && !f.postedBy && atOrAbove(f.severity, threshold),
  ).length;
  const open = findings.some(
    (f) =>
      atOrAbove(f.severity, threshold) &&
      (["duplicate", "already_on_pr", "marker_conflict"].includes(String(f.status)) ||
        (f.status === "withheld" &&
          ["comment_limit", "below_severity"].includes(String(f.withheldReason)))),
  );
  if (blocking)
    return {
      verdict: {
        event: "REQUEST_CHANGES",
        blockingSeverity: threshold,
        blockingFindings: blocking,
        submitted: true,
        reviewUrl,
      },
    };
  if (!complete)
    return {
      verdict: {
        event: "COMMENT",
        blockingSeverity: threshold,
        blockingFindings: 0,
        reason: "incomplete_review",
        submitted: false,
      },
    };
  if (open)
    return {
      verdict: {
        event: "COMMENT",
        blockingSeverity: threshold,
        blockingFindings: 0,
        reason: "blocking_finding_open",
        submitted: false,
      },
    };
  return {
    verdict: {
      event: "APPROVE",
      blockingSeverity: threshold,
      blockingFindings: 0,
      submitted: true,
      reviewUrl,
    },
  };
}
