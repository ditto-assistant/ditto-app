import { Check, Copy, Laptop, Terminal } from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import StepFrame from "@/components/onboarding/StepFrame"
import { useAgentAccountsList } from "@/hooks/useAgentAccounts"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, T, useT } from "@/i18n"
import { getCurrentMCPURL } from "@/lib/mcpUrls"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

type AgentChoice = "claude" | "codex"

const AGENTS: { id: AgentChoice; name: string }[] = [
  { id: "claude", name: "Claude Code" },
  { id: "codex", name: "Codex" },
]

/**
 * The command with line-break opportunities after "/" and before ".", so on a
 * phone the URL wraps at its parts instead of mid-word ("heydit / to.ai").
 * Copying still uses the plain string.
 */
function BreakableCommand(props: { text: string }) {
  const parts = () =>
    props.text
      .replace(/\//g, "/\u0000")
      .replace(/\./g, "\u0000.")
      .split("\u0000")
  return (
    <>
      {parts().map((part) => (
        <>
          {part}
          <wbr />
        </>
      ))}
    </>
  )
}

export function agentSetupCommand(choice: AgentChoice): string {
  const url = getCurrentMCPURL()
  return choice === "codex"
    ? `codex mcp add ditto --url ${url}`
    : `claude mcp add --transport http ditto ${url}`
}

/**
 * Connect a coding agent over MCP. Offered to developers — by their role
 * answer, or because they arrived from a developer-facing page — and always
 * skippable. "Connected" means a claimed agent account exists, which only the
 * agent's own claim link can create; the check button re-reads that list.
 */
export default function AgentStep(props: {
  eyebrow: JSX.Element
  onDone: (connected: boolean) => void
  onSkip: () => void
}) {
  const t = useT()
  const agents = useAgentAccountsList()
  const [choice, setChoice] = createSignal<AgentChoice>("claude")
  const [status, setStatus] = createSignal("")
  const [copied, setCopied] = createSignal(false)
  const narrow = useMediaQuery("(max-width: 639px)")

  const connected = () =>
    Boolean(
      queryData(agents)?.agents.some((agent) => agent.status !== "revoked")
    )

  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard")
      await navigator.clipboard.writeText(agentSetupCommand(choice()))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setStatus(
        t(msg("Copy isn't available here. Select the command and copy it."))
      )
    }
  }

  const check = async () => {
    setStatus(t(msg("Checking for a claimed agent…")))
    const result = await agents.refetch()
    const found = result.data?.agents.some(
      (agent) => agent.status !== "revoked"
    )
    if (found) {
      setStatus("")
      props.onDone(true)
      return
    }
    setStatus(
      t(
        msg(
          "No agent yet. Open the claim link your agent printed, then check again."
        )
      )
    )
  }

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={<T>Give your coding agent Ditto's memory</T>}
      lede={
        <T>
          One command connects Claude Code or Codex to Ditto, so it remembers
          your projects and decisions between sessions.
        </T>
      }
      // On a phone there is no terminal to run the command in, so skipping is
      // the real way forward and checking becomes the quiet action.
      primary={
        connected()
          ? { label: <T>Continue</T>, onClick: () => props.onDone(true) }
          : narrow()
            ? { label: <T>Skip for now</T>, onClick: props.onSkip }
            : {
                label: <T>Check connection</T>,
                onClick: () => void check(),
                busy: !agents.isPending && agents.isFetching,
                testId: "onboarding-agent-check",
              }
      }
      tertiary={
        connected()
          ? undefined
          : narrow()
            ? {
                label: <T>Check connection</T>,
                onClick: () => void check(),
                busy: !agents.isPending && agents.isFetching,
                testId: "onboarding-agent-check",
              }
            : { label: <T>Skip for now</T>, onClick: props.onSkip }
      }
    >
      <Show
        when={!connected()}
        fallback={
          <p class="flex items-center gap-2 rounded-xl border border-status-positive/40 bg-muted/25 p-4 text-sm font-medium">
            <Check class="h-4 w-4 text-status-positive" aria-hidden="true" />
            <T>A coding agent is connected to your Ditto.</T>
          </p>
        }
      >
        <Show when={narrow()}>
          <p class="mb-5 flex items-start gap-3 rounded-xl border border-border bg-muted/25 p-3 text-sm leading-6">
            <Laptop class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <T>
              Run this on the computer you code on. You can skip it now and find
              it later in Settings → Connectors → Use Ditto in other apps.
            </T>
          </p>
        </Show>
        <div
          role="radiogroup"
          aria-label={t(msg("Choose your coding agent"))}
          class="inline-flex rounded-xl border border-border p-1"
        >
          <For each={AGENTS}>
            {(agent) => (
              <button
                type="button"
                role="radio"
                aria-checked={choice() === agent.id ? "true" : "false"}
                class={cn(
                  "min-h-10 rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  choice() === agent.id
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
                onClick={() => {
                  setChoice(agent.id)
                  setStatus("")
                }}
              >
                {agent.name}
              </button>
            )}
          </For>
        </div>

        <div class="mt-5 flex items-stretch overflow-hidden rounded-xl border border-border bg-muted/30">
          <Terminal
            class="ml-4 mt-4 h-4 w-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          {/* Wraps on a phone instead of hiding most of the command. */}
          <code class="min-w-0 flex-1 whitespace-pre-wrap px-3 py-3.5 font-mono text-sm [overflow-wrap:anywhere] sm:overflow-x-auto sm:whitespace-nowrap">
            <BreakableCommand text={agentSetupCommand(choice())} />
          </code>
          <button
            type="button"
            class="flex min-w-12 items-center justify-center border-l border-border hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-label={t(msg("Copy setup command"))}
            onClick={() => void copy()}
          >
            <Show when={copied()} fallback={<Copy class="h-4 w-4" />}>
              <Check class="h-4 w-4 text-status-positive" />
            </Show>
          </button>
        </div>

        <ol class="mt-6 space-y-3 text-sm">
          <li class="flex gap-3">
            <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold">
              1
            </span>
            <T>Run the command in your terminal.</T>
          </li>
          <li class="flex gap-3">
            <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold">
              2
            </span>
            <T>Open the claim link your agent prints and approve it.</T>
          </li>
          <li class="flex gap-3">
            <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold">
              3
            </span>
            <T>Come back here and check the connection.</T>
          </li>
        </ol>
        <Show when={status()}>
          <p role="status" class="mt-4 text-sm text-muted-foreground">
            {status()}
          </p>
        </Show>
      </Show>
    </StepFrame>
  )
}
