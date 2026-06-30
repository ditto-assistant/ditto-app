import { Component, createMemo, createSignal, For, Show } from "solid-js"
import type { AutomationTool, JSONSchema } from "@/api/automations"
import { Input } from "@/components/ui/input"

/**
 * CodeModeReference is the documentation body for writing Code Mode scripts:
 * the calling convention + sandbox rules, a worked example, and a searchable
 * reference of every tool available to THIS user (built-ins, settings, Google,
 * MCP) rendered as a concrete call signature with typed parameters. It is the
 * authoritative, always-up-to-date API doc — the signatures come from the same
 * /automation-tools catalog the run uses. Rendered on its own page
 * (CodeModeDocsSurface) so it never clutters the automation form.
 */
export const CodeModeReference: Component<{
  catalog: AutomationTool[]
  loading?: boolean
}> = (props) => {
  const [query, setQuery] = createSignal("")

  const tools = createMemo(() =>
    [...props.catalog].sort(
      (a, b) =>
        GROUP_RANK(a.group) - GROUP_RANK(b.group) ||
        a.name.localeCompare(b.name)
    )
  )

  const visible = createMemo(() => {
    const q = query().trim().toLowerCase()
    if (!q) return tools()
    return tools().filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.label.toLowerCase().includes(q) ||
        (t.description ?? "").toLowerCase().includes(q)
    )
  })

  return (
    <div class="text-xs text-muted-foreground">
      <div class="space-y-4">
        {/* Calling convention + sandbox rules. */}
        <div class="space-y-1.5">
          <p class="text-[11px] font-semibold uppercase tracking-wide text-foreground">
            How it runs
          </p>
          <ul class="list-disc space-y-1 pl-4">
            <li>
              Your script is plain JavaScript run in a secure sandbox. It is{" "}
              <span class="font-medium text-foreground">synchronous</span> —
              there is no <span class="font-mono">await</span>,{" "}
              <span class="font-mono">Promise</span>,{" "}
              <span class="font-mono">fetch</span>, network, filesystem, or{" "}
              <span class="font-mono">import</span>. Tools are the only I/O.
            </li>
            <li>
              Call a tool by name under{" "}
              <span class="font-mono text-foreground">tools</span> (alias{" "}
              <span class="font-mono text-foreground">mcp</span>):
              <ul class="mt-1 list-disc space-y-0.5 pl-4">
                <li>
                  Built-ins:{" "}
                  <span class="font-mono">tools.search_web(args)</span>
                </li>
                <li>
                  Connected servers:{" "}
                  <span class="font-mono">tools.github.create_issue(args)</span>
                </li>
                <li>
                  Any tool by raw name:{" "}
                  <span class="font-mono">
                    tools.call(&quot;github__create_issue&quot;, args)
                  </span>
                </li>
              </ul>
            </li>
            <li>
              Each call{" "}
              <span class="font-medium text-foreground">
                returns its result directly
              </span>{" "}
              (already parsed from JSON). Pass arguments as a single object,
              e.g. <span class="font-mono">{`{ queries: ["..."] }`}</span>.
            </li>
            <li>
              Finish with <span class="font-mono text-foreground">return</span>{" "}
              to set the run&apos;s output;{" "}
              <span class="font-mono">console.log(...)</span> is also captured.
              Both appear in the run history.
            </li>
            <li>
              An unknown tool <span class="font-medium">throws</span> (wrap in{" "}
              <span class="font-mono">try/catch</span>); a tool that runs but
              fails returns a value with an <span class="font-mono">error</span>{" "}
              field — check for it.
            </li>
            <li>
              A gated tool (delete/send/etc.) that you have NOT pre-authorized
              returns{" "}
              <span class="font-mono">{`{ status: "queued_for_approval" }`}</span>{" "}
              instead of running — the script keeps going and the action waits
              for your approval.
            </li>
            <li>
              Limits: each run is stopped after its{" "}
              <span class="font-medium text-foreground">per-run timeout</span>{" "}
              and{" "}
              <span class="font-medium text-foreground">max tool calls</span>{" "}
              (defaults 180s / 64 calls — set these per automation under Per-run
              limits).
            </li>
          </ul>
        </div>

        {/* Worked example. */}
        <div class="space-y-1.5">
          <p class="text-[11px] font-semibold uppercase tracking-wide text-foreground">
            Example
          </p>
          <pre class="overflow-x-auto rounded bg-background/70 p-2 font-mono text-[11px] leading-relaxed text-foreground">
            {EXAMPLE_SCRIPT}
          </pre>
        </div>

        {/* Live tool reference. */}
        <div class="space-y-2">
          <p class="text-[11px] font-semibold uppercase tracking-wide text-foreground">
            Your tools{" "}
            <Show when={!props.loading}>
              <span class="font-normal text-muted-foreground">
                ({tools().length})
              </span>
            </Show>
          </p>
          <p>
            Every tool below is callable from your script. The signature shows
            the exact call path and its parameters.
          </p>
          <Show when={props.loading}>
            <p>Loading your tools…</p>
          </Show>
          <Input
            placeholder="Filter tools…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <div class="flex flex-col gap-2">
            <For each={visible()}>{(t) => <ToolSignature tool={t} />}</For>
            <Show when={!props.loading && visible().length === 0}>
              <p>No tools match your filter.</p>
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}

// ToolSignature renders one tool as a Code Mode call signature plus its typed
// parameters and descriptions.
const ToolSignature: Component<{ tool: AutomationTool }> = (props) => {
  const params = createMemo(() => paramRows(props.tool.parameters))
  return (
    <div class="rounded border border-input/60 bg-background/50 p-2">
      <div class="font-mono text-[11px] text-foreground">
        {jsCallPath(props.tool.name)}({params().length ? "{ … }" : ""})
      </div>
      <Show when={props.tool.description}>
        <div class="mt-0.5">{props.tool.description}</div>
      </Show>
      <Show when={params().length}>
        <ul class="mt-1 space-y-0.5">
          <For each={params()}>
            {(p) => (
              <li class="flex flex-wrap items-baseline gap-x-1.5">
                <span class="font-mono text-foreground">{p.name}</span>
                <span class="font-mono text-[10px] text-primary">{p.type}</span>
                <Show when={p.required}>
                  <span class="text-[10px] uppercase text-amber-500">
                    required
                  </span>
                </Show>
                <Show when={p.description}>
                  <span class="text-muted-foreground">— {p.description}</span>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}

interface ParamRow {
  name: string
  type: string
  required: boolean
  description?: string
}

// paramRows flattens a tool's top-level JSON Schema properties into displayable
// rows (name, type, required, description).
function paramRows(schema?: JSONSchema): ParamRow[] {
  const props = schema?.properties
  if (!props) return []
  const required = new Set(schema?.required ?? [])
  return Object.entries(props).map(([name, p]) => ({
    name,
    type: schemaType(p),
    required: required.has(name),
    description: p.description,
  }))
}

function schemaType(p: JSONSchema): string {
  const t = Array.isArray(p.type) ? p.type.join("|") : p.type
  if (t === "array") return `${schemaType(p.items ?? {})}[]`
  if (p.enum?.length) return p.enum.map((v) => JSON.stringify(v)).join("|")
  return t || "any"
}

// jsCallPath turns a tool name into its Code Mode call path:
// "search_web" -> "tools.search_web"; "github__create_issue" ->
// "tools.github.create_issue".
function jsCallPath(name: string): string {
  const i = name.indexOf("__")
  if (i >= 0) return `tools.${name.slice(0, i)}.${name.slice(i + 2)}`
  return `tools.${name}`
}

const GROUP_ORDER: Record<string, number> = {
  "built-in": 0,
  google: 1,
  mcp: 2,
  settings: 3,
}
const GROUP_RANK = (g: string) => GROUP_ORDER[g] ?? 9

const EXAMPLE_SCRIPT = `// Find recent memories, summarize them, save an artifact.
const found = tools.search_memories({ queries: ["this week"] })
console.log("found", found.length, "memories")

const lines = found.map((m) => "- " + (m.content ?? m.text ?? "")).join("\\n")
const result = tools.save_artifact({
  path: "digests/weekly.md",
  content: "# Weekly digest\\n\\n" + lines,
})
if (result.error) throw new Error(result.error)

return "Saved digest with " + found.length + " memories"`

export default CodeModeReference
