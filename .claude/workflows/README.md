# `.claude/workflows/`

Reusable multi-agent **Workflow** scripts — deterministic orchestrations (map → fan-out → verify → fix) that
agents run via the `Workflow` tool. Unlike the prompt-based slash commands in `.claude/commands/`, these are
JavaScript: explicit phases, parallel fan-out, per-item pipelines, and structured (schema-validated) agent
output.

## Running one

From an agent with the `Workflow` tool:

```js
Workflow({ name: "audit-query-guards" }) // run with defaults
Workflow({ name: "audit-query-guards", args: { dryRun: true } }) // report only, no edits
```

Or inline from another workflow: `await workflow("audit-query-guards", { ... })`.

> Workflows spawn many subagents and use a lot of tokens. They only run when you've explicitly opted into
> multi-agent orchestration (e.g. the `ultracode` keyword or asking for a workflow by name).

## Available workflows

| Name                                            | What it does                                                                                                                                                                                                                                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`audit-query-guards`](./audit-query-guards.js) | Audit + fix Solid Query correctness: unguarded `query.data` reads that bubble to a high-level `<Suspense>` (blanking the app), and content surfaces that show an empty state instead of an error on fetch failure. See the "Solid Query" section in [`AGENTS.md`](../../AGENTS.md). |

### `audit-query-guards` args

| Arg       | Default                                     | Meaning                                                                                       |
| --------- | ------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `classes` | `["suspense-guard", "missing-error-state"]` | Which bug classes to audit.                                                                   |
| `targets` | built-in file buckets                       | Override the audited areas — an array of dir/file-glob strings (or `{label, files}` objects). |
| `dryRun`  | `false`                                     | Report confirmed bugs without editing files.                                                  |

Examples:

```js
// Only the error-state class, only the settings modals, report first:
Workflow({
  name: "audit-query-guards",
  args: {
    classes: ["missing-error-state"],
    targets: ["src/components/modals/Settings"],
    dryRun: true,
  },
})
```
