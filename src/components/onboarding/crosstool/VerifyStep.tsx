import { ExternalLink } from "lucide-solid"
import { For, Show } from "solid-js"
import type { CrossTool, CrossToolIntent, SetupTool } from "@/api/crossTool"
import StepFrame from "@/components/onboarding/StepFrame"
import {
  plannedTools,
  retrievedAt,
} from "@/components/onboarding/crossToolModel"
import { msg, T, useT } from "@/i18n"
import { TEST_PROMPT, TOOL_SETUPS } from "@/lib/aiToolSetup"
import type { JSX } from "@solidjs/web"
import { CopyField, formatClock, StatusLine } from "./parts"

/**
 * The proof. The person asks the connected tool about their project; the
 * backend records when that tool's MCP call actually returned the saved brief
 * (pkg/mcp/onboarding_brief.go). Only that marks a tool done: connecting, or
 * anything clicked here, never does.
 */
export default function VerifyStep(props: {
  eyebrow?: JSX.Element
  intent: CrossToolIntent
  state: CrossTool | undefined
  onDone: () => void
  onSample: () => void
  onSkip: () => void
}) {
  const t = useT()
  // switch-ai proves the tool someone continues in; the rest prove every chosen tool.
  const tools = (): SetupTool[] => {
    const list = plannedTools(props.state)
    return props.intent === "switch-ai" ? list.slice(0, 1) : list
  }
  const nextStep = () => props.state?.brief?.nextStep ?? ""
  const completed = () => props.state?.outcome.completed ?? false

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={
        tools().length > 1
          ? t(msg("Ask both tools about your project"))
          : t(msg("Ask {{tool}} about your project"), {
              tool: TOOL_SETUPS[tools()[0] ?? "claude"].name,
            })
      }
      lede={t(
        msg(
          "Paste this question into a new chat. Ditto marks this done when the tool actually reads your brief from Ditto, not when you connect it."
        )
      )}
      primary={{
        label: <T>Continue</T>,
        onClick: props.onDone,
        disabled: !completed(),
        testId: "cross-tool-verify-continue",
      }}
      tertiary={{ label: <T>See a sample instead</T>, onClick: props.onSample }}
    >
      <CopyField
        value={t(TEST_PROMPT)}
        label={t(msg("Copy the question"))}
        mono={false}
      />
      <Show when={nextStep()}>
        <p class="mt-4 text-sm leading-6 text-muted-foreground">
          {t(msg("It should answer with your next step: “{{step}}”."), {
            step: nextStep(),
          })}
        </p>
      </Show>
      <div class="mt-6 grid gap-3" aria-live="polite">
        <For each={tools()}>
          {(tool) => {
            const setup = TOOL_SETUPS[tool]
            const at = () => retrievedAt(props.state, tool)
            return (
              <div
                class="rounded-2xl border border-border p-4"
                data-testid={`cross-tool-verify-${tool}`}
              >
                <Show
                  when={at()}
                  fallback={
                    <StatusLine
                      state="waiting"
                      testId={`cross-tool-readback-${tool}`}
                    >
                      {t(
                        msg(
                          "Waiting for {{tool}} to read your brief from Ditto."
                        ),
                        { tool: setup.name }
                      )}
                    </StatusLine>
                  }
                >
                  {(time) => (
                    <StatusLine
                      state="done"
                      testId={`cross-tool-readback-${tool}`}
                    >
                      {t(
                        msg("{{tool}} read your brief from Ditto at {{time}}."),
                        { tool: setup.name, time: formatClock(time()) }
                      )}
                    </StatusLine>
                  )}
                </Show>
                <Show when={!at() && setup.continueURL}>
                  {(_) => (
                    <a
                      href={setup.continueURL}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="mt-3 inline-flex min-h-10 items-center gap-1.5 text-sm font-medium underline underline-offset-4"
                    >
                      {t(msg("Open {{tool}}"), { tool: setup.name })}
                      <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                </Show>
              </div>
            )
          }}
        </For>
      </div>
      <p class="mt-6 text-sm text-muted-foreground">
        <T>
          Not answering from Ditto? Mention Ditto in the question, or check that
          the connection is turned on in that chat.
        </T>{" "}
        <button
          type="button"
          class="underline underline-offset-4 hover:text-foreground"
          onClick={props.onSkip}
        >
          <T>Finish later</T>
        </button>
      </p>
    </StepFrame>
  )
}
