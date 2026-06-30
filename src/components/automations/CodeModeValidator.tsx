import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import {
  type AutomationTool,
  type CodeModeIssue,
  validateCodeModeScript,
} from "@/api/automations"
import { useAuth } from "@/hooks/useAuth"

/**
 * CodeModeValidator statically checks a Code Mode script and surfaces problems
 * before the automation is saved. Syntax + sandbox checks run on the backend
 * (goja compile, identical to the runner); unknown-tool checks run locally
 * against the already-fetched catalog so typos in tool names are caught without
 * an extra round-trip. Validation is debounced on edit and also runs on demand.
 */
export const CodeModeValidator: Component<{
  script: string
  catalog: AutomationTool[]
}> = (props) => {
  const { user } = useAuth()
  const [serverIssues, setServerIssues] = createSignal<CodeModeIssue[]>([])
  const [checking, setChecking] = createSignal(false)
  const [ran, setRan] = createSignal(false)

  // Names available to scripts, for local unknown-tool detection.
  const catalogNames = createMemo(
    () => new Set(props.catalog.map((t) => t.name))
  )

  // Local checks: referenced tools that aren't in the user's catalog (typos).
  const localIssues = createMemo<CodeModeIssue[]>(() => {
    if (!props.script.trim() || catalogNames().size === 0) return []
    return unknownToolIssues(props.script, catalogNames())
  })

  const allIssues = createMemo(() => [...serverIssues(), ...localIssues()])
  const errors = createMemo(() =>
    allIssues().filter((i) => i.severity === "error")
  )
  const warnings = createMemo(() =>
    allIssues().filter((i) => i.severity === "warning")
  )

  const runValidation = async () => {
    const uid = user()?.uid
    const script = props.script
    if (!uid || !script.trim()) {
      setServerIssues([])
      setRan(true)
      return
    }
    setChecking(true)
    const res = await validateCodeModeScript(uid, script)
    setChecking(false)
    setRan(true)
    if (res.err) {
      setServerIssues([
        {
          severity: "warning",
          message: `Could not validate: ${res.err.message}`,
        },
      ])
      return
    }
    setServerIssues(res.ok?.issues ?? [])
  }

  // Debounced auto-validation as the user edits.
  createEffect(
    on(
      () => props.script,
      () => {
        const t = setTimeout(runValidation, 700)
        onCleanup(() => clearTimeout(t))
      }
    )
  )

  return (
    <Show when={props.script.trim()}>
      <div class="flex flex-col gap-1.5 text-xs">
        <div class="flex items-center gap-2">
          <Show when={checking()}>
            <span class="flex items-center gap-1 text-muted-foreground">
              <Loader2 size={13} class="animate-spin" /> Validating…
            </span>
          </Show>
          <Show when={!checking() && ran()}>
            <Show
              when={errors().length === 0}
              fallback={
                <span class="flex items-center gap-1 font-medium text-destructive">
                  <XCircle size={13} /> {errors().length} error
                  {errors().length === 1 ? "" : "s"}
                </span>
              }
            >
              <span class="flex items-center gap-1 font-medium text-emerald-500">
                <CheckCircle2 size={13} /> Valid
              </span>
            </Show>
            <Show when={warnings().length > 0}>
              <span class="flex items-center gap-1 text-amber-500">
                <AlertTriangle size={13} /> {warnings().length} warning
                {warnings().length === 1 ? "" : "s"}
              </span>
            </Show>
          </Show>
        </div>

        <Show when={allIssues().length > 0}>
          <ul class="space-y-1 rounded-md border border-input bg-background/60 p-2">
            <For each={allIssues()}>
              {(issue) => (
                <li class="flex items-start gap-1.5">
                  <Show
                    when={issue.severity === "error"}
                    fallback={
                      <AlertTriangle
                        size={13}
                        class="mt-0.5 shrink-0 text-amber-500"
                      />
                    }
                  >
                    <XCircle
                      size={13}
                      class="mt-0.5 shrink-0 text-destructive"
                    />
                  </Show>
                  <span class="text-muted-foreground">
                    <Show when={issue.line}>
                      <span class="font-mono text-foreground">
                        L{issue.line}
                        {issue.column ? `:${issue.column}` : ""}{" "}
                      </span>
                    </Show>
                    {issue.message}
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    </Show>
  )
}

// unknownToolIssues finds `tools.x(...)` / `tools.server.x(...)` /
// `tools.call("server__x")` references whose resolved name isn't in the
// catalog, returning a warning per distinct unknown name. `mcp` is an alias for
// `tools`, so both prefixes are scanned.
function unknownToolIssues(
  script: string,
  known: Set<string>
): CodeModeIssue[] {
  const unknown = new Set<string>()

  // tools.call("name", …) / mcp.call("name", …) — explicit raw name.
  const callRe = /\b(?:tools|mcp)\.call\(\s*["'`]([^"'`]+)["'`]/g
  for (const m of script.matchAll(callRe)) {
    if (!known.has(m[1])) unknown.add(m[1])
  }

  // tools.a or tools.a.b — dotted access.
  const dotRe = /\b(?:tools|mcp)\.([A-Za-z0-9_]+)(?:\.([A-Za-z0-9_]+))?/g
  for (const m of script.matchAll(dotRe)) {
    const first = m[1]
    if (first === "call") continue // handled above
    const name = m[2] ? `${first}__${m[2]}` : first
    if (!known.has(name)) unknown.add(name)
  }

  return [...unknown].map((name) => ({
    severity: "warning" as const,
    message: `Unknown tool "${name}" — not in your available tools. Check the Code Mode docs for the exact name.`,
  }))
}

export default CodeModeValidator
