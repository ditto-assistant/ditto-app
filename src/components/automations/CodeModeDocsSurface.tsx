import { Code2 } from "lucide-solid"
import { Component, createMemo } from "solid-js"
import type { AutomationTool } from "@/api/automations"
import { Switch } from "@/components/ui/switch"
import { useAutomationTools } from "@/hooks/useAutomations"
import { useCodeModePreference } from "@/hooks/useCodeModePreference"
import { msg, T, useT, Var } from "@/i18n"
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
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0 space-y-1">
          <div class="text-sm font-medium">
            <T>Use Code Mode for tools</T>
          </div>
          <p class="text-xs leading-relaxed text-muted-foreground">
            <T>
              Have the agent discover and call tools by writing code in a
              sandbox instead of receiving every tool's schema. Scales to many
              connected tools and apps. When off, Ditto turns this on
              automatically once you have more than{" "}
              <Var>{CODE_MODE_AUTO_THRESHOLD}</Var> connected tools.
            </T>
          </p>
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
  const catalog = createMemo<AutomationTool[]>(() =>
    toolsQuery.isPending ? [] : (toolsQuery.data?.tools ?? [])
  )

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
              <T>Scripting reference</T>
            </h2>
          </div>
          <p class="text-sm text-muted-foreground">
            <T>
              Code Mode calls your Ditto tools directly in JavaScript for fast,
              deterministic execution without per-call model costs. It powers
              script steps in workflows, and it&apos;s also how the chat agent
              scales to many connected tools: discovering what it needs and
              calling them in one script instead of being handed every
              tool&apos;s schema. This page documents the runtime and lists
              every tool available to you with its exact call signature.
            </T>
          </p>
          <CodeModeToggle />
          <CodeModeReference
            catalog={catalog()}
            loading={toolsQuery.isLoading}
            error={toolsQuery.isError}
          />
        </div>
      </div>
    </section>
  )
}

export default CodeModeDocsSurface
