---
name: ditto-generative-retrieval-adapter
overview: Feasibility + phased blueprint for a per-user LoRA generative-retrieval LLM that directly emits relevant memory/subject IDs, sits in front of (not instead of) the existing pgvector + CompositeRetrieve stack, and turns Ditto's "hippocampus" pitch into a real technical moat.
todos:
  - id: phase0_mlp_v2_arch
    content: "Phase 0: Redesign the retrieval-weights MLP architecture: expand outputs from 3 to N fusion components (similarity, recency-linear, recency-exp, subject-link-freq, subject-semantic-match, session-continuity), expand inputs with question-type one-hot + time-of-day + per-user warmth, keep pure-Go embedded inference and the single-SQL ranking property"
    status: pending
  - id: phase0_sql_composite
    content: "Phase 0: Extend compositeSQL in pkg/services/retrieval/composite.go to compute the new per-candidate signals (subject-semantic-match via cosine(query, subject_embedding), session continuity, exp-decay recency) so the new weights have something to weight; ranking remains a single SQL expression"
    status: pending
  - id: phase0_ltr_train
    content: "Phase 0: Train the new MLP with a learning-to-rank loss (ApproxNDCG or LambdaRank) using DittoBench LongMemEval seed as the labeled corpus; supersedes whatever the current model.bin was trained on"
    status: pending
  - id: phase0_events
    content: "Phase 0: Create retrieval_events table and instrument both V2 and V3 paths to log (user_id, query, returned ids, hydrated ids, candidate features, downstream signal) so future MLP retrains have production training data"
    status: pending
  - id: phase0_eval
    content: "Phase 0: Wire DittoBench LongMemEval (existing pkg/dittobench + ditto-backend-ops-log seed of 5,454 pre-embedded pairs and 500 oracle questions) as the canonical retrieval-quality gate; add Recall@K / MRR / NDCG scorers alongside the existing session_recall + judge"
    status: pending
  - id: phase0_mcp_parity
    content: "Phase 0: Replace getLongV2 in pkg/services/memorystore/get-memories-v2.go with the new composite path so MCP search_memories (used by Claude Code / Cursor / Codex / Copilot) gets the same upgraded MLP instead of pure cosine + chain"
    status: pending
  - id: phase1_data
    content: "Phase 1: Build training-data extractor (Python or Go script in repo) that derives (query, positive_pair_ids, negative_pair_ids) triples from longmemeval_oracle.json + seed_manifest.json using has_answer flags; mine hard negatives from pgvector neighbors of the seed embeddings"
    status: pending
  - id: phase1_train
    content: "Phase 1: Train one global LoRA on Qwen2.5-1.5B or Llama-3.2-1B over the dittobench_lme_fixture corpus (5,454 pairs, ~400 train / 100 eval question split); build constrained text-docid trie decoder over the fixture's pair IDs"
    status: pending
  - id: phase1_serve
    content: "Phase 1: Stand up vLLM multi-LoRA serving and integrate as retrieval.GenerativeRetrieve alongside CompositeRetrieve; run full DittoBench LongMemEval suite end-to-end and compare against the published 71.2% composite / 87.6% session recall baseline"
    status: pending
  - id: phase1_gate
    content: "Phase 1 decision gate: must beat published LongMemEval baseline by >=5pp composite OR >=5pp session recall on the held-out 100-question split; otherwise ship Phase 0 only and stop"
    status: pending
  - id: phase2_pipeline
    content: "Phase 2: Build per-user LoRA training pipeline (queue, GPU fleet, adapter storage, retrieval_adapters table, retrain triggers)"
    status: pending
  - id: phase2_router
    content: "Phase 2: Add confidence-gated Router in GetMemoriesV3 that picks generative vs composite based on user warm-state and decoded log-prob"
    status: pending
  - id: phase2_mcp
    content: "Phase 2: Route MCP search_memories through the new Router (no public MCP contract change) so Claude Code / Cursor / Codex / Copilot all benefit"
    status: pending
  - id: phase3_continual
    content: "Phase 3: Implement CLEVER-style Incremental Product Quantization for new memories between full retrains"
    status: pending
  - id: phase3_temporal
    content: "Phase 3: Add valid_from / valid_to to subject_memory_pair_links and train the retriever to prefer currently-true facts (matches/beats Zep Graphiti)"
    status: pending
  - id: phase3_fusion
    content: "Phase 3: Add the generative-retriever log-prob as one more fusion component to the MLP (now N+1 outputs), retrain on retrieval_events; fusion stays in SQL, native ranking property preserved"
    status: pending
isProject: false
---

# Per-User Generative Retrieval Adapter for Ditto Memory

## 1. Thesis (why this is defensible)

Today's market (Mem0, Zep, LangMem, Letta) all converge on the **same shape**: vector store + optional graph + (sometimes) cross-encoder rerank. On LoCoMo, the best of them (Mem0+graph) hits **68.44 J vs 72.90 full-context** — there is real headroom, and none of them ships a per-user trained retriever. A **per-user LoRA generative retriever** is:

- **Novel**: Hi-Gen and CLEVER prove generative retrieval works on dynamic, personalized corpora; nobody has shipped this as the _memory layer_ for AI agents.
- **Defensible**: the adapter _is_ the user's hippocampus — it cannot be cloned by a competitor without the user's data, and it improves the longer the user uses Ditto. Pure RAG competitors cannot match this without rebuilding the training pipeline.
- **Cost-positive at scale**: a 1–3B base with a tiny per-user LoRA, served via vLLM multi-LoRA, costs less per query than today's Vertex `text-embedding-005` + 50-candidate pgvector + hydration round-trip once amortized over a user's daily query volume.
- **Latency-positive**: generating ~5–20 short IDs from a 1–3B model with structured (trie-constrained) decoding is **sub-200ms p50** on a single A10/L4; the current chat path already spends >300ms in embed + pgvector + hydrate.

**Non-negotiable design pillar — native, single-query ranking.** Ditto already wins on a property no competitor advertises: the [tiny embedded retrieval-weights MLP](backend/pkg/services/retrieval/mlp.go) (~250KB `model.bin`, pure-Go inference, microseconds) outputs _weights_ into a **single SQL expression** in [compositeSQL](backend/pkg/services/retrieval/composite.go) that ranks results **inside the same query that fetched candidates**. No second model, no post-processing reranker, no extra round-trip. Every phase below preserves this property: we _extend_ what the MLP predicts and what the SQL fuses; we never bolt on a separate reranking stage. The generative retriever in Phase 1+ is a _candidate generator_ whose output is folded back into the same SQL fusion as one more weighted component.

## 2. Target architecture

```mermaid
flowchart LR
    Query[User or MCP query] --> MLP[Tiny embedded MLP go:embed model.bin]
    Query --> Embed[Vertex text-embedding-005]
    Embed --> MLP
    Query --> GR[Per-user LoRA Generative Retriever Phase 1+]
    GR -->|constrained decode| Cands[Candidate pair IDs plus gen_logprob]
    MLP -->|N+1 weights per query| SQL[Single SQL: compositeSQL]
    Embed --> SQL
    Cands -.optional candidate pool plus w_gen.-> SQL
    SQL --> Out[Top-K memories ranked natively inside Postgres]
    Out --> MCP[MCP search_memories / chat seed]
    subgraph Training [Training pipelines]
      DittoBench[DittoBench LongMemEval: 5,454 pairs and 500 oracle questions] --> Triples[Triple extractor: query, positives, hard negatives, question_type]
      Logs[retrieval_events table] --> Triples
      Triples --> TrainMLP[LTR train: ApproxNDCG / LambdaRank exports model.bin]
      Triples --> TrainLoRA[LoRA train: vLLM-served per-user adapters Phase 1+]
      TrainMLP --> SQL
      TrainLoRA --> GR
    end
```

The diagram makes the philosophy explicit: every learned signal — the MLP's weights, the LoRA's log-probs — flows into the same single SQL expression that produces the final ranking. There is no second-stage reranker anywhere in the pipeline.

Key design decisions:

- **Docid scheme**: text-based, hierarchical — `<subject_short>/<pair_short_hash>`. Text docids generalize to unseen pairs (CLEVER, "Replication of GR over Dynamic Corpora"). Reuses subjects already in `subjects.subject_text`.
- **Constrained decoding**: build a per-user trie of valid docids at adapter-load time; decode only emits valid IDs → zero hallucinated IDs.
- **pgvector stays canonical**: source of truth for storage _and_ a always-on fallback. The generative retriever is a **booster**, not a replacement. This is the same "hybrid wins" lesson from RAG-vs-PEFT studies (15.98% combined vs 14.92% RAG-only vs 1.07% PEFT-only).
- **Continual learning**: CLEVER-style Incremental Product Quantization for new memories between retrains; LoRA adapter retrained on a cadence (nightly for power users, weekly for casual).

## 3. Phased build

### Phase 0 — Optimize the retrieval-weights MLP itself (2–3 weeks, low risk, biggest immediate win)

**Goal**: keep the native-ranking architecture and _make the existing tiny MLP a much better ranker_ by expanding its inputs, expanding its outputs, and retraining it with real labels from DittoBench. No cross-encoder. No second model. No extra round-trip. The SQL `composite_score` expression in [compositeSQL](backend/pkg/services/retrieval/composite.go) grows from 3 weighted terms to N, and the embedded `model.bin` learns to predict N weights per query — that's it.

#### 0.1 — Expand what the MLP predicts (output side)

Today the MLP emits 3 softmaxed weights `(w1: similarity, w2: recency, w3: frequency)`. Replace with a richer fusion that the SQL evaluates in one expression:

- `w_cos`: cosine similarity (unchanged)
- `w_rec_lin`: linear in-pool recency (unchanged)
- `w_rec_exp`: exponential decay recency `exp(-Δdays / τ)`, where τ is also learned or query-conditioned
- `w_subj_freq`: subject-link frequency (today's `w3`, now isolated from semantic match)
- `w_subj_sem`: semantic match between query embedding and the _parent subject_ embeddings of each candidate (new signal — already have `subjects.embedding` from sync, just needs to be joined)
- `w_sess`: session-continuity bonus (same-session pairs get a learned lift)
- `w_neighbor_density`: how clustered the candidate is with other strong candidates — proxy for "this topic is the real focus of the query"

Drop the softmax → use a **softmax over the N weights times a scalar temperature/scale** the MLP also predicts. That lets the model say "this query has no strong signal anywhere, return broadly" vs "this query has one dominant signal, concentrate".

This is a literal architectural change in [mlp.go](backend/pkg/services/retrieval/mlp.go): final layer goes from `[3, 32]` to `[N+1, 32]` (N weights + 1 scale), and `softmax` is replaced with a `softmax + scale` head. Inference cost goes from microseconds to microseconds — irrelevant.

#### 0.2 — Expand what the MLP sees (input side)

Today: query embedding (768) + 6 hand-crafted keyword features. Add:

- **Question-type one-hot (5 dims)** from a tiny query-type classifier (could be reusing the same MLP's early layers, or a 5-class softmax head sharing the embedding trunk). Use LongMemEval's 5 categories (information_extraction, multi_session, knowledge_update, temporal_reasoning, abstention) as the training labels — we have them for free in `longmemeval_oracle.json:question_type`.
- **Time-of-query features (3 dims)**: hour-of-day sin/cos, day-of-week sin/cos, time since user's last query.
- **User warmth (2 dims)**: log(num_pairs), log(days_since_signup). Lets the model adapt weighting strategy for cold-start users without a separate router.
- **Query-corpus drift (1 dim)**: cosine between the query embedding and the user's corpus centroid (mean of `memory_pairs.conversation_embedding`). Low drift → in-distribution query, high drift → use broader/softer ranking. Centroid is a single cached vector per user.

Aux feature dim grows from 6 → ~17. The fusion FC layer in [mlp.go](backend/pkg/services/retrieval/mlp.go) grows from `[32, 70]` (64+6) to `[32, 81]` (64+17). Still <50KB on disk.

#### 0.3 — Extend the SQL to compute the new per-candidate signals

The new MLP outputs are useless without the SQL providing the signals to weight. Extend `compositeSQL` in [composite.go](backend/pkg/services/retrieval/composite.go) with additional CTEs:

- `subject_match` CTE: `JOIN subject_memory_pair_links → subjects` and compute `MAX(1 - (subjects.embedding <=> $1::vector))` per candidate. Cheap because subject count per pair is tiny.
- `recency_exp` column: `EXP(-EXTRACT(EPOCH FROM (NOW() - timestamp)) / $τ)`.
- `session_continuity` column: `(c.session_id = $current_session)::int`.
- `neighbor_density` column: `COUNT(*) FILTER (WHERE another_cand.cosine_sim > 0.7) OVER (PARTITION BY arbitrary_cluster)` — needs care to keep query fast; simplest version is `COUNT(*) within candidate pool that share at least one subject with this candidate`.

Final `SELECT` becomes a sum of N `weight_i * feature_i` terms. Still **one query**, still **ORDER BY** the composite. Ranking is native and final inside the SQL.

#### 0.4 — Retrain the MLP with a real learning-to-rank loss on DittoBench

The current `model.bin` was likely trained on hand-tuned heuristics or weak labels. We have something better now: DittoBench's 500 LongMemEval questions × 5,454 pairs with `has_answer`-derived ground-truth positives gives us **graded relevance labels**.

- Loss: **ApproxNDCG** or **LambdaRank** (both differentiate through a ranking metric; well-studied, easy to implement). Trains the MLP end-to-end such that the _final SQL composite_score_ maximizes NDCG@10 over the question/pair grid.
- Train/eval split: 400 questions train, 100 held-out (stratified by `question_type`).
- Trainer location: a new `training/` Python module in the backend repo (PyTorch, then export to the existing `model.bin` little-endian tensor format that [mlp.go's load()](backend/pkg/services/retrieval/mlp.go) already understands — that loader is `[tensor_name → []float32]` and is the source of truth).

The whole pipeline — extract triples, train, export, embed via `go:embed`, redeploy — is a single weekly cron eventually. For Phase 0 it is one-shot.

#### 0.5 — Bring MCP up to parity with chat

[pkg/services/memorystore/get-memories-v2.go](backend/pkg/services/memorystore/get-memories-v2.go) (`getLongV2`, `GetMemoriesBatch`) is the path MCP `search_memories` uses for Claude Code, Cursor, Codex, Copilot. It does **pure cosine + chain**, ignoring the MLP entirely. This is the highest-leverage bug in the product: every external agent gets worse retrieval than the chat UI. Phase 0 routes MCP through the same new composite path.

#### 0.6 — Instrument retrieval_events

Persist `(user_id, query, query_embedding, aux_features, predicted_weights, candidate_pair_ids, candidate_features, returned_pair_ids, hydrated_pair_ids, downstream_signal)` to a `retrieval_events` table. This is the seed corpus for **continuous MLP retraining** (and, later, generative-retriever training).

#### 0.7 — Decision gate for Phase 0

Run DittoBench LongMemEval end-to-end with the new MLP + new SQL + MCP parity. Targets vs the published baseline (77.8 composite / 71.2% QA / 87.6% session recall):

- **Composite ≥ 82** (+4.2pp), AND
- **Session recall ≥ 92%** (+4.4pp), AND
- **Seed-only QA ≥ 93%** (+3pp), AND
- **Multi-session ≥ 65%** and **Temporal ≥ 70%** (the two categories the report flagged as weakest at 56.4% and 57.1%)

If we clear these, Phase 0 alone is a major product release. If we miss multi-session/temporal specifically, the new `w_subj_sem` and `w_rec_exp` weights need rethinking before we commit to Phase 1.

#### What Phase 0 deliberately does _not_ do

- **No cross-encoder reranker.** That's a post-processing stage that breaks the single-query property. The new MLP outputs replace what a cross-encoder would do, but inside the same SQL.
- **No second model service.** `model.bin` stays embedded in the Go binary via `go:embed`.
- **No latency regression.** The new SQL has one more JOIN (subject_match) and a few more columns. The MLP forward pass goes from ~5µs to ~10µs. Total retrieval p50 stays ≤ current ~400ms.

Outcome: a much smarter ranker with the same architectural footprint, retrievals on the MCP path equal to chat, a labeled DittoBench gate every future change must clear, and the `retrieval_events` table that becomes Phase 2's training corpus.

### Phase 1 — Single global generative-retrieval prototype on DittoBench (3–4 weeks, validates feasibility)

Goal: prove generative retrieval can match or beat current composite on the **DittoBench LongMemEval seed** before we commit to per-user infra.

**Why DittoBench is the right Phase 1 corpus**

The seed at [/home/tetra/projects/ditto-backend-ops-log/longmemeval/](../../../ditto-backend-ops-log/longmemeval/) is essentially purpose-built for this experiment:

- **5,454 pre-embedded memory pairs** in `seed_pairs.json` (768-d Vertex `text-embedding-005` already computed) — same shape as `memory_pairs.conversation_embedding` in production. No re-embedding cost.
- **500 real human-written questions** in [longmemeval_oracle.json](../../../ditto-backend-ops-log/dittobench-testdata/longmemeval/longmemeval_oracle.json) covering all five memory abilities (extraction, multi-session reasoning, knowledge updates, temporal, abstention).
- **Ground-truth labels for free**: `seed_manifest.json` maps `question_id → session_to_pairs[session_idx] → [pair_id]`, and `haystack_sessions[*].has_answer` in the oracle marks which messages contain the answer. Intersecting these gives us **(query, positive_pair_ids)** with zero LLM-synthesis cost or judge cost.
- **84MB of subjects + KG links** already extracted (`seed_subjects.json`, `seed_pair_subjects.json`, `seed_subject_links.json`) — perfect for the hierarchical text-docid scheme `<subject_short>/<pair_short_hash>`.
- **Existing runner + scorer** at [pkg/dittobench/runners/longmemeval.go](backend/pkg/dittobench/runners/longmemeval.go) and [pkg/dittobench/scorers/longmemeval.go](backend/pkg/dittobench/scorers/longmemeval.go) already seed and run the harness against the live retrieval stack. We only need to add a "swap retriever" hook.
- **Published baseline to beat**: Gemini 3.1 Pro on current composite scores **77.8 composite / 71.2% QA / 87.6% session recall** ([2026-05-07 report](backend/docs/reports/2026-05-07-longmemeval-benchmark-results.md)). That is the bar.

Caveat to call out honestly: the seed is a **single fixture user** (`dittobench_lme_fixture`), so this validates _generative retrieval as a method_ but does **not** validate per-user adapter generalization — that is a Phase 2 question and needs production user data.

**Concrete Phase 1 steps**

- Choose base: **Qwen2.5-1.5B-Instruct** or **Llama-3.2-1B-Instruct** (small, instruction-tuned, permissive license).
- Triple extractor (Python or Go script under `pkg/dittobench/training/` or a new top-level `training/` dir — agentic-pipelines is dead):
  - Walk `longmemeval_oracle.json`; for each question, the `pair_id` of every haystack message with `has_answer=true` (joined via `seed_manifest.json`) is a **positive**.
  - **Hard negatives**: the top-20 pgvector neighbors of each positive that are _not_ labeled positive for the same question. Cheap because embeddings are already in the seed file.
  - **Question augmentation (optional)**: paraphrase each question 5x with Gemini Flash to expand from 500 → 2,500 training queries and reduce overfitting. Small cost (~$2).
  - Split: 400 questions train / 100 questions held-out eval (stratified by `question_type`).
- Docid trie built from the 5,454 pair IDs (e.g. `<subject_short>/<pair_short_hash>`); constrained-decode at inference so the model can never emit a non-existent ID.
- Train rank-16 LoRA on a single L4 (~30–90 min for this corpus size).
- Serve with **vLLM multi-LoRA** behind a new internal gRPC; integrate as `retrieval.GenerativeRetrieve` alongside `retrieval.CompositeRetrieve`.
- Wire a `--retriever=generative|composite|hybrid` flag into the LongMemEval runner so we can A/B head-to-head on the same fixture.

**Decision gate (concrete, hard numbers)**

Run the full DittoBench LongMemEval suite with the new generative retriever and require **at least one** of:

- **Composite score ≥ 82** (vs published 77.8 → +4.2pp absolute, ~+10% relative on Recall-driven half), OR
- **Session recall ≥ 92%** (vs 87.6 → +4.4pp, demonstrating the retriever surfaces more correct sessions in the seed), OR
- **Seed-only QA accuracy ≥ 95%** (vs 90% from seed-alone today — generative retriever fills more questions from the system-prompt seed, shifting load off the slow tool-assisted path)

If none of these clear, ship Phase 0 only and stop. The reranker-only path still gets us most of the precision lift at a fraction of the infra cost.

### Phase 2 — Per-user LoRA pipeline at scale (4–6 weeks)

Goal: productionize per-user training and serving.

- Training service:
  - Queue job per user, triggered by (a) hitting N new memories since last train, (b) low-confidence generative retrievals in production, (c) explicit user-requested "rebuild my memory model".
  - Run on a small GPU fleet (A10/L4 spot). One adapter per user, ~50MB on disk.
  - Store adapters in object storage keyed by `(user_id, version)`; track in a new `retrieval_adapters` table.
- Serving:
  - vLLM (or SGLang) with multi-LoRA + LRU LoRA cache in GPU memory; cold-load from object store on miss (~200ms one-time).
  - **Confidence-gated fallback**: if the top decoded ID's log-prob is below a threshold or the user has <100 memories, route to `CompositeRetrieve`. This kills the cold-start failure mode that breaks pure GR.
- Privacy story (worth marketing): per-user LoRA = the user's memory model is literally a file that only their account can load. No cross-user leakage by construction.

### Phase 3 — Continual learning, temporal grounding, and fusion (ongoing)

Goal: stay ahead of competitors who will copy the surface architecture.

- **Continual indexing without full retrain**: implement CLEVER-style Incremental Product Quantization so new memories get a valid docid + can be retrieved by the existing adapter before its next retrain. Concretely: cluster `conversation_embedding` per user, assign new pairs to a cluster, encode docid as `<cluster>/<short_hash>`, and ensure the adapter learned to emit `<cluster>` for the relevant subject region.
- **Temporal grounding (Zep's wedge, but better)**: extend `subject_memory_pair_links` with `valid_from` / `valid_to` columns so the retriever can be trained to emit IDs whose facts are currently true. This is Zep/Graphiti's main marketing point and Ditto can match it natively.
- **Add generative-retriever log-prob as one more MLP fusion component**. Phase 0 grew the MLP from 3 outputs to N; Phase 3 adds one more: `w_gen` weighting the per-candidate `gen_logprob` (the log-probability the LoRA assigns to that pair's docid). The SQL composite*score becomes `... + w_gen * gen_logprob`. Fusion stays in SQL, ranking stays native, and the LoRA's contribution is \_governed by the same MLP\* that decides how much to trust cosine vs recency for the current query. This is the architectural pay-off: the generative retriever does not compete with the existing stack, it becomes one more signal the tiny native-ranking MLP weighs.

## 4. Surfaces to change

Likely-touched code (cite specific files; do not edit yet):

- [pkg/services/retrieval/mlp.go](backend/pkg/services/retrieval/mlp.go) — expand output head from 3 to N+1 (N weights + scale), expand aux feature dim from 6 to ~17, swap softmax for softmax-with-scale. Loader/tensor format unchanged; new `model.bin` re-embedded via `go:embed`.
- [pkg/services/retrieval/features.go](backend/pkg/services/retrieval/features.go) — add the new aux features (question-type one-hot, time-of-query, user warmth, query-corpus drift).
- [pkg/services/retrieval/composite.go](backend/pkg/services/retrieval/composite.go) — extend `compositeSQL` with `subject_match`, `recency_exp`, `session_continuity`, `neighbor_density` CTEs/columns; final `composite_score` sums N weighted terms. Add `w_gen` term in Phase 3.
- [pkg/services/memorystore/get-memories-v2.go](backend/pkg/services/memorystore/get-memories-v2.go) — replace `getLongV2`'s pure-cosine path with the new composite call; this is the path Claude Code / Cursor / Codex / Copilot hit via MCP, and the most overdue fix in the codebase.
- [pkg/services/memorystore/get-memories-v3.go](backend/pkg/services/memorystore/get-memories-v3.go) — in Phase 2, fold generative candidates into the same composite path (not a separate router); the MLP decides how much weight `w_gen` gets per query.
- New: `pkg/services/retrieval/generative/` with client to vLLM, docid trie builder, constrained-decode helper.
- New: `pkg/database/postgres/retrieval_events.sql` and `retrieval_adapters.sql`.
- [pkg/mcp/server.go](backend/pkg/mcp/server.go) / [pkg/mcp/tools.go](backend/pkg/mcp/tools.go) — `search_memories` flows through new router; no public MCP contract change.
- [pkg/dittobench/runners/longmemeval.go](backend/pkg/dittobench/runners/longmemeval.go) and [pkg/dittobench/scorers/longmemeval.go](backend/pkg/dittobench/scorers/longmemeval.go) — add `--retriever=generative|composite|hybrid` flag, emit pure-retrieval Recall@K / MRR / NDCG metrics.
- New: `training/` (Python) at the backend repo root, or a new sibling repo `ditto-retrieval-training` — triple extractor over the DittoBench seed, LoRA train scripts, eval orchestration, nightly retrain jobs. **`agentic-pipelines/` is deprecated and should not be touched.**

## 5. Risks, open questions, and what would kill this

- **Adapter explosion**: 100k users × 50MB = 5TB of adapters. Manageable on object storage, but GPU cache thrash if active concurrency is high. Mitigation: LRU + a global "base policy" LoRA for the long tail of low-activity users.
- **Cold start**: a brand-new user has no useful adapter for weeks. The pgvector fallback handles this, but we should not market "personalized retrieval LLM" to users with <100 pairs.
- **Hallucinated IDs**: solved structurally by trie-constrained decoding. Must enforce this in serving, not as an after-check.
- **Evaluation honesty**: pure offline metrics on synthetic queries are misleading. The `retrieval_events` table + a recurring "would this memory have helped?" downstream judge (run async via a bigger model) is the real eval.
- **Privacy / contract**: per-user LoRA is great for privacy framing but legal should confirm we're not training a "derivative work of the user's content" in a way that conflicts with current ToS. Probably an easy ToS update.
- **Single-SQL ceiling**: keeping ranking native means everything we want the ranker to know must be either (a) a fixed-shape MLP output the SQL knows how to weight, or (b) a per-candidate signal expressible as a SQL column. If a future signal needs token-level cross-attention between query and candidate text, that cannot live in the SQL — at that point a second stage becomes unavoidable. We accept this constraint deliberately for now because it preserves the latency and operational simplicity that are real product moats.
- **Single-fixture overfit risk**: Phase 1 trains and evaluates on the same `dittobench_lme_fixture` user. The 400/100 question split prevents memorization of _specific_ questions, but the model still sees the full pair corpus during training. Mitigation: track the gap between train-question Recall@10 and held-out-question Recall@10; if the gap is >15pp, the model is memorizing surface patterns, not learning retrieval — apply stronger paraphrase augmentation and consider adding a second fixture user before Phase 2.
- **Hard kill criterion**: if Phase 1 fails the LongMemEval gate above (composite ≥82 OR session recall ≥92% OR seed-only QA ≥95%), the rest of the plan is not worth the infra spend; ship Phase 0 (reranker + MCP V3 parity + temporal subjects) and stop.

## 6. What we get if it works

- **Phase 0 alone** ships LongMemEval composite ≥ 82 (vs published 77.8), session recall ≥ 92%, MCP retrieval at chat parity, and a labeled gate every future change must clear. All while keeping the existing **single-SQL, native-ranking, sub-µs MLP inference** architecture — the same `go:embed model.bin` that ships today, just smarter.
- **Phase 1–3** add a per-user generative retriever whose contribution is _folded back into the same SQL_ via one more weighted term. Sub-200ms p50 retrieval; +10–20% Recall@10 on warm users; no second reranking stage anywhere.
- A marketing story no competitor has: _"Ditto's hippocampus is a single SQL query and a 250KB neural network trained on your memories. It runs in microseconds and you can't tell where the model ends and the database begins."_
- A moat that compounds: the more a user uses Ditto, the better their MLP and their LoRA, the harder it is to switch. And the architectural simplicity (one MLP, one SQL, one optional LoRA call) is itself a moat — Mem0/Zep/LangMem all carry the weight of multi-stage pipelines.
