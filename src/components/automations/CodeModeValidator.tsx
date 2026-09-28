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
import { msg, Plural, T, useT } from "@/i18n"

type TranslateFn = ReturnType<typeof useT>

/**
 * CodeModeValidator statically checks a Code Mode script and surfaces problems
 * before the automation is saved. It runs a client-side baseline (JS syntax via
 * the Function constructor + sandbox lints) so it always works, then prefers the
 * authoritative backend result (goja compile, identical to the runner) when the
 * endpoint is reachable. Unknown-tool checks run locally against the fetched
 * catalog. Validation is debounced on edit.
 */
export const CodeModeValidator: Component<{
  script: string
  catalog: AutomationTool[]
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const [serverIssues, setServerIssues] = createSignal<CodeModeIssue[]>([])
  const [checking, setChecking] = createSignal(false)
  const [ran, setRan] = createSignal(false)
  // The script last sent to the server, so identical edits don't re-ping it.
  let lastServerScript = ""
  // Monotonic token so only the latest validation owns the "Validating…"
  // indicator: a superseded in-flight request leaves `checking` to the newer
  // one instead of stomping it (or stranding it on after a client-side error).
  let gen = 0

  // Names available to scripts, for local unknown-tool detection.
  const catalogNames = createMemo(
    () => new Set(props.catalog.map((t) => t.name))
  )

  // Local checks: referenced tools that aren't in the user's catalog (typos).
  const localIssues = createMemo<CodeModeIssue[]>(() => {
    if (!props.script.trim() || catalogNames().size === 0) return []
    return unknownToolIssues(props.script, catalogNames(), t)
  })

  const allIssues = createMemo(() => [...serverIssues(), ...localIssues()])
  const errors = createMemo(() =>
    allIssues().filter((i) => i.severity === "error")
  )
  const warnings = createMemo(() =>
    allIssues().filter((i) => i.severity === "warning")
  )

  const runValidation = async () => {
    const myGen = ++gen
    const script = props.script
    if (!script.trim()) {
      setServerIssues([])
      setRan(true)
      setChecking(false)
      return
    }
    // First pass: instant client-side check (syntax + sandbox lints) so the user
    // gets immediate feedback and it works even if the backend is unavailable.
    const clientIssues = clientSideIssues(script, t)
    // If we already validated this exact script, keep the authoritative server
    // issues we have — don't clobber them with the coarser client lints. Do this
    // before overwriting serverIssues so revisiting a validated script preserves
    // the server result.
    if (script === lastServerScript) {
      setChecking(false)
      return
    }
    setServerIssues(clientIssues)
    setRan(true)
    // Only escalate to the server when the client pass succeeds (no syntax
    // errors) — a script that won't even parse shouldn't hit the backend.
    // In every non-server case, clear the indicator so it can't linger.
    if (clientIssues.some((i) => i.severity === "error")) {
      setChecking(false)
      return
    }
    const uid = user()?.uid
    if (!uid) {
      setChecking(false)
      return
    }
    setChecking(true)
    const res = await validateCodeModeScript(uid, script)
    // A newer validation superseded this one; it now owns the indicator, so
    // don't touch `checking` (avoids both stomping it and stranding it on).
    if (myGen !== gen) return
    setChecking(false)
    // Only mark this script as server-validated once the server actually
    // returned ok, so a failed/transport-errored pass is retried next time.
    if (!res.err && res.ok) {
      lastServerScript = script
      setServerIssues(res.ok.issues)
    }
  }

  // Debounced auto-validation as the user edits.
  createEffect(
    on(
      () => props.script,
      () => {
        const t = setTimeout(runValidation, 800)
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
              <Loader2 size={13} class="animate-spin" /> <T>Validating…</T>
            </span>
          </Show>
          <Show when={!checking() && ran()}>
            <Show
              when={errors().length === 0}
              fallback={
                <span class="flex items-center gap-1 font-medium text-destructive">
                  <XCircle size={13} />{" "}
                  <Plural
                    n={errors().length}
                    one="1 error"
                    other="{n} errors"
                  />
                </span>
              }
            >
              <span class="flex items-center gap-1 font-medium text-emerald-500">
                <CheckCircle2 size={13} /> <T>Valid</T>
              </span>
            </Show>
            <Show when={warnings().length > 0}>
              <span class="flex items-center gap-1 text-amber-500">
                <AlertTriangle size={13} />{" "}
                <Plural
                  n={warnings().length}
                  one="1 warning"
                  other="{n} warnings"
                />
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

// CLIENT_LINTS mirror the backend sandbox lints so client-only validation still
// flags constructs the goja sandbox doesn't provide.
const CLIENT_LINTS: { re: RegExp; msg: string }[] = [
  {
    re: /\bawait\b/,
    msg: msg(
      '`await` is not supported — Code Mode is synchronous. Call tools directly, e.g. const r = tools.search_web({ queries: ["…"] }).'
    ),
  },
  {
    re: /\bnew\s+Promise\b|\bPromise\s*\./,
    msg: msg(
      "Promises are unavailable; tools return their result synchronously."
    ),
  },
  {
    re: /\bfetch\s*\(/,
    msg: msg(
      "`fetch`/network is unavailable; use tools (e.g. tools.search_web, tools.read_links) for I/O."
    ),
  },
  {
    re: /(?:^|\n)\s*import\b|\brequire\s*\(/,
    msg: msg(
      "Imports are unavailable; only the injected `tools` bindings are accessible."
    ),
  },
  {
    re: /\bset(?:Timeout|Interval|Immediate)\s*\(/,
    msg: msg("Timers are unavailable in the sandbox."),
  },
  {
    re: /\b(?:process|XMLHttpRequest|WebAssembly|Worker)\b/,
    msg: msg("That global is removed from the sandbox."),
  },
]

// clientSideIssues validates a script without the backend: a JS syntax check via
// the Function constructor (which compiles but never runs the body, and allows
// top-level `return` like the runner's IIFE wrapper) plus the sandbox lints.
function clientSideIssues(script: string, t: TranslateFn): CodeModeIssue[] {
  const issues: CodeModeIssue[] = []
  try {
    // eslint-disable-next-line no-new-func
    new Function(script)
  } catch (e) {
    if (e instanceof SyntaxError) {
      issues.push({
        severity: "error",
        message: t(msg("Syntax error: {{message}}"), { message: e.message }),
      })
    }
  }
  for (const l of CLIENT_LINTS) {
    if (l.re.test(script))
      issues.push({ severity: "warning", message: t(l.msg) })
  }
  if (!/\breturn\b/.test(script)) {
    issues.push({
      severity: "warning",
      message: t(
        msg(
          "No `return` found — the run will have no output value (console.log output is still captured)."
        )
      ),
    })
  }
  return issues
}

// unknownToolIssues finds `tools.x(...)` / `tools.server.x(...)` /
// `tools.call("server__x")` references whose resolved name isn't in the
// catalog, returning a warning per distinct unknown name. `mcp` is an alias for
// `tools`, so both prefixes are scanned.
export function unknownToolIssues(
  script: string,
  known: Set<string>,
  t: TranslateFn
): CodeModeIssue[] {
  const unknown = new Set<string>()
  // A script may use a tool only when it's there, checking first with
  // `typeof tools.x === "function"` or a has("x") helper (templates do this
  // for optional apps like Slack delivery). A guarded name isn't a mistake.
  const guarded = new Set<string>()
  for (const m of script.matchAll(
    /\btypeof\s+(?:tools|mcp)\.([A-Za-z0-9_]+)(?:\.([A-Za-z0-9_]+))?/g
  ))
    guarded.add(m[2] ? `${m[1]}__${m[2]}` : m[1])
  for (const m of script.matchAll(/\bhas\(\s*["'`]([^"'`]+)["'`]\s*\)/g))
    guarded.add(m[1])
  const flag = (name: string) => {
    if (!guarded.has(name)) unknown.add(name)
  }

  // tools.call("name", …) / mcp.call("name", …) — explicit raw name.
  const callRe = /\b(?:tools|mcp)\.call\(\s*["'`]([^"'`]+)["'`]/g
  for (const m of script.matchAll(callRe)) {
    if (!known.has(m[1])) flag(m[1])
  }

  // MCP server namespaces, derived from catalog names like "github__create_issue"
  // → "github". A bare `tools.github` (the namespace, no method) is valid.
  const servers = new Set<string>()
  for (const n of known) {
    const i = n.indexOf("__")
    if (i > 0) servers.add(n.slice(0, i))
  }

  // tools.a or tools.a.b — dotted access.
  const dotRe = /\b(?:tools|mcp)\.([A-Za-z0-9_]+)(?:\.([A-Za-z0-9_]+))?/g
  for (const m of script.matchAll(dotRe)) {
    const first = m[1]
    if (first === "call") continue // handled above
    if (m[2]) {
      // tools.<server>.<method> resolves to the catalog name "<server>__<method>".
      const name = `${first}__${m[2]}`
      if (!known.has(name)) flag(name)
    } else if (!known.has(first) && !servers.has(first)) {
      // Bare tools.<x>: fine if it's a built-in tool name or a server namespace.
      flag(first)
    }
  }

  return [...unknown].map((name) => ({
    severity: "warning" as const,
    message: t(
      msg(
        'Unknown tool "{{name}}" — not in your available tools. Check the Code Mode docs for the exact name.'
      ),
      { name }
    ),
  }))
}

export default CodeModeValidator
