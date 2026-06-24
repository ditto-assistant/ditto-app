import {
  Archive,
  ArrowLeftRight,
  Check,
  Copy,
  Database,
  KeyRound,
  Plus,
  Rocket,
  Trash2,
  Wrench,
} from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import type { AppResponse, GraphKeyResponse } from "@/api/appStore"
import type { MCPTool } from "@/api/mcpTools"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAdminAccount } from "@/hooks/useAdminKeys"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useCancelGraphTransfer,
  useCreateDedicatedGraph,
  useCreateGraphTransfer,
  useDeleteApp,
  useGraphs,
  useMCPTools,
  useMintGraphKey,
  usePromoteGraph,
  useUpdateApp,
} from "@/hooks/useAppStore"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import CIInstructions from "./CIInstructions"
import GraphKeysList from "./GraphKeysList"
import IncomingGraphTransfers from "./IncomingGraphTransfers"
import ToolPicker from "./ToolPicker"

// DedicatedGraphsSection — create a single-purpose, user-owned knowledge graph
// and get a CI/agent key scoped to ONLY that graph. The graph shows up in the
// Memories tab; the key can never write to your main memory. "So easy an agent
// could do it" — the same flow is available via the CLI (`heyditto graphs ...`).
const DedicatedGraphsSection: Component = () => {
  const graphsQuery = useGraphs()
  const createGraph = useCreateDedicatedGraph()
  const mintKey = useMintGraphKey()
  const mcpTools = useMCPTools()
  const createTransfer = useCreateGraphTransfer()
  const cancelTransferMut = useCancelGraphTransfer()
  const updateApp = useUpdateApp()
  const deleteApp = useDeleteApp()
  const promote = usePromoteGraph()
  const adminAccount = useAdminAccount()
  const { showConfirmationDialog } = useConfirmationDialog()

  // Whether the user is already a Ditto developer (has an enabled org). When true,
  // promoting reuses it; when false, promoting creates one (we ask for its name).
  const hasOrg = () => !adminAccount.isLoading && !!adminAccount.data?.enabled

  const confirmDelete = (g: AppResponse) => {
    showConfirmationDialog({
      title: `Delete ${g.name || g.appID}?`,
      content: (
        <span>
          This permanently deletes the graph{" "}
          <span class="font-mono">{g.appID}</span> — all of its memories and
          content, plus its CI/agent keys. This can't be undone. Your other
          graphs (including your main Memories) are unaffected.
        </span>
      ),
      confirmLabel: "Delete graph",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: () => deleteApp.mutate(g.appID),
    })
  }

  const [name, setName] = createSignal("")
  const [mintedFor, setMintedFor] = createSignal<string | null>(null)
  const [mintedKey, setMintedKey] = createSignal<GraphKeyResponse | null>(null)
  const [copied, setCopied] = createSignal(false)
  // Which graph's transfer form is open, and the typed target (username/email).
  const [transferFor, setTransferFor] = createSignal<string | null>(null)
  const [transferTarget, setTransferTarget] = createSignal("")
  // Which graph's "make it an app" panel is open, and the typed org name (only
  // asked when the user has no developer org yet).
  const [promoteFor, setPromoteFor] = createSignal<string | null>(null)
  const [orgNameInput, setOrgNameInput] = createSignal("")
  // Which graph's tool picker is open, and the per-graph selected tool names.
  const [pickerFor, setPickerFor] = createSignal<string | null>(null)
  const [toolSel, setToolSel] = createSignal<Record<string, string[]>>({})

  const graphs = createMemo<AppResponse[]>(() =>
    graphsQuery.isLoading ? [] : (graphsQuery.data?.graphs ?? [])
  )
  // Apps own graphs. Order the flat list so standalone graphs come first, then
  // each app immediately followed by the graphs it owns — so the grouping reads
  // top-to-bottom without a nested component.
  const appNameById = createMemo(() => {
    const m = new Map<string, string>()
    for (const g of graphs())
      if (g.kind === "app") m.set(g.appID, g.name || g.appID)
    return m
  })
  const parentName = (g: AppResponse) =>
    g.parentAppID ? (appNameById().get(g.parentAppID) ?? g.parentAppID) : ""
  const sortedGraphs = createMemo<AppResponse[]>(() => {
    const all = graphs()
    const apps = all.filter((g) => g.kind === "app")
    const childrenOf = (id: string) => all.filter((g) => g.parentAppID === id)
    const standalone = all.filter(
      (g) => g.kind !== "app" && !appNameById().has(g.parentAppID)
    )
    const out: AppResponse[] = [...standalone]
    for (const a of apps) {
      out.push(a)
      out.push(...childrenOf(a.appID))
    }
    return out
  })
  const allTools = createMemo<MCPTool[]>(() =>
    mcpTools.isLoading ? [] : (mcpTools.data?.tools ?? [])
  )
  const allToolNames = createMemo(() => allTools().map((t) => t.name))

  // Open/close a graph's tool picker, seeding the selection to "all" on first
  // open. Only seed once the catalog has loaded — seeding [] before then would
  // start the picker all-unchecked (and mint a key with no tools); toolChecked
  // falls back to "all" while unseeded.
  const togglePicker = (appId: string) => {
    if (pickerFor() === appId) {
      setPickerFor(null)
      return
    }
    if (allToolNames().length > 0) {
      setToolSel((m) => (m[appId] ? m : { ...m, [appId]: [...allToolNames()] }))
    }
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
    createGraph.mutate(n, { onSuccess: () => setName("") })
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

  const toggleTransfer = (appId: string) => {
    setTransferTarget("")
    setTransferFor((cur) => (cur === appId ? null : appId))
  }
  const sendTransfer = (appId: string) => {
    const target = transferTarget().trim()
    if (!target) return
    createTransfer.mutate(
      { appId, target },
      { onSuccess: () => setTransferFor(null) }
    )
  }
  const cancelTransfer = (appId: string) => {
    cancelTransferMut.mutate(appId, { onSuccess: () => setTransferFor(null) })
  }

  // Inline "new graph in this app" form per app (app owns many graphs).
  const [newGraphFor, setNewGraphFor] = createSignal<string | null>(null)
  const [newGraphName, setNewGraphName] = createSignal("")
  const toggleNewGraph = (appId: string) => {
    setNewGraphName("")
    setNewGraphFor((cur) => (cur === appId ? null : appId))
  }
  const createChildGraph = (parentAppID: string) => {
    const n = newGraphName().trim()
    if (!n) return
    createGraph.mutate(
      { name: n, parentAppID },
      { onSuccess: () => setNewGraphFor(null) }
    )
  }

  const togglePromote = (appId: string) => {
    setOrgNameInput("")
    setPromoteFor((cur) => (cur === appId ? null : appId))
  }
  const doPromote = (appId: string) => {
    // Org name only matters on first promotion (creating the org); reused after.
    const orgName = hasOrg() ? undefined : orgNameInput().trim() || undefined
    promote.mutate({ appId, orgName }, { onSuccess: () => setPromoteFor(null) })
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
          main memory. Turn a graph into an <span class="font-medium">app</span>{" "}
          to publish it and let it own several graphs — each with its own keys.
        </p>
      </div>

      <div data-settings-focus="developer.graph-transfers" tabIndex={-1}>
        {/* Graphs other accounts are transferring TO you — approve/deny here. */}
        <IncomingGraphTransfers />
      </div>

      <form class="flex gap-2" onSubmit={onCreate}>
        <Input
          placeholder="Graph name (e.g. feedback-triager)"
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          disabled={createGraph.isPending}
        />
        <Button
          type="submit"
          disabled={createGraph.isPending || !name().trim()}
        >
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
          <For each={sortedGraphs()}>
            {(g) => (
              <li
                class={cn(
                  "rounded-lg border border-border p-3",
                  g.parentAppID && "ml-4 border-l-primary/40"
                )}
              >
                <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div class="min-w-0">
                    <p class="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {g.name || g.appID}
                      <Show when={g.kind === "app"}>
                        <span class="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                          App
                        </span>
                      </Show>
                      <Show when={parentName(g)}>
                        <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                          in {parentName(g)}
                        </span>
                      </Show>
                      <Show when={g.archived}>
                        <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                          Archived
                        </span>
                      </Show>
                    </p>
                    <p class="truncate font-mono text-xs text-muted-foreground">
                      {g.appID}
                    </p>
                  </div>
                  <div class="flex flex-wrap items-center gap-1 sm:shrink-0">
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
                      aria-pressed={transferFor() === g.appID}
                      onClick={() => toggleTransfer(g.appID)}
                      title="Transfer this graph to another Ditto account"
                    >
                      <ArrowLeftRight class="h-3.5 w-3.5" />
                      Transfer
                    </Button>
                    {/* An app owns graphs: add one here. */}
                    <Show when={g.kind === "app"}>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-pressed={newGraphFor() === g.appID}
                        onClick={() => toggleNewGraph(g.appID)}
                        title="Create a new graph owned by this app"
                      >
                        <Plus class="h-3.5 w-3.5" />
                        New graph
                      </Button>
                    </Show>
                    {/* Only a standalone graph can be turned into an app (additive —
                        it stays a graph and gains app powers). */}
                    <Show when={g.kind !== "app" && !g.parentAppID}>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-pressed={promoteFor() === g.appID}
                        onClick={() => togglePromote(g.appID)}
                        title="Give this graph app powers — it stays a graph and can then own more graphs + be published"
                      >
                        <Rocket class="h-3.5 w-3.5" />
                        Make it an app
                      </Button>
                    </Show>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={updateApp.isPending}
                      onClick={() =>
                        updateApp.mutate({
                          appId: g.appID,
                          archived: !g.archived,
                        })
                      }
                      title={g.archived ? "Unarchive graph" : "Archive graph"}
                    >
                      <Archive class="h-3.5 w-3.5" />
                      {g.archived ? "Unarchive" : "Archive"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      class="text-muted-foreground hover:text-destructive"
                      disabled={deleteApp.isPending}
                      onClick={() => confirmDelete(g)}
                      aria-label="Delete graph"
                      title="Permanently delete this graph"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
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

                {/* Directed transfer: address it to a specific account. They
                    approve/deny it in their own Ditto UI (and get an email).
                    Nothing moves until they accept. */}
                <Show when={transferFor() === g.appID}>
                  <div class="mt-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5">
                    <p class="mb-1.5 text-xs font-medium">
                      Transfer ownership to another Ditto account
                    </p>
                    <form
                      class="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        sendTransfer(g.appID)
                      }}
                    >
                      <Input
                        placeholder="@username or email"
                        value={transferTarget()}
                        onInput={(e) =>
                          setTransferTarget(e.currentTarget.value)
                        }
                        class="h-8 text-xs"
                        aria-label="Transfer target"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          createTransfer.isPending || !transferTarget().trim()
                        }
                      >
                        Send
                      </Button>
                    </form>
                    <p class="mt-1.5 text-[11px] text-muted-foreground">
                      They'll get an approve/deny request in their Ditto (and an
                      email). On approval, this graph's memories + ownership
                      move to them and your keys for it stop working.
                    </p>
                    <button
                      type="button"
                      class="mt-1 text-[11px] text-muted-foreground hover:text-destructive hover:underline"
                      onClick={() => cancelTransfer(g.appID)}
                    >
                      Cancel any pending transfer for this graph
                    </button>
                  </div>
                </Show>

                {/* New graph owned by this app (an app owns many graphs). */}
                <Show when={newGraphFor() === g.appID}>
                  <div class="mt-2 rounded-md border border-primary/40 bg-primary/5 p-2.5">
                    <p class="mb-1.5 text-xs font-medium">
                      New graph in {g.name || g.appID}
                    </p>
                    <form
                      class="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        createChildGraph(g.appID)
                      }}
                    >
                      <Input
                        placeholder="Graph name (e.g. incidents)"
                        value={newGraphName()}
                        onInput={(e) => setNewGraphName(e.currentTarget.value)}
                        class="h-8 text-xs"
                        aria-label="New graph name"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          createGraph.isPending || !newGraphName().trim()
                        }
                      >
                        <Plus class="h-3.5 w-3.5" />
                        Create
                      </Button>
                    </form>
                    <p class="mt-1.5 text-[11px] text-muted-foreground">
                      Its own KG with its own scoped keys, owned by this app.
                    </p>
                  </div>
                </Show>

                {/* Promote: give this graph app powers (additive — it stays a
                    graph). Enables the org the first time. app_id/kg_id unchanged. */}
                <Show when={promoteFor() === g.appID}>
                  <div class="mt-2 rounded-md border border-primary/40 bg-primary/5 p-2.5">
                    <p class="mb-1.5 text-xs font-medium">
                      Give this graph app powers
                    </p>
                    <p class="mb-2 text-[11px] text-muted-foreground">
                      It stays right here as a graph — and additionally becomes
                      an app you can publish, and that can own more graphs.
                      Nothing is moved or lost; its memories and keys are
                      untouched.
                    </p>
                    <form
                      class="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        doPromote(g.appID)
                      }}
                    >
                      <Show when={!hasOrg()}>
                        <Input
                          placeholder="Developer org name (e.g. Future Trees)"
                          value={orgNameInput()}
                          onInput={(e) =>
                            setOrgNameInput(e.currentTarget.value)
                          }
                          class="h-8 text-xs"
                          aria-label="Developer org name"
                        />
                      </Show>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={promote.isPending}
                      >
                        <Rocket class="h-3.5 w-3.5" />
                        Make it an app
                      </Button>
                    </form>
                    <Show when={!hasOrg()}>
                      <p class="mt-1.5 text-[11px] text-muted-foreground">
                        This also makes you a Ditto developer — a free developer
                        org is created (you can rename it later).
                      </p>
                    </Show>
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
