import { ChevronRight } from "lucide-solid"
import { Component, createMemo, createSignal, For, JSX, Show } from "solid-js"
import type { AutomationTool, JSONSchema } from "@/api/automations"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import { JsCodeBlock } from "./JsCodeBlock"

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
  error?: boolean
  /**
   * Compact mode for the in-form docs side panel: skips the conceptual intro
   * sections (why/how) and renders the tool reference as collapsed,
   * expandable rows instead of always-open cards.
   */
  compact?: boolean
}> = (props) => {
  const t = useT()
  const [query, setQuery] = createSignal("")
  const toolCache = new Map<
    string,
    { tool: AutomationTool; update: (tool: AutomationTool) => void }
  >()

  const stableTool = (next: AutomationTool): AutomationTool => {
    const cached = toolCache.get(next.name)
    if (cached) {
      cached.update(next)
      return cached.tool
    }
    const [source, setSource] = createSignal(next)
    const tool: AutomationTool = {
      get name() {
        return source().name
      },
      get label() {
        return source().label
      },
      get group() {
        return source().group
      },
      get description() {
        return source().description
      },
      get parameters() {
        return source().parameters
      },
      get returns() {
        return source().returns
      },
      get requiresApproval() {
        return source().requiresApproval
      },
    }
    toolCache.set(next.name, { tool, update: setSource })
    return tool
  }

  const tools = createMemo(() => {
    const next = [...props.catalog]
      .map(stableTool)
      .sort(
        (a, b) =>
          GROUP_RANK(a.group) - GROUP_RANK(b.group) ||
          a.name.localeCompare(b.name)
      )
    const live = new Set(next.map((tool) => tool.name))
    for (const name of toolCache.keys())
      if (!live.has(name)) toolCache.delete(name)
    return next
  })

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
  const groupCache = new Map<
    string,
    {
      group: { group: string; label: string; items: AutomationTool[] }
      update: (value: { label: string; items: AutomationTool[] }) => void
    }
  >()
  const grouped = createMemo(() => {
    const byGroup = new Map<string, AutomationTool[]>()
    for (const t of visible()) {
      const arr = byGroup.get(t.group) ?? []
      arr.push(t)
      byGroup.set(t.group, arr)
    }
    const next = [...byGroup.entries()]
      .sort(([a], [b]) => GROUP_RANK(a) - GROUP_RANK(b))
      .map(([group, items]) => {
        const value = {
          label: GROUP_LABELS[group] ? t(GROUP_LABELS[group]) : group,
          items,
        }
        const cached = groupCache.get(group)
        if (cached) {
          cached.update(value)
          return cached.group
        }
        const [source, setSource] = createSignal(value)
        const stable = {
          group,
          get label() {
            return source().label
          },
          get items() {
            return source().items
          },
        }
        groupCache.set(group, { group: stable, update: setSource })
        return stable
      })
    const live = new Set(next.map((group) => group.group))
    for (const group of groupCache.keys())
      if (!live.has(group)) groupCache.delete(group)
    return next
  })

  return (
    <div class="space-y-6 text-sm text-muted-foreground">
      <Show when={!props.compact}>
        {/* Why it scales — Code Mode vs. pure tool-calling. */}
        <section class="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
          <h2 class="text-sm font-semibold text-foreground">
            <T>Why Code Mode scales to many tools</T>
          </h2>
          <p class="text-xs leading-relaxed">
            <T>With</T>{" "}
            <Strong>
              <T>pure tool-calling</T>
            </Strong>
            <T>, the model is handed the full schema of</T>{" "}
            <em>
              <T>every</T>
            </em>{" "}
            <T>
              connected tool on every turn and takes one model round-trip per
              call. As your connected apps and MCP servers grow into the dozens
              or hundreds, that prompt balloons, gets slower, and costs more.
              Multi-step work also means many back-and-forth turns.
            </T>
          </p>
          <p class="text-xs leading-relaxed">
            <Strong>
              <T>Code Mode flips this.</T>
            </Strong>{" "}
            <T>The agent</T>{" "}
            <Strong>
              <T>discovers only the tools it needs</T>
            </Strong>{" "}
            <T>
              and calls them by writing one script. Many tool calls, loops, and
              filtering run inside a single sandboxed pass with
            </T>{" "}
            <Strong>
              <T>one round-trip</T>
            </Strong>
            <T>
              , no per-tool schema bloat, and results composed locally instead
              of streamed back through the model each step.
            </T>
          </p>
          <ul class="grid gap-2 sm:grid-cols-2">
            <Rule>
              <Strong>
                <T>Fewer model turns.</T>
              </Strong>{" "}
              <T>
                Chain and combine tools in code rather than one call per turn.
              </T>
            </Rule>
            <Rule>
              <Strong>
                <T>Lower token cost.</T>
              </Strong>{" "}
              <T>
                Tool schemas are searched on demand, not pasted into every
                prompt.
              </T>
            </Rule>
            <Rule>
              <Strong>
                <T>Stays fast as tools grow.</T>
              </Strong>{" "}
              <T>Adding connected apps doesn&apos;t enlarge the prompt.</T>
            </Rule>
            <Rule>
              <Strong>
                <T>Deterministic steps.</T>
              </Strong>{" "}
              <T>
                Logic runs as plain code, not model guesses, making it
                repeatable across runs.
              </T>
            </Rule>
          </ul>
          <p class="text-xs leading-relaxed">
            <T>
              Code Mode powers script steps in workflows, and it&apos;s also how
              the chat agent calls tools at scale. Turn it on for chat under
            </T>{" "}
            <Strong>
              <T>Settings → Apps → &ldquo;Use Code Mode for tools&rdquo;</T>
            </Strong>
            <T>
              ; Ditto also switches to it automatically once you connect more
              than 40 tools.
            </T>
          </p>
        </section>

        {/* How it runs. */}
        <section class="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
          <h2 class="text-sm font-semibold text-foreground">
            <T>How Code Mode runs</T>
          </h2>
          <ul class="grid gap-2 sm:grid-cols-2">
            <Rule>
              <T>Plain JavaScript in a secure sandbox. It is</T>{" "}
              <Strong>
                <T>synchronous</T>
              </Strong>
              <T>, with no</T> <Mono>await</Mono>, <Mono>Promise</Mono>,{" "}
              <Mono>fetch</Mono>
              <T>, network, files, or</T> <Mono>import</Mono>
              <T>. Tools are the only I/O.</T>
            </Rule>
            <Rule>
              <T>Each call</T>{" "}
              <Strong>
                <T>returns its result directly</T>
              </Strong>{" "}
              <T>(parsed from JSON). Pass one object of arguments, e.g.</T>{" "}
              <Mono>{`{ queries: ["…"] }`}</Mono>.
            </Rule>
            <Rule>
              <T>Finish with</T> <Mono>return</Mono>{" "}
              <T>to set the run&apos;s output;</T> <Mono>console.log(…)</Mono>{" "}
              <T>is also captured. Both show in run history.</T>
            </Rule>
            <Rule>
              <T>An unknown tool</T>{" "}
              <Strong>
                <T>throws</T>
              </Strong>{" "}
              <T>(use</T> <Mono>try/catch</Mono>
              <T>); a tool that fails returns a value with an</T>{" "}
              <Mono>error</Mono> <T>field.</T>
            </Rule>
            <Rule>
              <T>A gated tool you haven&apos;t pre-authorized returns</T>{" "}
              <Mono>{`{ status: "queued_for_approval" }`}</Mono>{" "}
              <T>and waits for your approval while the script keeps going.</T>
            </Rule>
            <Rule>
              <T>Each run stops at its</T>{" "}
              <Strong>
                <T>timeout</T>
              </Strong>{" "}
              <T>and</T>{" "}
              <Strong>
                <T>max tool calls</T>
              </Strong>{" "}
              <T>(defaults 180s / 64; set per automation).</T>
            </Rule>
          </ul>
          <div class="space-y-1">
            <p class="text-xs font-medium text-foreground">
              <T>Calling a tool</T>
            </p>
            <JsCodeBlock code={CALLING_CONVENTION} />
          </div>
        </section>
      </Show>

      {/* Worked example. */}
      <section class="space-y-2">
        <h2 class="text-sm font-semibold text-foreground">
          <T>Example</T>
        </h2>
        <JsCodeBlock code={EXAMPLE_SCRIPT} />
      </section>

      {/* Live tool reference. */}
      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-semibold text-foreground">
            <T>Your tools</T>{" "}
            <Show when={!props.loading}>
              <span class="font-normal text-muted-foreground">
                ({tools().length})
              </span>
            </Show>
          </h2>
          <Input
            placeholder={t(msg("Filter tools…"))}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            class="h-8 w-full max-w-xs sm:w-56"
          />
        </div>
        <p class="text-xs">
          <T>
            Every tool below is callable from your script. Each card shows the
            call path, its inputs, and what it returns.
          </T>
        </p>
        <Show when={props.error}>
          <p class="text-xs text-destructive">
            <T>Couldn't load tools.</T>
          </p>
        </Show>
        <Show when={props.loading && !props.error}>
          <p class="text-xs">
            <T>Loading your tools…</T>
          </p>
        </Show>
        <For each={grouped()}>
          {(grp) => (
            <div class="space-y-1.5">
              <p class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {grp.label}{" "}
                <span class="font-normal">({grp.items.length})</span>
              </p>
              <Show
                when={props.compact}
                fallback={
                  <div class="grid gap-2 sm:grid-cols-2">
                    <For each={grp.items}>
                      {(t) => <ToolSignature tool={t} />}
                    </For>
                  </div>
                }
              >
                <div class="flex flex-col gap-1">
                  <For each={grp.items}>{(t) => <ToolRow tool={t} />}</For>
                </div>
              </Show>
            </div>
          )}
        </For>
        <Show when={!props.loading && !props.error && visible().length === 0}>
          <p class="text-xs">
            <T>No tools match your filter.</T>
          </p>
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
      <ToolDetails tool={props.tool} params={params()} />
    </div>
  )
}

// ToolRow is the condensed variant for the docs side panel: a collapsed
// one-line call path that expands in place to the same details as the card.
const ToolRow: Component<{ tool: AutomationTool }> = (props) => {
  const [open, setOpen] = createSignal(false)
  const params = createMemo(() => paramRows(props.tool.parameters))
  return (
    <div class="rounded-md border border-border bg-background/50">
      <button
        type="button"
        class="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left"
        aria-expanded={open()}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronRight
          size={12}
          class={`shrink-0 text-muted-foreground transition-transform ${open() ? "rotate-90" : ""}`}
        />
        <code class="min-w-0 flex-1 truncate font-mono text-[11px] font-medium text-foreground">
          {jsCallPath(props.tool.name)}({params().length ? "{ … }" : ""})
        </code>
      </button>
      <Show when={open()}>
        <div class="flex flex-col gap-1.5 border-t border-border/60 px-2.5 py-2">
          <ToolDetails tool={props.tool} params={params()} />
        </div>
      </Show>
    </div>
  )
}

// ToolDetails is the shared body of a tool's documentation: description,
// typed inputs, and return value.
const ToolDetails: Component<{ tool: AutomationTool; params: ParamRow[] }> = (
  props
) => (
  <>
    <Show when={props.tool.description}>
      <p class="text-xs leading-snug">{props.tool.description}</p>
    </Show>
    <Show when={props.params.length}>
      <div>
        <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/80">
          <T>Inputs</T>
        </p>
        <ul class="mt-0.5 space-y-0.5">
          <For each={props.params}>
            {(p) => (
              <li class="flex flex-wrap items-baseline gap-x-1.5 text-xs">
                <span class="font-mono text-foreground">{p.name}</span>
                <span class="font-mono text-[10px] text-primary">{p.type}</span>
                <Show when={p.required}>
                  <span class="text-[10px] uppercase text-amber-500">
                    <T>required</T>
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
          <T>Returns</T>{" "}
        </span>
        <span class="text-muted-foreground">{props.tool.returns}</span>
      </div>
    </Show>
  </>
)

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
  github: 2,
  app: 3,
  composio: 3,
  mcp: 4,
  settings: 5,
}
const GROUP_RANK = (g: string) => GROUP_ORDER[g] ?? 9
const GROUP_LABELS: Record<string, string> = {
  "built-in": msg("Memory & web"),
  google: msg("Google Workspace"),
  github: msg("GitHub"),
  app: msg("Connected apps"),
  composio: msg("Connected apps"),
  mcp: msg("Connected MCP servers"),
  settings: msg("App settings"),
}

const CALLING_CONVENTION = `tools.search_web({ queries: ["…"] })   // built-in
tools.github.create_issue({ … })       // connected server
tools.call("github__create_issue", {}) // any tool by raw name`

const EXAMPLE_SCRIPT = `// A script is a real program: gather once, then let JavaScript
// filter, branch, group, and format — logic is free, tool calls are not.
const found = tools.search_memories({ queries: ["this week"] })
const items = (Array.isArray(found) ? found : []).filter(
  (m) => m && (m.content || m.text)
)
if (items.length === 0) return "Nothing new this week — skipped the digest."

// Group into themes with plain code (regex rules, object maps, loops).
const themes = { work: [], ideas: [], other: [] }
for (const m of items) {
  const text = m.content || m.text
  if (/meeting|standup|review/i.test(text)) themes.work.push(text)
  else if (/idea|maybe|what if/i.test(text)) themes.ideas.push(text)
  else themes.other.push(text)
}

let body = "# Weekly digest (" + items.length + " memories)\\n"
for (const name of Object.keys(themes)) {
  if (!themes[name].length) continue
  body += "\\n## " + name + " (" + themes[name].length + ")\\n"
  for (const t of themes[name]) body += "- " + t + "\\n"
}

const result = tools.save_artifact({ path: "digests/weekly.md", content: body })
if (result.error) throw new Error(result.error)
return "Saved digest: " + items.length + " memories"`

export default CodeModeReference
