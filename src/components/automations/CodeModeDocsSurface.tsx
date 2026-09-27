import { ChevronDown, Code2 } from "lucide-solid"
import { Component, createEffect, createMemo, createSignal } from "solid-js"
import type { AutomationTool } from "@/api/automations"
import { Switch } from "@/components/ui/switch"
import { useAutomationTools } from "@/hooks/useAutomations"
import { useAuth } from "@/hooks/useAuth"
import { useCodeModePreference } from "@/hooks/useCodeModePreference"
import { msg, T, useT, Var } from "@/i18n"
import { hasErrorStatus } from "@/types/errors"
import { CodeModeReference } from "./CodeModeReference"

// Number of connected tools above which the backend auto-enables Code Mode.
// Mirrors `codeModeToolThreshold` in the backend (pkg/api/v2/chatv2.go); keep in
// sync if that changes.
const CODE_MODE_AUTO_THRESHOLD = 40

/**
 * The Code Mode switch, on the page that explains Code Mode.
 *
 * It used to sit at the bottom of Settings → Apps, a lone card about the agent's
 * tool-calling strategy under a list of accounts, with nothing to explain it.
 * Here the reference below is the explanation.
 */
const CodeModeToggle: Component = () => {
  const t = useT()
  const codeMode = useCodeModePreference()
  return (
    <div class="rounded-lg border bg-muted/30 p-4">
      <div class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3">
        <div class="text-sm font-medium">
          <T>Use Code Mode for tools</T>
        </div>
        <div class="flex shrink-0 flex-col items-end gap-1.5">
          <Switch
            checked={codeMode.codeMode()}
            onChange={(v) => codeMode.setCodeMode(v)}
            disabled={codeMode.isPending()}
            aria-label={t(msg("Use Code Mode for tools"))}
          />
          {/* The switch alone reads as a faint pill on this surface, so the
              state is also spelled out. */}
          <span class="text-[11px] font-medium text-muted-foreground">
            {codeMode.codeMode() ? <T>On</T> : <T>Off</T>}
          </span>
        </div>
        <p class="col-span-2 text-xs leading-relaxed text-muted-foreground">
          <T>
            Have the agent discover and call tools by writing code in a sandbox
            instead of receiving every tool's schema. Scales to many connected
            tools and apps. When off, Ditto turns this on automatically once you
            have more than <Var>{CODE_MODE_AUTO_THRESHOLD}</Var> connected
            tools.
          </T>
        </p>
      </div>
    </div>
  )
}

/**
 * CodeModeDocsSurface is the "Code Mode scripting" documentation page, shown as
 * the Settings → Code Mode tab (path /settings/code-mode). It documents the
 * script runtime shared by automations and recipes, plus the full tool catalog
 * with call signatures, so the reference doesn't clutter the create/edit forms
 * (which link here instead).
 */
export const CodeModeDocsSurface: Component = () => {
  const t = useT()
  const toolsQuery = useAutomationTools()
  const { user: authUser } = useAuth()
  const [catalog, setCatalog] = createSignal<AutomationTool[]>()
  let uid = authUser()?.uid
  let lastData: typeof toolsQuery.data | undefined
  let dataUID = uid
  createEffect(() => {
    const nextUID = authUser()?.uid
    const error = toolsQuery.error
    const data = toolsQuery.isSuccess && nextUID ? toolsQuery.data : undefined
    if (!nextUID || nextUID !== uid) {
      uid = nextUID
      setCatalog(undefined)
    }
    if (!nextUID) return
    if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
      setCatalog(undefined)
      return
    }
    if (data === undefined || (data === lastData && nextUID !== dataUID)) return
    lastData = data
    dataUID = nextUID
    setCatalog(() => data.tools)
  })
  const loading = createMemo(
    () => catalog() === undefined && toolsQuery.isLoading
  )
  const error = createMemo(() => catalog() === undefined && toolsQuery.isError)

  return (
    <section
      class="main-surface-shell"
      aria-label={t(msg("Code Mode documentation"))}
      data-main-surface="code-mode"
    >
      <div class="native-bottom-reachability-scroll h-full overflow-y-auto px-4 py-4 sm:px-6">
        <div class="mx-auto max-w-3xl space-y-4">
          <div class="flex min-w-0 items-center gap-2.5">
            <Code2 class="h-4 w-4 shrink-0 text-primary" />
            <h2 class="truncate font-serif text-lg font-bold leading-tight text-foreground">
              <T>Code Mode</T>
            </h2>
          </div>
          <CodeModeToggle />
          <details class="group rounded-lg border bg-card/40">
            <summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium marker:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span>
                <T>Runtime and available tools</T>
              </span>
              <ChevronDown
                aria-hidden="true"
                class="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
              />
            </summary>
            <div class="border-t px-4 py-4">
              <p class="mb-4 text-sm text-muted-foreground">
                <T>
                  Use JavaScript to call Ditto tools in workflows and chat. The
                  reference includes the runtime and exact call signatures.
                </T>
              </p>
              <CodeModeReference
                catalog={catalog() ?? []}
                loading={loading()}
                error={error()}
              />
            </div>
          </details>
        </div>
      </div>
    </section>
  )
}

export default CodeModeDocsSurface
