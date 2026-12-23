import { ExternalLink, Laptop } from "lucide-solid"
import { createSignal, For, onSettled, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import {
  CONNECTION_FAILURE_REASONS,
  type ConnectionFailureReason,
  type CrossTool,
  type CrossToolIntent,
  type SetupTool,
} from "@/api/crossTool"
import StepFrame from "@/components/onboarding/StepFrame"
import {
  isConnected,
  plannedTools,
} from "@/components/onboarding/crossToolModel"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { reportCrossToolEvent } from "@/hooks/useCrossTool"
import { msg, T, useT } from "@/i18n"
import { TOOL_SETUPS } from "@/lib/aiToolSetup"
import { getCurrentMCPURL } from "@/lib/mcpUrls"
import type { JSX } from "@solidjs/web"
import { CopyField, formatClock, StatusLine } from "./parts"

const FAILURE_LABELS: Record<
  ConnectionFailureReason,
  ReturnType<typeof msg>
> = {
  no_option: msg("I can't find that option"),
  plan: msg("My plan doesn't include it"),
  sign_in: msg("Approving Ditto failed"),
  no_response: msg("Nothing happened"),
  other: msg("Something else"),
}

/**
 * Connect each chosen tool to Ditto over MCP with the tool's own OAuth flow.
 * "Connected" is not a click here: it is a live grant the backend reports, so
 * the step watches the server while the person works in the other tool. A
 * failure keeps everything saved and offers another tool, a sample or later.
 */
export default function ConnectStep(props: {
  eyebrow?: JSX.Element
  intent: CrossToolIntent
  state: CrossTool | undefined
  onDone: () => void
  onChangeTools: () => void
  onSample: () => void
  onSkip: () => void
}) {
  const t = useT()
  const narrow = useMediaQuery("(max-width: 639px)")
  const tools = () => plannedTools(props.state)
  const allConnected = () =>
    tools().length > 0 &&
    tools().every((tool) => isConnected(props.state, tool))
  const [help, setHelp] = createSignal(false)
  const [reported, setReported] = createSignal<ConnectionFailureReason | null>(
    null
  )

  // After two minutes without a connection, offer help without being asked.
  onSettled(() => {
    const timer = window.setTimeout(() => {
      if (!allConnected()) setHelp(true)
    }, 120_000)
    return () => window.clearTimeout(timer)
  })

  const attempted = (tool: SetupTool) =>
    reportCrossToolEvent(props.intent, {
      event: "connection_attempted",
      props: { tool },
    })
  const report = (reason: ConnectionFailureReason) => {
    setReported(reason)
    // Only a tool still waiting can have failed to connect.
    const tool = tools().find((item) => !isConnected(props.state, item))
    if (tool)
      reportCrossToolEvent(props.intent, {
        event: "connection_failed",
        props: { tool, reason },
      })
  }

  const ToolCard = (cardProps: { tool: SetupTool }) => {
    const setup = TOOL_SETUPS[cardProps.tool]
    const connection = () =>
      props.state?.connections.find((c) => c.tool === cardProps.tool)
    return (
      <article
        class="rounded-2xl border border-border p-4 sm:p-5"
        data-testid={`cross-tool-connect-${cardProps.tool}`}
      >
        <header class="flex items-center gap-3">
          <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border">
            <Dynamic component={setup.icon} class="h-4 w-4" />
          </span>
          <h2 class="text-base font-semibold">{setup.name}</h2>
        </header>
        <div class="mt-4">
          <Show
            when={connection()?.connectedAt}
            fallback={
              <StatusLine
                state="waiting"
                testId={`cross-tool-status-${cardProps.tool}`}
              >
                {t(
                  msg(
                    "Waiting for {{tool}} to connect. This page updates on its own."
                  ),
                  { tool: setup.name }
                )}
              </StatusLine>
            }
          >
            {(at) => (
              <StatusLine
                state="done"
                testId={`cross-tool-status-${cardProps.tool}`}
              >
                {t(msg("{{tool}} is connected (approved at {{time}})."), {
                  tool: setup.name,
                  time: formatClock(at()),
                })}
              </StatusLine>
            )}
          </Show>
        </div>
        <Show when={!connection()?.connectedAt}>
          <p class="mt-4 text-sm leading-6 text-muted-foreground">
            {t(
              msg(
                "Ditto's approval screen shows what {{tool}} is asking for before you approve. To find your brief it needs to search and read your Ditto memory. You can disconnect it anytime in Settings, under Use Ditto in other apps."
              ),
              { tool: setup.name }
            )}
          </p>
          <Show when={setup.command && narrow()}>
            <p class="mt-4 flex items-start gap-2 rounded-xl border border-border bg-muted/25 p-3 text-sm">
              <Laptop class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <T>Run this on the computer you use it on.</T>
            </p>
          </Show>
          <ol class="mt-4 space-y-2 text-sm">
            <For each={setup.steps}>
              {(step, index) => (
                <li class="flex gap-3">
                  <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold">
                    {index() + 1}
                  </span>
                  <span class="pt-0.5">{t(step)}</span>
                </li>
              )}
            </For>
          </ol>
          <div class="mt-4">
            <Show
              when={setup.command}
              fallback={
                <CopyField
                  value={getCurrentMCPURL()}
                  label={t(msg("Copy the Ditto URL"))}
                  onCopied={() => attempted(cardProps.tool)}
                />
              }
            >
              {(command) => (
                <CopyField
                  value={command()()}
                  label={t(msg("Copy the setup command"))}
                  onCopied={() => attempted(cardProps.tool)}
                />
              )}
            </Show>
          </div>
          <Show when={setup.note}>
            {(note) => (
              <p class="mt-3 text-xs leading-5 text-muted-foreground">
                {t(note())}
              </p>
            )}
          </Show>
          <div class="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <Show when={setup.openURL}>
              {(url) => (
                <a
                  href={url()}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex min-h-10 items-center gap-1.5 font-medium underline underline-offset-4"
                  onClick={() => attempted(cardProps.tool)}
                >
                  {setup.openLabel ? t(setup.openLabel) : setup.name}
                  <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </Show>
            <a
              href={setup.docsURL}
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex min-h-10 items-center gap-1.5 text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              {t(msg("{{tool}} help"), { tool: setup.name })}
              <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </Show>
      </article>
    )
  }

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={
        tools().length > 1
          ? t(msg("Connect your two tools"))
          : t(msg("Connect {{tool}}"), {
              tool: TOOL_SETUPS[tools()[0] ?? "claude"].name,
            })
      }
      lede={t(
        msg(
          "Add Ditto in the tool, then approve it. Your brief and choices stay saved if this takes a few tries."
        )
      )}
      primary={{
        label: <T>Continue</T>,
        onClick: props.onDone,
        disabled: !allConnected(),
        testId: "cross-tool-connect-continue",
      }}
      tertiary={{ label: <T>Not working?</T>, onClick: () => setHelp(true) }}
    >
      <div class="grid gap-4">
        <For each={tools()}>{(tool) => <ToolCard tool={tool} />}</For>
      </div>
      <Show when={help()}>
        <section
          class="mt-6 rounded-2xl border border-border bg-muted/20 p-4 sm:p-5"
          aria-labelledby="cross-tool-help"
        >
          <h2 id="cross-tool-help" class="text-base font-semibold">
            <T>What went wrong?</T>
          </h2>
          <div class="mt-3 flex flex-wrap gap-2">
            <For each={CONNECTION_FAILURE_REASONS}>
              {(reason) => (
                <button
                  type="button"
                  aria-pressed={reported() === reason ? "true" : "false"}
                  class="min-h-10 rounded-full border border-border px-4 text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-foreground aria-pressed:bg-muted/40"
                  onClick={() => report(reason)}
                >
                  {t(FAILURE_LABELS[reason])}
                </button>
              )}
            </For>
          </div>
          <Show when={reported()}>
            {(reason) => (
              <p
                class="mt-3 text-sm leading-6 text-muted-foreground"
                role="status"
              >
                {reason() === "plan"
                  ? t(
                      msg(
                        "Try another tool: Claude works on its Free plan with one custom connector."
                      )
                    )
                  : reason() === "sign_in"
                    ? t(
                        msg(
                          "Remove Ditto in the tool and add it again, then approve it in the window that opens."
                        )
                      )
                    : t(
                        msg(
                          "You can pick another tool, see a sample, or finish this later. Everything you saved stays."
                        )
                      )}
              </p>
            )}
          </Show>
          <div class="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <button
              type="button"
              class="min-h-10 font-medium underline underline-offset-4"
              onClick={props.onChangeTools}
            >
              <T>Choose a different tool</T>
            </button>
            <button
              type="button"
              class="min-h-10 font-medium underline underline-offset-4"
              onClick={props.onSample}
            >
              <T>See a sample instead</T>
            </button>
            <button
              type="button"
              class="min-h-10 text-muted-foreground underline underline-offset-4 hover:text-foreground"
              onClick={props.onSkip}
            >
              <T>Finish later</T>
            </button>
          </div>
        </section>
      </Show>
    </StepFrame>
  )
}
