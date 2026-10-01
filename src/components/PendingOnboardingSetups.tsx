import { A } from "@solidjs/router"
import { ArrowRight, CircleDashed } from "lucide-solid"
import { For, Show } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useOnboardingJourneys } from "@/hooks/useOnboarding"
import { untrackedQueryData } from "@/lib/untrackedQueryData"

/** Saved setup is a durable destination, visible until the agent is ready. */
export default function PendingOnboardingSetups(props: {
  sidebar?: boolean
  all?: boolean
}) {
  const { user } = useAuth()
  const query = useOnboardingJourneys()
  const pending = () => {
    void user()?.uid
    return (untrackedQueryData(query)?.journeys ?? []).filter(
      (j) => j.stage === "setting_up"
    )
  }
  const shown = () =>
    props.all ? pending() : pending().slice(0, props.sidebar ? 3 : 1)
  return (
    <Show
      when={pending().length}
      fallback={
        <Show when={props.all}>
          <p class="my-6 text-sm text-muted-foreground">
            {query.isError
              ? "Your saved setups could not be loaded. Please try again."
              : query.isPending
                ? "Loading saved setups…"
                : "You're all set. There are no unfinished agents."}
          </p>
          <Show when={query.isError}>
            <button
              onClick={() => void query.refetch()}
              class="text-sm text-primary"
            >
              Retry
            </button>
          </Show>
        </Show>
      }
    >
      <section
        aria-label="Unfinished agents"
        class={
          props.sidebar
            ? "mx-2 my-3 rounded-lg border border-primary/25 bg-primary/5 p-2"
            : "mx-auto my-3 w-full max-w-3xl rounded-lg border border-primary/25 bg-primary/5 p-4"
        }
      >
        <h2 class="mb-2 text-sm font-semibold">Finish setting up</h2>
        <For each={shown()}>
          {(journey) => (
            <A
              href={`/onboarding?journey=${encodeURIComponent(journey.id)}`}
              class="flex items-center gap-3 rounded-md p-2 text-sm hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="unfinished-agent"
            >
              <CircleDashed
                class="size-5 shrink-0 text-primary"
                aria-hidden="true"
              />
              <div class="min-w-0 flex-1">
                <p class="break-words font-medium">
                  {journey.agentName || "Docs to Notion assistant"}
                </p>
                <p class="mt-0.5 text-xs text-muted-foreground">
                  Unfinished agent ·{" "}
                  {
                    journey.requirements.filter((r) => r.status === "connected")
                      .length
                  }{" "}
                  of {journey.requirements.length} apps connected
                </p>
                <span class="mt-1 inline-block text-xs font-medium text-primary">
                  Finish setup
                </span>
              </div>
              <ArrowRight
                class="size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
            </A>
          )}
        </For>
        <Show when={!props.all && pending().length > shown().length}>
          <A
            href="/onboarding?view=saved"
            class="mt-2 block px-2 text-xs font-medium text-primary"
          >
            View all {pending().length} unfinished agents
          </A>
        </Show>
      </section>
    </Show>
  )
}
