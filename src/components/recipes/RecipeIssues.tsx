import { TriangleAlert } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import type { RecipeIssue } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { T, Var } from "@/i18n"

/**
 * Authoring problems the backend found by reading the workflow — each one fails
 * at run time with certainty — with the one action that fixes it.
 *
 * Most failed workflow runs in production were a script step calling a tool that
 * needs approval (fetching a page, dispatching a coding job) without being
 * pre-authorized. A script cannot pause to ask, so the step fails every run. The
 * owner had no way to learn that short of reading a run's error, and no way to
 * fix it short of editing a comma-separated field in the step editor.
 */
export const RecipeIssues: Component<{
  issues: RecipeIssue[]
  pending: boolean
  /** Omitted when the viewer cannot change the workflow. */
  onAllow?: (issue: RecipeIssue) => void
}> = (props) => (
  <Show when={props.issues.length > 0}>
    <div class="flex flex-col gap-2">
      <For each={props.issues}>
        {(issue) => (
          <div
            role="alert"
            class="flex items-start gap-3 rounded-lg border border-red-500/40 bg-red-500/10 p-3"
          >
            <TriangleAlert
              size={16}
              class="mt-0.5 shrink-0 text-red-600 dark:text-red-400"
            />
            <div class="min-w-0 flex-1">
              <Show
                when={issue.kind === "script_gated_tool"}
                fallback={<p class="text-sm">{issue.message}</p>}
              >
                <p class="text-sm font-medium">
                  <T>
                    Step <Var>{String(issue.step)}</Var> (
                    <Var>{issue.stepName}</Var>) can't run on its own
                  </T>
                </p>
                <p class="mt-0.5 text-xs text-muted-foreground">
                  <T>
                    It is a script that uses{" "}
                    <Var>
                      <span class="font-mono">{issue.tools.join(", ")}</span>
                    </Var>
                    , which needs your approval — and a script can't pause to
                    ask, so this step fails every time it runs. Allow it to use
                    that without asking, or change the step in the editor.
                  </T>
                </p>
              </Show>
            </div>
            <Show
              when={
                issue.kind === "script_gated_tool" &&
                issue.stepId &&
                props.onAllow
              }
            >
              <Button
                size="sm"
                variant="outline"
                disabled={props.pending}
                onClick={() => props.onAllow?.(issue)}
              >
                <T>Allow</T>
              </Button>
            </Show>
          </div>
        )}
      </For>
    </div>
  </Show>
)
