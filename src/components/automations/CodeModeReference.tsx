import { Component, createMemo, createSignal, For, JSX, Show } from "solid-js"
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

  // Group the visible tools for sectioned display.
  const grouped = createMemo(() => {
    const byGroup = new Map<string, AutomationTool[]>()
    for (const t of visible()) {
      const arr = byGroup.get(t.group) ?? []
      arr.push(t)
      byGroup.set(t.group, arr)
    }
    return [...byGroup.entries()]
      .sort(([a], [b]) => GROUP_RANK(a) - GROUP_RANK(b))
      .map(([group, items]) => ({
        group,
        label: GROUP_LABELS[group] ?? group,
        items,
      }))
  })

  return (
    <div class="space-y-6 text-sm text-muted-foreground">
      {/* How it runs. */}
      <section class="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
        <h2 class="text-sm font-semibold text-foreground">
          How Code Mode runs
        </h2>
        <ul class="grid gap-2 sm:grid-cols-2">
          <Rule>
            Plain JavaScript in a secure sandbox. It is{" "}
            <Strong>synchronous</Strong> — no <Mono>await</Mono>,{" "}
            <Mono>Promise</Mono>, <Mono>fetch</Mono>, network, files, or{" "}
            <Mono>import</Mono>. Tools are the only I/O.
          </Rule>
          <Rule>
            Each call <Strong>returns its result directly</Strong> (parsed from
            JSON). Pass one object of arguments, e.g.{" "}
            <Mono>{`{ queries: ["…"] }`}</Mono>.
          </Rule>
          <Rule>
            Finish with <Mono>return</Mono> to set the run&apos;s output;{" "}
            <Mono>console.log(…)</Mono> is also captured. Both show in run
            history.
          </Rule>
          <Rule>
            An unknown tool <Strong>throws</Strong> (use <Mono>try/catch</Mono>
            ); a tool that fails returns a value with an <Mono>error</Mono>{" "}
            field.
          </Rule>
          <Rule>
            A gated tool you haven&apos;t pre-authorized returns{" "}
            <Mono>{`{ status: "queued_for_approval" }`}</Mono> and waits for
            your approval — the script keeps going.
          </Rule>
          <Rule>
            Each run stops at its <Strong>timeout</Strong> and{" "}
            <Strong>max tool calls</Strong> (defaults 180s / 64; set per
            automation).
          </Rule>
        </ul>
        <div class="space-y-1">
          <p class="text-xs font-medium text-foreground">Calling a tool</p>
          <pre class="overflow-x-auto rounded-md bg-background/70 p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
            {CALLING_CONVENTION}
          </pre>
        </div>
      </section>

      {/* Worked example. */}
      <section class="space-y-2">
        <h2 class="text-sm font-semibold text-foreground">Example</h2>
        <pre class="overflow-x-auto rounded-md border border-border bg-background/70 p-3 font-mono text-[11px] leading-relaxed text-foreground">
          {EXAMPLE_SCRIPT}
        </pre>
      </section>

      {/* Live tool reference. */}
      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-semibold text-foreground">
            Your tools{" "}
            <Show when={!props.loading}>
              <span class="font-normal text-muted-foreground">
                ({tools().length})
              </span>
            </Show>
          </h2>
          <Input
            placeholder="Filter tools…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            class="h-8 w-full max-w-xs sm:w-56"
          />
        </div>
        <p class="text-xs">
          Every tool below is callable from your script. Each card shows the
          call path, its inputs, and what it returns.
        </p>
        <Show when={props.loading}>
          <p class="text-xs">Loading your tools…</p>
        </Show>
        <For each={grouped()}>
          {(grp) => (
            <div class="space-y-1.5">
              <p class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {grp.label}{" "}
                <span class="font-normal">({grp.items.length})</span>
              </p>
              <div class="grid gap-2 sm:grid-cols-2">
                <For each={grp.items}>{(t) => <ToolSignature tool={t} />}</For>
              </div>
            </div>
          )}
        </For>
        <Show when={!props.loading && visible().length === 0}>
          <p class="text-xs">No tools match your filter.</p>
        </Show>
      </section>
    </div>
  )
}

const Mono: Component<{ children: JSX.Element }> = (props) => (
  <span class="font-mono text-foreground">{props.children}</span>
)
const Strong: Component<{ children: JSX.Element }> = (props) => (
  <span class="font-medium text-foreground">{props.children}</span>
)
const Rule: Component<{ children: JSX.Element }> = (props) => (
  <li class="rounded-md border border-border/60 bg-background/40 px-2.5 py-1.5 text-xs leading-relaxed">
    {props.children}
  </li>
)

// ToolSignature renders one tool as a Code Mode call card: its call path, what
// it does, its typed inputs, and what it returns.
const ToolSignature: Component<{ tool: AutomationTool }> = (props) => {
  const params = createMemo(() => paramRows(props.tool.parameters))
  return (
    <div class="flex flex-col gap-1.5 rounded-md border border-border bg-background/50 p-2.5">
      <code class="break-all font-mono text-[11px] font-medium text-foreground">
        {jsCallPath(props.tool.name)}({params().length ? "{ … }" : ""})
      </code>
      <Show when={props.tool.description}>
        <p class="text-xs leading-snug">{props.tool.description}</p>
      </Show>
      <Show when={params().length}>
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/80">
            Inputs
          </p>
          <ul class="mt-0.5 space-y-0.5">
            <For each={params()}>
              {(p) => (
                <li class="flex flex-wrap items-baseline gap-x-1.5 text-xs">
                  <span class="font-mono text-foreground">{p.name}</span>
                  <span class="font-mono text-[10px] text-primary">
                    {p.type}
                  </span>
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
        </div>
      </Show>
      <Show when={props.tool.returns}>
        <div class="text-xs">
          <span class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/80">
            Returns{" "}
          </span>
          <span class="text-muted-foreground">{props.tool.returns}</span>
        </div>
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
const GROUP_LABELS: Record<string, string> = {
  "built-in": "Memory & web",
  google: "Google Workspace",
  mcp: "Connected MCP servers",
  settings: "App settings",
}

const CALLING_CONVENTION = `tools.search_web({ queries: ["…"] })   // built-in
tools.github.create_issue({ … })       // connected server
tools.call("github__create_issue", {}) // any tool by raw name`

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
