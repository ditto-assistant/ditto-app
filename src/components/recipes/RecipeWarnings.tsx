import { ShieldAlert } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import {
  type RecipeIssue,
  WARNING_DECISION_EVENT_AUTO_APPROVE,
} from "@/api/recipes"
import { T, Var } from "@/i18n"

/**
 * Risks the backend found by reading the workflow that do not stop it from
 * running. Today that is one: a decision step that reads the event that
 * started the run (a webhook, a GitHub event) can choose a path whose steps
 * send or change something without asking first, so whoever can send that
 * event can word it to steer the decision there. The backend's message names
 * the steps and tools; this says what to do about it.
 */
export const RecipeWarnings: Component<{ warnings: RecipeIssue[] }> = (
  props
) => (
  <Show when={props.warnings.length > 0}>
    <div class="flex flex-col gap-2" data-testid="recipe-warnings">
      <For each={props.warnings}>
        {(warning) => (
          <div
            role="status"
            data-warning-kind={warning.kind}
            class="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3"
          >
            <ShieldAlert
              size={16}
              class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <div class="min-w-0 flex-1">
              <Show
                when={warning.kind === WARNING_DECISION_EVENT_AUTO_APPROVE}
                fallback={<p class="text-sm">{warning.message}</p>}
              >
                <p class="text-sm font-medium">
                  <Show
                    when={warning.stepName}
                    fallback={
                      <T>
                        The event that starts this workflow can steer a decision
                      </T>
                    }
                  >
                    <T>
                      The event that starts this workflow can steer “
                      <Var>{warning.stepName}</Var>”
                    </T>
                  </Show>
                </p>
                <Show when={warning.message}>
                  <p class="mt-0.5 break-words text-xs text-muted-foreground">
                    {warning.message}
                  </p>
                </Show>
                <Show when={warning.tools.length > 0}>
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    <T>
                      Runs without asking:{" "}
                      <Var>
                        <span class="font-mono">
                          {warning.tools.join(", ")}
                        </span>
                      </Var>
                      . Turn off running these without asking, or have a person
                      approve them.
                    </T>
                  </p>
                </Show>
              </Show>
            </div>
          </div>
        )}
      </For>
    </div>
  </Show>
)
