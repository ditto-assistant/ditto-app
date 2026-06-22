import { Check, Copy, Database, KeyRound, Plus } from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import type { AppResponse, GraphKeyResponse } from "@/api/appStore"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useApps, useCreateApp, useMintGraphKey } from "@/hooks/useAppStore"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

// DedicatedGraphsSection — create a single-purpose, user-owned knowledge graph
// and get a CI/agent key scoped to ONLY that graph. The graph shows up in the
// Memories tab; the key can never write to your main memory. "So easy an agent
// could do it" — the same flow is available via the CLI (`heyditto graphs ...`).
const DedicatedGraphsSection: Component = () => {
  const apps = useApps()
  const createApp = useCreateApp()
  const mintKey = useMintGraphKey()

  const [name, setName] = createSignal("")
  const [mintedFor, setMintedFor] = createSignal<string | null>(null)
  const [mintedKey, setMintedKey] = createSignal<GraphKeyResponse | null>(null)
  const [copied, setCopied] = createSignal(false)

  const graphs = createMemo<AppResponse[]>(() =>
    apps.isLoading ? [] : (apps.data?.apps ?? [])
  )

  const onCreate = (e: Event) => {
    e.preventDefault()
    const n = name().trim()
    if (!n) return
    createApp.mutate(n, { onSuccess: () => setName("") })
  }

  const onMint = (appId: string) => {
    mintKey.mutate(
      { appId },
      {
        onSuccess: (res) => {
          setMintedFor(appId)
          setMintedKey(res ?? null)
          setCopied(false)
        },
      }
    )
  }

  const copyKey = async () => {
    const k = mintedKey()?.apiKey
    if (!k) return
    await copyTextToClipboard(k)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section class="space-y-3">
      <div class="space-y-1">
        <h3 class="flex items-center gap-2 text-sm font-semibold">
          <Database class="h-4 w-4" /> Dedicated graphs
        </h3>
        <p class="text-xs text-muted-foreground">
          A single-purpose knowledge graph you own — perfect for an agent in CI.
          Create one, drop its key into your pipeline, and the agent's memories
          land here (viewable in your Memories tab) without ever touching your
          main memory.
        </p>
      </div>

      <form class="flex gap-2" onSubmit={onCreate}>
        <Input
          placeholder="Graph name (e.g. feedback-triager)"
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          disabled={createApp.isPending}
        />
        <Button type="submit" disabled={createApp.isPending || !name().trim()}>
          <Plus class="h-4 w-4" />
          Create
        </Button>
      </form>

      <Show
        when={graphs().length > 0}
        fallback={
          <p class="text-xs text-muted-foreground">
            No dedicated graphs yet. Create one above.
          </p>
        }
      >
        <ul class="space-y-2">
          <For each={graphs()}>
            {(g) => (
              <li class="rounded-lg border border-border p-3">
                <div class="flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <p class="truncate text-sm font-medium">
                      {g.name || g.appID}
                    </p>
                    <p class="truncate font-mono text-xs text-muted-foreground">
                      {g.appID}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={mintKey.isPending}
                    onClick={() => onMint(g.appID)}
                    title="Generate a CI/agent key scoped to this graph"
                  >
                    <KeyRound class="h-3.5 w-3.5" />
                    Generate key
                  </Button>
                </div>

                <Show when={mintedFor() === g.appID && mintedKey()?.apiKey}>
                  <div class="mt-2 rounded-md border border-primary/40 bg-primary/5 p-2.5">
                    <p class="mb-1.5 text-xs font-medium">
                      Copy this key now — you won't see it again.
                    </p>
                    <div class="flex items-center gap-2">
                      <code class="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">
                        {mintedKey()?.apiKey}
                      </code>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={copyKey}
                        aria-label="Copy key"
                      >
                        <Show
                          when={copied()}
                          fallback={<Copy class="h-3.5 w-3.5" />}
                        >
                          <Check class={cn("h-3.5 w-3.5 text-primary")} />
                        </Show>
                      </Button>
                    </div>
                    <p class="mt-1.5 text-[11px] text-muted-foreground">
                      Set it as <code>DITTO_API_KEY</code> in your CI secrets.
                      The agent's memories write only to this graph.
                    </p>
                  </div>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}

export default DedicatedGraphsSection
