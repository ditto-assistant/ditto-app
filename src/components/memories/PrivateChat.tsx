import { Show } from "solid-js"
import { T } from "@/i18n"
import { useMemoryFacts } from "@/hooks/useMemoryFacts"
import { SovereignFactsUnlock } from "./SovereignFactsUnlock"
import { PrivateRecall } from "./PrivateRecall"
import { Button } from "@/components/ui/button"

export default function PrivateChat() {
  const facts = useMemoryFacts()
  return (
    <div class="min-h-0 flex-1 overflow-y-auto p-4">
      <div class="mx-auto max-w-2xl space-y-4">
        <Show when={facts.locked()}>
          <SovereignFactsUnlock unlock={facts.unlock} />
        </Show>
        <Show
          when={facts.recall?.()}
          keyed
          fallback={
            <p role="status">
              <T>
                Personal cloud recall is paused. Unlock Sovereign Memory on a
                trusted device to continue.
              </T>
            </p>
          }
        >
          {(session) => (
            <>
              <Button variant="outline" onClick={facts.lock}>
                <T>Lock</T>
              </Button>
              <PrivateRecall session={session} />
            </>
          )}
        </Show>
      </div>
    </div>
  )
}
