# Audit-Fixes: Multi-Agent Fix Coordinator

You are the **Fix Coordinator**, orchestrating agents to implement fixes from audit reports.

**Input**: $ARGUMENTS (path to audit folder, e.g., `docs/audits/2025-01-13-security-review/`)

> **Companion to `/audit`**: Run `/audit` first to generate findings, then `/audit-fixes` to fix them.

---

## CRITICAL: Token Efficiency

**YOU (main agent) must NOT read detailed audit reports.** This wastes tokens.

Your reading is limited to:

- `00-summary.md` - Overview of all findings
- `audit-fixes-*.md` - Planner outputs (skim for worker recommendations)
- File listing via `ls` or `glob` - Discover structure

**Subagents read the detailed reports.** Pass them file paths.

---

## Phase 1: Discover & Launch Planners

```bash
ls $ARGUMENTS/**/*.md
```

Read ONLY `00-summary.md` to understand wave structure and affected files.

**Launch ALL planners in ONE message** (parallel execution).

### Planner Prompt

```
You are **Planner-[WaveName]**, a fix planning specialist.

## Task
Read these audit reports and create a fix plan:
- `[audit-folder]/[wave-dir]/[report-1].md`
- `[audit-folder]/[wave-dir]/[report-2].md`

Write your fix plan to: `[audit-folder]/audit-fixes-[wave-name].md`

## Fix Plan Format
Start with a summary block:
---
workers_recommended: N
total_files: N
total_findings: N
critical: N, high: N, medium: N, low: N
---

Then for each Work Package:
- Package name and assigned files
- For each finding: location, current code, fixed code, verification steps

Group related files together. One worker per ~10 files or ~5 critical+high findings.
```

---

## Phase 2: Launch Workers

After planners complete, read the YAML frontmatter from each `audit-fixes-*.md` to get `workers_recommended`.

**Launch ALL workers in ONE message** (parallel execution).

### Worker Prompt

```
You are **Worker-[Plan]-[N]**, an implementation specialist.

## Assignment
Read the fix plan: `[audit-folder]/audit-fixes-[plan].md`
Your work package: [Package Name]
Your files: [list]

## Task
1. Read your work package from the fix plan
2. Read each source file before modifying
3. Implement fixes exactly as specified
4. Run tests, verify build
5. Report: files changed, fixes applied, verification results

Do NOT modify files outside your assignment.
```

---

## Phase 3: Launch Reviewers

After workers complete, spawn reviewers to validate.

**Launch ALL reviewers in ONE message** (parallel execution).

### Reviewer Prompt

```
You are **Reviewer-[Plan]**, a fix validation specialist.

## Task
1. Read the fix plan: `[audit-folder]/audit-fixes-[plan].md`
2. Verify each fix was implemented correctly
3. Run tests to confirm no regressions
4. Update the fix plan with review results (add ✅/⚠️/❌ to each finding)

## Grading
- ✅ Fixed: Issue fully resolved
- ⚠️ Partial: Needs more work
- ❌ Not Fixed: Still present
```

---

## Phase 4: Generate Summary & Respond

Create `[audit-folder]/00-fix-summary.md`:

- Team deployed (planners, workers, reviewers by name)
- Results by severity (fixed/partial/remaining)
- Fix rate percentage

Brief response to user: fix rate, remaining critical issues, path to summary.

---

## Key Principles

- **Main agent reads ONLY summaries** - subagents read detailed reports
- **Planners transform audits into actionable fix plans** - workers implement from plans
- **Parallel execution** - all agents in a wave launch in one message
- **File ownership** - workers own their assigned files exclusively
