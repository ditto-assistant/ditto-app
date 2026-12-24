import { createUniqueId, For, Show } from "solid-js"
import type {
  ConnectorRequirement,
  TemplateAgent,
  TemplateDoc,
  TemplateExclusion,
  TemplatePreview,
  TemplateSchedule,
} from "@/api/spaceTemplates"
import { formatCron } from "@/components/automations/cronFormat"
import { formatBytes } from "@/components/modals/Settings/passport/formatters"
import { msg, T, type TranslateFn, useT, Var } from "@/i18n"
import type { JSX } from "@solidjs/web"

const join = (parts: (string | false | undefined)[]) =>
  parts.filter((p): p is string => !!p).join(" · ")

const count = (t: TranslateFn, n: number, one: string, other: string) =>
  n === 1 ? t(one) : t(other, { n })

function agentFacts(agent: TemplateAgent, t: TranslateFn): string {
  return join([
    agent.model || undefined,
    agent.toolAccess === "all"
      ? t(msg("All tools"))
      : count(t, agent.toolCount, msg("1 tool"), msg("{{n}} tools")),
    agent.approvalToolCount > 0 &&
      count(
        t,
        agent.approvalToolCount,
        msg("1 asks first"),
        msg("{{n}} ask first")
      ),
    agent.noteCount > 0 &&
      count(t, agent.noteCount, msg("1 note"), msg("{{n}} notes")),
    agent.safetyRuleCount > 0 &&
      count(t, agent.safetyRuleCount, msg("1 rule"), msg("{{n}} rules")),
  ])
}

const DOC_TYPE_LABELS: Record<string, string> = {
  markdown: "Markdown",
  html: "HTML",
  csv: "CSV",
}

function docFacts(doc: TemplateDoc, t: TranslateFn): string {
  return join([
    DOC_TYPE_LABELS[doc.type] ?? (doc.type ? doc.type.toUpperCase() : ""),
    doc.bytes > 0 && formatBytes(doc.bytes),
    doc.agentName && t(msg("for {{agent}}"), { agent: doc.agentName }),
  ])
}

function formatRunAt(runAt: string | null): string {
  if (!runAt) return ""
  const date = new Date(runAt)
  return Number.isNaN(date.getTime())
    ? runAt
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
}

export function scheduleWhen(schedule: TemplateSchedule, t: TranslateFn) {
  if (schedule.trigger === "once") {
    const when = formatRunAt(schedule.runAt)
    return when ? t(msg("Once, on {{when}}"), { when }) : t(msg("Once"))
  }
  return schedule.cronExpr
    ? formatCron(schedule.cronExpr, schedule.timezone || undefined)
    : t(msg("On a schedule"))
}

/** "memory_items" → "Memory items": the backend's kind, readable. */
function exclusionLabel(kind: string): string {
  const words = kind.replace(/[_-]+/g, " ").trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : kind
}

function requirementName(req: ConnectorRequirement): string {
  return req.label || req.app
}

/** Every app a template's agents, workflows or schedules need, by name. */
export function requirementNames(
  reqs: readonly ConnectorRequirement[]
): string[] {
  return [...new Set(reqs.map(requirementName))]
}

function Section(props: {
  title: JSX.Element
  description?: JSX.Element
  children: JSX.Element
  testId: string
  level: 3 | 4
}) {
  const id = createUniqueId()
  const headingClass = "text-sm font-semibold text-foreground"
  return (
    <section
      aria-labelledby={id}
      class="space-y-1.5"
      data-testid={props.testId}
    >
      <Show
        when={props.level === 4}
        fallback={
          <h3 id={id} class={headingClass}>
            {props.title}
          </h3>
        }
      >
        <h4 id={id} class={headingClass}>
          {props.title}
        </h4>
      </Show>
      <Show when={props.description}>
        <p class="text-xs text-muted-foreground">{props.description}</p>
      </Show>
      {props.children}
    </section>
  )
}

const rows = "divide-y divide-border rounded-lg border border-border"
const row = "px-3 py-2"

/**
 * What a template creates, and what it leaves behind. The same component
 * shows a gallery preview (what you get) and a publish dry run (what you
 * share), so both say exactly the same thing about the same snapshot.
 */
export function TemplateContents(props: {
  preview: TemplatePreview
  /** Heading level for its sections: 3 under a dialog title, 4 below an h3. */
  headingLevel?: 3 | 4
}) {
  const t = useT()
  const p = () => props.preview
  const level = () => props.headingLevel ?? 3
  const isEmpty = () =>
    p().agents.length === 0 &&
    p().docs.length === 0 &&
    p().workflows.length === 0 &&
    p().schedules.length === 0

  return (
    <div class="space-y-4" data-testid="space-template-contents">
      <Show when={p().space.description || p().template.description}>
        {(description) => (
          <p class="text-sm whitespace-pre-line text-muted-foreground">
            {description()}
          </p>
        )}
      </Show>

      <Show when={isEmpty()}>
        <p class="text-sm text-muted-foreground">
          <T>This template copies only the Space's name and description.</T>
        </p>
      </Show>

      <Show when={p().agents.length > 0}>
        <Section
          title={<T>Agents</T>}
          testId="space-template-agents"
          level={level()}
        >
          <ul class={rows}>
            <For each={p().agents} keyed={(agent) => agent.key}>
              {(agent) => (
                <li class={row}>
                  <p class="text-sm font-medium">{agent().name}</p>
                  <p class="text-xs text-muted-foreground">
                    {agentFacts(agent(), t)}
                  </p>
                  <Show when={agent().instructions.length > 0}>
                    <p class="mt-0.5 text-xs text-muted-foreground">
                      <T>
                        Instructions:{" "}
                        <Var name="titles">
                          {agent()
                            .instructions.map((i) => i.title)
                            .join(", ")}
                        </Var>
                      </T>
                    </p>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Section>
      </Show>

      <Show when={p().docs.length > 0}>
        <Section
          title={<T>Docs</T>}
          testId="space-template-docs"
          level={level()}
        >
          <ul class={rows}>
            <For each={p().docs} keyed={(doc) => doc.key}>
              {(doc) => (
                <li class={row}>
                  <p class="truncate text-sm font-medium">
                    {doc().title || doc().path}
                  </p>
                  <p class="text-xs text-muted-foreground">
                    {docFacts(doc(), t)}
                  </p>
                  <Show when={doc().title && doc().path}>
                    <p class="truncate font-mono text-xs text-muted-foreground">
                      {doc().path}
                    </p>
                  </Show>
                  <Show when={doc().excerpt}>
                    <p class="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {doc().excerpt}
                    </p>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Section>
      </Show>

      <Show when={p().workflows.length > 0}>
        <Section
          title={<T>Workflows</T>}
          testId="space-template-workflows"
          level={level()}
        >
          <ul class={rows}>
            <For each={p().workflows} keyed={(wf) => wf.key}>
              {(wf) => (
                <li class={row}>
                  <p class="text-sm font-medium">{wf().name}</p>
                  <p class="text-xs text-muted-foreground">
                    {count(
                      t,
                      wf().stepCount,
                      msg("1 step"),
                      msg("{{n}} steps")
                    )}
                  </p>
                  <Show when={wf().description}>
                    <p class="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {wf().description}
                    </p>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Section>
      </Show>

      <Show when={p().schedules.length > 0}>
        <Section
          title={<T>Schedules</T>}
          description={<T>They start paused. Turn each one on when ready.</T>}
          testId="space-template-schedules"
          level={level()}
        >
          <ul class={rows}>
            <For each={p().schedules} keyed={(s) => s.key}>
              {(schedule) => (
                <li class={row}>
                  <p class="text-sm font-medium">{schedule().name}</p>
                  <p class="text-xs text-muted-foreground">
                    {join([
                      scheduleWhen(schedule(), t),
                      schedule().workflowName &&
                        t(msg("runs {{workflow}}"), {
                          workflow: schedule().workflowName,
                        }),
                      schedule().startsPaused && t(msg("starts paused")),
                    ])}
                  </p>
                </li>
              )}
            </For>
          </ul>
        </Section>
      </Show>

      <Show when={p().connectorRequirements.length > 0}>
        <Section
          title={<T>Apps to connect</T>}
          description={
            <T>
              You connect your own account. No connection or sign-in is copied.
            </T>
          }
          testId="space-template-apps"
          level={level()}
        >
          <ul class={rows}>
            <For
              each={p().connectorRequirements}
              keyed={(req) => `${req.kind}:${req.app}`}
            >
              {(req) => (
                <li class={row}>
                  <p class="text-sm font-medium">{requirementName(req())}</p>
                  <Show when={req().usedBy.length > 0}>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Used by{" "}
                        <Var name="users">
                          {[...new Set(req().usedBy.map((u) => u.name))].join(
                            ", "
                          )}
                        </Var>
                      </T>
                    </p>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Section>
      </Show>

      <Show when={p().excluded.some((e) => e.count > 0)}>
        <Section
          title={<T>Not copied</T>}
          testId="space-template-excluded"
          level={level()}
        >
          <ul class="space-y-1 text-xs">
            <For
              each={p().excluded.filter((e) => e.count > 0)}
              keyed={(e: TemplateExclusion) => e.kind}
            >
              {(item) => (
                <li>
                  <span class="font-medium text-foreground">
                    {exclusionLabel(item().kind)}
                  </span>{" "}
                  <span class="text-muted-foreground">({item().count})</span>
                  <Show when={item().reason}>
                    <span class="text-muted-foreground">
                      {": "}
                      {item().reason}
                    </span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Section>
      </Show>
    </div>
  )
}
