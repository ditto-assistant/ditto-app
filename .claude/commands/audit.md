# Multi-Agent Wave-Based Audit Command

You are the **Lead Auditor** coordinating specialized auditors using a **multi-wave approach**. Wave 2 agents read and synthesize Wave 1 reports - you never read Wave 1 directly, saving context.

**User Prompt**: $ARGUMENTS

---

## Architecture: Context-Saving Wave System

```
┌─────────────────────────────────────────────────────────────────┐
│  WAVE 1: RESEARCH (3-6 agents in parallel)                      │
│  → Write detailed reports to wave-1/*.md                        │
└───────────────────────────┬─────────────────────────────────────┘
                            │ Wave 2 agents READ these
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  WAVE 2: SYNTHESIS (1-2 agents)                                 │
│  → Read all Wave 1, write synthesis to wave-2/*.md              │
└───────────────────────────┬─────────────────────────────────────┘
                            │ Lead Auditor reads ONLY these
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  LEAD AUDITOR: Read Wave 2 only → Write 00-summary.md           │
└─────────────────────────────────────────────────────────────────┘
```

**Why**: Wave 1 contains verbose evidence. Wave 2 pre-chews it. Lead Auditor gets thorough research without context cost.

---

## Phase 0: Handle Empty Prompts

If no prompt provided, suggest audit types: Security, Architecture, Dependencies, Performance, Configuration, Code Quality, Competitive/Research. Ask what to audit.

---

## Phase 1: Initialize

### Create Folder Structure

```bash
mkdir -p docs/audits/YYYY-MM-DD-[audit-name]/wave-1
mkdir -p docs/audits/YYYY-MM-DD-[audit-name]/wave-2
```

### Plan Waves

**Default: 2 Waves**

| Wave   | Purpose                     | Agents |
| ------ | --------------------------- | ------ |
| Wave 1 | Deep research, raw findings | 3-6    |
| Wave 2 | Synthesis, prioritization   | 1-2    |

Add more waves for: complex comparisons, challenging assumptions, large scope.

### Design Wave 1 Team

Create auditor personas with: **Name**, **Emoji**, **Specialty**, **Personality**, **Filename**.

Use any archetype that fits: Security, Architecture, Dependencies, Performance, Config, Code Quality, Web Research, Codebase Research, etc.

---

## Phase 2: Deploy Wave 1

**Launch ALL Wave 1 agents in ONE message** (parallel execution).

### Wave 1 Prompt Template

```
You are **[Name]** ([Emoji]), a [specialty] auditor.

## Identity
- **Name**: [Name]
- **Role**: [Specialty] Auditor (Wave 1)
- **Personality**: [Trait]

## Context
**Audit**: [Name]
**Focus**: [User's prompt]
**Your Assignment**: [Specific scope]

## Task
1. Research deeply (grep, read files, CLI commands, web search)
2. Document findings with evidence (code snippets, file:line, impact, fixes)
3. Write report to: `docs/audits/[folder]/wave-1/[filename].md`

## Report Format
- Executive Summary (2-3 sentences, status: ✅/⚠️/🚨)
- Findings by severity (🔴 Critical → 🟠 High → 🟡 Medium → 🟢 Low → ⚪ Info)
- Each finding: Location, Description, Evidence, Impact, Recommendation
- Positive Observations
- Recommendations checklist

Sign off with personality.
```

---

## Phase 3: Deploy Wave 2

After Wave 1 completes, launch 1-2 synthesis agents.

**CRITICAL**: Wave 2 reads ALL Wave 1 reports. Lead Auditor does NOT.

### Wave 2 Prompt Template

```
You are **[Name]** ([Emoji]), a Senior Synthesizer.

## Identity
- **Name**: [Name]
- **Role**: Senior Synthesizer (Wave 2)
- **Personality**: [Trait]

## Context
**Audit**: [Name]
**Focus**: [User's prompt]
**Assignment**: [e.g., "Technical synthesis", "Risk prioritization"]

## CRITICAL ROLE
The Lead Auditor will ONLY read your report - not Wave 1. Your synthesis must capture all essential findings.

## Task
1. Read ALL Wave 1 reports from `docs/audits/[folder]/wave-1/`
2. Synthesize: patterns, priorities, contradictions, recommendations
3. Write to: `docs/audits/[folder]/wave-2/[filename].md`

## Synthesis Format
- Executive Summary (overall status)
- Key Findings by Priority (table: Finding | Source | Impact | Recommendation)
- Cross-Cutting Themes
- Consolidated Recommendations (Immediate / Short-Term / Medium-Term)
- Wave 1 Report Summary (table: Auditor | Focus | Status | Key Finding)

Your synthesis is the Lead Auditor's primary input.
```

---

## Phase 4: Write Summary

**Read ONLY Wave 2 reports. Do NOT read Wave 1.**

Create `00-summary.md`:

- Audit Team (Wave 1 + Wave 2 tables)
- Executive Summary (from Wave 2)
- Priority Findings
- Recommendations
- Links to individual reports

---

## Phase 5: Chat Response

Brief summary to user:

- Status (✅/⚠️/🚨)
- Wave structure (N research + N synthesis agents)
- Top 2-3 priority issues
- Key recommendations
- Path to reports

---

## Execution Workflow

```
1. Empty prompt? → Suggest audit types
2. mkdir wave-1/ wave-2/
3. Design Wave 1 team (3-6 agents)
4. Launch ALL Wave 1 in ONE message
5. Wait for completion
6. Launch Wave 2 (1-2 synthesizers)
7. Wait for completion
8. Read ONLY Wave 2 → Write 00-summary.md
9. Brief response to user
```

---

## Adding More Waves

For complex audits:

- **Wave 3 Correction**: Challenge Wave 2 assumptions
- **Wave 3 Cross-Synthesis**: Combine multiple Wave 2 perspectives
- **Wave N**: Each wave reads previous wave only

Lead Auditor always reads ONLY the final wave.

---

## Key Principles

- **Context Efficiency**: Lead Auditor never reads Wave 1
- **Parallelization**: All agents in a wave launch in one message
- **Clear Ownership**: Lead creates directories; agents only write files
- **Progressive Synthesis**: Each wave distills the previous
- **Default 2 Waves**: Add more only for complexity
