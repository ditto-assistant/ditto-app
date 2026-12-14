import type {
  ReviewAutofix,
  ReviewFinding,
  ReviewPull,
  ReviewRepository,
  ReviewResult,
  ReviewRun,
  ReviewRunSummary,
  ReviewSeverity,
} from "@heyditto/api-client";
import { gmModels, openRouterModels } from "./models";

/**
 * Ditto Review world for the simulator, in the v2 contract's JSON shapes
 * (workspace CONTRACT.md, "Ditto Review v2"): three personal repositories (one
 * in Autofix mode, one paused with an installation error), one organization
 * repository, runs across every status and trigger, two rich runs with Go and
 * TypeScript findings covering every withheld reason, a reproduced finding, a
 * v1 row with a string `verification`, and open pull requests for the manual
 * picker.
 */

const lines = (...rows: string[]) => rows.join("\n");

/** A deterministic 40-hex "commit" per seed (FNV-1a, re-mixed per word). */
export function fakeSha(seed: string): string {
  let out = "";
  for (let round = 0; out.length < 40; round += 1) {
    let h = 2166136261 ^ round;
    for (const ch of `${seed}:${round}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    out += (h >>> 0).toString(16).padStart(8, "0");
  }
  return out.slice(0, 40);
}
const CREDITS_PER_DOLLAR = 1_000_000_000;

/** The verifier every v2 fixture run used. */
export const VERIFY_MODEL = "openai/gpt-6-luna";

/** USD per token for a catalog model (the prices the model picker shows). */
function pricesOf(model: string): { prompt: number; completion: number } {
  const row =
    gmModels.find((m) => m.id === model) ??
    openRouterModels.find((m) => m.id === model) ??
    openRouterModels.find((m) => m.id.endsWith(`/${model.replace(/^gm\//, "")}`));
  return {
    prompt: Number(row?.pricing.prompt ?? 0.000001),
    completion: Number(row?.pricing.completion ?? 0.000004),
  };
}

/**
 * Tokens and cost that agree with each other and with the models: the
 * review pass is billed at the review model's price and the verification
 * pass at the verifier's. `[reviewIn, reviewOut, verifyIn, verifyOut]`.
 */
export function priced(
  model: string,
  usage: readonly [number, number, number, number],
  verifyModel = VERIFY_MODEL,
): Pick<ReviewResult, "inputTokens" | "outputTokens" | "costUsd" | "usage"> {
  const [reviewIn, reviewOut, verifyIn, verifyOut] = usage;
  const review = pricesOf(model);
  const verify = pricesOf(verifyModel);
  const round = (usd: number) => Math.round(usd * 1e6) / 1e6;
  const reviewUsd = round(reviewIn * review.prompt + reviewOut * review.completion);
  const verifyUsd = round(verifyIn * verify.prompt + verifyOut * verify.completion);
  return {
    inputTokens: reviewIn + verifyIn,
    outputTokens: reviewOut + verifyOut,
    // The two parts, so the total is exactly their sum.
    costUsd: round(reviewUsd + verifyUsd),
    usage: {
      review: { model, inputTokens: reviewIn, outputTokens: reviewOut, costUsd: reviewUsd },
      verify: {
        model: verifyModel,
        inputTokens: verifyIn,
        outputTokens: verifyOut,
        costUsd: verifyUsd,
      },
    },
  };
}

const SEVERITY_ORDER: ReviewSeverity[] = ["critical", "high", "medium", "low"];

/** The list projection the backend computes from a stored result. */
export function summarize(result: ReviewResult): ReviewRunSummary {
  const findings = result.findings ?? [];
  const posted = findings.filter((f) => (f.status ?? "posted") === "posted");
  const worst = SEVERITY_ORDER.find((s) => posted.some((f) => f.severity === s)) ?? "";
  return {
    findings: findings.length,
    posted: posted.length,
    withheld: findings.length - posted.length,
    maxSeverity: worst,
    reproduced: findings.filter(
      (f) => typeof f.verification === "object" && f.verification?.kind === "reproduced",
    ).length,
  };
}

// --- router-api #482: Go, autofix, CI repaired -----------------------------

const goFindings: ReviewFinding[] = [
  {
    id: "f_3c9a0e71b2",
    path: "pkg/ratelimit/limiter.go",
    line: 57,
    startLine: 52,
    severity: "critical",
    category: "concurrency",
    confidence: 92,
    title: "Allow mutates the bucket map without a lock",
    body: lines(
      "`Limiter` declares `mu sync.Mutex`, but `Allow` never takes it. `Allow` is called from every request goroutine and reads and writes `l.buckets` and the bucket's `tokens` with no synchronisation.",
      "",
      "Under concurrent traffic this is a data race: Go's runtime aborts with `fatal error: concurrent map writes`, taking the whole API process down, and even without the crash two requests can spend the same token.",
    ),
    existingCode: lines(
      "func (l *Limiter) Allow(key string) bool {",
      "\tb, ok := l.buckets[key]",
      "\tif !ok {",
      "\t\tb = &bucket{tokens: l.burst, last: l.now()}",
      "\t\tl.buckets[key] = b",
      "\t}",
    ),
    suggestion: lines(
      "func (l *Limiter) Allow(key string) bool {",
      "\tl.mu.Lock()",
      "\tdefer l.mu.Unlock()",
      "\tb, ok := l.buckets[key]",
      "\tif !ok {",
      "\t\tb = &bucket{tokens: l.burst, last: l.now()}",
      "\t\tl.buckets[key] = b",
      "\t}",
    ),
    diffHunk: lines(
      "@@ -47,3 +47,18 @@ type Limiter struct {",
      " func New(rate float64, burst int) *Limiter {",
      " \treturn &Limiter{rate: rate, burst: float64(burst), buckets: map[string]*bucket{}, now: time.Now}",
      " }",
      "+",
      "+// Allow reports whether one request for key may proceed now.",
      "+func (l *Limiter) Allow(key string) bool {",
      "+\tb, ok := l.buckets[key]",
      "+\tif !ok {",
      "+\t\tb = &bucket{tokens: l.burst, last: l.now()}",
      "+\t\tl.buckets[key] = b",
      "+\t}",
      "+\tb.refill(l.now(), l.rate, l.burst)",
      "+\tif b.tokens < 1 {",
      "+\t\treturn false",
      "+\t}",
      "+\tb.tokens--",
      "+\treturn true",
      "+}",
    ),
    agentPrompt: lines(
      "In pat-lee/router-api, pkg/ratelimit/limiter.go: Limiter.Allow (lines 52-57) reads and writes l.buckets and bucket.tokens from many goroutines without synchronisation, although Limiter already declares mu sync.Mutex.",
      "Lock l.mu for the whole of Allow (including refill and the token decrement), and add a `go test -race` test that calls Allow from 64 goroutines.",
    ),
    verification: {
      kind: "reproduced",
      reason:
        "Every HTTP handler goroutine calls `Allow` through the new middleware (pkg/api/v5/ratelimit_middleware.go:33), and nothing else guards the map. The repository's existing concurrency test for the API router (it predates this PR) passes on base, where no request reaches a limiter, and fails under -race on head.",
      command: "go test -race ./pkg/api/v5 -run TestRouterConcurrentRequests",
      evidence: lines(
        "base 4e1c2a9: ok  \tgithub.com/pat-lee/router-api/pkg/api/v5\t0.214s",
        "head 9f03d7e: WARNING: DATA RACE",
        "Write at 0x00c0001a4030 by goroutine 23:",
        "  runtime.mapassign_faststr()",
        "  github.com/pat-lee/router-api/pkg/ratelimit.(*Limiter).Allow() limiter.go:56",
        "  github.com/pat-lee/router-api/pkg/api/v5.rateLimit.func1() ratelimit_middleware.go:33",
        "FAIL\tgithub.com/pat-lee/router-api/pkg/api/v5\t0.388s",
      ),
    },
    status: "posted",
    withheldReason: "",
    issueKey: "unsynchronised_bucket_map",
    anchor: "line",
    suggestionAnchored: true,
    commentUrl: "https://github.com/pat-lee/router-api/pull/482#discussion_r1804221001",
  },
  {
    id: "f_81d0c5aa47",
    path: "pkg/api/v5/ratelimit_middleware.go",
    line: 31,
    startLine: 29,
    severity: "high",
    category: "security",
    confidence: 88,
    title: "Rate-limit key comes from a client-controlled X-Forwarded-For header",
    body: lines(
      "The limiter is keyed by the raw `X-Forwarded-For` header, which any caller can set. A client that sends a new random value on every request never hits its limit, and one that copies a victim's address exhausts **their** bucket.",
      "",
      "The middleware runs before authentication, so there is no user to key by. Caddy appends the real client address as the last `X-Forwarded-For` hop; use that hop (earlier ones are whatever the client sent) and fall back to `RemoteAddr`. This file already imports `strings`.",
    ),
    existingCode: lines(
      '\t\t\tkey := r.Header.Get("X-Forwarded-For")',
      '\t\t\tif key == "" {',
      "\t\t\t\tkey = r.RemoteAddr",
    ),
    suggestion: lines(
      "\t\t\t// Caddy appends the real client as the last hop; earlier hops are client-supplied.",
      "\t\t\tkey := r.RemoteAddr",
      '\t\t\tif hops := strings.Split(r.Header.Get("X-Forwarded-For"), ","); strings.TrimSpace(hops[len(hops)-1]) != "" {',
      "\t\t\t\tkey = strings.TrimSpace(hops[len(hops)-1])",
    ),
    diffHunk: lines(
      "@@ -26,5 +26,14 @@ func RateLimit(l *ratelimit.Limiter) func(http.Handler) http.Handler {",
      " \treturn func(next http.Handler) http.Handler {",
      " \t\treturn http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {",
      "-\t\t\tnext.ServeHTTP(w, r)",
      "+\t\t\t// One bucket per caller.",
      '+\t\t\tkey := r.Header.Get("X-Forwarded-For")',
      '+\t\t\tif key == "" {',
      "+\t\t\t\tkey = r.RemoteAddr",
      "+\t\t\t}",
      "+\t\t\tif !l.Allow(key) {",
      '+\t\t\t\thttp.Error(w, "rate limited", http.StatusTooManyRequests)',
      "+\t\t\t\treturn",
      "+\t\t\t}",
      "+\t\t\tnext.ServeHTTP(w, r)",
      " \t\t})",
      " \t}",
    ),
    agentPrompt:
      "In pat-lee/router-api pull request #482, pkg/api/v5/ratelimit_middleware.go lines 29-31: stop keying the rate limiter by the whole client-controlled X-Forwarded-For header. The middleware runs before authentication, so key by the last X-Forwarded-For hop (the one Caddy appends), falling back to r.RemoteAddr. Add a test proving a spoofed leading hop does not reset the limit.",
    verification: {
      kind: "verified",
      reason:
        "The middleware is mounted before authentication on /v1/* (pkg/api/router.go:112), so every unauthenticated request reaches this line with a header the caller controls. No proxy strips or rewrites X-Forwarded-For in the deployed Caddy config.",
      command: "",
      evidence: "",
    },
    status: "posted",
    withheldReason: "",
    issueKey: "spoofable_rate_limit_key",
    commentUrl: "https://github.com/pat-lee/router-api/pull/482#discussion_r1804221002",
  },
  {
    id: "f_19be42c3d8",
    path: "pkg/ratelimit/bucket.go",
    line: 18,
    startLine: 18,
    severity: "high",
    category: "bug",
    confidence: 81,
    title: "Refill treats a per-minute rate as per-second",
    body: "`RATE_LIMIT_RPM` is documented and parsed as requests per **minute**, but refill multiplies it by elapsed seconds, so the effective limit is 60× what operators configure.",
    existingCode: "\tb.tokens = math.Min(burst, b.tokens+elapsed.Seconds()*rate)",
    suggestion: "\tb.tokens = math.Min(burst, b.tokens+elapsed.Minutes()*rate)",
    diffHunk: lines(
      "@@ -11,0 +12,8 @@ type bucket struct {",
      "+func (b *bucket) refill(now time.Time, rate, burst float64) {",
      "+\telapsed := now.Sub(b.last)",
      "+\tif elapsed <= 0 {",
      "+\t\treturn",
      "+\t}",
      "+\tb.last = now",
      "+\tb.tokens = math.Min(burst, b.tokens+elapsed.Seconds()*rate)",
      "+}",
    ),
    agentPrompt:
      "In pat-lee/router-api pkg/ratelimit/bucket.go line 18, refill multiplies a per-minute rate by elapsed seconds. Use elapsed.Minutes() (or convert the rate to per-second once in New) and add a table test for 60 rpm over 1s, 30s and 61s.",
    verification: {
      kind: "verified",
      reason:
        "cmd/api/config.go:41 parses `RATE_LIMIT_RPM` and passes it to ratelimit.New unchanged; the README documents it as requests per minute.",
    },
    status: "posted",
    withheldReason: "",
    issueKey: "rate_unit_mismatch",
    commentUrl: "https://github.com/pat-lee/router-api/pull/482#discussion_r1804221003",
  },
  {
    id: "f_6a2f8e0b91",
    path: "pkg/ratelimit/limiter.go",
    line: 17,
    startLine: 14,
    severity: "medium",
    category: "performance",
    confidence: 74,
    title: "Idle buckets are never evicted, so memory grows with every distinct key",
    body: "Each new key adds a bucket that is never removed. Keyed by client IP, a public endpoint accumulates one entry per address it has ever seen until the process restarts. The fix needs an idle TTL and a sweep that uses it, more than a change to these lines, so Ditto posted no suggestion; the agent prompt describes it.",
    existingCode: lines(
      "type Limiter struct {",
      "\tmu      sync.Mutex",
      "\trate    float64",
      "\tburst   float64",
    ),
    suggestion: "",
    diffHunk: lines(
      "@@ -11,0 +12,9 @@ package ratelimit",
      "+// Limiter is a per-key token bucket.",
      "+",
      "+type Limiter struct {",
      "+\tmu      sync.Mutex",
      "+\trate    float64",
      "+\tburst   float64",
      "+\tbuckets map[string]*bucket",
      "+\tnow     func() time.Time",
      "+}",
    ),
    agentPrompt:
      "In pat-lee/router-api pkg/ratelimit/limiter.go, buckets are never evicted. Add an idle TTL and sweep buckets whose last refill is older than it (amortised inside Allow, or a ticker started by New with a Stop method).",
    verification: {
      kind: "verified",
      reason:
        "No code path deletes from `l.buckets`; the limiter is a process-lifetime singleton created in cmd/api/main.go.",
    },
    status: "posted",
    withheldReason: "",
    issueKey: "unbounded_bucket_map",
    anchor: "line",
    // The struct's first line is unchanged context, so GitHub cannot apply it.
    suggestionAnchored: false,
    commentUrl: "https://github.com/pat-lee/router-api/pull/482#discussion_r1804221004",
  },
  {
    id: "f_c4a91d7e20",
    path: "pkg/ratelimit/limiter_test.go",
    line: 22,
    startLine: 22,
    severity: "medium",
    category: "test",
    confidence: 58,
    title: "No test covers exactly `burst` requests at the boundary",
    body: "The tests check 1 request and 100 requests but not the boundary: `burst` requests should pass and request `burst+1` should fail. An off-by-one in `tokens < 1` would go unnoticed.",
    suggestion: "",
    existingCode: "",
    diffHunk: "",
    agentPrompt:
      "Add TestAllowBurstBoundary to pkg/ratelimit/limiter_test.go in pat-lee/router-api: with a frozen clock, burst requests succeed and the next one fails.",
    // Verified (the gap is real) at a low score: below the confidence
    // threshold, so postable (CONTRACT.md "Post a withheld finding"); the
    // head review of #482 needs one for the 202 pending path.
    verification: {
      kind: "verified",
      reason:
        "The gap is real, but a missing boundary test is only a defect if the boundary is wrong, and the current comparison looks correct.",
    },
    status: "withheld",
    withheldReason: "below_confidence",
    issueKey: "missing_burst_boundary_test",
    commentUrl: "",
  },
  {
    id: "f_0d7e5b3f66",
    path: "pkg/ratelimit/limiter.go",
    line: 47,
    startLine: 47,
    severity: "low",
    category: "maintainability",
    confidence: 90,
    title: "Exported constructor New has no doc comment",
    body: "`New` is exported and its units are not obvious (per minute? per second?). A one-line comment would have prevented the unit mismatch above.",
    existingCode: "func New(rate float64, burst int) *Limiter {",
    suggestion: lines(
      "// New returns a limiter that allows rate requests per minute per key, with bursts up to burst.",
      "func New(rate float64, burst int) *Limiter {",
    ),
    diffHunk: "",
    agentPrompt: "",
    verification: { kind: "verified", reason: "Style only; confirmed exported and undocumented." },
    status: "withheld",
    withheldReason: "below_severity",
    issueKey: "undocumented_export",
    commentUrl: "",
  },
  {
    id: "f_7f1a2c9e44",
    path: "pkg/api/v5/errors.go",
    line: 88,
    startLine: 86,
    severity: "high",
    category: "api",
    confidence: 77,
    title: "429 responses never carry Retry-After",
    body: "The shared error writer drops headers for 429s, so clients (including our own SDK's backoff) retry immediately and keep the bucket empty.",
    suggestion: "",
    existingCode: "",
    diffHunk: "",
    agentPrompt:
      "In pat-lee/router-api pkg/api/v5/errors.go, make the 429 path set Retry-After from the limiter's next refill time.",
    verification: {
      kind: "verified",
      reason:
        "errors.go:86-88 builds a fresh header map for every error response. This file is not changed by the pull request.",
    },
    status: "withheld",
    withheldReason: "not_on_changed_line",
    issueKey: "missing_retry_after",
    commentUrl: "",
  },
  {
    id: "f_2b6d0a8c13",
    path: "pkg/api/v5/ratelimit_middleware.go",
    line: 35,
    startLine: 35,
    severity: "medium",
    category: "api",
    confidence: 83,
    title: "No X-RateLimit-Remaining header on allowed responses",
    body: "Clients cannot see how close they are to the limit.",
    suggestion: "",
    existingCode: "",
    diffHunk: "",
    agentPrompt: "",
    verification: { kind: "verified", reason: "Same issue Ditto raised on commit 1a0b3c4." },
    status: "duplicate",
    withheldReason: "",
    issueKey: "missing_rate_limit_headers",
    commentUrl: "https://github.com/pat-lee/router-api/pull/482#discussion_r1803990117",
  },
  {
    id: "f_ee4c7b1d02",
    path: "pkg/ratelimit/limiter.go",
    line: 48,
    startLine: 48,
    severity: "medium",
    category: "bug",
    confidence: 22,
    title: "Possible nil map write if Limiter is built without New",
    body: "A zero-value `Limiter{}` would panic on the first `Allow`.",
    suggestion: "",
    existingCode: "",
    diffHunk: "",
    agentPrompt: "",
    verification: {
      kind: "unverified",
      reason:
        "Every Limiter in the repository comes from New, which initialises `buckets` with a map literal on line 48, and the struct has only unexported fields, so no other package can build one. The verifier rejected this as unreachable.",
    },
    status: "withheld",
    withheldReason: "rejected_by_verifier",
    issueKey: "nil_bucket_map",
    commentUrl: "",
  },
  {
    id: "f_93c0e6f5b8",
    path: "api/gen/ratelimit.pb.go",
    line: 120,
    startLine: 118,
    severity: "low",
    category: "maintainability",
    confidence: 65,
    title: "Generated getter shadows a hand-written helper name",
    body: "`GetBurst` on the generated type has the same name as the helper in pkg/ratelimit.",
    suggestion: "",
    existingCode: "",
    diffHunk: "",
    agentPrompt: "",
    verification: { kind: "unverified", reason: "" },
    status: "withheld",
    withheldReason: "path_filtered",
    issueKey: "generated_name_shadow",
    commentUrl: "",
  },
];

const goResult: ReviewResult = {
  complete: true,
  error: "",
  incrementalFrom: "1a0b3c4d5e6f",
  engineVersion: "v2.0.0",
  models: { review: "anthropic/claude-sonnet-5", verify: "openai/gpt-6-luna" },
  passes: 2,
  summary: {
    title: "Adds per-endpoint rate limiting to the v1 API",
    overview: lines(
      "Introduces a token-bucket limiter (`pkg/ratelimit`) and mounts it as middleware in front of `/v1/*`. The design is sound, but **the limiter is not safe for concurrent use** and its key is spoofable, so as written it both crashes under load and can be bypassed.",
      "",
      "The refill unit also disagrees with the configuration, making the effective limit 60× higher than configured.",
    ),
    risk: "high",
    walkthrough: [
      {
        path: "pkg/ratelimit/limiter.go",
        change: "New Limiter type with per-key buckets and Allow.",
      },
      { path: "pkg/ratelimit/bucket.go", change: "Bucket refill arithmetic." },
      { path: "pkg/ratelimit/limiter_test.go", change: "Unit tests for single and bulk requests." },
      {
        path: "pkg/api/v5/ratelimit_middleware.go",
        change: "HTTP middleware returning 429 when a key is out of tokens.",
      },
      { path: "pkg/api/router.go", change: "Mounts the middleware before authentication on /v1." },
      { path: "cmd/api/config.go", change: "Parses RATE_LIMIT_RPM and RATE_LIMIT_BURST." },
      { path: "README.md", change: "Documents the two new environment variables." },
      { path: "api/gen/ratelimit.pb.go", change: "Regenerated protobufs for the limit config." },
    ],
  },
  context: {
    filesIndexed: 812,
    changedSymbols: 9,
    references: 37,
    symbols: [
      { name: "Allow", kind: "func", path: "pkg/ratelimit/limiter.go", line: 52, references: 6 },
      { name: "Limiter", kind: "type", path: "pkg/ratelimit/limiter.go", line: 14, references: 11 },
      { name: "New", kind: "func", path: "pkg/ratelimit/limiter.go", line: 47, references: 3 },
      { name: "refill", kind: "func", path: "pkg/ratelimit/bucket.go", line: 12, references: 2 },
      {
        name: "RateLimit",
        kind: "func",
        path: "pkg/api/v5/ratelimit_middleware.go",
        line: 24,
        references: 4,
      },
      { name: "bucket", kind: "type", path: "pkg/ratelimit/bucket.go", line: 6, references: 5 },
      { name: "Config.RateRPM", kind: "field", path: "cmd/api/config.go", line: 41, references: 3 },
      { name: "Config.Burst", kind: "field", path: "cmd/api/config.go", line: 42, references: 2 },
      { name: "writeError", kind: "func", path: "pkg/api/v5/errors.go", line: 80, references: 1 },
    ],
  },
  findings: goFindings,
  suppressedFindings: 6,
  suppressedReasons: {
    below_confidence: 1,
    below_severity: 1,
    not_on_changed_line: 1,
    rejected_by_verifier: 1,
    path_filtered: 1,
    duplicate: 1,
  },
  inputTokens: 184_220,
  outputTokens: 9_410,
  costUsd: 0.4312,
  verificationSeconds: 71.4,
};

// --- console-web #1307: TypeScript, suggest mode ---------------------------

const tsFindings: ReviewFinding[] = [
  {
    id: "f_b71e04c9aa",
    path: "src/lib/drafts.ts",
    line: 11,
    startLine: 11,
    severity: "critical",
    category: "security",
    confidence: 95,
    title: "Drafts are stored under a key shared by every account on the browser",
    body: lines(
      "`draftKey` depends only on the thread id. When two accounts use the same browser (the account switcher makes this routine), account B opens a thread with the same id and **reads account A's unsent text**.",
      "",
      "Scope the key by the signed-in user. `currentUserId()` is already imported from `./session` (line 7), so the fix is one line and `saveDraft`, `readDraft` and `clearDraft` keep working unchanged.",
    ),
    existingCode: "export const draftKey = (threadId: string) => `draft:${threadId}`;",
    suggestion:
      "export const draftKey = (threadId: string) => `ditto:draft:${currentUserId()}:${threadId}`;",
    diffHunk: lines(
      '@@ -7,5 +7,10 @@ import { isBrowser } from "./env";',
      ' import { currentUserId } from "./session";',
      " ",
      " const MAX_DRAFT = 64_000;",
      " ",
      "+export const draftKey = (threadId: string) => `draft:${threadId}`;",
      "+export const saveDraft = (threadId: string, text: string) => localStorage.setItem(draftKey(threadId), text);",
      '+export const readDraft = (threadId: string) => localStorage.getItem(draftKey(threadId)) ?? "";',
      "+export const clearDraft = (threadId: string) => localStorage.removeItem(draftKey(threadId));",
      "+",
      " export function trimDraft(text: string) {",
    ),
    agentPrompt:
      "In pat-lee/console-web pull request #1307, src/lib/drafts.ts line 11: draftKey is not scoped by account. Include currentUserId() (already imported from ./session) in the key so saveDraft/readDraft/clearDraft stay unchanged, and add a test where two users with the same thread id do not see each other's draft.",
    verification: {
      kind: "verified",
      reason:
        "Thread ids are per-account sequences (src/api/threads.ts:22), so collisions across accounts are expected, and the account switcher (src/shell/AccountMenu.tsx) keeps both sessions in one localStorage.",
    },
    status: "posted",
    withheldReason: "",
    issueKey: "unscoped_draft_key",
    commentUrl: "https://github.com/pat-lee/console-web/pull/1307#discussion_r1804301771",
  },
  {
    id: "f_4d2c8a1e37",
    path: "src/components/ThreadList.tsx",
    line: 64,
    startLine: 61,
    severity: "high",
    category: "bug",
    confidence: 90,
    title: "Scroll position is restored before the virtual list has measured its rows",
    body: "The effect runs in the same flush that mounts the list, while every row still has its estimated height. Setting `scrollTop` to the saved offset lands far short of the saved position, and the list then snaps to the top when measurements arrive.",
    existingCode: lines(
      "  createEffect(() => {",
      "    const saved = readScroll(props.threadId);",
      "    if (saved !== null) container!.scrollTop = saved;",
      "  });",
    ),
    suggestion: lines(
      "  createEffect(() => {",
      "    const saved = readScroll(props.threadId);",
      "    if (saved === null) return;",
      "    // Rows are measured after this flush; restoring now uses estimated heights.",
      "    queueMicrotask(() => requestAnimationFrame(() => (container!.scrollTop = saved)));",
      "  });",
    ),
    diffHunk: lines(
      "@@ -55,5 +55,13 @@ export function ThreadList(props: ThreadListProps) {",
      "   const virtual = createVirtualizer(() => ({ count: rows().length, estimateSize: () => 72 }));",
      "   let container: HTMLDivElement | undefined;",
      " ",
      "+  // Restore the reader's place when they come back to a thread.",
      "+  onCleanup(() => saveScroll(props.threadId, container?.scrollTop ?? 0));",
      "+",
      "+  createEffect(() => {",
      "+    const saved = readScroll(props.threadId);",
      "+    if (saved !== null) container!.scrollTop = saved;",
      "+  });",
      "+",
      "   return (",
      '     <div ref={container} class="thread-list">',
    ),
    agentPrompt:
      "In pat-lee/console-web src/components/ThreadList.tsx lines 61-64, the saved scroll offset is applied before the virtualizer measures rows. Apply it after measurement (queueMicrotask + requestAnimationFrame, or the virtualizer's scrollToOffset once measureElement has run) and keep the existing 'restores scroll after remount' test passing.",
    verification: {
      kind: "reproduced",
      reason:
        "The repository already has a remount test for this behaviour; it passes on the base commit and fails on the head commit.",
      command: 'npm test -- src/components/ThreadList.test.tsx -t "restores scroll after remount"',
      evidence: lines(
        "base 71c3e0a:  ✓ restores scroll after remount (41 ms)",
        "head b52d9f4:  ✗ restores scroll after remount",
        "    AssertionError: expected 312 to be 1840 // Object.is equality",
        "      at ThreadList.test.tsx:88:31",
      ),
    },
    status: "posted",
    withheldReason: "",
    issueKey: "scroll_restore_before_measure",
    commentUrl: "https://github.com/pat-lee/console-web/pull/1307#discussion_r1804301772",
  },
  {
    id: "f_a09f3e6c52",
    path: "src/components/ThreadList.tsx",
    line: 37,
    startLine: 35,
    severity: "medium",
    category: "performance",
    confidence: 79,
    title: "Every store update re-derives all row heights",
    body: "`rows()` maps the whole message store on each change, so typing in the composer (which writes the draft into the same store) recomputes heights for every row, thousands in long threads.",
    existingCode: lines(
      "  const rows = createMemo(() =>",
      "    store.messages.map((m) => ({ id: m.id, height: estimate(m.text) })),",
      "  );",
    ),
    suggestion: lines(
      "  const rows = createMemo(",
      "    mapArray(",
      "      () => store.messages,",
      "      (m) => ({ id: m.id, height: estimate(m.text) }),",
      "    ),",
      "  );",
    ),
    diffHunk: lines(
      "@@ -33,3 +33,6 @@ export function ThreadList(props: ThreadListProps) {",
      "   const [store] = useThreadStore(props.threadId);",
      " ",
      "-  const rows = () => store.messages;",
      "+  const rows = createMemo(() =>",
      "+    store.messages.map((m) => ({ id: m.id, height: estimate(m.text) })),",
      "+  );",
      "+",
    ),
    agentPrompt:
      "In pat-lee/console-web src/components/ThreadList.tsx lines 35-37, replace the whole-array map with mapArray so unchanged messages keep their computed row.",
    verification: {
      kind: "verified",
      reason:
        "Composer.tsx:51 writes `store.draft` on every input event, and `store` is the same object the memo reads through `store.messages`.",
    },
    status: "posted",
    withheldReason: "",
    issueKey: "row_height_recompute",
    commentUrl: "https://github.com/pat-lee/console-web/pull/1307#discussion_r1804301773",
  },
  {
    id: "f_c02f6a91e8",
    path: "src/components/Composer.tsx",
    line: 0,
    startLine: 0,
    anchor: "file",
    suggestionAnchored: false,
    severity: "high",
    category: "api",
    confidence: 86,
    title: "Composer still imports the scroll helpers this PR renamed",
    body: lines(
      "This pull request renames `saveScrollPosition` to `saveScroll` in `src/lib/scroll.ts`, but `Composer.tsx` still imports the old name. The import is not on a changed line, so this is a file-level comment.",
      "",
      "```ts",
      'import { readScroll, saveScroll } from "../lib/scroll";',
      "```",
    ),
    suggestion: 'import { readScroll, saveScroll } from "../lib/scroll";',
    existingCode: 'import { readScroll, saveScrollPosition } from "../lib/scroll";',
    diffHunk: "",
    agentPrompt:
      "In pat-lee/console-web src/components/Composer.tsx, update the import of saveScrollPosition to saveScroll (renamed in src/lib/scroll.ts by this PR) and every call site in the file.",
    verification: {
      kind: "verified",
      reason:
        "`src/lib/scroll.ts` no longer exports `saveScrollPosition` at head (index: 0 definitions, 2 references, both in Composer.tsx). The type check would fail in CI.",
    },
    status: "posted",
    withheldReason: "",
    issueKey: "stale_renamed_import",
    commentUrl: "https://github.com/pat-lee/console-web/pull/1307#discussion_r1804301774",
  },
  {
    id: "f_5e8b2d0f19",
    path: "src/queries/threads.ts",
    line: 9,
    startLine: 7,
    severity: "medium",
    category: "bug",
    // Below the posted 79% Medium: the engine posts by severity, then
    // confidence, so the comment limit falls on this one (triage.go).
    confidence: 76,
    title: "Thread list query key omits the workspace",
    body: "Switching workspace serves the previous workspace's cached threads until the refetch lands.",
    existingCode: lines(
      "export const threadsQuery = () => ({",
      '  queryKey: ["threads"],',
      "  queryFn: () => api.threads.list(),",
    ),
    suggestion: lines(
      "export const threadsQuery = (workspaceId: string) => ({",
      '  queryKey: ["threads", workspaceId],',
      "  queryFn: () => api.threads.list(workspaceId),",
    ),
    diffHunk: "",
    agentPrompt: "",
    verification: {
      kind: "verified",
      reason: "The workspace switcher does not clear the query cache.",
    },
    status: "withheld",
    withheldReason: "comment_limit",
    issueKey: "query_key_missing_workspace",
    commentUrl: "",
  },
  {
    id: "f_d33a71c8e0",
    // In a reviewed file: this PR's tests were skipped (large PR), so no
    // finding can sit in one (round 13 flow D3).
    path: "src/components/ThreadList.tsx",
    line: 102,
    startLine: 102,
    severity: "low",
    category: "maintainability",
    confidence: 66,
    title: "Row class names come from hashed CSS module names",
    body: "Each row's `className` is built from hashed CSS module class names, so any style change changes the markup the new ThreadList snapshot test pins.",
    suggestion: "",
    existingCode: "",
    diffHunk: "",
    agentPrompt: "",
    // Verified at a low score: below the confidence threshold, and postable
    // (CONTRACT.md: below_confidence is postable when verified).
    verification: { kind: "verified", reason: "Depends on the CSS module hashing config." },
    status: "withheld",
    withheldReason: "below_confidence",
    issueKey: "brittle_snapshot",
    commentUrl: "",
  },
  {
    id: "f_71c4b9a2de",
    path: "src/components/ThreadList.tsx",
    line: 70,
    startLine: 70,
    severity: "high",
    category: "concurrency",
    confidence: 71,
    title: "Two effects write scrollTop in the same flush",
    body: "The restore effect and the stick-to-bottom effect both write `scrollTop`; Solid does not order them.",
    suggestion: "",
    existingCode: "",
    diffHunk: "",
    agentPrompt: "",
    verification: {
      kind: "verified",
      reason:
        "An earlier review of this pull request raised the same two writers; the restore effect still runs in the same flush as stick-to-bottom.",
    },
    status: "duplicate",
    withheldReason: "",
    issueKey: "scroll_top_two_writers",
    // Its own comment from the earlier review of this PR.
    commentUrl: "https://github.com/pat-lee/console-web/pull/1307#discussion_r1803990342",
  },
  {
    id: "f_0b95e2d4c7",
    path: "src/components/ThreadTitle.tsx",
    line: 14,
    startLine: 14,
    severity: "low",
    category: "security",
    confidence: 18,
    title: "Possible XSS through innerHTML",
    body: "`innerHTML` is assigned in ThreadTitle.",
    suggestion: "",
    existingCode: "",
    diffHunk: "",
    agentPrompt: "",
    verification: {
      kind: "unverified",
      reason:
        "The assignment writes a constant SVG string; the thread title itself renders as a text node. Not exploitable.",
    },
    status: "withheld",
    withheldReason: "rejected_by_verifier",
    issueKey: "inner_html_title",
    commentUrl: "",
  },
];

const tsResult: ReviewResult = {
  complete: true,
  error: "",
  incrementalFrom: "",
  engineVersion: "v2.0.0",
  models: { review: "anthropic/claude-sonnet-5", verify: "openai/gpt-6-luna" },
  passes: 2,
  summary: {
    title: "Virtualizes the thread list and restores reading position",
    overview:
      "Replaces the plain thread list with a virtualizer and persists scroll position and composer drafts across remounts. The virtualization is a clear win, but restored positions are applied before rows are measured, and drafts are stored under a key every account on the browser shares.",
    risk: "medium",
    walkthrough: [
      {
        path: "src/components/ThreadList.tsx",
        change: "Virtualized rows; saves and restores scrollTop.",
      },
      { path: "src/lib/drafts.ts", change: "New localStorage-backed draft helpers." },
      {
        path: "src/components/Composer.tsx",
        change: "Reads and writes drafts through the helpers.",
      },
      { path: "src/queries/threads.ts", change: "Moves the thread list query into a factory." },
      { path: "src/components/ThreadTitle.tsx", change: "Title row reads the draft state." },
    ],
  },
  context: {
    filesIndexed: 1_406,
    changedSymbols: 7,
    references: 22,
    symbols: [
      {
        name: "ThreadList",
        kind: "component",
        path: "src/components/ThreadList.tsx",
        line: 30,
        references: 4,
      },
      { name: "draftKey", kind: "const", path: "src/lib/drafts.ts", line: 11, references: 3 },
      { name: "saveDraft", kind: "const", path: "src/lib/drafts.ts", line: 12, references: 2 },
      { name: "readScroll", kind: "func", path: "src/lib/scroll.ts", line: 4, references: 2 },
      {
        name: "threadsQuery",
        kind: "const",
        path: "src/queries/threads.ts",
        line: 7,
        references: 5,
      },
      {
        name: "Composer",
        kind: "component",
        path: "src/components/Composer.tsx",
        line: 18,
        references: 3,
      },
      {
        name: "estimate",
        kind: "func",
        path: "src/components/ThreadList.tsx",
        line: 12,
        references: 3,
      },
    ],
  },
  findings: tsFindings,
  // Left out of this review: generated code, and tests because the PR was large.
  skipped: [
    { path: "src/generated/api.ts", reason: "generated" },
    { path: "src/generated/schema.ts", reason: "generated" },
    { path: "src/generated/icons.tsx", reason: "generated" },
    { path: "src/components/ThreadList.test.tsx", reason: "large_pr_tests" },
    { path: "src/components/Composer.test.tsx", reason: "large_pr_tests" },
    { path: "src/lib/drafts.test.ts", reason: "large_pr_tests" },
    { path: "src/lib/scroll.test.ts", reason: "large_pr_tests" },
  ],
  suppressedFindings: 4,
  suppressedReasons: {
    comment_limit: 1,
    below_confidence: 1,
    rejected_by_verifier: 1,
    duplicate: 1,
  },
  inputTokens: 121_870,
  outputTokens: 6_220,
  costUsd: 0.2874,
  verificationSeconds: 48.2,
};

/**
 * The full fixture reviews of PRs that are still open, for the simulator: a
 * console review of #482 in a world without the fixture run (new developer)
 * still reviews rate limiting, not some other change.
 */
export const FIXTURE_REVIEWS: Record<string, ReviewResult> = {
  "pat-lee/router-api#482": goResult,
  "pat-lee/console-web#1307": tsResult,
};

/** v1 engine output: path, line, body and a string verification only. */
const legacyResult = (base: string, head: string): ReviewResult => ({
  findings: [
    {
      path: "pkg/limits/quota.go",
      line: 73,
      body: "Monthly quota resets use the server's local time zone, so accounts outside UTC are reset up to 14 hours early or late.",
      verification: `Targeted command passed on base ${base.slice(0, 7)} and failed on head ${head.slice(0, 7)}: go test ./pkg/limits -run TestQuotaResetBoundary`,
    },
    {
      path: "pkg/limits/quota.go",
      line: 91,
      body: "`Remaining` can go negative when two requests race past the check.",
      verification: `Targeted command passed on base ${base.slice(0, 7)} and failed on head ${head.slice(0, 7)}: go test -race ./pkg/limits -run TestRemainingConcurrent`,
    },
  ],
  inputTokens: 98_400,
  outputTokens: 3_120,
  verificationSeconds: 212,
  suppressedFindings: 11,
  suppressedReasons: { not_on_changed_line: 8, not_reproduced: 3 },
  coverage: {
    coverage: {
      selected: ["pkg/limits/quota.go", "pkg/limits/quota_test.go", "cmd/api/main.go"],
      completed: ["pkg/limits/quota.go", "pkg/limits/quota_test.go"],
      failed: [],
      waived: ["cmd/api/main.go"],
    },
  },
});

function simpleFinding(
  id: string,
  path: string,
  line: number,
  severity: ReviewSeverity,
  title: string,
  extra: Partial<ReviewFinding> = {},
): ReviewFinding {
  return {
    id,
    path,
    line,
    startLine: line,
    severity,
    category: "bug",
    confidence: 82,
    title,
    body: `${title}.`,
    suggestion: "",
    existingCode: "",
    diffHunk: "",
    agentPrompt: "",
    verification: {
      kind: "verified",
      reason: `The verifier re-read ${path}:${line} at the head commit and the callers in the code index before accepting this.`,
    },
    status: "posted",
    withheldReason: "",
    issueKey: id,
    commentUrl: "",
    ...extra,
  };
}

const v2 = (partial: Partial<ReviewResult>): ReviewResult => ({
  complete: true,
  error: "",
  incrementalFrom: "",
  engineVersion: "v2.0.0",
  models: { review: "anthropic/claude-sonnet-5", verify: "openai/gpt-6-luna" },
  passes: 2,
  suppressedFindings: 0,
  suppressedReasons: {},
  verificationSeconds: 20,
  ...partial,
});

export interface ReviewWorld {
  repositories: ReviewRepository[];
  runs: ReviewRun[];
  pulls: Record<string, ReviewPull[]>;
}

export function reviewFixtures(options: {
  now: () => number;
  personalEndpoints: string[];
  /** endpoint id → its model, so each run reports the model that reviewed it. */
  endpointModels: Record<string, string>;
  orgEndpoint: string | undefined;
  companyId: string;
}): ReviewWorld {
  const at = (hours: number) => new Date(options.now() - hours * 3_600_000).toISOString();
  const [primary = "", secondary = primary] = options.personalEndpoints;
  const repo = (
    id: string,
    fullName: string,
    repoId: number,
    fields: Partial<ReviewRepository>,
  ): ReviewRepository => ({
    id,
    repoId,
    companyId: null,
    fullName,
    endpointId: primary,
    enabled: true,
    verify: true,
    reviewDrafts: false,
    instructions: "",
    budgetCents: 100,
    maxMinutes: 30,
    scaleReviewWindow: false,
    lastError: "",
    lastPolledAt: at(0.02),
    createdAt: at(24 * 40),
    updatedAt: at(24 * 2),
    mode: "suggest",
    trigger: "auto",
    minSeverity: "medium",
    minConfidence: 70,
    maxComments: 15,
    postSummary: true,
    pathFilters: [],
    pathInstructions: [],
    autofixCi: false,
    autofixMaxPushes: 2,
    allowFixCommand: true,
    resolveFixedThreads: true,
    ...fields,
  });

  const routerApi = repo("rv-repo-router-api", "pat-lee/router-api", 7101, {
    mode: "autofix",
    // CI repair on: #473 shows the stacked repair pull request it opened.
    autofixCi: true,
    budgetCents: 150,
    instructions:
      "Handlers return errors through errs.*, never fmt.Errorf to the wire. Every SQL query is scoped by owner_user_id or company_id. Migrations are append-only.",
    pathFilters: ["pkg/**", "cmd/**", "!**/*.pb.go", "!**/mocks/**"],
    pathInstructions: [
      {
        path: "pkg/database/**",
        instructions: "Flag any query without an owner_user_id or company_id predicate.",
      },
      {
        path: "pkg/api/**",
        instructions: "Check authentication runs before any work that costs money.",
      },
    ],
    autofixMaxPushes: 3,
  });
  const consoleWeb = repo("rv-repo-console-web", "pat-lee/console-web", 7102, {
    reviewDrafts: true,
    minConfidence: 75,
    // #1307 posted 4 (3 inline, 1 file-level): main's limit counts both.
    maxComments: 4,
    minSeverity: "low",
    instructions:
      "SolidJS 1.9. Never read query.data under Suspense in a tracked scope. Durable client state is keyed by account.",
    pathFilters: ["src/**", "!src/**/*.snap"],
  });
  const docsSite = repo("rv-repo-docs-site", "pat-lee/docs-site", 7103, {
    endpointId: secondary,
    enabled: false,
    trigger: "mention",
    postSummary: false,
    minSeverity: "high",
    lastError:
      // The poll's error, as main records it (codereview/service.go Poll:
      // the discover error's text); the console adds what to do.
      "The GitHub App installation on pat-lee/docs-site no longer grants pull_requests: write.",
    budgetCents: 50,
    maxMinutes: 10,
    scaleReviewWindow: false,
  });
  // Saved before resolve-on-fix: the row has no resolveFixedThreads at all, as
  // a backend without the setting serves it (the console treats it as on).
  delete (docsSite as Partial<ReviewRepository>).resolveFixedThreads;
  const repositories = [routerApi, consoleWeb, docsSite];
  if (options.orgEndpoint)
    repositories.push(
      repo("rv-repo-billing", "omniaura/billing-service", 7104, {
        companyId: options.companyId,
        endpointId: options.orgEndpoint,
        minSeverity: "high",
      }),
    );

  const sha = fakeSha;

  const run = (
    id: string,
    repository: ReviewRepository,
    fields: Partial<ReviewRun> & {
      hoursAgo: number;
      minutes?: number;
      /** Tokens used, `[reviewIn, reviewOut, verifyIn, verifyOut]`: cost follows the model's price. */
      usage?: readonly [number, number, number, number];
      /** What CI repairs cost on top of the review (billed to the run). */
      repairUsd?: number;
    },
  ): ReviewRun => {
    const { hoursAgo, minutes = 4, usage, repairUsd = 0, ...rest } = fields;
    const createdAt = at(hoursAgo);
    const started = at(hoursAgo - 0.01);
    const finished =
      rest.status === "queued" || rest.status === "running"
        ? null
        : new Date(Date.parse(started) + minutes * 60_000 + 17_000).toISOString();
    // A run records the model its endpoint had when it ran.
    const base = rest.result ?? {};
    const model = options.endpointModels[repository.endpointId];
    const withModel: ReviewResult =
      base.models && model ? { ...base, models: { ...base.models, review: model } } : base;
    // The index figure and the list agree: the list is every changed symbol.
    if (withModel.context?.symbols)
      withModel.context = {
        ...withModel.context,
        changedSymbols: withModel.context.symbols.length,
      };
    const result: ReviewResult = usage
      ? {
          ...withModel,
          ...priced(withModel.models?.review ?? model ?? "", usage, withModel.models?.verify),
        }
      : withModel;
    const cost = typeof result.costUsd === "number" ? result.costUsd : 0;
    return {
      id,
      repositoryId: repository.id,
      prNumber: 1,
      headSha: sha(id),
      baseSha: sha(`${id}-base`),
      status: "completed",
      error: "",
      reviewUrl: "",
      createdAt,
      startedAt: rest.status === "queued" ? null : started,
      finishedAt: finished,
      chargedCredits: Math.round((cost + repairUsd) * CREDITS_PER_DOLLAR),
      creditsPerDollar: CREDITS_PER_DOLLAR,
      trigger: "poll",
      prTitle: "",
      prAuthor: "",
      autofix: {},
      ...rest,
      result,
      summary: summarize(result),
    };
  };
  const reviewUrl = (repository: ReviewRepository, pr: number) =>
    `https://github.com/${repository.fullName}/pull/${pr}#pullrequestreview-${2_300_000_000 + pr}`;

  const autofixGreen: ReviewAutofix = {
    state: "ci_green",
    headSha: sha("fix-482-a"),
    commits: [
      // The three posted fixes GitHub could apply; the idle-bucket fix was a
      // code block (suggestionAnchored: false), so autofix left it alone.
      {
        sha: sha("fix-482-a"),
        findings: ["f_3c9a0e71b2", "f_81d0c5aa47", "f_19be42c3d8"],
        reason: "fix: apply Ditto Review suggestions",
      },
    ],
    blockedReason: "",
  };

  const runs: ReviewRun[] = [
    run("rv-run-482", routerApi, {
      hoursAgo: 2,
      minutes: 6,
      headSha: "9f03d7e5c1a8b2d4e6f7089a1b2c3d4e5f607182",
      baseSha: "4e1c2a9d7b3f5e8a0c1d2e3f4a5b6c7d8e9f0a1b",
      prNumber: 482,
      prTitle: "Add per-endpoint rate limiting",
      prAuthor: "sam-rivera",
      trigger: "poll",
      reviewUrl: reviewUrl(routerApi, 482),
      result: goResult,
      usage: [58_000, 3_800, 46_000, 2_400],
      autofix: autofixGreen,
    }),
    run("rv-run-1307", consoleWeb, {
      hoursAgo: 5,
      minutes: 5,
      headSha: "b52d9f40e8c7a6b5d4c3e2f1a0b9c8d7e6f5a4b3",
      baseSha: "71c3e0a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0",
      prNumber: 1307,
      prTitle: "Virtualize the thread list and persist scroll position",
      prAuthor: "alex-kim",
      trigger: "mention",
      reviewUrl: reviewUrl(consoleWeb, 1307),
      result: tsResult,
      usage: [44_000, 2_900, 31_000, 1_600],
    }),
    // #1307's first review, at its earlier head: it posted the scrollTop
    // finding whose thread #1307's latest review found again ("already on
    // the PR" there needs an earlier review that posted it).
    run("rv-run-1307-a", consoleWeb, {
      hoursAgo: 30,
      minutes: 4,
      headSha: "a41c07d9e2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7",
      baseSha: "71c3e0a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0",
      prNumber: 1307,
      prTitle: "Virtualize the thread list and persist scroll position",
      prAuthor: "alex-kim",
      trigger: "poll",
      reviewUrl: reviewUrl(consoleWeb, 1307),
      result: v2({
        summary: {
          title: "Virtualizes the thread list",
          overview: "First pass: the list is virtualized and restores its scroll position.",
          risk: "medium",
          walkthrough: [
            {
              path: "src/components/ThreadList.tsx",
              change: "Virtualized rows; restores scrollTop.",
            },
          ],
        },
        context: { filesIndexed: 1_398, changedSymbols: 1, references: 4, symbols: [] },
        findings: [
          simpleFinding(
            "f_1307a_scroll",
            "src/components/ThreadList.tsx",
            70,
            "high",
            "Two effects write scrollTop in the same flush",
            {
              category: "concurrency",
              confidence: 71,
              issueKey: "scroll_top_two_writers",
              body: "The restore effect and the stick-to-bottom effect both write `scrollTop`; Solid does not order them.",
              commentUrl: "https://github.com/pat-lee/console-web/pull/1307#discussion_r1803990342",
            },
          ),
        ],
      }),
      usage: [21_000, 1_400, 9_000, 500],
    }),
    // GitHub refused this review's inline comment (a 422 on the anchor), so
    // main published it into the summary review and a follow-up comment
    // (publish.go publishMode "summary_only"), which its link points at.
    run("rv-run-1296", consoleWeb, {
      hoursAgo: 60,
      minutes: 3,
      prNumber: 1296,
      prTitle: "Emoji picker keyboard navigation",
      prAuthor: "jo-park",
      trigger: "poll",
      reviewUrl: reviewUrl(consoleWeb, 1296),
      result: v2({
        publishMode: "summary_only",
        summary: {
          title: "Keyboard navigation for the emoji picker",
          overview: "Arrow keys move through the grid; Enter inserts the emoji.",
          risk: "low",
          walkthrough: [
            { path: "src/components/EmojiPicker.tsx", change: "Grid focus and arrow-key moves." },
          ],
        },
        context: { filesIndexed: 1_380, changedSymbols: 1, references: 2, symbols: [] },
        findings: [
          simpleFinding(
            "f_1296_wrap",
            "src/components/EmojiPicker.tsx",
            41,
            "medium",
            "ArrowRight past the last emoji of a row wraps to the wrong row",
            {
              category: "bug",
              confidence: 84,
              issueKey: "emoji_grid_row_wrap",
              suggestion: "    const next = Math.min(index + 1, emojis().length - 1);",
              existingCode: "    const next = (index + 1) % columns;",
              downgraded: true,
              commentUrl:
                "https://github.com/pat-lee/console-web/pull/1296#issuecomment-1806612960",
            },
          ),
        ],
      }),
      usage: [8_000, 500, 2_400, 150],
    }),
    // Running well past router-api's 30-minute limit: its worker stopped
    // without reporting back, which the run page must explain.
    // Running 51 minutes: past any review's limit (45), so stuck even on
    // backend main, whose run view records no limit.
    run("rv-run-479", routerApi, {
      hoursAgo: 0.85,
      status: "running",
      prNumber: 479,
      prTitle: "Stream usage events to the ledger",
      prAuthor: "jo-park",
      trigger: "manual",
    }),
    // Queued for a while: no runner has picked it up (a backlog or an outage).
    // No queue reason: backend main sets one only when it re-queues a
    // running review because capacity was full (the mock then retries it).
    run("rv-run-1305", consoleWeb, {
      hoursAgo: 0.27,
      status: "queued",
      prNumber: 1305,
      prTitle: "Settings: keyboard shortcuts panel",
      prAuthor: "pat-lee",
      trigger: "mention",
    }),
    run("rv-run-476", routerApi, {
      hoursAgo: 9,
      minutes: 30,
      status: "failed",
      prNumber: 476,
      prTitle: "Migrate sessions to Postgres",
      prAuthor: "sam-rivera",
      trigger: "poll",
      error:
        "The review reached its 30 minute limit before any finding was verified. Nothing was posted.",
      // The verifier never finished, so it spent review tokens but no verification time.
      result: v2({
        complete: false,
        error: "deadline exceeded",
        findings: [],
        verificationSeconds: 0,
      }),
      usage: [42_000, 1_800, 0, 0],
    }),
    run("rv-run-1303", consoleWeb, {
      hoursAgo: 12,
      minutes: 1,
      status: "cancelled",
      prNumber: 1303,
      prTitle: "Experiment: inline thread previews",
      prAuthor: "jo-park",
      trigger: "poll",
      error: "Cancelled from the console",
      result: v2({ complete: false, findings: [], verificationSeconds: 0 }),
      usage: [3_900, 120, 0, 0],
    }),
    run("rv-run-1301", consoleWeb, {
      hoursAgo: 20,
      minutes: 12,
      status: "partial",
      prNumber: 1301,
      prTitle: "Replace the date picker",
      prAuthor: "alex-kim",
      trigger: "poll",
      error:
        "2 of 14 files could not be reviewed within the $1.00 budget; findings in the rest were posted.",
      reviewUrl: reviewUrl(consoleWeb, 1301),
      result: v2({
        complete: false,
        summary: {
          title: "Replaces the date picker with a headless calendar",
          overview:
            "Swaps the third-party picker for a headless calendar built on the design system. The budget ran out before the calendar grid and its locale helper were reviewed.",
          risk: "medium",
          // The engine writes the walkthrough from the whole diff: every
          // file it reviewed (the two it couldn't are named in the error).
          walkthrough: [
            {
              path: "src/components/DatePicker.tsx",
              change: "New picker shell and keyboard handling.",
            },
            { path: "src/components/DatePicker/Month.tsx", change: "Month grid rows." },
            { path: "src/components/DatePicker/Day.tsx", change: "Day cell with selection state." },
            { path: "src/components/DatePicker/Header.tsx", change: "Month and year navigation." },
            {
              path: "src/components/DatePicker/keyboard.ts",
              change: "Arrow-key and Home/End moves.",
            },
            { path: "src/components/DatePicker/range.ts", change: "Range selection helpers." },
            { path: "src/components/DatePicker/index.ts", change: "Re-exports." },
            { path: "src/components/Form/DateField.tsx", change: "Uses the new picker." },
            {
              path: "src/components/Form/DateRangeField.tsx",
              change: "Uses the new picker for ranges.",
            },
            { path: "src/styles/datepicker.css", change: "Calendar styles." },
            { path: "src/lib/dates.ts", change: "Date math moved out of the old picker." },
            { path: "package.json", change: "Drops the third-party picker." },
          ],
        },
        coverage: {
          coverage: {
            selected: [
              "src/components/DatePicker.tsx",
              "src/components/DatePicker/Calendar.tsx",
              "src/components/DatePicker/locale.ts",
              "src/components/DatePicker/Month.tsx",
              "src/components/DatePicker/Day.tsx",
              "src/components/DatePicker/Header.tsx",
              "src/components/DatePicker/keyboard.ts",
              "src/components/DatePicker/range.ts",
              "src/components/DatePicker/index.ts",
              "src/components/Form/DateField.tsx",
              "src/components/Form/DateRangeField.tsx",
              "src/styles/datepicker.css",
              "src/lib/dates.ts",
              "package.json",
            ],
            completed: [
              "src/components/DatePicker.tsx",
              "src/components/DatePicker/Month.tsx",
              "src/components/DatePicker/Day.tsx",
              "src/components/DatePicker/Header.tsx",
              "src/components/DatePicker/keyboard.ts",
              "src/components/DatePicker/range.ts",
              "src/components/DatePicker/index.ts",
              "src/components/Form/DateField.tsx",
              "src/components/Form/DateRangeField.tsx",
              "src/styles/datepicker.css",
              "src/lib/dates.ts",
              "package.json",
            ],
            failed: [
              "src/components/DatePicker/Calendar.tsx",
              "src/components/DatePicker/locale.ts",
            ],
            waived: [],
          },
        },
        findings: [
          simpleFinding(
            "f_p1",
            "src/components/DatePicker.tsx",
            39,
            "medium",
            "Keyboard focus is lost when the month changes",
            {
              category: "maintainability",
              body: "Changing the month re-renders the grid with new day buttons, and nothing moves focus onto the new month, so a keyboard user's focus drops to `document.body` and the next Tab starts from the top of the page.",
              existingCode: "    setMonth(addMonths(month(), delta));",
              suggestion: lines(
                "    setMonth(addMonths(month(), delta));",
                '    queueMicrotask(() => grid?.querySelector<HTMLElement>("[data-focus]")?.focus());',
              ),
              diffHunk: lines(
                "@@ -36,4 +36,8 @@ export function DatePicker(props: DatePickerProps) {",
                "   let grid: HTMLDivElement | undefined;",
                " ",
                "+  const step = (delta: number) => {",
                "+    setMonth(addMonths(month(), delta));",
                "+  };",
                "+",
                "   return (",
                '     <div class="datepicker">',
              ),
              verification: {
                kind: "verified",
                reason:
                  "`step` (DatePicker.tsx:39-41) replaces every day button through `<For each={days()}>` (line 58), and nothing after it calls `focus()`; the old picker kept focus with `aria-activedescendant` (removed at line 12 of the base file).",
              },
            },
          ),
          simpleFinding(
            "f_p2",
            "src/components/DatePicker.tsx",
            88,
            "low",
            "Week start ignores the user's locale",
            {
              status: "withheld",
              withheldReason: "below_confidence",
              confidence: 62,
              body: "Weeks always start on Sunday. `Intl.Locale.prototype.weekInfo` gives the first day for the user's locale; most of Europe expects Monday.",
              verification: {
                kind: "unverified",
                reason:
                  "The locale helper that may already handle this (locale.ts) was not reviewed within the budget, so the verifier could not confirm it.",
              },
            },
          ),
        ],
      }),
      usage: [421_000, 6_900, 9_000, 400],
    }),
    run("rv-run-470", routerApi, {
      hoursAgo: 30,
      minutes: 3,
      prNumber: 470,
      prTitle: "Bump pgx to v5.8",
      prAuthor: "dependabot",
      trigger: "poll",
      reviewUrl: reviewUrl(routerApi, 470),
      result: v2({
        summary: {
          title: "Dependency bump with no behavioural change",
          overview:
            "Updates pgx and its transitive dependencies. No API used by this repository changed.",
          risk: "low",
          walkthrough: [
            { path: "go.mod", change: "pgx v5.7.2 → v5.8.0." },
            { path: "go.sum", change: "Checksums." },
          ],
        },
        context: { filesIndexed: 809, changedSymbols: 0, references: 0, symbols: [] },
        findings: [],
      }),
      usage: [5_400, 260, 1_800, 90],
    }),
    run("rv-run-1298", consoleWeb, {
      hoursAgo: 28,
      minutes: 2,
      status: "superseded",
      prNumber: 1298,
      prTitle: "Command palette fuzzy search",
      prAuthor: "jo-park",
      trigger: "poll",
      error: "A newer commit was pushed while this review ran.",
      result: v2({ findings: [] }),
      usage: [2_600, 180, 0, 0],
    }),
    run("rv-run-474", routerApi, {
      hoursAgo: 40,
      minutes: 7,
      prNumber: 474,
      prTitle: "Per-key spend alerts",
      prAuthor: "pat-lee",
      trigger: "autofix",
      reviewUrl: reviewUrl(routerApi, 474),
      result: v2({
        summary: {
          title: "Adds per-key spend alerts",
          overview:
            "Emails a key's owner when its spend crosses a threshold. The threshold comparison mixes cents and dollars, so alerts fire at 1% of the configured limit.",
          risk: "medium",
          walkthrough: [
            { path: "pkg/alerts/spend.go", change: "Threshold check and alert emails." },
          ],
        },
        context: {
          filesIndexed: 811,
          changedSymbols: 2,
          references: 5,
          symbols: [
            {
              name: "CheckSpend",
              kind: "func",
              path: "pkg/alerts/spend.go",
              line: 51,
              references: 3,
            },
          ],
        },
        findings: [
          simpleFinding(
            "f_a1",
            "pkg/alerts/spend.go",
            54,
            "high",
            "Alert threshold compares cents to dollars",
            {
              body: "`spentCents` is in cents and `limitDollars` in dollars, so the alert fires at 1% of the configured limit and every key with any real spend emails its owner on each check.",
              suggestion: "\tif spentCents >= limitDollars*100 {",
              existingCode: "\tif spentCents >= limitDollars {",
              confidence: 91,
              diffHunk: lines(
                "@@ -51,3 +51,6 @@ func CheckSpend(ctx context.Context, k Key) error {",
                " \tspentCents := k.SpentCents()",
                " \tlimitDollars := k.AlertLimitUSD",
                " ",
                "+\tif spentCents >= limitDollars {",
                "+\t\treturn notify(ctx, k.Owner, spentCents)",
                "+\t}",
              ),
              verification: {
                kind: "verified",
                reason:
                  "`SpentCents()` returns cents (pkg/keys/key.go:88) while `AlertLimitUSD` is whole dollars (pkg/keys/key.go:31); spend.go:54 compares them directly.",
              },
            },
          ),
        ],
      }),
      usage: [9_100, 620, 3_200, 210],
      autofix: {
        state: "blocked",
        commits: [],
        // Backend main's blockedHeadMoved, verbatim: no promise of a retry.
        blockedReason:
          "The PR head moved since this review; Ditto will not push over newer commits",
      },
    }),
    run("rv-run-473", routerApi, {
      hoursAgo: 52,
      minutes: 14,
      prNumber: 473,
      prTitle: "Retry transient provider errors",
      prAuthor: "sam-rivera",
      trigger: "poll",
      reviewUrl: reviewUrl(routerApi, 473),
      result: v2({
        summary: {
          title: "Retries transient provider errors with backoff",
          overview:
            "Wraps provider calls in a retry loop with exponential backoff. It also retries POSTs that are not idempotent, which can double-charge a request.",
          risk: "medium",
          walkthrough: [
            { path: "pkg/providers/retry.go", change: "Retry loop and backoff." },
            { path: "pkg/providers/retry_test.go", change: "Backoff timing tests." },
          ],
        },
        context: {
          filesIndexed: 810,
          changedSymbols: 3,
          references: 9,
          symbols: [
            {
              name: "withRetry",
              kind: "func",
              path: "pkg/providers/retry.go",
              line: 21,
              references: 7,
            },
          ],
        },
        findings: [
          simpleFinding(
            "f_r1",
            "pkg/providers/retry.go",
            32,
            "medium",
            "Retries non-idempotent POSTs",
            {
              body: "The loop retries every request on a 5xx, including POSTs without an `Idempotency-Key`, so a provider that timed out after charging is charged again.",
              suggestion:
                '\t\tif req.Method != http.MethodGet && req.Header.Get("Idempotency-Key") == "" {\n\t\t\treturn resp, err\n\t\t}',
              existingCode: "\t\tif err == nil && resp.StatusCode < 500 {",
              diffHunk: lines(
                "@@ -30,2 +30,7 @@ func withRetry(req *http.Request, do Doer) (*http.Response, error) {",
                " \tfor attempt := 0; attempt < maxAttempts; attempt++ {",
                " \t\tresp, err := do(req)",
                "+\t\tif err == nil && resp.StatusCode < 500 {",
                "+\t\t\treturn resp, nil",
                "+\t\t}",
                "+\t\ttime.Sleep(backoff(attempt))",
                "+\t}",
              ),
              verification: {
                kind: "verified",
                reason:
                  "`withRetry` wraps every provider call (pkg/providers/client.go:44), including `CreateCharge` (POST, no Idempotency-Key, pkg/providers/billing.go:19).",
              },
            },
          ),
        ],
      }),
      usage: [13_500, 880, 4_100, 260],
      // The repair's engine call, billed to this run on top of the review.
      repairUsd: 0.0214,
      // CI failed on Ditto's commit and Ditto proposed a stacked repair PR.
      autofix: {
        state: "ci_repair_proposed",
        failedCheck: "test (ubuntu-latest)",
        headSha: sha("fix-473-a"),
        commits: [
          {
            sha: sha("fix-473-a"),
            findings: ["f_r1"],
            reason: "fix: apply Ditto Review suggestions",
          },
          {
            sha: sha("fix-473-b"),
            findings: [],
            reason: "Repair TestRetryBackoff (stub the clock)",
            pullNumber: 489,
            pullUrl: "https://github.com/pat-lee/router-api/pull/489",
          },
        ],
        blockedReason: "",
      },
    }),
    run("rv-run-468", routerApi, {
      hoursAgo: 24 * 9,
      minutes: 9,
      prNumber: 468,
      prTitle: "",
      prAuthor: "",
      trigger: "poll",
      reviewUrl: reviewUrl(routerApi, 468),
      headSha: "03de4f1a2b3c4d5e6f708192a3b4c5d6e7f80912",
      baseSha: "71ab09c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2",
      result: legacyResult(
        "71ab09c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2",
        "03de4f1a2b3c4d5e6f708192a3b4c5d6e7f80912",
      ),
      // The v1 backend recorded the charge but no title or author.
      chargedCredits: 140_000_000,
    }),
    // Long names on purpose: a deep path and a long title must wrap, never
    // push the page sideways (round 9 triage, round 10 UI testers).
    run("rv-run-86", docsSite, {
      hoursAgo: 24 * 13,
      prNumber: 86,
      prTitle:
        "Rewrite the self-hosting guide for air-gapped Kubernetes clusters, including offline image mirroring, custom certificate authorities and the upgrade path from 1.x",
      prAuthor: "alexandra-konstantinopoulou-longhandle",
      trigger: "poll",
      // It ran with Medium and above; docs-site is High now (round 13 D1
      // probe: the run page must show the run's own, never today's).
      settings: { minSeverity: "medium" },
      result: v2({
        findings: [
          simpleFinding(
            "f_long_path_1",
            "docs/self-hosting/kubernetes/air-gapped/offline-image-mirroring/certificate-authorities/custom-ca-bundle-rotation-and-trust-store-configuration.mdx",
            142,
            "medium",
            "The rotation example mounts the CA bundle at a path the Helm chart's initContainer never reads, so the documented steps leave pods trusting only the default bundle",
            {
              category: "maintainability",
              issueKey: "ca_bundle_mount_path_mismatch",
              // The engine never posts on documentation files (triage.go).
              status: "withheld",
              withheldReason: "documentation",
              body: "The example mounts `custom-ca-bundle.pem` at `/etc/ssl/custom/ca-bundle-with-an-unusually-long-file-name-for-testing.pem`, but the chart's initContainer reads `/etc/ssl/certs`. Following the guide as written leaves pods trusting only the default bundle.",
            },
          ),
        ],
      }),
      usage: [4_000, 300, 1_000, 60],
    }),
    run("rv-run-88", docsSite, {
      hoursAgo: 24 * 12,
      prNumber: 88,
      prTitle: "Document the rate limit headers",
      prAuthor: "jo-park",
      trigger: "mention",
      result: v2({ findings: [] }),
      usage: [3_000, 150, 900, 40],
    }),
    // #482's first review, at 1a0b3c4: it posted the rate-limit header
    // finding whose thread #482's review found again (an earlier comment
    // needs an earlier review that posted it).
    run("rv-run-482-first", routerApi, {
      hoursAgo: 50,
      minutes: 6,
      headSha: "1a0b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
      prNumber: 482,
      prTitle: "Add per-endpoint rate limiting",
      prAuthor: "sam-rivera",
      trigger: "poll",
      reviewUrl: reviewUrl(routerApi, 482),
      result: v2({
        summary: {
          title: "Adds per-endpoint rate limiting",
          overview: "A first cut of the limiter middleware.",
          risk: "medium",
          walkthrough: [
            {
              path: "pkg/api/v5/ratelimit_middleware.go",
              change: "Middleware that asks the limiter before each request.",
            },
          ],
        },
        context: { filesIndexed: 792, changedSymbols: 1, references: 3, symbols: [] },
        findings: [
          simpleFinding(
            "f_482first_headers",
            "pkg/api/v5/ratelimit_middleware.go",
            35,
            "medium",
            "No X-RateLimit-Remaining header on allowed responses",
            {
              category: "api",
              confidence: 83,
              issueKey: "missing_rate_limit_headers",
              body: "Clients cannot see how close they are to the limit.",
              commentUrl: "https://github.com/pat-lee/router-api/pull/482#discussion_r1803990117",
            },
          ),
        ],
      }),
      usage: [14_000, 900, 4_000, 250],
    }),
    run("rv-run-482-old", routerApi, {
      hoursAgo: 26,
      minutes: 5,
      status: "superseded",
      prNumber: 482,
      prTitle: "Add per-endpoint rate limiting",
      prAuthor: "sam-rivera",
      trigger: "poll",
      error: "A newer commit was pushed before this review was published.",
      result: v2({
        findings: [
          simpleFinding(
            "f_o1",
            "pkg/api/v5/ratelimit_middleware.go",
            35,
            "medium",
            "No X-RateLimit-Remaining header on allowed responses",
            {
              category: "api",
              issueKey: "missing_rate_limit_headers",
              body: "Allowed responses carry no `X-RateLimit-Remaining` or `X-RateLimit-Reset`, so clients cannot see how close they are to the limit until they get a 429.",
              verification: {
                kind: "verified",
                reason:
                  "ratelimit_middleware.go:35 calls `next.ServeHTTP` without touching `w.Header()`, and the SDK's backoff (sdk/go/retry.go:20) reads `X-RateLimit-Remaining`.",
              },
            },
          ),
        ],
      }),
      usage: [16_200, 1_050, 5_000, 300],
    }),
  ];
  // A row as a pre-v2 API served it: none of the new run fields at all, and
  // no charge recorded (the console must say "not recorded", not $0.00).
  const bare = run("rv-run-461", routerApi, {
    hoursAgo: 24 * 15,
    prNumber: 461,
    trigger: undefined,
  });
  // Its own review (an older push of #461), not a copy of #468's: other
  // tokens, one finding, one file. Only the missing charge is the point.
  const legacy = legacyResult(bare.baseSha ?? "", bare.headSha);
  bare.result = {
    ...legacy,
    findings: (legacy.findings ?? []).slice(0, 1),
    inputTokens: 61_200,
    outputTokens: 1_940,
    verificationSeconds: 147,
    suppressedFindings: 4,
    suppressedReasons: { not_on_changed_line: 3, not_reproduced: 1 },
    coverage: {
      coverage: {
        selected: ["pkg/limits/quota.go", "pkg/limits/quota_test.go"],
        completed: ["pkg/limits/quota.go", "pkg/limits/quota_test.go"],
        failed: [],
        waived: [],
      },
    },
  };
  for (const key of ["trigger", "prTitle", "prAuthor", "summary", "autofix", "startedAt"] as const)
    delete (bare as Partial<ReviewRun>)[key];
  delete (bare as Partial<ReviewRun>).chargedCredits;
  delete (bare as Partial<ReviewRun>).creditsPerDollar;
  runs.push(bare);

  const billing = repositories.find((r) => r.id === "rv-repo-billing");
  if (billing)
    runs.push(
      run("rv-run-b57", billing, {
        hoursAgo: 3,
        prNumber: 57,
        prTitle: "Prorate seat changes mid-cycle",
        prAuthor: "sam-rivera",
        reviewUrl: reviewUrl(billing, 57),
        result: v2({
          summary: {
            title: "Prorates seat changes in the middle of a billing cycle",
            overview:
              "Charges or credits seat changes for the rest of the cycle instead of at renewal. **Removing seats charges the customer instead of crediting them**, and the arithmetic rounds per seat, so large changes also drift by a cent per seat.",
            risk: "high",
            walkthrough: [
              {
                path: "internal/proration/seats.go",
                change: "Per-seat proration and the invoice line it produces.",
              },
              {
                path: "internal/proration/seats_test.go",
                change: "Tests for adding seats mid-cycle (none for removing).",
              },
            ],
          },
          context: {
            filesIndexed: 342,
            changedSymbols: 2,
            references: 6,
            symbols: [
              {
                name: "prorateSeats",
                kind: "func",
                path: "internal/proration/seats.go",
                line: 38,
                references: 4,
              },
              {
                name: "invoiceLine",
                kind: "func",
                path: "internal/proration/seats.go",
                line: 66,
                references: 2,
              },
            ],
          },
          findings: [
            // A charge instead of a credit bills customers: that is the High.
            simpleFinding(
              "f_b2",
              "internal/proration/seats.go",
              68,
              "high",
              "Removing seats mid-cycle charges the customer instead of crediting them",
              {
                category: "data",
                confidence: 91,
                body: "When seats are removed mid-cycle, `prorateSeats` returns a negative `amount`, but `invoiceLine` passes `math.Abs(amount)` to the invoice, so every seat reduction is **billed as a charge** instead of issued as a credit. Keep the sign and let the invoice API create a credit line. If nothing else in seats.go uses `math`, drop its import too.",
                existingCode:
                  "\tline := stripe.InvoiceLine{Amount: int64(math.Abs(amount)), Description: desc}",
                suggestion:
                  "\tline := stripe.InvoiceLine{Amount: int64(amount), Description: desc}",
                diffHunk: lines(
                  "@@ -66,3 +66,5 @@",
                  " func invoiceLine(amount float64, desc string) stripe.InvoiceLine {",
                  " \t// amount is negative for a credit.",
                  "+\tline := stripe.InvoiceLine{Amount: int64(math.Abs(amount)), Description: desc}",
                  "+\treturn line",
                  " }",
                ),
                verification: {
                  kind: "verified",
                  reason:
                    "`prorateSeats` (seats.go:38) returns a negative amount when `newSeats < oldSeats`, and `invoiceLine` (seats.go:68) drops the sign with `math.Abs`. Stripe treats a positive line as a charge (internal/billing/stripe.go:112).",
                },
                commentUrl:
                  "https://github.com/omniaura/billing-service/pull/57#discussion_r1805570002",
              },
            ),
            simpleFinding(
              "f_b1",
              "internal/proration/seats.go",
              46,
              "medium",
              "Proration rounds each seat separately and drifts by a cent per seat",
              {
                confidence: 84,
                status: "withheld",
                withheldReason: "below_severity",
                body: "`prorateSeats` rounds each seat's share to cents before summing, so a 40-seat change drifts by up to 40 cents. Sum the unrounded amounts and round once.",
                existingCode: lines(
                  "\tfor _, seat := range seats {",
                  "\t\ttotal += roundCents(seat.Price * fraction)",
                  "\t}",
                ),
                startLine: 44,
                diffHunk: lines(
                  "@@ -40,3 +40,8 @@ func prorateSeats(seats []Seat, fraction float64) float64 {",
                  " \tvar total float64",
                  " \tif fraction == 0 {",
                  " \t\treturn 0",
                  "+\t}",
                  "+\tfor _, seat := range seats {",
                  "+\t\ttotal += roundCents(seat.Price * fraction)",
                  "+\t}",
                  "+\treturn total",
                ),
                verification: {
                  kind: "verified",
                  reason:
                    "seats.go:44 rounds inside the loop; `roundCents` (internal/money/round.go:9) rounds half away from zero, so the error grows with the seat count.",
                },
              },
            ),
          ],
        }),
        usage: [24_000, 1_600, 9_000, 500],
      }),
      run("rv-run-b54", billing, {
        hoursAgo: 50,
        status: "failed",
        prNumber: 54,
        prTitle: "Dunning emails for failed renewals",
        prAuthor: "jo-park",
        minutes: 8,
        error:
          "The review reached 90% of its $1.00 budget before any finding was verified. Nothing was posted.",
        result: v2({
          complete: false,
          findings: [],
          passes: 1,
          verificationSeconds: 0,
        }),
        usage: [430_000, 7_500, 0, 0],
      }),
      run("rv-run-b55", billing, {
        hoursAgo: 30,
        status: "failed",
        prNumber: 55,
        prTitle: "Stripe webhook retries",
        prAuthor: "alex-kim",
        minutes: 1,
        error: "GitHub rejected the review: the pull request was closed before Ditto finished.",
        // Stopped during the first pass: some review tokens, no verification.
        result: v2({
          complete: false,
          findings: [],
          passes: 1,
          verificationSeconds: 0,
        }),
        usage: [12_400, 380, 0, 0],
      }),
    );

  const pull = (
    number: number,
    title: string,
    author: string,
    hours: number,
    fields: Partial<ReviewPull> = {},
  ): ReviewPull => ({
    number,
    title,
    author,
    draft: false,
    baseRef: "main",
    updatedAt: at(hours),
    url: "",
    ...fields,
    headSha: fields.headSha ?? sha(`pull-${number}`),
  });
  const withUrl = (fullName: string, list: ReviewPull[]) =>
    list.map((p) => ({ ...p, url: `https://github.com/${fullName}/pull/${p.number}` }));
  // Keyed by repository full name, not id: a repository added later (the
  // new-developer flow) must find its open pull requests too.
  // An open PR's head is the commit its latest review saw (or, after an
  // autofix push, Ditto's commit), so "already reviewed" warnings are real.
  const headOf = (id: string) => runs.find((r) => r.id === id)?.headSha;
  // #482's review was incremental from the last head Ditto published a
  // review of (its first review; the superseded one published nothing).
  const run482 = runs.find((r) => r.id === "rv-run-482");
  const head482first = headOf("rv-run-482-first");
  if (run482?.result && head482first) run482.result.incrementalFrom = head482first.slice(0, 12);
  const pulls: Record<string, ReviewPull[]> = {
    "pat-lee/router-api": withUrl("pat-lee/router-api", [
      pull(482, "Add per-endpoint rate limiting", "sam-rivera", 1.5, {
        headSha: autofixGreen.headSha,
      }),
      pull(479, "Stream usage events to the ledger", "jo-park", 0.1, {
        headSha: headOf("rv-run-479"),
      }),
      pull(477, "Drop the legacy /v0 routes", "pat-lee", 30, { draft: true }),
      pull(476, "Migrate sessions to Postgres", "sam-rivera", 9, { headSha: headOf("rv-run-476") }),
      pull(474, "Per-key spend alerts", "pat-lee", 40),
    ]),
    "pat-lee/console-web": withUrl("pat-lee/console-web", [
      pull(1310, "Server-driven inbox feed", "alex-kim", 0.5),
      pull(1307, "Virtualize the thread list and persist scroll position", "alex-kim", 4, {
        headSha: headOf("rv-run-1307"),
      }),
      pull(1305, "Settings: keyboard shortcuts panel", "pat-lee", 0.2, {
        headSha: headOf("rv-run-1305"),
      }),
      pull(1302, "Dark mode for code blocks", "jo-park", 50, { baseRef: "v2" }),
      pull(1301, "Replace the date picker", "alex-kim", 19, { headSha: headOf("rv-run-1301") }),
    ]),
    "pat-lee/docs-site": withUrl("pat-lee/docs-site", [
      pull(91, "Rewrite the quickstart", "jo-park", 70, { draft: true }),
    ]),
    "omniaura/billing-service": withUrl("omniaura/billing-service", [
      pull(57, "Prorate seat changes mid-cycle", "sam-rivera", 2, {
        headSha: headOf("rv-run-b57"),
      }),
      pull(54, "Dunning emails for failed renewals", "jo-park", 49, {
        headSha: headOf("rv-run-b54"),
      }),
      pull(58, "Tax IDs on invoices", "alex-kim", 12),
    ]),
    "omniaura/example-api": withUrl("omniaura/example-api", [
      pull(12, "Add a health check endpoint", "pat-lee", 3),
      pull(11, "Validate request bodies with zod", "jo-park", 26),
    ]),
    "omniaura/mobile-app": withUrl("omniaura/mobile-app", [
      pull(203, "Offline queue for chat messages", "alex-kim", 6),
    ]),
  };

  // Backend main (ce514a9, #3075 and #3080): a run that started carries the
  // settings it started with (the detail serves them; the list strips them),
  // a run started by a person says who (every trigger but poll), and each
  // repository has a monthly cap field.
  // A fixture run's snapshot is the settings it was published with: main
  // publishes by the snapshot (#3080), so a run that posted a Medium ran with
  // Medium and above, whatever the repository says today.
  const snapshotFor = (repo: ReviewRepository, result: ReviewResult | undefined) => {
    const snapshot = runSnapshot(repo);
    const posted = (result?.findings ?? []).filter((f) => f.status === "posted");
    const ranks = ["critical", "high", "medium", "low"];
    for (const f of posted) {
      if (ranks.indexOf(f.severity) > ranks.indexOf(snapshot.minSeverity ?? "medium"))
        snapshot.minSeverity = f.severity;
      if (typeof f.confidence === "number" && f.confidence < (snapshot.minConfidence ?? 70))
        snapshot.minConfidence = f.confidence;
    }
    return snapshot;
  };
  for (const run of runs) {
    const repo = repositories.find((r) => r.id === run.repositoryId);
    // A fixture may pin what differed when it ran; the rest is the snapshot.
    if (repo && run.startedAt) run.settings = { ...snapshotFor(repo, run.result), ...run.settings };
    if (repo && Array.isArray(run.attempts))
      for (const attempt of run.attempts)
        if (attempt.startedAt) attempt.settings ??= snapshotFor(repo, attempt.result);
    const by = requesterOf(run.trigger, run.prAuthor);
    if (by && !run.requestedBy) run.requestedBy = by;
    if (Array.isArray(run.attempts))
      for (const attempt of run.attempts) {
        const earlier = requesterOf(String(attempt.trigger ?? ""), run.prAuthor);
        if (earlier && !attempt.requestedBy) attempt.requestedBy = earlier;
      }
  }
  for (const repository of repositories) repository.monthlyBudgetUsd ??= null;
  // The v2 engine records what it reviewed (coverage: RunManifest). A
  // fixture without one gets the engine's: a full review finished every file
  // of the pull request its runs touched; an incremental one only the files
  // it reported on.
  const prFiles = new Map<string, Set<string>>();
  const filesOf = (result: ReviewResult | undefined) => [
    ...(result?.findings ?? []).map((f) => f.path),
    ...(result?.summary?.walkthrough ?? []).map((w) => w.path),
  ];
  for (const run of runs) {
    const key = `${run.repositoryId}#${run.prNumber}`;
    const set = prFiles.get(key) ?? new Set<string>();
    for (const path of filesOf(run.result)) if (path) set.add(path);
    prFiles.set(key, set);
  }
  for (const run of runs) {
    const result = run.result;
    if (!result?.engineVersion || result.coverage || result.complete === false) continue;
    // No code index recorded: the manifest isn't either (a superseded run
    // cut short), so no coverage is claimed for it (round 13 flow D3).
    if (!result.context) continue;
    // As the engine's manifest: the skipped files (generated, a large PR's
    // tests) are selected and waived, never completed.
    const skipped = new Set((result.skipped ?? []).map((s) => s.path));
    // The files this review covered: its own walkthrough and findings,
    // never another review's (round 13: "9 of 9" beside an 8-file walkthrough).
    const files = [...new Set(filesOf(result).filter(Boolean))];
    const selected = [...new Set([...files, ...skipped])];
    // Nothing recorded to cover (no walkthrough, no findings): no manifest.
    if (!selected.length) continue;
    result.coverage = {
      coverage: {
        selected,
        completed: selected.filter((p) => !skipped.has(p)),
        failed: [],
        waived: [...skipped],
      },
    };
    // A finding never sits in a file the review skipped.
    for (const f of result.findings ?? [])
      if (skipped.has(f.path))
        throw new Error(`fixture ${run.id}: finding ${f.id} in a skipped file`);
  }

  // Each world its own copy: findings are built from module-level fixture
  // objects, and a dismissal or post in one scenario (or before a reset)
  // must never show up in another world.
  return structuredClone({ repositories, runs, pulls });
}

/** Who started a run (backend main `requestedBy`): a mention's commenter, a console start's user. */
function requesterOf(trigger: string | undefined, author: string | undefined) {
  return trigger === "mention"
    ? { kind: "github" as const, login: author || "pat-lee" }
    : trigger === "manual"
      ? { kind: "ditto" as const, userId: "uid-pat", name: "Pat Lee" }
      : undefined;
}

/** A stable 64-hex stand-in for a SHA-256 (FNV-1a, expanded): the console never reads it. */
function standInDigest(text: string): string {
  let out = "";
  for (let round = 0; out.length < 64; round++) {
    let h = 0x811c9dc5 ^ round;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    out += (h >>> 0).toString(16).padStart(8, "0");
  }
  return out.slice(0, 64);
}

/** The settings a run starts with, as backend main snapshots them (#3080 `settings`). */
export function runSnapshot(
  repo: ReviewRepository,
  /** The endpoint model the engine was sent (main's RunSettings.model). */
  model = "",
): NonNullable<ReviewRun["settings"]> {
  const instructions = String(repo.instructions ?? "");
  return {
    model,
    // main sends the instructions' SHA-256; the mock runs in the browser as
    // well, so a stable stand-in digest of the same length.
    instructionsSha256: instructions ? standInDigest(instructions) : "",
    instructionsLength: instructions.length,
    mode: repo.mode ?? "suggest",
    minSeverity: repo.minSeverity ?? "medium",
    minConfidence: repo.minConfidence ?? 70,
    maxComments: repo.maxComments ?? 15,
    budgetCents: repo.budgetCents,
    maxMinutes: repo.maxMinutes,
    configuredMaxMinutes: repo.maxMinutes,
    scaleReviewWindow: repo.scaleReviewWindow ?? false,
    postSummary: repo.postSummary ?? true,
    pathFilters: [...(repo.pathFilters ?? [])],
    pathInstructions: (repo.pathInstructions ?? []).map((p) => ({ ...p })),
    allowFixCommand: repo.allowFixCommand ?? false,
    autofixCi: repo.autofixCi ?? false,
    autofixMaxPushes: repo.autofixMaxPushes ?? 2,
    verify: repo.verify,
    // backend#3118 (codereview/service.go:608, 624).
    reviewVerdicts: repo.reviewVerdicts ?? false,
    blockingSeverity: repo.blockingSeverity ?? "high",
  } as NonNullable<ReviewRun["settings"]>;
}

/** Repositories the connected GitHub account can pick from when adding one. */
export const reviewGitHubRepos = [
  { id: 7101, fullName: "pat-lee/router-api", private: true },
  { id: 7102, fullName: "pat-lee/console-web", private: true },
  { id: 7103, fullName: "pat-lee/docs-site", private: false },
  { id: 7104, fullName: "omniaura/billing-service", private: true },
  { id: 7105, fullName: "omniaura/example-api", private: true },
  { id: 7106, fullName: "omniaura/mobile-app", private: true },
];
