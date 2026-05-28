---
name: dittobench-bittensor-final-plumbing
overview: "Cut DittoBench over to ditto-subnet as the single source of truth: move the canonical Go scorer/types/antigaming into a Go module inside ditto-subnet, ship a self-contained reference Go harness, port antigaming to Python with parity tests, delete the ops-log fixture mirror, and repoint backend tooling/docs so nothing references the old paths or carries deprecation/TODO language."
todos:
  - id: go-module-bootstrap
    content: Create ditto-subnet/go/go.mod (module github.com/heyditto/ditto-subnet/go, Go 1.22) and a placeholder doc.go so the module compiles before code is moved.
    status: completed
  - id: go-types-move
    content: Move backend/pkg/dittobench/bittensor/types.go verbatim to ditto-subnet/go/bittensor/types.go.
    status: completed
  - id: go-scoring-refactor
    content: "Move and refactor scoring.go to ditto-subnet/go/bittensor/scoring.go: inline ToolCallScore/RetrievalScore, make CoreScoreInputs/RetrievalScoreInputs take primitive case fields, drop dataset/scorers imports, add local CategoryMCPParity constant."
    status: completed
  - id: go-antigaming-refactor
    content: "Move and refactor antigaming.go to ditto-subnet/go/bittensor/antigaming.go: DistractorBundleFor takes primitives (caseID, expectedPairIDs, forbiddenPairIDs, candidates, secret, n)."
    status: completed
  - id: go-tests-port
    content: Port scoring_test.go and antigaming_test.go to ditto-subnet/go/bittensor/, updating call sites to the new primitive-input signatures while keeping every existing test case.
    status: completed
  - id: go-delete-from-backend
    content: Delete backend/pkg/dittobench/bittensor/ entirely (verified no other backend package imports it).
    status: completed
  - id: harness-skeleton
    content: Create ditto-subnet/harness/go-template/{go.mod,Dockerfile,.dockerignore,README.md,cmd/harness/main.go,internal/core/handler.go,internal/retrieval/handler.go} as a self-contained, building reference harness importing go/bittensor.
    status: completed
  - id: py-antigaming
    content: Add ditto-subnet/ditto/bench/runner/antigaming.py with HiddenSet, partition_fixture, paraphrase_seed, memorisation_discount, distractor_bundle_for, normalise/ensure paraphrase helpers; re-export from runner/__init__.py.
    status: completed
  - id: py-antigaming-tests
    content: Add ditto-subnet/ditto/tests/bench/test_antigaming.py with parity cases lifted from the Go antigaming_test.go (partition determinism, discount curve, distractor exclusion, paraphrase-identical raise).
    status: completed
  - id: py-runner-private-canary
    content: Update ditto-subnet/ditto/bench/runner/run.py so --visibility {private,canary,all} consults partition_fixture rather than trusting on-disk visibility.
    status: completed
  - id: delete-ops-log-fixtures
    content: Delete ditto-backend-ops-log/dittobench-testdata/ in full, including the Moved README and all subdirectories.
    status: completed
  - id: repoint-pull-script
    content: Rewrite backend/scripts/pull-dittobench-testdata.sh to sparse-checkout ditto/bench/fixtures from ditto-subnet into backend/testdata/dittobench/; remove every mention of ditto-backend-ops-log.
    status: completed
  - id: backend-doc-paths
    content: Update backend/cmd/dittobench/README.md, Justfile examples, and longmemeval_cmd.go help text so manifest examples point at testdata/dittobench/longmemeval/seed_manifest.json; replace COVERAGE_MATRIX.md with a one-line link to ditto-subnet docs (or delete it and link from README).
    status: completed
  - id: subnet-doc-sweep
    content: Rewrite ditto-subnet docs (scoring.md, anti_gaming.md, harness_interface.md, protocol.md, docs/README.md, runner docstrings, both JSON schema description fields, top-level README.md) to remove every reference to closed-source paths, the external harness template repo, and the 'not yet implemented' antigaming caveat.
    status: completed
  - id: makefile-go-targets
    content: Add go-test, go-lint, harness-build targets to ditto-subnet/Makefile and wire them into the default test target.
    status: completed
  - id: verification
    content: "Run the verification matrix in Phase F: go test, pytest, go build for harness, docker build, smoke run, backend build/test, pull-script smoke, and the three negative greps (ditto-backend-ops-log, ditto-subnet-harness-go-template, TODO/FIXME/deprecat)."
    status: completed
isProject: false
---

# DittoBench → ditto-subnet final plumbing

## Goal

Make `ditto-subnet/` the single, self-contained home of every artifact a Bittensor miner or validator needs (fixtures, schemas, docs, Python loader/runner, Go scorer/types, Go reference harness), and reduce the backend to a thin internal benchmarking client that fetches fixtures from ditto-subnet. No deprecation notices, no TODOs, no references to repos/files that do not exist.

## Target end-state layout

```mermaid
flowchart LR
  subgraph subnet[ditto-subnet]
    fix[ditto/bench/fixtures<br/>JSONL corpus]
    sch[ditto/bench/schemas<br/>JSON schemas]
    docs[ditto/bench/docs]
    pyload[ditto/bench/loader<br/>Python loaders]
    pyrun[ditto/bench/runner<br/>Python scorer + runner + antigaming]
    gobt[go/bittensor<br/>canonical Go types + scorer + antigaming]
    harness[harness/go-template<br/>reference miner image]
  end
  subgraph backend[backend]
    cli[cmd/dittobench<br/>internal CLI]
    pull[scripts/pull-dittobench-testdata.sh]
    ds[pkg/dittobench/dataset + scorers]
  end
  pyrun --> pyload --> fix
  pyrun --> sch
  gobt -.parity tests.-> pyrun
  harness --> gobt
  cli --> ds
  pull --> fix
  ds -. consumes .-> fix
```

- The canonical Go scorer/types/antigaming move from `backend/pkg/dittobench/bittensor/` to `ditto-subnet/go/bittensor/`, refactored so they take primitive inputs (no backend imports).
- The reference Go harness lives in `ditto-subnet/harness/go-template/` and imports `ditto-subnet/go/bittensor`.
- The Python anti-gaming module lands at `ditto-subnet/ditto/bench/runner/antigaming.py`, held in lockstep by `ditto-subnet/ditto/tests/bench/test_antigaming.py`.
- Backend keeps its internal regression CLI but pulls fixtures from ditto-subnet and stops shipping any Bittensor-specific Go code.
- `ditto-backend-ops-log/dittobench-testdata/` is removed; backend `pull-dittobench-testdata.sh` points at ditto-subnet.

## Phase A — Move canonical Go to ditto-subnet

1. Create a Go module at [`ditto-subnet/go/go.mod`](ditto-subnet/go/go.mod) declaring `module github.com/heyditto/ditto-subnet/go` (Go 1.22+, no third-party deps required for these packages).
2. Port [`backend/pkg/dittobench/bittensor/types.go`](backend/pkg/dittobench/bittensor/types.go) verbatim to `ditto-subnet/go/bittensor/types.go`. No structural changes; this file already has no backend imports.
3. Port [`backend/pkg/dittobench/bittensor/scoring.go`](backend/pkg/dittobench/bittensor/scoring.go) to `ditto-subnet/go/bittensor/scoring.go`, refactoring its inputs to drop the backend dependency:

   ```go
   type CoreScoreInputs struct {
       CaseID, Category, Domain string
       NumExpectedTools         int
       Tool                     ToolCallScore
       LatencyMs, BudgetLatencyMs int64
   }
   type RetrievalScoreInputs struct {
       CaseID, Category           string
       NumExpectedPairIDs         int
       NumForbiddenPairIDs        int
       ExpectNoTools              bool
       Retrieval                  RetrievalScore
       JudgeScore                 float64
       JudgePresent, UsedTools    bool
       MCPParityScore             float64
       LatencyMs, BudgetLatencyMs int64
   }
   ```

   - Inline `ToolCallScore` and `RetrievalScore` (the metrics structs the scorer reads) into `ditto-subnet/go/bittensor/scoring.go` so the package is self-contained.
   - Replace the `dataset.RetrievalCategoryMCPParity` reference with a local `CategoryMCPParity = "mcp_parity"` constant matching `ditto/bench/loader/taxonomy.py`.

4. Port [`backend/pkg/dittobench/bittensor/antigaming.go`](backend/pkg/dittobench/bittensor/antigaming.go) to `ditto-subnet/go/bittensor/antigaming.go`. Change `DistractorBundleFor` to take primitive inputs:

   ```go
   func DistractorBundleFor(caseID string, expectedPairIDs, forbiddenPairIDs, candidates []string, secret string, n int) []string
   ```

5. Port `scoring_test.go` and `antigaming_test.go` to ditto-subnet and update them for the primitive-input signatures. Keep every existing test case (perfect-score, abstain-collapse, latency curve, partition determinism, paraphrase normalisation, distractor exclusion).
6. Delete [`backend/pkg/dittobench/bittensor/`](backend/pkg/dittobench/bittensor/) (all five files). Grep confirms no other backend package imports it, so `cmd/dittobench` keeps compiling untouched.

## Phase B — Ship a self-contained reference Go harness

Add `ditto-subnet/harness/go-template/` so miners can `git clone ditto-subnet && cd harness/go-template && docker build .` and have a working baseline. No external repo is referenced anywhere.

Files to create:

- `harness/go-template/go.mod` — module `github.com/heyditto/ditto-subnet/harness/go-template`, depends on `github.com/heyditto/ditto-subnet/go` (replace-directive pointing at `../../go` for in-tree builds; explicit `require` for releases).
- `harness/go-template/cmd/harness/main.go` — stdio framing loop matching the spec in [`ditto/bench/docs/harness_interface.md`](ditto-subnet/ditto/bench/docs/harness_interface.md): line-buffered `bufio.Scanner` (4MiB max), `json.Encoder` for stdout, context with `deadline_ms`, dispatch by `req.Mechanism`, echo `validator_seed` and `schema_version`.
- `harness/go-template/internal/core/handler.go` — example `CoreHarness` whose default implementation returns a refusal but documents how to fill in tool dispatch.
- `harness/go-template/internal/retrieval/handler.go` — same shape for `RetrievalHarness`, including how to load `/fixtures/manifest.json` lazily on first call.
- `harness/go-template/Dockerfile` — multi-stage: `golang:1.22-alpine` builder → `gcr.io/distroless/static:nonroot` runtime, `ENTRYPOINT ["/harness"]`, no shell, ready for `--read-only` + `--network=none`.
- `harness/go-template/README.md` — quickstart (build, run a single challenge over stdio, plug in an LLM client), with one inline example request/response.
- `harness/go-template/.dockerignore` — excludes go-build cache, fixtures, and tests.

## Phase C — Port anti-gaming to Python with parity tests

1. Add [`ditto-subnet/ditto/bench/runner/antigaming.py`](ditto-subnet/ditto/bench/runner/antigaming.py) with:
   - `HiddenSet` dataclass and `partition_fixture(case_ids, secret, *, private_frac, canary_frac) -> HiddenSet`.
   - `paraphrase_seed(secret, case_id) -> str`.
   - `memorisation_discount(public_mean, canary_mean, canary_samples, *, gap_threshold, gap_ceiling, max_discount) -> float`.
   - `distractor_bundle_for(case_id, expected_pair_ids, forbidden_pair_ids, candidates, secret, n) -> list[str]`.
   - `normalise_prompt_for_canary_check(s) -> str`.
   - `ensure_paraphrase_changed(original, paraphrased) -> None` (raises `CanaryIdenticalError`).
   - SHA-256 + hex-sorted ranking identical to the Go implementation so both sides produce identical splits, seeds, and distractor pools.
2. Re-export from [`ditto-subnet/ditto/bench/runner/__init__.py`](ditto-subnet/ditto/bench/runner/__init__.py).
3. Add [`ditto-subnet/ditto/tests/bench/test_antigaming.py`](ditto-subnet/ditto/tests/bench/test_antigaming.py) with parity cases lifted from `go/bittensor/antigaming_test.go` (deterministic partition for a 20-case input under a known secret, paraphrase-seed for fixed inputs, discount curve at `(public=0.95, canary=0.55)`, distractor exclusion of expected/forbidden IDs, paraphrase-identical raises).
4. Update [`ditto-subnet/ditto/bench/runner/run.py`](ditto-subnet/ditto/bench/runner/run.py) so `--visibility` actually consults `partition_fixture` instead of trusting the on-disk `visibility` field (the on-disk field is only set on `public` cases anyway).

## Phase D — Consolidate fixture source of truth

1. Delete [`ditto-backend-ops-log/dittobench-testdata/`](ditto-backend-ops-log/dittobench-testdata/) in its entirety, including the "Moved." README. No mirror, no deprecation notice.
2. Rewrite [`backend/scripts/pull-dittobench-testdata.sh`](backend/scripts/pull-dittobench-testdata.sh) to pull from ditto-subnet:

   ```bash
   REPO="git@github.com:heyditto/ditto-subnet.git"
   SPARSE_PATH="ditto/bench/fixtures"
   DEST="$ROOT/testdata/dittobench"
   # sparse-checkout ditto/bench/fixtures, then cp its children into $DEST
   ```

   - Sanity-check file becomes `$DEST/longmemeval/longmemeval_oracle.json` (unchanged).
   - Script header comment loses every mention of `ditto-backend-ops-log`.

3. Replace the four "ops-log" mentions in [`backend/cmd/dittobench/README.md`](backend/cmd/dittobench/README.md) and the longmemeval examples in [`backend/Justfile`](backend/Justfile) with the new `testdata/dittobench/longmemeval/seed_manifest.json` path.
4. Drop the COVERAGE_MATRIX duplicate at [`backend/cmd/dittobench/COVERAGE_MATRIX.md`](backend/cmd/dittobench/COVERAGE_MATRIX.md) — the canonical version lives at [`ditto-subnet/ditto/bench/docs/coverage_matrix.md`](ditto-subnet/ditto/bench/docs/coverage_matrix.md). Replace the link in `cmd/dittobench/README.md` with a pointer to ditto-subnet's docs.

## Phase E — Doc/path/wording sweep (eliminate every warning/TODO/stale reference)

1. `ditto-subnet/ditto/bench/docs/scoring.md` — remove "until the subnet repo absorbs the validator binary" caveat; point at `../../go/bittensor/scoring.go` instead of the closed-source backend path.
2. `ditto-subnet/ditto/bench/docs/anti_gaming.md` — delete the "intentionally not implemented in this commit" paragraph; add `partition_fixture`, `paraphrase_seed`, `memorisation_discount`, `distractor_bundle_for` import examples that resolve under the new `ditto.bench.runner.antigaming` module.
3. `ditto-subnet/ditto/bench/docs/harness_interface.md`, `protocol.md`, `README.md` — replace every `https://github.com/heyditto/ditto-subnet-harness-go-template` reference with the in-repo `harness/go-template/` path.
4. `ditto-subnet/ditto/bench/runner/scoring.py` and `ditto-subnet/ditto/bench/runner/__init__.py` docstrings — drop "until the subnet repo absorbs the validator binary" wording; point at `go/bittensor/scoring.go`.
5. `ditto-subnet/ditto/bench/schemas/challenge_request.schema.json` and `miner_response.schema.json` — change description text from `backend/pkg/dittobench/bittensor/types.go` to `../go/bittensor/types.go`.
6. `ditto-subnet/README.md` — replace the four-line stub with an actual layout overview: Python `ditto/bench`, Go `go/bittensor`, reference `harness/go-template`, miner quickstart, validator quickstart.
7. Update `ditto-subnet/Makefile` to add `go-test`, `go-lint` (`gofmt -d`, `go vet`), and `harness-build` targets; have the default `test` target run Python + Go tests.

## Phase F — Verification

- `cd ditto-subnet/go && go test ./...` passes (refactored Go scorer + antigaming tests).
- `cd ditto-subnet && uv run pytest` passes (loader + scoring + new antigaming parity tests + smoke runner).
- `cd ditto-subnet/harness/go-template && go build ./... && docker build -t ditto-harness:dev .` succeeds.
- `cd ditto-subnet && uv run python -m ditto.bench.runner --image ditto-harness:dev --sample 3 --visibility public --mechanism ditto_core --report /tmp/r.json` produces a JSON report (image returns refusals, scorer records zeroes — proves the protocol round-trip).
- `cd backend && go build ./...` and `go test ./pkg/dittobench/... ./cmd/dittobench/...` succeed after the bittensor package deletion.
- `bash backend/scripts/pull-dittobench-testdata.sh` against ditto-subnet HEAD produces a populated `backend/testdata/dittobench/` with `longmemeval_oracle.json` present.
- `grep -R "ditto-backend-ops-log" backend/ ditto-subnet/` returns nothing. `grep -R "ditto-subnet-harness-go-template" ditto-subnet/` returns nothing. `grep -RnE "TODO|FIXME|deprecat" ditto-subnet/` returns nothing in `bench/`, `go/`, or `harness/`.

## Out of scope (intentionally deferred)

- New fixture cases or category renames — handled separately once the plumbing lands.
- Live validator binary in ditto-subnet (the chain client is already there; production validator loop is its own work item).
- Migrating backend's internal scorers (`scorers/judge.go`, `scorers/cosine.go`, `scorers/longmemeval*.go`) — they remain backend-only because they are not part of the on-chain protocol.
