import { ArrowLeft, Code2 } from "lucide-solid"
import { Component, createMemo } from "solid-js"
import type { AutomationTool } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { requestAutomations } from "@/hooks/useHomeScreen"
import { useAutomationTools } from "@/hooks/useAutomations"
import { CodeModeReference } from "./CodeModeReference"

/**
 * CodeModeDocsSurface is the standalone "Code Mode scripting" documentation
 * page (route /automations/code-mode). It is intentionally separate from the
 * automation form so the reference + full tool catalog don't clutter the
 * create/edit flow; the form links here instead.
 */
export const CodeModeDocsSurface: Component = () => {
  const toolsQuery = useAutomationTools()
  const catalog = createMemo<AutomationTool[]>(
    () => toolsQuery.data?.tools ?? []
  )

  return (
    <section
      class="main-surface-shell"
      aria-label="Code Mode documentation"
      data-main-surface="code-mode-docs"
    >
      <div class="main-surface-header flex items-center justify-between gap-2">
        <div class="main-surface-title flex min-w-0 items-center gap-2.5">
          <Code2 class="h-4 w-4 shrink-0 text-primary" />
          <h1 class="truncate font-serif text-lg font-bold leading-tight text-foreground">
            Code Mode scripting
          </h1>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => requestAutomations()}
        >
          <ArrowLeft size={14} /> Automations
        </Button>
      </div>
      <div class="main-surface-body">
        <div class="h-full overflow-y-auto px-4 py-4 sm:px-6">
          <div class="mx-auto max-w-3xl space-y-4">
            <p class="text-sm text-muted-foreground">
              Code Mode lets a script-based automation call your Ditto tools
              directly in JavaScript — deterministic, fast, and free of
              model/planning cost. This page documents the runtime and lists
              every tool available to you with its exact call signature.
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
