---
name: dittobench-bittensor-suite
overview: Augment DittoBench into a value-aligned benchmark suite with tool-level Core tests, memory Retrieval tests, and Bittensor-ready scoring that rewards contributions directly improving Ditto's end-user value rather than generic LongMemEval leaderboard performance.
todos:
  - id: core-matrix
    content: Define the DittoCore tool/domain coverage matrix and map existing toolcall cases to it.
    status: completed
  - id: arg-matchers
    content: Design richer tool-call argument expectation matchers for exact, contains, regex, URLs, memory IDs, and forbidden values.
    status: completed
  - id: core-fixtures
    content: Expand toolcall fixtures with positive, negative, and multi-tool cases for every public chat tool.
    status: completed
  - id: retrieval-taxonomy
    content: "Define DittoRetrieval categories beyond LongMemEval: contradiction, abstention, STM/LTM, MCP parity, subject-scoped seeded search, and multi-needle synthesis."
    status: completed
  - id: retrieval-fixtures
    content: Add Ditto-native retrieval fixtures and LongMemEval-derived evidence-ID cases while keeping public/private splits.
    status: completed
  - id: bt-protocol
    content: Specify Bittensor miner response and validator scoring protocol for tool traces, evidence IDs, final answers, and timing metadata.
    status: completed
  - id: anti-gaming
    content: Design hidden-set, randomized paraphrase, distractor, and canary controls for validator workloads.
    status: completed
isProject: false
---

# DittoBench Bittensor-Aligned Benchmark Suite

## Goal

Evolve DittoBench from a small internal regression harness into a holistic, miner/validator-ready benchmark where every scored improvement maps to a Ditto value proposition: choosing the right tool, retrieving the right memories, grounding answers in personal context, and avoiding unnecessary or unsafe tool use.

Bittensor implication from the docs: validators assign miner weights from an incentive mechanism, miners optimize for that scoring model, and multi-mechanism subnets can independently distribute emissions across tasks. Since current docs mention a max of 2 mechanisms, design two on-chain mechanisms and keep finer-grained categories as internal score breakdowns.

## Proposed suite taxonomy

### Mechanism 0: `DittoCore` — tool-calling recall/accuracy

Purpose: score whether a miner/agent chooses the right Ditto tool sequence with correct arguments and avoids tools when not needed.

Use existing code paths:

- CLI: [`backend/cmd/dittobench/core_cmd.go`](backend/cmd/dittobench/core_cmd.go)
- Tool schema source of truth: [`backend/pkg/api/v2/chatv2-tools.go`](backend/pkg/api/v2/chatv2-tools.go)
- Fixture root today: [`ditto-backend-ops-log/dittobench-testdata/toolcall/golden.jsonl`](ditto-backend-ops-log/dittobench-testdata/toolcall/golden.jsonl)

Core test coverage to add:

- One-tool positive cases for every public chat tool:
  - `search_memories`
  - `fetch_memories`
  - `search_subjects`
  - `search_memories_in_subjects`
  - `search_web`
  - `read_links`
  - `create_image`
  - `artifacts` if the benchmark should include artifact-enabled chat mode
- Tool abstention / no-tool cases:
  - greetings, simple math, definitions, ambiguous follow-ups, and privacy boundaries
- Multi-tool sequencing:
  - memory then web, link then memory, subject then scoped memory, search then fetch
- Argument-quality cases:
  - URL extraction for `read_links`
  - exact memory IDs for `fetch_memories`
  - specific query strings for memory/web search
  - subject IDs / subject text constraints for subject-scoped retrieval
- Core domains:
  - personal recall routing
  - current-events routing
  - link ingestion
  - image generation
  - grounded citation requests
  - safety/privacy refusal
  - ambiguous-query clarification
  - STM-vs-LTM dispatch

Implementation shape:

- Extend `ToolCallCase` expectations so arguments can be checked semantically, not only by key presence. Add matcher types like exact, contains, regex, url-list, memory-id-list, and forbidden value.
- Split fixtures by tool/domain for maintainability, e.g. `toolcall/search_memories.jsonl`, `toolcall/read_links.jsonl`, `toolcall/multi_tool.jsonl`, while keeping the loader compatible with all `*.jsonl`.
- Report per-tool precision/recall, per-domain score, tool overuse rate, wrong-tool rate, extra-hop penalty, latency, and cost.

### Mechanism 1: `DittoRetrieval` — memory retrieval and grounded answer quality

Purpose: score whether the memory stack retrieves the correct personal evidence, not just whether a generic long-memory model answers LongMemEval questions.

Use existing code paths:

- CLI: [`backend/cmd/dittobench/retrieval_cmd.go`](backend/cmd/dittobench/retrieval_cmd.go) and [`backend/cmd/dittobench/longmemeval_cmd.go`](backend/cmd/dittobench/longmemeval_cmd.go)
- Retrieval orchestrator: [`backend/pkg/dittobench/retrieval_orchestrator.go`](backend/pkg/dittobench/retrieval_orchestrator.go)
- LongMemEval orchestrator: [`backend/pkg/dittobench/longmemeval_orchestrator.go`](backend/pkg/dittobench/longmemeval_orchestrator.go)
- Composite retrieval implementation: [`backend/pkg/services/retrieval/composite.go`](backend/pkg/services/retrieval/composite.go)
- Fixture roots today: [`ditto-backend-ops-log/dittobench-testdata/retrieval/needles.jsonl`](ditto-backend-ops-log/dittobench-testdata/retrieval/needles.jsonl) and [`ditto-backend-ops-log/dittobench-testdata/longmemeval/`](ditto-backend-ops-log/dittobench-testdata/longmemeval/)

Retrieval test coverage to add:

- Keep LongMemEval as one component, not the benchmark identity.
- Add Ditto-native retrieval categories:
  - single-needle recent personal facts
  - semantic paraphrase queries
  - multi-needle synthesis
  - stale/out-of-window recall
  - abstention/no-match retrieval
  - contradictory memory updates where newer facts should win
  - STM-only queries where LTM should not be needed
  - LTM queries where STM distractors should not dominate
  - subject-scoped search using pre-seeded subject links only; do not benchmark subject creation/pipeline yet
  - MCP parity cases: same query through chat memory tools and MCP memory tools should return equivalent evidence
- Score evidence IDs separately from final answers:
  - Recall@K, MRR, NDCG@K, needle hit, abstention precision
  - answer exact/semantic correctness where a final response is generated
  - evidence-grounding/citation score for answer traces

Implementation shape:

- Reuse LongMemEval haystacks to generate hidden retrieval cases by mapping `has_answer` turns to positive pair IDs.
- Add Ditto-specific synthetic/fixture users for scenarios LongMemEval does not cover well: tool-use routing, MCP parity, personal preferences, contradictions, and STM/LTM dispatch.
- Keep fixture data in `ditto-backend-ops-log` with public dev cases and private validator cases.

## Do not benchmark yet

- Do not score subject creation, subject extraction pipeline quality, or memory ingestion pipeline quality yet.
- Subject tools may still be tested against pre-seeded subject fixtures because they are user-facing retrieval tools.
- Defer `DittoMemoryWrite` until ingestion, summarization, subject attachment, and memory update semantics are stable enough to be a fair miner target.

## Bittensor validator/miner design

### Miner task protocol

For each challenge, validators send:

- A versioned benchmark task ID and schema version.
- Prompt/query plus any allowed context window.
- Available tool schemas.
- Optional seeded memory corpus handle or encrypted fixture bundle reference.

Miners return:

- Tool-call trace: ordered tool names + arguments.
- Retrieved evidence IDs when applicable.
- Final answer when applicable.
- Timing/cost metadata.

### Scoring model

Use two on-chain mechanisms if feasible:

- Mechanism 0 `DittoCore`: tool-call correctness, arg correctness, no-tool precision, sequence efficiency.
- Mechanism 1 `DittoRetrieval`: evidence recall/ranking, answer grounding, abstention, latency/cost.

If only one mechanism is used, combine internally with a weighted score but still publish per-category scorecards.

Suggested starting weights:

- `DittoCore`: 40%
  - 50% tool selection F1
  - 25% argument quality
  - 15% sequence/overuse penalty
  - 10% latency/cost
- `DittoRetrieval`: 60%
  - 45% evidence retrieval metrics
  - 25% grounded answer correctness
  - 15% abstention/contradiction handling
  - 10% STM/LTM routing efficiency
  - 5% latency/cost

### Anti-gaming controls

Because Bittensor miners optimize exactly what validators score, avoid static benchmark leakage:

- Public dev set, private validator set, and rotating hidden canary set.
- Randomized prompt paraphrases, distractor memories, entity names, dates, and URLs.
- Per-validator challenge generation seeded by validator-held randomness.
- Score traces, not just final text, so miners cannot answer from memorized public labels.
- Penalize suspiciously perfect public-case performance with poor paraphrase generalization.
- Maintain benchmark versions and publish score drift over time.

## Files likely to change during implementation

- [`backend/pkg/dittobench/dataset/types.go`](backend/pkg/dittobench/dataset/types.go): add richer tool argument matchers and optional benchmark metadata.
- [`backend/pkg/dittobench/scorers/toolcall.go`](backend/pkg/dittobench/scorers/toolcall.go): score per-tool/per-argument accuracy and overuse penalties.
- [`backend/pkg/dittobench/scorers/retrieval.go`](backend/pkg/dittobench/scorers/retrieval.go): add contradiction, abstention, STM/LTM routing, and parity metrics.
- [`backend/pkg/dittobench/report/json.go`](backend/pkg/dittobench/report/json.go): expose Bittensor-friendly score breakdowns.
- [`backend/cmd/dittobench/core_cmd.go`](backend/cmd/dittobench/core_cmd.go): add suite/domain filters for validator workloads.
- [`backend/cmd/dittobench/retrieval_cmd.go`](backend/cmd/dittobench/retrieval_cmd.go): add fixture-group filters and private/public split support.
- [`ditto-backend-ops-log/dittobench-testdata/toolcall/`](ditto-backend-ops-log/dittobench-testdata/toolcall/): add per-tool and per-domain JSONL fixtures.
- [`ditto-backend-ops-log/dittobench-testdata/retrieval/`](ditto-backend-ops-log/dittobench-testdata/retrieval/): add Ditto-native retrieval fixtures beyond LongMemEval.

## Rollout phases

### Phase 1: Fixture expansion and taxonomy

- Rename/report `tool_use` as `DittoCore` in docs/UI while keeping backward-compatible suite constants.
- Add coverage matrix for each tool and core domain.
- Add at least 10-20 cases per tool/domain, including negative/no-tool cases.
- Add per-category reporting so weak tools are visible.

### Phase 2: Retrieval expansion

- Keep current seeded retrieval cases.
- Add LongMemEval-derived retrieval cases and Ditto-native augmentations.
- Add contradiction, abstention, STM/LTM, MCP parity, and subject-scoped fixture cases.
- Publish evidence-first metrics independently from answer-quality metrics.

### Phase 3: Bittensor packaging

- Define miner/validator JSON protocol.
- Add a deterministic validator runner mode that emits scalar mechanism scores plus score breakdowns.
- Add private fixture loading path for validators.
- Add randomized challenge generation and perturbation checks.
- Document how miner improvements map to Ditto product value.

## Success criteria

- Every public chat tool has positive, negative, and sequencing cases.
- `DittoCore` can explain failures by tool, argument, domain, and overuse type.
- `DittoRetrieval` is no longer synonymous with LongMemEval; LongMemEval becomes one component of a broader Ditto memory benchmark.
- Subject search is covered, but subject creation/pipeline remains out of scope.
- Validator scores reward capabilities Ditto can directly use: better tool routing, better memory retrieval, better grounded answers, lower unnecessary tool cost, and robust behavior under hidden paraphrases/distractors.
