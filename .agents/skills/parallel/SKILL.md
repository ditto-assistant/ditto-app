---
name: parallel
description: Multi-agent wave-based execution for parallelizing complex Ditto tasks across independent subtasks. Use when orchestrating parallel implementation, audits, or coordinated fixes across multiple files or repos.
---

# Parallel Execution

Multi-agent wave-based execution for parallelizing complex tasks across multiple independent agents.

## When to Use

Use this skill when you need to orchestrate multiple `Agent` calls working in parallel on independent subtasks. Common Ditto-scale scenarios:

- **Cross-repo feature implementation** — `backend` API + `ditto-app` UI + `landing-astro` docs, all together
- **Multi-service refactor** — touching every provider under `pkg/services/llm/`
- **Multi-agent audit** — security review, perf review, UX review on the same PR
- **Sweeping fix** — applying the same kind of change to many files

For small, sequential tasks, skip this — just do them inline. The orchestration cost only pays off above ~3 independent units of work.

---

## Core Concepts

### Wave-Based Execution

Work is organized into sequential waves:

- Items **within a wave** are independent and run in parallel
- **Wave N+1** depends on **Wave N** finishing
- Each wave has **exclusive file ownership** — no two agents in the same wave touch the same file

### Dependency Graphs

Build a dependency graph to determine wave structure:

- Files with **no cross-dependencies** can be worked on in parallel
- A file that **imports from** a new file depends on that file being created first
- When in doubt, items touching **different files** are independent

### Agent Roles

| Role | Job |
|---|---|
| **Coordinator** (main agent) | Orchestrates waves, doesn't implement |
| **Workers** | Execute implementation tasks in parallel |
| **Synthesizers** | Aggregate results from previous wave |
| **Reviewers** | Validate work after completion |
| **Adversarial** | Challenge conclusions (for audits) |

---

## Key Principles

1. **Coordinator orchestrates, agents execute** — main agent reads summaries, subagents read source.
2. **Maximize parallelism** — launch all independent work in a **single message** with multiple `Agent` tool uses.
3. **Exclusive ownership** — no file conflicts within a wave.
4. **Token efficiency** — minimize duplicate reads across agents. Each worker should read only its own files.
5. **Verify after, not during** — run builds/tests **once** at the end (per-repo: `bun lint && bun test` for ditto-app, `just xgo test` for backend).

---

## Ditto-Specific Patterns

### Cross-repo feature

```text
Wave 1 (parallel): Bootstrap the contracts
  Worker-1A: Add API types & sqlc query in backend     → backend/pkg/database/turso/query.sql + handler stub
  Worker-1B: Add zod schema + fetch hook in ditto-app  → ditto-app/src/api/<feature>.ts

Wave 2 (parallel): Implementation
  Worker-2A: Implement handler                         → backend/pkg/handlers/<feature>.go
  Worker-2B: Implement UI                              → ditto-app/src/screens/<feature>/

Wave 3: Verification
  Verifier: `just xgo test ./...` in backend, `bun run lint && bun test` in ditto-app
```

### Multi-provider refactor (e.g., add a new field to every LLM provider)

```text
Wave 1 (parallel): One worker per provider directory
  Worker-1A: pkg/services/llm/gemini/
  Worker-1B: pkg/services/llm/claude/
  Worker-1C: pkg/services/llm/openai/
  Worker-1D: pkg/services/llm/mistral/
  Worker-1E: pkg/services/llm/cerebras/

Wave 2: Cross-cutting
  Worker-2A: Update the dispatcher in pkg/services/llm/router.go
  Worker-2B: Update the unit test runner

Wave 3: Verify
  Run xgo test, report failures back to the coordinator
```

### Cross-repo audit

```text
Wave 1 (parallel): Specialized auditors on the same PR
  Auditor-A: Security review                  → reads diff
  Auditor-B: Performance review               → reads diff + profiles in CI logs
  Auditor-C: UX review (ditto-app only)       → reads diff + screenshots
  Auditor-D: Adversarial — challenge each auditor's blind spots

Wave 2: Synthesize
  Synthesizer: Merge findings, dedupe, rank by severity
```

---

## Launch Recipe

Always launch parallel agents in a **single message** with multiple `Agent` tool uses:

```text
<single message>
  Agent(description: "Worker-1A: backend types",      prompt: "<self-contained prompt>")
  Agent(description: "Worker-1B: frontend schema",    prompt: "<self-contained prompt>")
  Agent(description: "Worker-1C: docs draft",         prompt: "<self-contained prompt>")
</single message>
```

If you split them across multiple messages, they will run sequentially.

### Prompt template per worker

```text
Context: <2-3 sentences of project context>
Your file ownership (DO NOT TOUCH OTHER FILES): <list>
What to do: <bullet list>
What to return: <expected report shape, e.g., diff summary, list of edits made>
Verification: <how to know you're done — usually a test command>
```

Always specify file ownership explicitly — otherwise two workers may collide.

---

## Coordinator Checklist

Before launching waves:

- [ ] Built the dependency graph — do you actually have parallelism, or is this sequential?
- [ ] No two workers in the same wave touch the same file
- [ ] Each worker prompt is **self-contained** (assume the subagent has zero context from this conversation)
- [ ] Each worker has a clear "report shape" so the coordinator can stitch results
- [ ] Final wave is verification, not implementation

After each wave:

- [ ] Aggregate results — what landed, what failed
- [ ] Decide whether to proceed to next wave or escalate

---

## Anti-Patterns

❌ **Spawning workers for small tasks** — if each worker has <1 file of work, do it inline.
❌ **Workers that read the entire repo** — narrow the read budget per worker.
❌ **No exclusive ownership** — guaranteed merge conflicts.
❌ **Verifying mid-wave** — build/test once at the end.
❌ **Sequential `Agent` calls in separate messages** — they don't run in parallel.
