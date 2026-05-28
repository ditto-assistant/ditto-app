# Ditto R&D Strategic Report — May 2026

> Decision-ready audit of what Ditto actually ships vs. what wins. Every recommendation cites code, a competitor, or a user motion. The single ranked roadmap is at the bottom — read the executive summary, the differentiation matrix, then the roadmap.

---

## Executive Summary (read this first)

**The defensible altitude.** Ditto is uniquely positioned to be **the Memory Operating System** — the neutral, user-owned graph that sits _between_ models (Claude, ChatGPT, Cursor, Gemini, Quasar) and _between_ storage backends (Postgres today; Hippius/sovereign tomorrow), exposing memory as a first-class, portable, governed asset. Nobody else in the market today owns that altitude:

- **Quasar (SN24)** is a model-layer competitor — long-context inference, kernel tournament. It is not a workspace, has no user product, and explicitly cannot host the user's graph.
- **Hippius (SN75)** is a storage primitive — S3-compatible decentralized blocks. It does not understand memory semantics.
- **mem0 / Letta / MemGPT / Engram / Nori** ship memory libraries or APIs but no UI, no governance, no graph visualization, and no end-user surface.
- **Pieces / Rewind / Personal.ai** capture device-level context but lack agent interoperability (no MCP) and don't expose memory as a routable, portable graph.
- **ChatGPT / Claude / Gemini native memory** is per-app, vendor-locked, opaque, and explicitly _not_ portable. The harder these get, the _more_ users will demand a neutral layer — which is Ditto's whole point.

**The strategic move.** Stop framing Quasar and Hippius as competitors. They are _substrate Ditto consumes_. Frame the native-memory products in ChatGPT/Claude/Gemini as _the threat that creates Ditto's market_: users will tolerate per-app memory at first, then resent it. Ditto wins by being the place memory **lives**, the place it is **portable from**, and the place it is **governed**.

**What ships today (the honest truth).**

- A real workspace app (SolidJS, Capacitor, mobile-shipped) with chat, threads, file upload, voice live mode.
- A _production-quality_ MCP server (Go, `mark3labs/mcp-go`) exposing 8 tools with both API-key and OAuth JWT auth — this is the strongest integration surface Ditto owns.
- A real memory pipeline: Postgres + pgvector, Vertex `text-embedding-005` (768-d), subjects-as-overlay graph, an _actually trained_ MLP reranker (`pkg/services/retrieval/mlp.go`, `model.bin`) trained on `retrieval_events` + LongMemEval.
- A working Gemini-Live voice path with session-summary memory persistence.
- A real DittoBench scaffold (Bittensor SN118) — protocol spec, Docker harness, Go validator, anti-gaming primitives.

**What is overclaimed or missing.**

- "Smart home for _your agents_" implies multi-agent orchestration. The data model has **no `organizations` table and no first-class `projects` table** — only threads, subjects, friend-sharing, and agent artifacts.
- "DeepSearch" is in the codebase but the client is a **no-op** (`deepsearch/client.go` returns input unchanged).
- "Zero LLM cost for MCP users" appears on the landing page but **is not enforced anywhere in the Go codebase searched**.
- SN118 validator code has two material rubric/code mismatches: `arg_quality_f1` is structurally 0 because `naiveToolScore` never sets it; docs claim "winner-takes-all per mechanism" but `aggregate.go` writes _proportional_ weights. Both are silent reputation risks if a Bittensor researcher reads the code.
- Drive and Google "Home" enabled flags exist in the Postgres schema but **are not wired into `LoadEnabledTools`** in `pkg/google/tools.go:43-46`.
- Pricing is told three different ways: PAYG on the marketing page, Flex/Plus/Pro ($5/$10/$20) in docs and JSON-LD, Spark/Strong/Hero ($5/$15/$30) in Stripe (`reports/userstats/latest/userstats.md`).
- Active users: ~820, DAU 29, WAU 66, MAU 130, MRR ~$320, ARR ~$2580 (Stripe), ~39,376 prompts, ~74,717 embeddings, ~215 realtime sessions. **DAU/MAU 22.3%** is the only durably good number; revenue is sub-scale and monthly margin is negative (`reports/userstats/latest/userstats.md`).

**The top-of-list moves for Q3/Q4 2026.**

1. **Pick an altitude and own it.** Reposition externally as "the Memory OS for AI" — a neutral, portable, governed memory graph. Drop the "smart home for your agents" framing where it implies orchestration we don't ship.
2. **Ship Memory-as-a-Service (MaaS) as a versioned developer API**, distinct from MCP, with SDKs (TS + Python). MCP is for agent interop; MaaS is for developers building products on Ditto memory. Direct competition with mem0/Letta — but with the KG overlay and trained MLP reranker as the _measurable_ differentiator.
3. **Ship Memory Passport.** Exportable, signed, portable memory bundle (`memory.passport.zip` + JSON-LD manifest). Imports from ChatGPT/Claude/Gemini memory dumps. This is the line that an investor and a privacy-conscious prosumer can both repeat: "Your memory is yours, and it follows you."
4. **Wire Quasar (SN24) as a routable long-context backend** in the model-router. When effective context exceeds, say, 200K tokens, route the inference to Quasar with a visible cost/latency surface. Turns a competitor into a feature.
5. **Add a Hippius (SN75) storage tier** for memory pairs + artifacts, gated by an "On-chain / sovereign" toggle in settings. Same play.
6. **Fix the SN118 incentive design** so the validator math matches the published rubric, wire paraphrase canaries into requests, switch to winner-takes-all or update the docs, and ship a _public DittoBench leaderboard_. This is the credibility unlock for the alpha token narrative.
7. **Ship Team Memory with RBAC + audit log**, anchored by a real `organizations` table. The current friend-sharing model (`memory_sharing`) is the right primitive but no SMB can buy it without seats + roles.
8. **Public memory benchmark.** Publish LongMemEval-extended results monthly; commit to topping it; embed a "Reproducible run" badge on the landing page.
9. **Build the browser extension** (Chrome/Edge/Arc). This is the daily-active-use lever Pieces and Rewind already own. Ditto's MCP + graph backend makes it more valuable in 30 seconds than either.
10. **Cut image generation, personality insights, and the "Hermes/OpenClaw" framing.** Each is a distraction from the memory positioning and produces no incremental revenue.

The rest of this report justifies each of the above with code citations, market evidence, and a single ranked roadmap.

---

## §1 Codebase Audit — What is Actually Shipped vs. What is Implied

This section maps every public surface to its repo location, status, and the technical debt that would block the moves in §3.

### 1.1 Workspace primitives

Postgres is the runtime source of truth (`pkg/database/migrations/postgres/*`). Status per primitive:

| Primitive         | Code reality                                                                                                                   | Status                                                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Organizations** | No `organizations` table in `pkg/database/migrations/postgres/`. Multi-tenant boundary is **per-Firebase-UID**.                | **Vaporware-on-website.** Marketing copy uses "organizations" prominently (`landing-astro/src/components/ProductShowcase/ProductShowcase.astro`); the entity does not exist server-side. |
| **Agents**        | `20260429120000_agent_artifacts.sql` (`agent_artifacts`); artifact tool in `pkg/api/v2/chatv2-tools.go:122-140`.               | **Shipped** (artifact-shaped). No `agents` table, no per-agent personas as DB rows — agent is a tool/artifact concept.                                                                   |
| **People**        | `friendships` + `memory_sharing` in `20260325100000_app_tables.sql`.                                                           | **Shipped** for social graph; **not** a CRM-style People entity from the marketing copy.                                                                                                 |
| **Projects**      | No `projects` table.                                                                                                           | **Vaporware-on-website.**                                                                                                                                                                |
| **Tasks**         | `user_goals` exists; no explicit `tasks`.                                                                                      | **Partial.** Marketing-grade rename without the data model.                                                                                                                              |
| **Threads**       | `20260328120000_chat_threads.sql`; session id flows through `chatv2.go`, `realtime.go`.                                        | **Shipped.**                                                                                                                                                                             |
| **Subjects**      | `subjects` + `subject_memory_pair_links` from `20260110235647_remote_schema.sql`.                                              | **Shipped.** This is the strongest unique data model Ditto has.                                                                                                                          |
| **Files**         | `user_content` + agent artifact storage; uploads via MCP `save_memory` (`pkg/mcp/memory_uploads.go`).                          | **Shipped.**                                                                                                                                                                             |
| **Bookmarks**     | `bookmark_collections` + `bookmarks` in `20260322120000_firestore_runtime_cutover.sql`; agent-artifact bookmark migration too. | **Shipped.**                                                                                                                                                                             |

**Technical-debt hotspot.** The Organizations/Projects/Tasks gap is the single biggest blocker to selling team or SMB seats. Every "team memory" pitch requires a real `organizations` table, a `memberships` join, and an `audit_log` table. None exist. See §3 ADD-#5.

### 1.2 Memory layers

`pkg/services/memorystore/*` (~3.4 KLOC) and `pkg/services/retrieval/*` (~2.1 KLOC, plus `model.bin` + `model.meta.json`).

- **Short-term** (`short-term-memories.go:14-56`): recency-ordered list from `memory_pairs` by `(user_id, session_id)`. No embeddings; image attachments pruned beyond a 3-message window. Status: **shipped**.
- **Long-term V2 / V3** (`get-memories-v2.go`, `get-memories-v3.go`): V3 is the trained-MLP composite path; V2 is the older composite path used by some MCP callers. Status: **shipped, dual-track**.
- **Semantic / KG** (`pkg/services/sync/kg.go`): subjects created from LLM-generated summaries; clustered against existing subjects with a 0.75 cosine threshold; refined post-merge. Status: **shipped**.
- **DeepSearch** (`pkg/services/memorystore/deepsearch/client.go:31-44`): **dead code.** The `Client.SearchMemories` body is a passthrough. The LLM `Agent` for query expansion exists but is not wired. Status: **dead code that looks like a feature on grep.** Either delete or finish.

### 1.3 Memory-network visualization

`src/components/SubjectSurface.tsx`, `src/hooks/useTopSubjects.ts`, `src/hooks/useSubjectViewer.ts` — the desktop "memory graph" UI. Note that the historic `useSubjectGraph` reference in `LayoutSelector.tsx:11-14` points to a file that **does not exist** (`grep` confirms). The visualization currently renders the _top subjects_ and a flat list of memory pairs per subject — it is not a true graph layout, and is **closer to a faceted browser than a graph tool** today. Status: **shipped but under-built.** See §4 MODIFY-#2.

### 1.4 Live mode (voice)

`src/components/LiveMode.tsx` + `src/hooks/useLiveModeAudio.ts`; backend `pkg/api/v2/realtime.go` (~520+ LOC), `realtime_persist.go`, `realtime_tools.go`.

- **Voice provider.** Gemini 2.5 Flash native audio (model id `gemini-live-2.5-flash-native-audio`, `realtime.go:36-38`). **Not** OpenAI Realtime, **not** ElevenLabs (Eleven is only used for TTS preview elsewhere). Status: **shipped**.
- **End-of-session persistence.** Summarized with `openai/gpt-5.4-nano` (`realtime_persist.go:21-22`) and written as **one** `CreatePairV2` row per session with `Source: "realtime"`. Status: **shipped, but lossy** — see §4 MODIFY-#5.

### 1.5 MCP server (Ditto-as-server)

- Server: `pkg/mcp/server.go`, `tools.go`, `resources.go`, `http.go`, `stdio.go`, `auth.go`, `memory_publish.go`, `memory_uploads.go`.
- Binary: `cmd/mcp/main.go`.
- Wire-up: `main.go:88,99-100,115-116`.

Tools registered (`server.go:50-184`):

```
search_subjects, search_memories, search_memories_in_subjects,
get_memory_network, save_memory, fetch_memories,
publish_memory, unpublish_memory
```

Resources: `memory://profile`, `memory://stats`, `memory://capabilities`.

Auth: `ditto_mcp_` keys (SHA-256 lookup, `auth.go`) **or** OAuth JWT (`oauth.ValidateOAuthJWT`) over HTTP; stdio is key-only. Device-auth REST flow in `pkg/api/v2/mcp_device_auth.go`. Status: **shipped, production-grade.**

**Ergonomics nit (real, fixable):** `memory://capabilities` advertises `MaxResultsPerQuery: 20` (`resources.go:185-197`) but `search_subjects` allows `topK` up to 100 (`tools.go:42`). Agents that introspect capabilities will under-request. §4 MODIFY-#3.

### 1.6 MCP client (Ditto-as-client)

`pkg/mcp/client.go`. Auto-detects streamable HTTP vs SSE; **explicitly rejects stdio servers** (`client.go:141-150`); pools connections; namespaces tools as `prefix__tool`. Used by `chatv2.go:632-639,712-738` and `realtime.go:520-522`. Status: **shipped**.

Validation only allows `transport: "sse"` to be _stored_ (`mcp_servers.go:159-168`) even though the runtime client tries streamable HTTP first. Cosmetic but worth normalizing.

### 1.7 OpenClaw, Hermes — partner onboarding pages

`src/screens/OpenClawConnect.tsx`, `src/screens/HermesConnect.tsx`. **Zero** Go references to "openclaw" or "hermes" in the backend (the only matches are `clawback` in `cmd/userstats`). These pages install a _community skill_ that calls Ditto's MCP server with a generated API key. Status: **shipped as marketing surface, dead as backend integration.** Collapse — see §5 SIMPLIFY-#1.

### 1.8 Ditto CLI

There is **no unified `ditto` CLI binary**. `cmd/mcp/main.go` produces a `ditto-mcp` stdio binary; the other `cmd/*` binaries (`cmd/dittobench`, `cmd/share`, `cmd/userstats`, `cmd/feedback-report`, etc.) are ops-internal. Status: **partial — the stdio MCP binary ships, an end-user CLI does not.**

### 1.9 Google Workspace integration

`pkg/google/tools.go`. `LoadEnabledTools` gates on **gmail / calendar / docs / sheets** (lines 43-46). The Postgres migration `20260307000001_google_workspace_tables.sql:21-28` carries `drive_enabled` and `home_enabled` columns that are **not consulted** anywhere. Status: **shipped for 4 surfaces, schema-only for Drive/Home.** §5 REMOVE-#3.

Google tool results are not auto-indexed into memory — they are LLM tool returns. If a user wants a Gmail thread in long-term memory, they have to manually persist it. §3 ADD-#9.

### 1.10 Subnet 118 / DittoBench

`ditto-subnet/`:

- `ditto/bench/{docs,fixtures,loader,runner,schemas}` (Python)
- `go/bittensor/{types,scoring,aggregate,antigaming}.go` (canonical scorer)
- `go/chain/{client,pylon,substrate}.go` (Pylon REST + SCALE stub)
- `go/cmd/validator/*` (~1.6 KLOC)
- `harness/go-template/` (refusal stubs) and `harness/go-template-baseline/` (BM25 + OpenAI baseline)

Status: **shipped scaffold with material rubric/code mismatches** — fully detailed in §1.11 and §4 MODIFY-#7.

### 1.11 Subnet 118 — the rubric/code drift

Three discrepancies a Bittensor researcher would surface in a tweet:

1. **`arg_quality_f1` is structurally 0.** `go/cmd/validator/score.go:191-228` (`naiveToolScore`) never sets `ArgF1`; `go/bittensor/scoring.go:122-125` multiplies `0.25 * Tool.ArgF1`. Net: the 25% argument-quality contribution to `ditto_core` is always zero. Comments at `score.go:134-137` acknowledge "production should replace with full arg-matcher" — but production _is_ this.
2. **Winner-takes-all vs proportional weights.** `ditto/bench/docs/scoring.md:62-83` says winner-takes-all per mechanism. `go/bittensor/aggregate.go:137-146` computes `Weight = PublicMean * Discount` and **normalizes proportionally**.
3. **Canary paraphrase narrative not wired.** `anti_gaming.md:46-59` describes LLM paraphrase canaries. `go/cmd/validator/score.go:85-114` (`buildCoreRequest` / `buildRetrievalRequest`) feed the **verbatim** `c.Prompt` / `c.Query` to miners. `ParaphraseSeed` exists in `go/bittensor/antigaming.go` but is not called.

Additional facts:

- `IncludeAnswer: false` is hard-coded in `buildRetrievalRequest` (`score.go:100-114`), so the `grounded_answer` (25%) and judge logic are never exercised.
- `substrate.go:21-24` returns `ErrNotImplemented` — Go side cannot confirm extrinsic success without shelling to Python.
- `loader.go:161-164` reads `MinerCommitment` as **off-chain JSON**, not chain-verified.
- No tempo loop — validator is a one-shot binary the operator must cron.
- `backend/scripts/pull-dittobench-testdata.sh` still pulls from `ditto-backend-ops-log` even though `ARCHITECTURE.md` and the `dittobench-bittensor-final-plumbing` plan say it was repointed to `ditto-subnet`. Two sources of truth, one wins, the other 404s when someone clones fresh.

### 1.12 Model layer, image gen, personality insights

- **Model router.** `src/api/services.ts`, `src/api/LLM.ts`, `src/api/modelServices.ts`; backend services table + migrations. Model switching: `src/components/model-preferences/*`, `ModelSwitchModal.tsx`.
- **Image generation.** GPT-image-1; gated by `planTier == 0` drop in `chatv2-tools.go:228-234`. Status: **shipped, low strategic value** (see §5 REMOVE-#1).
- **Personality insights.** `src/components/PersonalityInfoDialog.tsx`, `pkg/services/personality/*`. Status: **shipped, low strategic value** (see §5 REMOVE-#2).
- **Web search.** wired through tool calls; not a differentiator.

### 1.13 Billing & subscriptions

`pkg/services/stripe/*`; `src/components/subscription/*`; UI calls `/api/v2/subscriptions`. **Marketing page says PAYG, docs say Flex/Plus/Pro, Stripe says Spark/Strong/Hero** — three different stories. Status: **shipped, but misaligned across surfaces** (§5 SIMPLIFY-#2).

### 1.14 Observability and rate-limits

- Embedding QPS: **no client-side limiter** in `pkg/services/llm/googai/embeddings-google.go` (batch caps documents-per-RPC at 250, not global rate).
- Telemetry: `retrieval_events` (`20260512180000_retrieval_events.sql`) — vector(768) per event, source for MLP training (`pkg/services/retrieval/training/README.md`).
- Plausible analytics (assistant/heyditto/omniaura); `mcp_keys`, `mcp_landing`, `mcp_servers` custom events with small counts (30d). Source: `reports/userstats/latest/userstats.md`.
- No SLO dashboards in-repo; no end-to-end retrieval latency histogram surfaced to product.

### 1.15 Top technical-debt items blocking the moves below

| Hotspot                                                 | File                                                                                            | Why it blocks                                                             |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| No `organizations` / `memberships` / `audit_log` tables | `pkg/database/migrations/postgres/`                                                             | Blocks every team / enterprise sale.                                      |
| `DeepSearch` is a no-op                                 | `pkg/services/memorystore/deepsearch/client.go:31-44`                                           | Confuses contributors; "iterative retrieval" cannot be marketed honestly. |
| SN118 rubric/code drift                                 | §1.11                                                                                           | Blocks alpha-token credibility once a researcher reads the code.          |
| Capabilities resource vs tool cap                       | `pkg/mcp/resources.go:185-197` vs `tools.go:42`                                                 | Encourages agents to under-fetch.                                         |
| Embedding model lock-in to `text-embedding-005`         | All retrieval (`memory_pairs.conversation_embedding`, `subjects.embedding`, `retrieval_events`) | A re-embed migration is mandatory before any model swap.                  |
| Drive/Home schema without code                          | `pkg/google/tools.go:43-46` vs `20260307000001_google_workspace_tables.sql:21-28`               | Hidden tech debt; users will toggle and see nothing happen.               |
| `pull-dittobench-testdata.sh` still cites ops-log       | `backend/scripts/pull-dittobench-testdata.sh`                                                   | Fresh-clone contributors get 404s.                                        |
| `useSubjectGraph` referenced but absent                 | `src/components/LayoutSelector.tsx:11-14`                                                       | Phantom hook in the codebase.                                             |

---

## §2 Memory System Deep-Dive

### 2.1 Ingestion pipeline

```
user prompt
  └── chatv2.go:460-482 → EmbedSingle (Vertex text-embedding-005, 768-d) → input vector
        └── retrieval (see 2.3) → context
            └── LLM stream
                └── chatv2.go:854-888 → EmbedSingleAndBill(response) → response vector
                    └── combineVectors(prompt, response) → pair vector (normalized sum)
                        └── CreatePairV2 → memory_pairs (Postgres + pgvector)
                            └── TriggerSyncJob → async KG (subjects)
```

References: `pkg/api/v2/chatv2.go:460-524,854-888,903-911`; `pkg/services/memorystore/crud-chat.go:175-201`; `pkg/services/memorystore/vector-math.go:35-68`; `pkg/services/llm/googai/embeddings-google.go:45-81`.

The MCP `save_memory` path (`pkg/mcp/tools.go:270-330`) bypasses the queue and triggers `Sync.RunFullSync` directly — slightly different write-path semantics.

**Chunking.** None. A memory pair is a single row holding multi-part `Input`/`Output` content arrays. Multiple embeddings (e.g. multi-part response) are merged by element-wise sum + L2 normalize. **This means a 10K-token file upload becomes one row with one vector — strictly worse than per-chunk retrieval.** §3 ADD-#11.

**Embedding model.** `ModelTextEmbedding005` (768-d), hard-coded across `EmbedSingleAndBill`, MLP trunk, subject generation, retrieval-events telemetry. Vertex AI is the provider.

**Storage.** `memory_pairs.conversation_embedding vector(768)` with HNSW cosine index (`20260322120000_firestore_runtime_cutover.sql:11-18`). Telemetry mirror in `retrieval_events.query_embedding vector(768)` (`20260512180000_retrieval_events.sql:8-34`).

### 2.2 Knowledge graph

- **Nodes:** `subjects(subject_id, user_id, kg_id, subject_text, description_text, embedding, is_key_subject)`. `kg_id := "user_memories_" + userID` (`pkg/api/v4/subjects.go:101-139`). **The graph is _per-user_. There is no cross-user subject space, no org-wide graph, no thread-level graph.**
- **Edges:** `subject_memory_pair_links(subject_id, pair_id, user_id, kg_id)`.
- **Clustering:** Online — new subjects compare to existing via 0.75 cosine; on match, `appendSubjectContext` joins narrative with `" | "`; periodic batch `refineSubjects` LLM-synthesizes those (`pkg/services/sync/kg.go:229-470`).
- **No native graph DB.** "Edges" are just Postgres rows; the "memory network" in the UI is an inferred graph (shared-subject co-occurrence) over relational links. `pkg/services/retrieval/composite.go:216-238` explicitly counts shared-subject overlap as the `neighbor_density` feature.

This is _fine_ engineering — it's also small-d, "no decentralization, no graph DB, no exotic infra" memory. The differentiation argument cannot be "we have a graph"; the differentiation has to be "we ship the _outcome_ of the graph (relevance, governance, portability)."

### 2.3 Retrieval

- **V3 path** (`get-memories-v3.go`): MLP `PredictV2` → composite SQL (cosine + recency_exp + subject_match + session_continuity + neighbor_density, scaled by MLP `scale`) → hydrate → log to `retrieval_events`. Fallback to pure ANN if composite fails (silent degradation, warn-level only).
- **Model.** MLP 768→256→64 trunk, 17 aux features (`features.go:11-37`, `mlp.go:14-31`, `model.meta.json`). Trained from `retrieval_events` + LongMemEval via ApproxNDCG/LambdaRank (`training/README.md`). **This is a real, novel asset — the MLP is the actual differentiator** vs. mem0's vanilla pgvector top-k.
- **Top-K shape.** `CandidatePoolSize: 50`, then MLP rerank, then tree expansion with `{4,2}` chain by default (`pkg/constants/constants.go:3-32`).
- **Failure modes:**
  - Silent degradation to ANN-only when composite fails — invisible to user.
  - MLP is trained on `retrieval_events` which are themselves seeded by the system → feedback-loop risk; needs adversarial / counterfactual data injection.
  - No contradiction resolution (older memory + newer contradicting memory both rank; no "latest wins" or "user-asserted truth" override).
  - No time-decay configured per memory type (the only recency component is in composite scoring, not a TTL).
  - No user-controllable "forget this" beyond per-memory deletion (`user-management.go:57-128`).

### 2.4 Privacy / isolation boundaries

- **Org boundary:** does not exist as such; tenancy is per-Firebase-UID.
- **Agent boundary:** there is no per-agent memory store. External agents share the same per-user graph via MCP keys.
- **Thread boundary:** filtered via `session_id` in retrieval (`memory_runtime_queries.sql:248-259`).
- **MCP-client read scope:** an `ditto_mcp_` key grants the holder _full_ read/write to the user's graph. There is no per-key scope (e.g. "Claude can only read 'work' subjects"). §3 ADD-#2.
- **Friend sharing:** `memory_sharing` rows + `mcp_servers.go:590-623`; thread-scoped or global, friend-to-friend, opt-in. Reasonable for personal use; not enterprise-grade (no SCIM, no group, no audit).

### 2.5 Cost shape per active user (estimated)

From `reports/userstats/latest/userstats.md` (2026-05-12 generation):

- 39,376 prompts → ~48 prompts/user (820 users) → ~1.6/day for active users.
- 74,717 embeddings → ~91/user. Roughly 2 embeddings/prompt + subject embeddings. At Vertex `text-embedding-005` prices (~$0.000025/1K chars), per-user embedding spend is sub-cent monthly.
- 215 realtime sessions, 579 image generations — image gen is non-trivial spend per use ($0.04-$0.17/image).
- MRR DB $320 vs Stripe $215 — there is a **billing reconciliation gap of ~$105/month** worth fixing before any new pricing experiment.
- Monthly margin **negative** (~−$40), lifetime profit **−$1,645**. Storage and embedding are not the cost driver; **LLM tool-use tokens are**.

**Headline:** the _memory_ infrastructure is cheap. The _agent_ tokens are expensive. This is excellent news for a Memory-OS pivot: the moat is the cheap layer.

---

## §3 ADD Candidates — High-Leverage Features (Ranked)

> Each candidate names code paths, the competitor it targets, the demo moment, the buyer, and a kill criterion. Ranked by impact × differentiation × build cost.

### ADD-#1 — Memory-as-a-Service (MaaS) API + TypeScript & Python SDK

**Description.** A versioned, idiomatic developer API separate from MCP. New routes under `pkg/api/v5/memory/` (we already have `v1/v2/v3/v4/v5` namespaces). Endpoints:

```
POST   /api/v5/memory/items              # create (text + optional structured)
POST   /api/v5/memory/items/batch        # batch
GET    /api/v5/memory/items/:id
DELETE /api/v5/memory/items/:id
POST   /api/v5/memory/search             # vector + KG + filters
POST   /api/v5/memory/subjects/search
POST   /api/v5/memory/eval/run           # server-side eval hooks (LongMemEval subset)
POST   /api/v5/memory/tune               # per-tenant MLP rerank tuning
```

SDKs: `@heyditto/memory` (TS, mirrors zod schemas already in `src/api/`) and `heyditto-memory` (Python, mirrors `pyproject.toml` style in `ditto-subnet`). Each SDK ships an `Eval()` helper that runs LongMemEval against the user's bundle.

**Anchored code changes.** New `pkg/api/v5/memory/` package; reuse `memorystore` + `retrieval` services; new `pkg/services/maas/` for tenant-scoped key issuance distinct from `ditto_mcp_` keys (e.g. `ditto_maas_` prefix in `pkg/mcp/auth.go`-style validator). Per-tenant tuning persists adjusted MLP weights in `tenant_retrieval_weights` table.

**Why high-leverage.** mem0 and Letta have both raised serious money on "memory API" framing. Ditto already _has_ the strongest retrieval engine in the space (KG overlay + trained MLP) — but no developer can use it without going through MCP, which is too agent-shaped for a SaaS developer building, say, a customer-support tool. This unlocks a developer category Ditto cannot currently sell to.

**Differentiation moment.** 30-second demo: `npm i @heyditto/memory`, three lines to `addMemory()` + `search()`, then a _visible_ `eval.run("longmemeval-s")` shows a recall@5 number better than mem0's published numbers, on the same fixtures. mem0 has no graph overlay and no trained reranker. Letta has no portable graph.

**Buyer.** Indie developer, agent-builder, SMB tech buyer. Line item: "Ditto Memory API — $0.10 per 1K reads / $0.25 per 1K writes, free tier 10K reads/mo."

**Build cost.** L (8–10 weeks). Most of the work is contract design + SDK polish, not new memory infra.

**Kill criterion.** After 12 weeks of MaaS launch, < 20 paying developer accounts with > $50/mo each. That means we picked the wrong altitude; pivot to closed-source enterprise.

### ADD-#2 — Memory Passport (portable, signed, cryptographically-attested memory bundle)

**Description.** A `passport.zip` containing JSON-LD memory items, embeddings, signed manifest, optional graph snapshot, plus import adapters for ChatGPT (their JSON memory export), Claude (project files), Gemini (Workspace files). Outputs an Ed25519 signature so receivers can verify provenance.

**Code changes.** New `pkg/services/passport/` (export/import). New routes `POST /api/v5/passport/export`, `POST /api/v5/passport/import`. Frontend: `src/components/modals/Settings/PassportTab.tsx`. Signing key generated client-side and persisted in Capacitor Keychain (we already use Firebase Auth plugins per `capacitor.config.ts:27-37`, extend with `@capacitor-community/keychain`).

**Why high-leverage.** Memory portability is the _natural_ anti-position to ChatGPT/Claude/Gemini memory lock-in. It is the only feature that both a privacy-conscious prosumer _and_ an investor immediately understand. It also creates a moat: once a user has 12 months of memories portable in Ditto, switching cost is non-zero, but the _narrative_ is that you can leave any time — which inverts the lock-in story.

**Differentiation moment.** "Your AI knows you. You should be able to take that with you." Live demo: export Ditto bundle → import into a fresh Ditto account → context survives. No competitor demos this; nobody else has a _neutral_ memory layer.

**Buyer.** Solo prosumer, privacy-conscious SMB, every regulator-facing buyer ("data portability obligation under GDPR Art. 20").

**Build cost.** M (4–6 weeks).

**Kill criterion.** < 5% of MAU export a passport within 60 days of release. Means people don't actually want portability and the narrative was wrong.

### ADD-#3 — Long-context routing to Quasar (SN24)

**Description.** Add a model-router rule: when prompt-context + retrieved-memory token count exceeds a threshold (e.g. 200K), route inference to a Quasar SN24 endpoint instead of the default Anthropic/OpenAI/Gemini path. Surface to the user _visibly_ in the chat header ("Routed to Quasar (2M ctx) — saved $0.18 vs Gemini").

**Code changes.** New `pkg/services/llm/quasar/` client (HTTP, talks to SILX Labs's Quasar inference endpoint or the SN24 validator-public-route, whichever ships). `pkg/api/v2/chatv2.go:632-639` adds a route-decision step that uses `tiktoken`/Vertex token counts. UI: `src/components/model-preferences/` shows an "Auto long-context" toggle defaulting on. Cost surface: `src/components/TopBar.tsx` shows the route used and savings.

**Why high-leverage.** Two birds: (a) neutralizes Quasar as a competitor by making it Ditto's backend, and (b) makes Ditto the _only_ product that turns "the model never forgets" into a tangible user benefit _with full graph context_. Quasar without Ditto is a model. Ditto with Quasar is "memory + 2M context delivered to whoever asks."

**Differentiation moment.** A demo asks Ditto a question that requires 50 retrieved memories totaling 250K tokens. Default routes drop to truncation; Ditto with Quasar routing answers fully. No competitor has this _and_ a memory graph.

**Buyer.** Heavy users (researchers, lawyers, founders), SMB ops teams (long docs), enterprise (compliance review).

**Build cost.** M (4–6 weeks), gated on Quasar API stability — talk to SILX Labs directly (Ayles Flow is a public design partner, so the door is open).

**Kill criterion.** Quasar inference is unavailable, > 5s p95 slower than Gemini, or > 3x cost without meaningful quality lift on internal eval.

### ADD-#4 — Hippius (SN75) storage tier for files + memory artifacts

**Description.** Add a "Sovereign storage" toggle per-user (default off). When on, file attachments and KG snapshots are mirrored to Hippius S3-compatible buckets in addition to default GCS storage. Per-user encryption key derived from passport key (ADD-#2). Status surfaced in Settings → Storage.

**Code changes.** New `pkg/services/filestorage/hippius/` backend implementing the `filestorage` interface that already lives in `pkg/services/filestorage/`. Settings UI: `src/components/modals/Settings/StorageTab.tsx`. Re-encrypt on toggle.

**Why high-leverage.** (a) Turns Hippius into Ditto's substrate. (b) Opens a real EU / regulated industry narrative ("your memory lives on decentralized storage, not a hyperscaler"). (c) Creates intra-Bittensor demand: Ditto users → Hippius miners → emission credibility for both subnets.

**Differentiation moment.** Toggle on → bytes show up on Hippius explorer. No memory product does this. The visible badge in the UI ("Sovereign storage on") is the demo.

**Buyer.** Regulated industries (healthcare, finance, government), EU buyers, Bittensor-native investors.

**Build cost.** M-L (6–8 weeks, including key management).

**Kill criterion.** Hippius latency p95 > 2× GCS, or migration of bytes breaks more than 0.5% of fetches in a 30-day soak.

### ADD-#5 — Team Memory + Organizations + RBAC + Audit Log

**Description.** First-class SaaS multi-tenancy. New tables `organizations`, `memberships(user_id, org_id, role)`, `org_memory_pairs` (or scope existing rows via `org_id NULL` = personal). Roles: owner, admin, contributor, viewer. Per-memory ACL: org, team, person, public. Audit log table `org_audit_events` with append-only semantics, exposed in admin UI.

**Code changes.** New migration `2026MMDD_organizations_and_memberships.sql`. New `pkg/services/organizations/` package. Backfill existing rows with `org_id = NULL`. Memory APIs accept `org_id` query param; MCP keys can be scoped to a single org. UI: new `src/screens/OrgSettings.tsx`, member invites, audit log viewer.

**Why high-leverage.** Today Ditto is a single-player product. Adoption-curve math is brutal in single-player; team products grow virally. Every SMB ops team Ditto wants to sell to _cannot buy today_ because there are no seats.

**Differentiation moment.** Two coworkers each connect Cursor via Ditto MCP, both see the same "Acme team subjects" cluster, with a clear per-person provenance trail. No other memory product has multi-user + auditable.

**Buyer.** SMB (5–50), mid-market. Line item: "Ditto Team — $20/seat/mo, includes Memory Passport export, audit log, SSO add-on."

**Build cost.** L (10–12 weeks for the table model + UI + correctness). This is the biggest investment on the list and the biggest revenue unlock.

**Kill criterion.** No team converts within 60 days of beta. Means the buyer isn't there yet — pivot back to single-player prosumer.

### ADD-#6 — SN118 Incentive Redesign + Public DittoBench Leaderboard

**Description.** Fix the three rubric/code drifts in §1.11. Wire `paraphrase_seed` into validator request building so canaries are real. Either ship full arg-matcher or scale `arg_quality_f1` weight to 0 in `scoring.go` until it does. Make `aggregate.go` and `scoring.md` agree on weight policy (recommend proportional, then update docs — winner-takes-all is bad incentive design for a small subnet). Ship a `https://bench.heyditto.ai` leaderboard fed by validator runs, with `(public_mean, canary_mean, discount)` per miner.

**Code changes.** `go/cmd/validator/score.go:85-114,134-137,191-228` (real arg matcher or honest weight); `go/bittensor/aggregate.go:137-146` (consistent policy); new `go/cmd/validator/paraphrase.go` calling `ParaphraseSeed`; new `cmd/leaderboard/` in `ditto-subnet` plus a tiny SvelteKit page on `bench.heyditto.ai`.

**Why high-leverage.** Right now SN118 has ~14 validators and very few active miners — credibility problem. Fixing the math and shipping a leaderboard is the only thing that turns SN118 from "Omni Aura cosplay" into a real performance contest. It also gives `alpha` token holders a story: emissions track _measurable memory quality improvements that ship into the product_.

**Differentiation moment.** A miner submits a harness, scores top, sees their name on the leaderboard within one tempo, knows their `alpha` is rising. Today there is no such feedback loop.

**Buyer.** Bittensor-native investors (SN118 stakeholders), miners (incentive), researchers (memory benchmark — citation-worthy).

**Build cost.** M (4–6 weeks).

**Kill criterion.** Active miner count stays < 5 sixty days after relaunch. Either incentives are still wrong, or DittoBench is the wrong workload for the metagraph.

### ADD-#7 — Public memory benchmark (LongMemEval-extended) with Ditto on top

**Description.** Publish, monthly, a benchmark page showing Ditto vs mem0 vs Letta vs ChatGPT memory on LongMemEval, NeedleInAMemory, and a Ditto-specific Contradiction set (fixtures already exist in `ditto-subnet/ditto/bench/fixtures/retrieval/contradictions.jsonl`). Reproducible — one command, public Docker image.

**Code changes.** Reuse `cmd/dittobench` as the runner. New `cmd/bench-runner` that produces a public JSON + Markdown report. New landing page `landing-astro/src/pages/benchmark.astro` rendering the report. Make competitors' results auditable by including their published configs.

**Why high-leverage.** "Differentiation is measured, not asserted." Every memory startup will eventually need to compete on a benchmark; Ditto can _own_ the benchmark by being the one publishing it. mem0 publishes selective comparisons; Letta does academic-style papers; nobody publishes monthly. The MLP retrieval model is real — Ditto can plausibly top a public benchmark with it.

**Differentiation moment.** A reviewer on Hacker News links the benchmark; Ditto is at the top; reproducibility means nobody can dispute it.

**Buyer.** Indirect — investors, developers, journalists. Drives top-of-funnel.

**Build cost.** M (3–4 weeks, mostly tooling we already have).

**Kill criterion.** Three months of benchmark publishing, Ditto is not consistently top-3. Means the MLP isn't actually best-in-class — pivot to MLP retraining.

### ADD-#8 — Browser extension (Chrome / Edge / Arc)

**Description.** A WebExtension that lets the user one-click "Remember this page" or "Remember this selection" → MCP `save_memory` → graph. Bonus: a side-panel chat that uses the same memory.

**Code changes.** New `ditto-browser-extension/` repo. WebExtension manifest v3, talks to existing MCP HTTP endpoint with the user's `ditto_mcp_` key (auth UX already shipped via device-auth).

**Why high-leverage.** Pieces and Rewind own daily capture in browsers today. Ditto's MCP + graph backend is materially better infrastructure; the missing piece is the capture surface. Browser extension is 1 month of work for a Pieces-level moat.

**Differentiation moment.** Right-click → "Remember" → 3 days later Cursor (over MCP) auto-pulls that snippet because the user is editing related code.

**Buyer.** Solo prosumer; developer/agent-builder.

**Build cost.** S-M (3–4 weeks).

**Kill criterion.** < 1% of MAU install the extension within 60 days of release. Means capture isn't actually a pain point.

### ADD-#9 — Auto-index Google Workspace into memory + Calendar auto-join Live mode

**Description.** Two related upgrades:

1. **Background sync** Gmail/Calendar/Docs/Sheets into memory, with user-configurable scope (e.g. "only labeled 'team-projects'"). Today Google integration is _tool-on-demand_ only.
2. **Calendar auto-join Live mode.** When a user has a meeting on calendar, Ditto Live offers (opt-in per meeting) to join, transcribe, diarize speakers into People entities, extract action items into Tasks.

**Code changes.**

1. New `pkg/services/google/sync.go` job (cron, debounced). Writes through `CreatePairV2` with `Source: "google"`, `SourceContext: <thread/url>`. Retries on token refresh.
2. `pkg/api/v2/realtime.go` adds a `calendar_join` mode; speaker diarization via `googlespeech` (we already use it elsewhere). `realtime_persist.go` becomes multi-segment: one pair per speaker turn instead of one summary.

**Why high-leverage.** Google integration as it ships today is "agent can call gmail*send" — useful but invisible to memory. Auto-indexing is the \_visible* "Ditto knows what you wrote yesterday in Docs" moment that converts trials. Auto-join meetings is the killer Live-mode feature that drives 1+ daily session per user.

**Differentiation moment.** "What did Sarah commit to on the Tuesday call?" → Ditto: "She said she'd send the contract by Friday and asked you to review the pricing tier." With a clickable link to the transcript timestamp.

**Buyer.** SMB ops, mid-market.

**Build cost.** L (6–8 weeks for both).

**Kill criterion.** Google-indexed-memory contributes < 5% of total retrieval citations after 30 days for users who enable it. Means the data isn't useful in retrieval.

### ADD-#10 — Per-MCP-key scopes (read-only, subject-filtered, expiring)

**Description.** Extend `ditto_mcp_` keys with scopes: `read`, `write`, `subjects:include=…`, `expires_at`. Today every key is full-access until revoked. Add a UI to create scoped keys.

**Code changes.** `pkg/mcp/auth.go:34-97` (key validation reads scopes); `pkg/mcp/tools.go` filters per scope; `pkg/api/v2/mcp_keys.go` API and `src/components/MCPKeys/` UI.

**Why high-leverage.** The "Codex agent reads my work subjects" vs "Claude reads everything including my therapy notes" use case is _immediate_ and _real_. Today no user can express that distinction. This is also a compliance unlock (SOC2 least-privilege).

**Differentiation moment.** Generate a key labeled "Cursor — work subjects only, 30 days." Cursor sees only the work cluster; no other product does this.

**Buyer.** Developer, prosumer, SMB, enterprise.

**Build cost.** S (2–3 weeks).

**Kill criterion.** < 10% of MCP key generations use scopes after 60 days. Means people don't want granularity.

### ADD-#11 — Document chunking pipeline (replace the "one row per file" assumption)

**Description.** When a file is uploaded (PDF, doc, transcript) or a long memory is saved, chunk into 512-token windows with 64-token overlap; embed each chunk; store as child rows under the parent memory pair. Retrieval traverses parent→best chunk.

**Code changes.** New `pkg/services/memorystore/chunking.go`; `crud-chat.go` writes parent + N children; `composite.go` / `get-memories-v3.go` reranks children. New `memory_pair_chunks(pair_id, idx, text, embedding)` table.

**Why high-leverage.** Long files are common (legal contracts, transcripts, research papers). Today they round-trip to one vector — strictly worse than chunked retrieval. Every memory API competitor (mem0, Letta) chunks; Ditto does not. This is a quiet quality fix.

**Buyer.** Power users + every Ditto user who uploads docs.

**Build cost.** M (4 weeks, mostly reindex of existing data).

**Kill criterion.** No measurable recall improvement on LongMemEval after chunking → keep but lower priority.

### ADD-#12 — Local-first / on-device memory tier (privacy mode)

**Description.** An opt-in mode where memories are stored on-device (SQLite + sqlite-vss in Capacitor), with optional encrypted sync. Embeddings computed on-device (gte-small or onnx-runtime-mobile).

**Code changes.** New `src/services/localMemory.ts` module using Capacitor SQLite + sqlite-vss; ONNX Runtime via `onnxruntime-react-native`-equivalent for Capacitor. Toggle "On-device memory" in Settings.

**Why high-leverage.** Lower-priority but unique. Lawyers, journalists, healthcare folks: they cannot use a cloud memory product. Today Ditto cannot sell to them.

**Buyer.** Regulated industries, paranoid prosumers.

**Build cost.** XL (12–16 weeks).

**Kill criterion.** < 2% of MAU enable local mode within 60 days. Lower priority than Hippius tier (ADD-#4) which gets most of the way for less effort.

### ADD-#13 — Workflow automation: triggers & rules ("When … remember …")

**Description.** Reactive rules on memory + connector events: "When a Gmail labeled 'project-x' arrives, save the body as memory in subject 'Project X'." "Every Friday, summarize this week's memories into a 'Weekly review' pair."

**Code changes.** New `pkg/services/automations/` (cron + event bus); UI: `src/screens/Automations.tsx`.

**Why high-leverage.** Turns Ditto from a passive store into an active assistant. Real adoption catalyst.

**Buyer.** Prosumer, SMB ops.

**Build cost.** M (4–6 weeks for v1).

**Kill criterion.** < 5% of users create a rule after 60 days. Means the surface is wrong.

### ADD-#14 — Mobile-first capture (voice-note, camera-to-memory, share-sheet)

**Description.** Three small mobile UX moves: (a) voice-note ingestion (already in `useVoiceRecorder.ts` for chat; expose as standalone "Save voice note"); (b) camera-to-memory using Capacitor Camera + OCR (`@capacitor/camera`); (c) iOS / Android share-sheet ingestion (`@capacitor/share`).

**Why high-leverage.** Increases capture frequency, which is the strongest predictor of retention for any memory product.

**Buyer.** Prosumer.

**Build cost.** S-M (3–4 weeks).

**Kill criterion.** Daily captures don't lift by 25% within 30 days of release.

### ADD-#15 — Native enterprise SSO + SCIM + BYO-KMS

**Description.** Real enterprise auth: SAML/OIDC SSO, SCIM provisioning, BYO-KMS (Cloud KMS or Hippius key for sovereign tier).

**Code changes.** `pkg/oauth/` extension; SCIM endpoints under `pkg/api/v5/scim/`; KMS adapter in `pkg/services/filestorage/`.

**Why high-leverage.** Required for enterprise sale, not optional. Pair with ADD-#5 (Team Memory).

**Buyer.** Mid-market, enterprise.

**Build cost.** L (8–10 weeks, much of it edge-case auth work).

**Kill criterion.** No enterprise pilot signed within 6 months of release. Likely the buyer isn't there yet.

---

## §4 MODIFY Candidates — Surfaces that are directionally right but under-built

### MODIFY-#1 — Onboarding: replace empty-state with a 60-second guided capture+recall demo

**Today.** New users land in `src/screens/HomeScreen.tsx` / `WelcomeScreen.tsx` with no seeded memories. The product is opaque until they've sent ~10 messages. Ops-log shows DAU/MAU is healthy _if you survive that window_ — the funnel leak is at onboarding.

**Change.** Seed a Ditto-curated _synthetic_ Subject graph ("Demo Subjects: Travel, Recipes, Reading List, Friends") with 30 fake memories. On first sign-in, launch a 60-second guided flow: (1) ask a recall question, demo shows graph nodes lighting up; (2) "Now add your own memory" via voice-note; (3) "See it appear in the graph" — graph re-renders with the new node. New file: `src/screens/onboarding/GuidedDemo.tsx`. Backend: `pkg/services/onboarding/seed.go` that loads a JSON fixture _into the user's graph_ and marks the pairs as `Source: "demo"` so they can be cleared on demand.

**Why high-leverage.** Activation is _everything_ in a memory product. The current empty-state is killing trial conversion.

**Owner.** Product + frontend.

### MODIFY-#2 — Memory-network visualization: tool, not toy

**Today.** `SubjectSurface.tsx` shows top subjects + a flat list of memory pairs per subject. Not actually a graph. The "memory network" framing in marketing implies more.

**Change.** Render a real graph (Cytoscape.js or D3 force-directed) with subjects as nodes and `subject_memory_pair_links` as edges, weighted by co-occurrence. Click a subject → see related subjects ranked. Click a memory → see neighboring memories via `get_memory_network`. Make subject merge/split a one-click operation (we already have `appendSubjectContext` server-side; expose a "Merge" UI). Add a search-along-edges affordance ("show me the path between 'Mom' and 'Recipes'").

**Why.** This is Ditto's single most demoable, screenshot-able surface. Today it doesn't sell itself.

**Owner.** Frontend.

### MODIFY-#3 — MCP server ergonomics

**Today.** Capabilities resource says `MaxResultsPerQuery: 20`; `search_subjects` allows 100; `search_memories_in_subjects` confusingly serves two modes (semantic-with-query vs flat-without-query); tool descriptions are good (`server.go:66-92`) but the recommended chain is buried.

**Change.** Fix the capability/handler mismatch (`pkg/mcp/resources.go:185-197` ↔ `pkg/mcp/tools.go:42`). Split `search_memories_in_subjects` into `search_memories_in_subjects` (semantic) and `list_memories_in_subjects` (flat). Add a `memory://playbook` resource that hands clients a 3-step recipe: subjects → memories-in-subjects → fetch. Add streaming chunked responses so Claude / Cursor can render incrementally.

**Owner.** Backend.

### MODIFY-#4 — Subjects clustering quality

**Today.** Threshold = 0.75 cosine, online merge, periodic LLM refine with workers=15. No human-in-the-loop correction.

**Change.** (a) Lower threshold to 0.7 and add an explicit user "Should these be one subject?" prompt for near-misses. (b) Track per-subject `merged_from` provenance so refinement is auditable. (c) Add a "Split subject" UI when a subject's description becomes too generic (heuristic: length > N AND key_phrase coherence drops). (d) Periodic re-cluster background job with quality metric (silhouette score) reported back to product.

**Owner.** Backend + frontend.

### MODIFY-#5 — Live mode persistence: stop summarizing everything into one pair

**Today.** `realtime_persist.go` writes **one** summary pair per session (~480 lines summarized by `gpt-5.4-nano`). For long sessions, fine-grained recall is impossible.

**Change.** Persist _both_ a session summary _and_ per-utterance (or per-30s-window) pairs. Speaker diarization → People entities. Action items → Tasks (assumes ADD-#5 Team Memory or local Tasks).

**Owner.** Backend.

### MODIFY-#6 — Model-switching UX

**Today.** Users pick a model in `ModelSwitchModal.tsx` once; cost/latency surfaces are present but underweighted; the "Auto" routing logic is opaque.

**Change.** Add an explainer chip on every assistant message: "Routed to Sonnet 4.6 because: programming task, 3 retrieved memories, 12K context." Pair with ADD-#3 (Quasar long-context route) for the most visible case.

**Owner.** Frontend + minor backend (return route reason).

### MODIFY-#7 — SN118 validator code → match the published rubric

Covered in detail in §1.11 and ADD-#6. The MODIFY rather than ADD framing here is that we already have the code; we need to fix it, not write it.

### MODIFY-#8 — Billing UX

**Today.** Three pricing stories (PAYG / Flex-Plus-Pro / Spark-Strong-Hero), payment-blocked banner exists (`PaymentBlockedBanner.tsx`), upgrade flow asks for a card without showing what the user will get.

**Change.** Pick one story (recommend PAYG + token credits + optional team seats; deprecate Flex/Plus/Pro names). Reconcile Stripe to match. Add a "What does $5 buy?" calculator with current model prices baked in. Remove "free 30 messages" claim if it conflicts with current Stripe state.

**Owner.** Growth + backend.

### MODIFY-#9 — Empty-bookmark and empty-thread states

**Today.** Both are blank.

**Change.** Replace with a one-line "Tip: you can also bookmark from Cursor via MCP" + a sample. Tiny change, real conversion lift.

---

## §5 REMOVE / SIMPLIFY Candidates

### SIMPLIFY-#1 — Collapse OpenClaw, Hermes, "Connect" pages into one MCP Connect surface

**Why.** `src/screens/OpenClawConnect.tsx`, `src/screens/HermesConnect.tsx`, `src/screens/connect/ConnectShell.tsx` all do the same thing: generate a `ditto_mcp_` key and show install copy. Three separate "partners" with the same actual mechanism dilute the message and confuse users about what Ditto is.

**Change.** One page: "Connect an agent." A list of supported clients (Cursor, Claude Desktop, Claude Code, Codex, Antigravity, OpenClaw, Hermes, custom) each with a copy-paste-ready snippet. Same key flow under the hood.

**Why high-leverage.** Forces the team to admit (internally and externally) that Ditto's integration story is _MCP_ — not "we have a Hermes integration." Honesty here is positioning. OpenClaw and Hermes can still be features, just not pages.

### SIMPLIFY-#2 — One pricing story, end-to-end

Covered in MODIFY-#8. Doing this is REMOVE-like in spirit: pick one, kill the others.

### REMOVE-#1 — Image generation (GPT-image-1)

**Why.** Ditto generates ~579 images / month (`reports/userstats/latest/userstats.md`). Doesn't strengthen "memory" positioning. Competes with itself (every chat product has image gen now). Costs money per use. Internal resistance expected ("but users like it") — yes, in a non-decisive way.

**Change.** Move behind a feature flag, then sunset over a 60-day window with a clear "Use OpenAI for images, use Ditto for memory" message. Saves engineering attention.

### REMOVE-#2 — Personality insights

**Why.** Vague feature with low evidence of differentiated value. Not a buyer line item. `pkg/services/personality/*` and `src/components/PersonalityInfoDialog.tsx` are nontrivial code surface for a non-revenue feature.

**Change.** Move to a hidden "Labs" tab; if 60-day usage < 5% of MAU, delete.

### REMOVE-#3 — Drive-enabled / Home-enabled stubs in Google integration

**Why.** Columns in Postgres (`drive_enabled`, `home_enabled`) without code wiring (`pkg/google/tools.go:43-46`). Confuses contributors; hidden tech debt.

**Change.** Either ship Drive properly (it's mostly there; `pkg/google/drive/drive.go` exists for helpers but `ExecuteTool` doesn't dispatch `drive_*`) or remove the columns in a migration. Recommend ship Drive — it's close.

### REMOVE-#4 — DeepSearch package (no-op)

**Why.** `pkg/services/memorystore/deepsearch/client.go:31-44` is a literal no-op. The `Agent` for query expansion exists but is unused.

**Change.** Either finish it (ADD-#11 chunking + iterative retrieval is the proper version) or delete the package.

### SIMPLIFY-#5 — `useSubjectGraph` ghost hook and other phantom code

`LayoutSelector.tsx:11-14` references an absent hook. `pull-dittobench-testdata.sh` references a path the plan says is deleted. Clean-up. Small, high-honesty.

### REMOVE-#6 — "Smart home for your agents" where it implies orchestration we don't ship

**Why.** Marketing copy ("organizations, agents, people, projects, tasks" — `ProductShowcase.astro`) implies multi-agent orchestration with first-class organizations. We don't ship that today; ADD-#5 fixes it but until then we are over-claiming.

**Change.** Until §3 ADD-#5 lands, replace the hero with the PRODUCT.md headline ("Memory, tuned to the way you think") and lead with the _honest_ Ditto: the persistent memory graph with MCP. Re-introduce the agent-home framing the day ADD-#5 ships.

---

## §6 Differentiation Matrix

| Product                   | Altitude                                                                               | Primary buyer                                                  | Moat                                                                                                  | The one demo that wins                                                           | Weakness Ditto exploits                                                          |
| ------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **Ditto**                 | App + Memory OS (workspace + portable graph + MCP server + MCP client + voice + bench) | Prosumer → SMB → developer (MaaS); enterprise post Team-Memory | Trained MLP retrieval over KG overlay; MCP-first interop; portable passport; SN118 incentive flywheel | Same memory queried by Claude, Cursor, and ChatGPT via MCP, with org-level audit | —                                                                                |
| **Quasar (SN24)**         | Model layer (2M-context, kernel tournament)                                            | Model API customers (Ayles Flow design partner)                | Sandbox-verified kernel performance + token throughput                                                | "The model never forgets" — pass 1M tokens, get coherent answers                 | No workspace, no user graph, no agent interop                                    |
| **Hippius (SN75)**        | Storage (S3-compatible decentralized)                                                  | Devs needing sovereign storage                                 | Substrate-anchored economic security; 400+ miners                                                     | "Store object, get back object — but on chain"                                   | No memory semantics, no retrieval, no graph                                      |
| **Engram**                | Memory framework                                                                       | Indie devs                                                     | Open-source mindshare                                                                                 | Drop-in to LangChain memory                                                      | No UI, no MCP, no graph                                                          |
| **Nori**                  | Memory infra                                                                           | Devs                                                           | Embeddings + recall                                                                                   | Quick start                                                                      | No graph, no portability, no governance                                          |
| **mem0**                  | Memory API                                                                             | Devs                                                           | Funding, brand, simple API                                                                            | `mem.add()` + `mem.search()` in 4 lines                                          | No KG overlay, no trained reranker, no portability layer, no user-facing surface |
| **Letta (MemGPT)**        | Memory framework                                                                       | Devs / research                                                | Academic credibility, "MemGPT paper"                                                                  | Hierarchical context, archival/working memory                                    | No KG, no MCP, no portability, no end-user product                               |
| **Pieces**                | Device-level capture                                                                   | Devs                                                           | Local-first capture                                                                                   | Snippet capture across IDEs                                                      | No graph, no MCP, no governance, no portability                                  |
| **Rewind**                | Device-level capture                                                                   | Prosumer                                                       | Always-on recording on Mac                                                                            | "Find the email I read yesterday"                                                | macOS-only, no graph, no agent interop, privacy-heavy                            |
| **Personal.ai**           | Personal memory                                                                        | Prosumer                                                       | "Train your AI on you" framing                                                                        | Talking head trained on user voice                                               | No agent interop, no MCP, no developer surface                                   |
| **Recall**                | Note-taking + memory                                                                   | Knowledge worker                                               | Browser capture + summarization                                                                       | YouTube summary into searchable notes                                            | No graph, no agents, no benchmark                                                |
| **Spiral**                | Personal LLM workflows                                                                 | Prosumer                                                       | Workflow templates                                                                                    | Repeatable text transformations                                                  | No memory, no graph                                                              |
| **ChatGPT native memory** | App-level                                                                              | Existing OpenAI users                                          | Distribution                                                                                          | "Remember that I'm vegetarian"                                                   | App-locked, opaque, non-portable, no graph                                       |
| **Claude native memory**  | App-level (projects)                                                                   | Existing Anthropic users                                       | Distribution                                                                                          | Project files persistent across chats                                            | App-locked, no portability                                                       |
| **Gemini native memory**  | App-level (Workspace)                                                                  | Existing Workspace users                                       | Distribution + Workspace integration                                                                  | "Remember from Gmail"                                                            | App-locked, no developer surface, no portability                                 |

### Positioning statement (200 words)

> Ditto is the Memory Operating System for AI. The world is racing to give every AI agent memory — but every memory is locked inside an app: ChatGPT remembers things that ChatGPT can use; Claude has projects only Claude can read; Gemini knows your Workspace only inside Gemini. Ditto inverts that. Your memory lives in a single, portable, governed graph that any agent — Claude, Cursor, ChatGPT, custom — can query through Model Context Protocol. The graph is yours: exportable to a signed Passport, encryptable on sovereign storage (Hippius SN75), and routable to long-context inference (Quasar SN24) when context demands it. The retrieval is measurable: Ditto publishes a public benchmark, runs a Bittensor subnet (SN118) that rewards miners for retrieval quality on hidden adversarial sets, and ships its trained reranker into the product on a fortnightly cadence. The buyer is anyone who has more than one AI tool in their workflow and notices, painfully, that none of them remember each other. The moat is the graph itself, the MCP surface that makes it useful, and the benchmark that proves it. Ditto is the neutral home memory was always meant to have.

---

## §7 Go-to-Market Narratives, Per Persona

### Solo prosumer / "second brain" user

> You already have a second brain. It's just scattered across ChatGPT, Notion, Apple Notes, your inbox, and that one voice memo from October. Ditto is the place that finally remembers across all of it. Send a thought, drop a file, or talk to it on a walk — Ditto turns the messy stream of your life into a memory graph you can ask anything of. And if you want to use Claude or ChatGPT or Cursor instead of Ditto's chat, fine — they can read the same memory through Ditto's MCP server, with you in charge. When you want to leave, Ditto exports a signed Passport you can carry to any other tool. Today, $0.10 per 1,000 messages remembered. Five minutes to set up. Use it for a week and you will not go back to typing the same context into a new chat. **Anchor features:** Memory Passport (ADD-#2), Browser extension (ADD-#8), Mobile capture (ADD-#14). **Differentiator vs. ChatGPT memory:** yours, and portable.

### Indie developer / agent-builder using Claude/Cursor/Codex via MCP

> Your agents are useless on a clean machine. Every Cursor session starts from zero. Every Claude conversation forgets the last one. Ditto fixes that with one line in your MCP config — your agents now share a memory graph that survives across sessions, machines, tools, and even models. Save a snippet from a code review, ask Claude two days later, ask Cursor two weeks later, get the same context. The graph is reranked by an actual trained model (publicly evaluated against LongMemEval), not vanilla cosine top-K. Scoped keys let you give Codex one slice and Claude another. Free tier for personal use; $0.10 / 1K reads for production. **Anchor features:** MaaS API (ADD-#1), Per-MCP-key scopes (ADD-#10), Public benchmark (ADD-#7). **Differentiator vs. mem0:** measurable retrieval quality + agent-native MCP interop.

### SMB owner (5–50 employees) running operations through agents

> Your team uses ChatGPT, Claude, Notion AI, three Cursor seats, and a Slack bot or two — and none of them know what the others know. Sarah onboards a customer in ChatGPT; David follows up in Claude; the next person to look has to read every thread to catch up. Ditto is the shared memory layer that fixes that. Every agent on your team writes to and reads from one organizational graph, with per-person provenance, role-based access, and an audit log. Connect Google Workspace and Ditto silently indexes the team's docs, calendar, and email into the same graph. Live mode auto-joins your meetings, diarizes speakers, and writes action items as tasks. $20/seat/month. **Anchor features:** Team Memory + RBAC (ADD-#5), Auto-index Google + Calendar auto-join (ADD-#9). **Differentiator vs. ChatGPT Team:** cross-vendor (every agent, not just ChatGPT) + auditable.

### Mid-market / enterprise buyer (security, compliance, ROI)

> Your knowledge workers each use 4–7 AI tools a day. Every tool is a separate compliance surface, a separate data-residency question, a separate memory the user is silently teaching. Ditto is a single, governed memory layer for AI across your stack — SAML SSO, SCIM, BYO-KMS, audit log, per-key scopes, sovereign storage on Hippius (decentralized, EU-friendly), and a portable export your DPO can audit at any time. Memory Passport satisfies GDPR Article 20 (data portability) and the "right to be forgotten" with per-memory, per-user, per-team deletion endpoints. ROI: every retrieved memory saves a re-paste, a re-read, a re-explanation; aggregate against your team's prompt counts and the math is straightforward. **Anchor features:** Org / RBAC / audit (ADD-#5), SSO + SCIM + BYO-KMS (ADD-#15), Hippius sovereign tier (ADD-#4). **Differentiator vs. native ChatGPT Enterprise memory:** vendor-neutral, exportable, sovereign-storage-optional.

### Bittensor-native investor / SN118 stakeholder

> SN118 is the only Bittensor subnet that ships into a real consumer product. Every tempo, miners compete on a measurable memory benchmark (DittoBench), validators score against hidden adversarial sets, and the winning retrieval models get folded into Ditto's MLP reranker — which then serves real users at assistant.heyditto.ai. The flywheel: real users generate retrieval telemetry → fixtures grow → mining gets harder → reranker quality goes up → users stick. SN24 (Quasar) is a long-context model backend Ditto routes to; SN75 (Hippius) is a storage tier Ditto offers. SN118's job is the memory-quality layer between them. Alpha-token utility is not vague — it tracks measurable retrieval improvements that ship into production. We publish per-miner `(public_mean, canary_mean, discount)` weekly and a public leaderboard at bench.heyditto.ai. **Anchor features:** SN118 redesign + leaderboard (ADD-#6), Quasar routing (ADD-#3), Hippius storage (ADD-#4). **Differentiator vs. other subnets:** the only one with a shipping consumer product attached.

### Generalist VC

> 4 billion knowledge workers will, within 3 years, each use 5+ AI tools that all need to remember them. Today, none of those tools talk to each other; tomorrow, every one of them will demand a shared memory layer or lose the user. That layer cannot be owned by OpenAI, Anthropic, or Google — for the same reason no platform-neutral identity provider can be owned by a single platform. Ditto is the only company building that layer with (a) a shipping product, (b) a real graph data model with a trained retrieval ranker, (c) the agent-interop standard (MCP) already wired in, (d) a Bittensor subnet creating a public benchmark and emission-tied incentive, (e) a portability story (Passport) that flips lock-in upside down. TAM: every team that uses more than one AI tool — i.e. eventually everyone. Moat: graph data + portability + benchmark + MCP-first + Bittensor flywheel. Why now: MCP went from spec to default-ship in Claude, Cursor, Codex within 9 months; the substrate is here. Why this team: Omni Aura has been building this graph since before MCP existed. **Differentiator vs. mem0:** vertical product + benchmark + Bittensor incentive. **Differentiator vs. ChatGPT memory:** neutral, portable, governed.

---

## §8 Risk Register

Top 8 risks, ranked by probability × impact, with mitigations.

| #   | Risk                                                                                                                                       | P × I                 | Mitigation                                                                                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **A hyperscaler ships equivalent cross-app memory natively** (OpenAI Connectors, Anthropic Projects expanding, Google Workspace AI memory) | High × High           | Position from day one as _neutral and portable_. Memory Passport (ADD-#2) makes lock-in narratives backfire on hyperscalers; SOC2/EU/sovereign-storage moves into geographies hyperscalers struggle with.                                                                                      |
| 2   | **mem0 or Letta become the de-facto open-source memory framework** before Ditto's MaaS launches                                            | High × High           | Ship MaaS (ADD-#1) within Q3; publish the benchmark (ADD-#7) with reproducible Ditto-on-top numbers; release an OSS SDK that wraps the API so framework-mindshare folks can still adopt it.                                                                                                    |
| 3   | **MCP spec change obsoletes current MCP server shape** (Anthropic owns the spec)                                                           | Medium × High         | Stay an Anthropic-friendly contributor; keep `pkg/mcp/server.go` thin with `mark3labs/mcp-go` as the protocol layer; abstract transport vs business logic so a spec migration is a 1-week swap, not a rewrite. Also: build out non-MCP API (ADD-#1) so MCP is one of several front doors.      |
| 4   | **SN118 emissions get de-prioritized** by Bittensor's emission-policy changes                                                              | Medium × High         | Fix the rubric mismatches (ADD-#6) before the next emission policy debate so SN118's scoring is publicly auditable and clearly superior to peer subnets. Tie validator math directly to a benchmark non-Bittensor researchers will cite.                                                       |
| 5   | **Privacy / breach incident** (memory data is uniquely sensitive — therapy notes, finances)                                                | Medium × Catastrophic | Land per-user encryption keys (Passport key, ADD-#2). Per-memory ACL and audit log (ADD-#5). Pre-publish a security model document. Run a third-party pentest _before_ announcing Team tier. Make "Sovereign storage on Hippius" (ADD-#4) a default for any user who turns on enterprise mode. |
| 6   | **Quasar (SN24) or Hippius (SN75) reposition as full-stack competitors** rather than substrate                                             | Medium × Medium       | Move first: integrate them as backends _publicly_. Cross-promote (Ditto users → Hippius bytes → SN75 emissions → SN75 stakers also evaluating Ditto). Co-marketing makes a re-position hostile.                                                                                                |
| 7   | **Free-tier abuse / margin collapse** (the existing margin is already negative per `userstats.md`)                                         | Medium × Medium       | Pivot to PAYG with hard credit caps (MODIFY-#8); cap free tier embeddings/month; the MaaS API model (ADD-#1) is volume-priced and self-rate-limits.                                                                                                                                            |
| 8   | **Engineering bandwidth: team is small; this roadmap is large**                                                                            | High × High           | Aggressively REMOVE (§5). Image gen, personality insights, deepsearch dead code, dual partner pages are all attention sinks. Outsource non-core surfaces (browser extension to contractor).                                                                                                    |

---

## §9 Prioritized Roadmap — Top 10 Things to Do, In Order (Q3 + Q4 2026)

This is a single ranked list. It is opinionated. Where I made a call, the reasoning is in one sentence.

| #   | Action                                                                                                                                                         | Why this, why now (1 sentence)                                                                                                   | Owner                           | Success metric                                                                                             | Kill criterion                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 1   | **Reposition publicly** as "the Memory OS for AI" + replace marketing surfaces that overclaim orchestration; commit to honesty pass §1.11 + §5                 | Without an honest, defensible altitude, every later move is fighting last quarter's framing.                                     | Product + growth                | Landing site re-launch shipped; positioning statement (§6) repeatable in user/investor interviews          | If new visitors fail to articulate the positioning back in user tests after 30 days, the framing is still wrong. |
| 2   | **Ship Memory-as-a-Service API + TS/Python SDKs** (ADD-#1)                                                                                                     | mem0 and Letta are racing for this slot; Ditto already has the better backend but no developer can use it without MCP.           | Backend + DX                    | 50 paying API customers @ avg $50/mo within 90 days of GA                                                  | < 20 paying / $50 after 12 weeks → MaaS isn't the right line item.                                               |
| 3   | **Ship Memory Passport** (ADD-#2)                                                                                                                              | Cheapest differentiator in the roadmap; the _one_ feature no competitor can copy without abandoning their lock-in.               | Backend + frontend              | 25% of MAU export within 60 days; press coverage in at least 2 of {HN front page, TechCrunch, Stratechery} | < 5% MAU export after 60 days.                                                                                   |
| 4   | **Fix SN118 incentive design + ship public DittoBench leaderboard** (ADD-#6, MODIFY-#7)                                                                        | Today the validator math doesn't match the rubric; this is a credibility time-bomb.                                              | Subnet ops + backend            | Active miner count ≥ 15; alpha token holders ≥ 1.5x; HN/Twitter post explaining the rubric                 | Miner count stays < 5 after 60 days.                                                                             |
| 5   | **Wire Quasar (SN24) as a long-context route + Hippius (SN75) as a storage tier** (ADD-#3, ADD-#4)                                                             | Two competitive narratives neutralized + the most Bittensor-native story in Web3-AI.                                             | Backend + partnerships          | At least 5% of long-context queries route to Quasar; 100 GB of Ditto bytes on Hippius within 60 days       | Either integration crosses latency/cost thresholds → roll back to default backend, retain partnership channel.   |
| 6   | **Ship Team Memory + Organizations + RBAC + audit log** (ADD-#5)                                                                                               | The single biggest revenue unlock; we cannot sell to teams today because we have no team data model.                             | Backend + frontend              | 10 paying teams (avg 6 seats) within 90 days of beta                                                       | Zero teams convert within 60 days → team isn't yet the buyer; back to prosumer.                                  |
| 7   | **Onboarding rewrite + Memory-network visualization upgrade** (MODIFY-#1, MODIFY-#2)                                                                           | Activation is currently the worst-leak point; the graph viz is also our best demo surface.                                       | Product + frontend              | Trial → 7-day-retained conversion +50% (baseline: derive from current cohort data)                         | < 25% lift after 30 days.                                                                                        |
| 8   | **Ship browser extension** (ADD-#8) + per-key MCP scopes (ADD-#10) + chunking pipeline (ADD-#11) — three small wins together                                   | Each is high-leverage individually and low-cost; together they close the "capture frequency + governance + recall quality" loop. | Backend + frontend + contractor | Extension installs ≥ 15% of MAU; > 30% of new keys are scoped; LongMemEval recall@5 +5pp                   | Extension installs < 5% AND chunking shows no recall lift → revisit.                                             |
| 9   | **Publish public memory benchmark** (ADD-#7) with Ditto on top, monthly                                                                                        | Differentiation must be measured; this is the easiest credible move once §1.11 lands.                                            | Backend + growth                | Top-3 on LongMemEval-extended; ≥ 1 external citation/month                                                 | Three consecutive months not top-3 → pivot back to MLP retraining.                                               |
| 10  | **Cut the dilution: image generation, personality insights, dead "DeepSearch", phantom hooks, OpenClaw/Hermes as separate pages, pricing reconciliation** (§5) | Every kept distraction is engineering attention not spent on §1-9; the team is too small to carry dead weight.                   | Tech lead + product             | Lines-of-code removed; one consolidated pricing page live; zero referenced-but-absent identifiers in CI    | A removal causes > 5% drop in any retention metric → restore that one item only.                                 |

**What is intentionally NOT in the top 10.** Local-first memory tier (ADD-#12), workflow automations (ADD-#13), full mobile capture sprint (ADD-#14), SSO+SCIM (ADD-#15). All are real, but they are _Q1/Q2 2027 candidates_. The roadmap above already exceeds a 6-month engineering budget for a small team; over-stuffing it guarantees nothing ships well.

---

## Appendix A — Concrete file paths to fix in week 1 (clean-up before strategy)

```
1.  /home/tetra/projects/backend/pkg/services/memorystore/deepsearch/client.go:31-44   # delete or finish
2.  /home/tetra/projects/backend/pkg/mcp/resources.go:185-197                          # bump MaxResultsPerQuery to match handler caps
3.  /home/tetra/projects/backend/pkg/google/tools.go:43-46                             # wire drive_enabled + decide on home_enabled
4.  /home/tetra/projects/ditto-app/src/components/LayoutSelector.tsx:11-14             # remove phantom useSubjectGraph reference
5.  /home/tetra/projects/backend/scripts/pull-dittobench-testdata.sh                   # repoint to ditto-subnet per plan
6.  /home/tetra/projects/ditto-subnet/go/cmd/validator/score.go:85-114,134-137         # match published rubric
7.  /home/tetra/projects/ditto-subnet/go/bittensor/aggregate.go:137-146                # decide WTA vs proportional and align docs
8.  /home/tetra/projects/ditto-app/src/screens/{OpenClawConnect,HermesConnect}.tsx     # collapse into ConnectShell with client menu
9.  /home/tetra/projects/landing-astro/src/pages/pricing.astro + src/content/docs/subscription.md + Stripe tier names # one pricing story
10. /home/tetra/projects/backend/cmd/dittobench/COVERAGE_MATRIX.md (if it returns) → link to ditto-subnet canonical
```

## Appendix B — Where each ADD/MODIFY/REMOVE shows up in the roadmap

- ADD-#1 → Roadmap #2
- ADD-#2 → Roadmap #3
- ADD-#3, #4 → Roadmap #5
- ADD-#5 → Roadmap #6
- ADD-#6 → Roadmap #4
- ADD-#7 → Roadmap #9
- ADD-#8, #10, #11 → Roadmap #8
- ADD-#9 → folded into Roadmap #6 (Team) for SMB story
- ADD-#12, #13, #14, #15 → 2027
- MODIFY-#1, #2 → Roadmap #7
- MODIFY-#3, #4, #5, #6, #8, #9 → folded into Roadmaps #2/#6/#10
- MODIFY-#7 → Roadmap #4
- REMOVE/SIMPLIFY all → Roadmap #10

— end —
