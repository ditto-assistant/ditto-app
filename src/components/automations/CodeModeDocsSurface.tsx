import { Code2 } from "lucide-solid"
import { Component, createMemo } from "solid-js"
import type { AutomationTool } from "@/api/automations"
import { useAutomationTools } from "@/hooks/useAutomations"
import { msg, T, useT } from "@/i18n"
import { CodeModeReference } from "./CodeModeReference"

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
      <div class="main-surface-header flex items-center gap-2">
        <div class="main-surface-title flex min-w-0 items-center gap-2.5">
          <Code2 class="h-4 w-4 shrink-0 text-primary" />
          <h1 class="truncate font-serif text-lg font-bold leading-tight text-foreground">
            <T>Code Mode scripting</T>
          </h1>
        </div>
      </div>
      <div class="main-surface-body">
        <div class="native-bottom-reachability-scroll h-full overflow-y-auto px-4 py-4 sm:px-6">
          <div class="mx-auto max-w-3xl space-y-4">
            <p class="text-sm text-muted-foreground">
              <T>
                Code Mode calls your Ditto tools directly in JavaScript for
                fast, deterministic execution without per-call model costs. It
                powers script steps in workflows, and it&apos;s also how the
                chat agent scales to many connected tools: discovering what it
                needs and calling them in one script instead of being handed
                every tool&apos;s schema. This page documents the runtime and
                lists every tool available to you with its exact call signature.
              </T>
            </p>
            <CodeModeReference
              catalog={catalog()}
              loading={toolsQuery.isLoading}
              error={toolsQuery.isError}
            />
          </div>
        </div>
      </div>
    </section>
  )
}

export default CodeModeDocsSurface
