import {
  ArrowLeftRight,
  Check,
  Copy,
  Database,
  KeyRound,
  Plus,
  Wrench,
} from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import type {
  AppResponse,
  GraphKeyResponse,
  GraphTransferResponse,
} from "@/api/appStore"
import type { MCPTool } from "@/api/mcpTools"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  useApps,
  useCreateApp,
  useCreateGraphTransfer,
  useMCPTools,
  useMintGraphKey,
} from "@/hooks/useAppStore"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import CIInstructions from "./CIInstructions"
import GraphKeysList from "./GraphKeysList"
import ToolPicker from "./ToolPicker"

// DedicatedGraphsSection — create a single-purpose, user-owned knowledge graph
// and get a CI/agent key scoped to ONLY that graph. The graph shows up in the
// Memories tab; the key can never write to your main memory. "So easy an agent
// could do it" — the same flow is available via the CLI (`heyditto graphs ...`).
const DedicatedGraphsSection: Component = () => {
  const apps = useApps()
  const createApp = useCreateApp()
  const mintKey = useMintGraphKey()
  const mcpTools = useMCPTools()
  const createTransfer = useCreateGraphTransfer()

  const [name, setName] = createSignal("")
  const [mintedFor, setMintedFor] = createSignal<string | null>(null)
  const [mintedKey, setMintedKey] = createSignal<GraphKeyResponse | null>(null)
  const [copied, setCopied] = createSignal(false)
  // The active transfer claim link (shown once after minting), per graph.
  const [transferFor, setTransferFor] = createSignal<string | null>(null)
  const [transfer, setTransfer] = createSignal<GraphTransferResponse | null>(
    null
  )
  const [transferCopied, setTransferCopied] = createSignal(false)
  // Which graph's tool picker is open, and the per-graph selected tool names.
  const [pickerFor, setPickerFor] = createSignal<string | null>(null)
  const [toolSel, setToolSel] = createSignal<Record<string, string[]>>({})

  const graphs = createMemo<AppResponse[]>(() =>
    apps.isLoading ? [] : (apps.data?.apps ?? [])
  )
  const allTools = createMemo<MCPTool[]>(() =>
    mcpTools.isLoading ? [] : (mcpTools.data?.tools ?? [])
  )
  const allToolNames = createMemo(() => allTools().map((t) => t.name))

  // Open/close a graph's tool picker, seeding the selection to "all" on first open.
  const togglePicker = (appId: string) => {
    if (pickerFor() === appId) {
      setPickerFor(null)
      return
    }
    setToolSel((m) => (m[appId] ? m : { ...m, [appId]: [...allToolNames()] }))
    setPickerFor(appId)
  }
  const toolChecked = (appId: string, tool: string) =>
    (toolSel()[appId] ?? allToolNames()).includes(tool)
  const toggleTool = (appId: string, tool: string) => {
    setToolSel((m) => {
      const cur = m[appId] ?? [...allToolNames()]
      const next = cur.includes(tool)
        ? cur.filter((t) => t !== tool)
        : [...cur, tool]
      return { ...m, [appId]: next }
    })
  }
  // The tools to send when minting: undefined (= all) unless the user narrowed
  // it. Compare the actual tool NAMES, not just the count — if the catalog
  // changed after the picker was seeded (e.g. a tool was added), an equal-length
  // check could misread "all" as a custom subset and over-restrict the key.
  const toolsForMint = (appId: string): string[] | undefined => {
    const sel = toolSel()[appId]
    if (!sel) return undefined
    const all = allToolNames()
    if (sel.length === all.length && all.every((t) => sel.includes(t))) {
      return undefined
    }
    return sel
  }

  const onCreate = (e: Event) => {
    e.preventDefault()
    const n = name().trim()
    if (!n) return
    createApp.mutate(n, { onSuccess: () => setName("") })
  }

  const onMint = (appId: string) => {
    mintKey.mutate(
      { appId, tools: toolsForMint(appId) },
      {
        onSuccess: (res) => {
          setMintedFor(appId)
          setMintedKey(res ?? null)
          setCopied(false)
          setPickerFor(null)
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

  const onTransfer = (appId: string) => {
    createTransfer.mutate(appId, {
      onSuccess: (res) => {
        setTransferFor(appId)
        setTransfer(res ?? null)
        setTransferCopied(false)
      },
    })
  }

  const copyTransfer = async () => {
    const url = transfer()?.claimURL
    if (!url) return
    await copyTextToClipboard(url)
    setTransferCopied(true)
    setTimeout(() => setTransferCopied(false), 2000)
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
                  <div class="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-pressed={pickerFor() === g.appID}
                      onClick={() => togglePicker(g.appID)}
                      title="Choose which MCP tools this key can use"
                    >
                      <Wrench class="h-3.5 w-3.5" />
                      Tools
                    </Button>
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
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={createTransfer.isPending}
                      onClick={() => onTransfer(g.appID)}
                      title="Transfer this graph to another Ditto account"
                    >
                      <ArrowLeftRight class="h-3.5 w-3.5" />
                      Transfer
                    </Button>
                  </div>
                </div>

                {/* Tool picker: choose the key's MCP surface. All enabled by
                    default; uncheck to build a minimal custom MCP. */}
                <Show when={pickerFor() === g.appID}>
                  <div class="mt-2 rounded-md border border-border p-2.5">
                    <p class="mb-1.5 text-xs text-muted-foreground">
                      Tools this key can use (all enabled by default):
                    </p>
                    <ToolPicker
                      tools={allTools()}
                      selected={(n) => toolChecked(g.appID, n)}
                      onToggle={(n) => toggleTool(g.appID, n)}
                    />
                  </div>
                </Show>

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
                      The agent's memories write only to this graph.
                    </p>
                    <div class="mt-3 border-t border-border/60 pt-3">
                      <CIInstructions
                        apiKey={mintedKey()?.apiKey ?? ""}
                        graphAlias={g.appID}
                      />
                    </div>
                  </div>
                </Show>

                {/* Transfer claim link: hand it to the target account. They
                    sign into their own Ditto account and claim — the graph's
                    data + ownership move to them and your keys are revoked. */}
                <Show when={transferFor() === g.appID && transfer()?.claimURL}>
                  <div class="mt-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5">
                    <p class="mb-1.5 text-xs font-medium">
                      Send this link to the account you're transferring to —
                      it's shown once.
                    </p>
                    <div class="flex items-center gap-2">
                      <code class="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">
                        {transfer()?.claimURL}
                      </code>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={copyTransfer}
                        aria-label="Copy transfer link"
                      >
                        <Show
                          when={transferCopied()}
                          fallback={<Copy class="h-3.5 w-3.5" />}
                        >
                          <Check class={cn("h-3.5 w-3.5 text-primary")} />
                        </Show>
                      </Button>
                    </div>
                    <p class="mt-1.5 text-[11px] text-muted-foreground">
                      When they claim it, this graph's memories and ownership
                      move to their account and your keys for it stop working.
                      Nothing happens until they claim it.
                    </p>
                  </div>
                </Show>

                {/* Existing keys for this graph — edit each key's tool surface. */}
                <GraphKeysList appId={g.appID} />
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}

export default DedicatedGraphsSection
