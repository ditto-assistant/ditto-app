import { createSignal, For, Show } from "solid-js"
import {
  type CrossTool,
  type CrossToolIntent,
  LEAVING_TOOLS,
  type LeavingTool,
  SETUP_TOOLS,
  type SetupTool,
} from "@/api/crossTool"
import StepFrame from "@/components/onboarding/StepFrame"
import {
  plannedTools,
  toolsToChoose,
} from "@/components/onboarding/crossToolModel"
import { useCrossToolMutations } from "@/hooks/useCrossTool"
import { msg, T, useT } from "@/i18n"
import { LEAVING_TOOL_NAMES, TOOL_SETUPS } from "@/lib/aiToolSetup"
import { notifyError } from "@/lib/errors"
import type { JSX } from "@solidjs/web"
import { ToolOption } from "./parts"

/**
 * Choose the AI tools to connect. one-memory asks for two; tell-once for one;
 * switch-ai asks which AI someone is leaving (never connected, so it may be a
 * tool Ditto cannot connect to) and where they want to continue. Only tools
 * with a verified setup are offered to connect.
 */
export default function ToolsStep(props: {
  eyebrow?: JSX.Element
  intent: CrossToolIntent
  state: CrossTool | undefined
  /** Resolves once this visit's landing context has reached the server. */
  beforeSave: () => Promise<unknown>
  onDone: () => void
}) {
  const t = useT()
  const { plan } = useCrossToolMutations()
  const max = () => toolsToChoose(props.intent)
  const switching = () => props.intent === "switch-ai"
  const [chosen, setChosen] = createSignal<SetupTool[]>(
    plannedTools(props.state)
  )
  const [leaving, setLeaving] = createSignal<LeavingTool | "">(
    LEAVING_TOOLS.includes(props.state?.plan.leaving as LeavingTool)
      ? (props.state?.plan.leaving as LeavingTool)
      : ""
  )
  const [saving, setSaving] = createSignal(false)

  const toggle = (tool: SetupTool) => {
    if (max() === 1) {
      setChosen([tool])
      return
    }
    setChosen((list) =>
      list.includes(tool)
        ? list.filter((item) => item !== tool)
        : list.length < max()
          ? [...list, tool]
          : list
    )
  }
  const ready = () =>
    chosen().length === max() && (!switching() || leaving() !== "")

  const save = async () => {
    setSaving(true)
    try {
      await props.beforeSave()
      await plan.mutate({
        tools: chosen(),
        leaving: switching() ? leaving() : "",
      })
      props.onDone()
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't save your tools")) })
    } finally {
      setSaving(false)
    }
  }

  const title = () =>
    switching()
      ? t(msg("Switch AIs and keep your context"))
      : max() === 2
        ? t(msg("Which two AI tools do you use?"))
        : t(msg("Which AI tool should read your brief first?"))
  const lede = () =>
    switching()
      ? t(
          msg(
            "Ditto can't reset another AI's usage limit. It keeps your project in Ditto so the AI you continue in can pick it up."
          )
        )
      : max() === 2
        ? t(
            msg(
              "You'll save one project brief, and both tools will read it from Ditto."
            )
          )
        : t(msg("Connect it once and it can read the brief you just saved."))

  const SetupList = () => (
    <div
      role={max() === 1 ? "radiogroup" : "group"}
      aria-label={
        switching()
          ? t(msg("Where do you want to continue?"))
          : t(msg("AI tools to connect"))
      }
      class="grid gap-3 sm:grid-cols-2"
    >
      <For each={SETUP_TOOLS}>
        {(tool) => {
          const setup = TOOL_SETUPS[tool]
          return (
            <ToolOption
              name={setup.name}
              icon={setup.icon}
              detail={
                <>
                  {t(setup.where)}
                  <Show when={setup.note}>{(note) => <> · {t(note())}</>}</Show>
                </>
              }
              multiple={max() > 1}
              selected={chosen().includes(tool)}
              disabled={
                (switching() && leaving() === tool) ||
                (max() > 1 &&
                  chosen().length >= max() &&
                  !chosen().includes(tool))
              }
              onSelect={() => toggle(tool)}
              testId={`cross-tool-option-${tool}`}
            />
          )
        }}
      </For>
    </div>
  )

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={title()}
      lede={lede()}
      primary={{
        label: <T>Continue</T>,
        onClick: () => void save(),
        disabled: !ready(),
        busy: saving(),
        testId: "cross-tool-tools-continue",
      }}
      footnote={
        <T>
          Only tools you connect can read your Ditto memory, and only after you
          approve them.
        </T>
      }
    >
      <Show when={switching()} fallback={<SetupList />}>
        <h2 class="mb-3 text-base font-semibold">
          <T>Which AI are you leaving?</T>
        </h2>
        <div
          role="radiogroup"
          aria-label={t(msg("Which AI are you leaving?"))}
          class="mb-8 flex flex-wrap gap-2"
        >
          <For each={LEAVING_TOOLS}>
            {(tool) => (
              <button
                type="button"
                role="radio"
                aria-checked={leaving() === tool ? "true" : "false"}
                data-testid={`cross-tool-leaving-${tool}`}
                class={
                  leaving() === tool
                    ? "min-h-10 rounded-full border border-foreground bg-muted/40 px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    : "min-h-10 rounded-full border border-border px-4 text-sm hover:bg-muted/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                }
                onClick={() => {
                  setLeaving(tool)
                  if (chosen().includes(tool as SetupTool)) setChosen([])
                }}
              >
                {tool === "other"
                  ? t(msg("Another AI"))
                  : LEAVING_TOOL_NAMES[tool]}
              </button>
            )}
          </For>
        </div>
        <h2 class="mb-1 text-base font-semibold">
          <T>Where do you want to continue?</T>
        </h2>
        <p class="mb-3 text-sm text-muted-foreground">
          <T>You'll set up only this one.</T>
        </p>
        <SetupList />
      </Show>
    </StepFrame>
  )
}
