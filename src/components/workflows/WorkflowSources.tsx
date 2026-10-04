import { Plug, Plus, X } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import type { AutomationTool } from "@/api/automations"
import type { InputParam } from "@/api/recipes"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { ConnectAppButton } from "./ConnectAppButton"
import {
  allowApp,
  connectedApps,
  disallowApp,
  disconnectedApps,
  stepSources,
  workflowApps,
} from "./workflowSources"

/**
 * StepSourcesControl states which connected apps one step can read and, when
 * the step is restricted to a tool list, lets the author add or remove an app
 * from it. An unrestricted step already reaches every connected app, so it only
 * says so. Read-only when onChange is omitted.
 */
export const StepSourcesControl: Component<{
  allowedTools: string[] | undefined
  catalog: AutomationTool[]
  onChange?: (allowedTools: string[]) => void
}> = (props) => {
  const t = useT()
  const sources = () => stepSources(props.allowedTools, props.catalog)
  // The tool list without one app, or null when it cannot be removed: the step
  // is unrestricted, or removing it would empty the list (= every tool).
  const removal = (name: string): string[] | null => {
    if (!sources().restricted) return null
    const a = connectedApps(props.catalog).find((c) => c.app === name)
    return a ? disallowApp(props.allowedTools ?? [], a) : null
  }

  return (
    <div
      class="mt-2 flex flex-wrap items-center gap-1.5 text-xs"
      data-testid="step-sources"
    >
      <span class="flex items-center gap-1 text-muted-foreground">
        <Plug size={12} /> <T>Can read:</T>
      </span>
      <Show
        when={sources().apps.length > 0}
        fallback={
          <span class="text-muted-foreground" data-testid="step-sources-none">
            <Show
              when={sources().restricted}
              fallback={<T>no apps connected</T>}
            >
              <T>
                no connected apps, only what you enter and its built-in tools
              </T>
            </Show>
          </span>
        }
      >
        <For each={sources().apps}>
          {(app) => (
            <span class="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-primary">
              {app}
              <Show when={props.onChange && removal(app)}>
                {(next) => (
                  <button
                    type="button"
                    class="hover:text-destructive"
                    aria-label={t(msg("Stop this step reading {{app}}"), {
                      app,
                    })}
                    onClick={() => props.onChange?.(next())}
                  >
                    <X size={11} />
                  </button>
                )}
              </Show>
            </span>
          )}
        </For>
        <Show when={!sources().restricted}>
          <span class="text-muted-foreground">
            <T>(any connected app)</T>
          </span>
        </Show>
      </Show>
      <Show when={props.onChange}>
        <For each={sources().blocked}>
          {(a) => (
            <button
              type="button"
              class="inline-flex items-center gap-0.5 rounded border border-dashed border-border px-1.5 py-0.5 text-muted-foreground hover:border-primary hover:text-primary"
              data-testid="step-sources-add"
              onClick={() =>
                props.onChange?.(allowApp(props.allowedTools ?? [], a))
              }
            >
              <Plus size={11} />{" "}
              <T>
                Add <Var>{a.app}</Var>
              </T>
            </button>
          )}
        </For>
      </Show>
    </div>
  )
}

/**
 * WorkflowSourcesSummary is the "what it uses" block on a workflow's page: what
 * the owner types in on each run, and which connected apps any step can read.
 * Reading is not approval: actions that send or change something still park
 * for approval unless the owner pre-authorized them.
 */
export const WorkflowSourcesSummary: Component<{
  inputs: InputParam[]
  steps: { allowedTools?: string[] }[]
  catalog: AutomationTool[]
}> = (props) => {
  const t = useT()
  const apps = () => workflowApps(props.steps, props.catalog)
  const disconnected = () => disconnectedApps(props.steps, props.catalog)
  const unreached = () => {
    const reached = new Set(apps())
    return connectedApps(props.catalog)
      .map((a) => a.app)
      .filter((a) => !reached.has(a))
  }
  return (
    <section data-testid="workflow-sources">
      <h4 class="mb-1 text-sm font-medium">
        <T>What it uses</T>
      </h4>
      <div class="flex flex-col gap-1.5 rounded-md border border-border p-2.5 text-xs">
        <p>
          <span class="font-medium">
            <T>You enter:</T>
          </span>{" "}
          <Show
            when={props.inputs.length > 0}
            fallback={
              <span class="text-muted-foreground">
                <T>nothing, it runs on its own</T>
              </span>
            }
          >
            {props.inputs
              .map((p) =>
                p.required
                  ? p.name
                  : t(msg("{{name}} (optional)"), { name: p.name })
              )
              .join(", ")}
          </Show>
        </p>
        <p data-testid="workflow-sources-apps">
          <span class="font-medium">
            <T>Connected apps it can read:</T>
          </span>{" "}
          <Show
            when={apps().length > 0}
            fallback={
              <span class="text-muted-foreground">
                <T>
                  none, it works only from what you enter and its built-in tools
                </T>
              </span>
            }
          >
            {apps().join(", ")}
          </Show>
        </p>
        <Show when={unreached().length > 0}>
          <p
            class="text-muted-foreground"
            data-testid="workflow-sources-unreached"
          >
            <T>
              Connected but not used: <Var>{unreached().join(", ")}</Var>. Edit
              a step to let it read one.
            </T>
          </p>
        </Show>
        <Show when={disconnected().length > 0}>
          <div
            class="flex flex-col gap-1.5 rounded bg-amber-500/10 p-2 text-amber-800 dark:text-amber-200"
            data-testid="workflow-sources-disconnected"
          >
            <p>
              <T>
                Not connected any more:{" "}
                <Var name="apps">
                  {disconnected()
                    .map((r) => r.app)
                    .join(", ")}
                </Var>
                .
              </T>{" "}
              <Plural
                n={disconnected().length}
                one="A step uses it, and runs can't read from it until it's connected again."
                other="Steps use them, and runs can't read from them until they're connected again."
              />
            </p>
            <div class="flex flex-wrap gap-1.5">
              <For each={disconnected()}>
                {(req) => <ConnectAppButton requirement={req} size="xs" />}
              </For>
            </div>
          </div>
        </Show>
        <p class="text-muted-foreground">
          <T>
            Actions that send or change something ask you first, unless you
            allowed them to run on their own.
          </T>
        </p>
      </div>
    </section>
  )
}
