import { ExternalLink } from "lucide-solid"
import { Show } from "solid-js"
import { type CrossTool, SETUP_TOOLS, type SetupTool } from "@/api/crossTool"
import StepFrame from "@/components/onboarding/StepFrame"
import { msg, T, useT } from "@/i18n"
import { TEST_PROMPT, TOOL_SETUPS } from "@/lib/aiToolSetup"
import type { JSX } from "@solidjs/web"

/**
 * The close of the cross-tool setup. It says what actually happened: a
 * verified readback names the tools that read the brief and offers to continue
 * there; a sample or a "finish later" says nothing was connected.
 */
export default function CrossToolDone(props: {
  eyebrow?: JSX.Element
  state: CrossTool | undefined
  sample: boolean
  finishing: boolean
  onFinish: () => void
}) {
  const t = useT()
  const verified = () =>
    (props.state?.outcome.completed ? props.state.outcome.tools : []).filter(
      (tool): tool is SetupTool => SETUP_TOOLS.includes(tool as SetupTool)
    )
  const names = () => verified().map((tool) => TOOL_SETUPS[tool].name)
  const first = () => (verified()[0] ? TOOL_SETUPS[verified()[0]] : undefined)

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={
        verified().length
          ? t(msg("Your brief is in {{tools}}"), {
              tools: names().join(" and "),
            })
          : t(msg("Your setup is saved for later"))
      }
      lede={
        verified().length
          ? t(
              msg(
                "Ask in any connected tool and it reads your project from Ditto. Update the brief in Ditto and they all see the change."
              )
            )
          : t(
              msg(
                "Nothing was connected yet. Your brief stays in Ditto; connect a tool later in Settings, under Use Ditto in other apps."
              )
            )
      }
      primary={{
        label: <T>Open Ditto</T>,
        onClick: props.onFinish,
        busy: props.finishing,
        testId: "cross-tool-finish",
      }}
    >
      <Show when={first()?.continueURL ? first() : undefined}>
        {(setup) => (
          <a
            href={setup().continueURL}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex min-h-11 items-center gap-2 rounded-md border border-foreground px-4 text-sm font-semibold hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="cross-tool-continue-in"
          >
            {t(msg("Continue in {{tool}}"), { tool: setup().name })}
            <ExternalLink class="h-4 w-4" aria-hidden="true" />
          </a>
        )}
      </Show>
      <Show when={verified().length && !first()?.continueURL}>
        <p class="text-sm text-muted-foreground">
          {t(msg("Continue in {{tool}}: ask “{{question}}” any time."), {
            tool: names()[0] ?? "",
            question: t(TEST_PROMPT),
          })}
        </p>
      </Show>
      <Show when={props.sample && !verified().length}>
        <p class="mt-4 text-sm text-muted-foreground">
          <T>
            You saw a sample. It used made-up data and did not connect anything.
          </T>
        </p>
      </Show>
    </StepFrame>
  )
}
