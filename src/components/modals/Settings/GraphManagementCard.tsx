import {
  Archive,
  ArrowLeftRight,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Plus,
  Rocket,
  Trash2,
  Wrench,
} from "@/components/v2/V2AppIcons"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import type { GraphKeyResponse } from "@/api/appStore"
import type { MCPTool } from "@/api/mcpTools"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useCompanies } from "@/hooks/useCompanies"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useAuth } from "@/hooks/useAuth"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import {
  useCancelGraphTransfer,
  useCompanySearch,
  useCreateDedicatedGraph,
  useCreateGraphTransfer,
  useDeleteApp,
  useMCPTools,
  useMintGraphKey,
  usePromoteGraph,
  useUpdateApp,
} from "@/hooks/useAppStore"
import { msg, T, useT, Var } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"
import CIInstructions from "./CIInstructions"
import GraphKeysList from "./GraphKeysList"
import { UsernameAutocomplete } from "@/components/UsernameAutocomplete"
import ToolPicker from "./ToolPicker"

export interface GraphManagementCardProps {
  appID: string
  name: string
  kind: string
  archived?: boolean
  // "in {parentName}" badge for a nested group.
  parentName?: string
  // Company main graph badge (the company's primary KG).
  isMain?: boolean
  class?: string
  // Which management controls to show. Tools / Generate key / keys list are
  // always available (per-graph key endpoints admit anyone with graph access).
  canTransfer?: boolean
  canPromote?: boolean
  canArchive?: boolean
  canDelete?: boolean
  canCreateChildGraph?: boolean
  /** Keep advanced controls collapsed in the everyday memory list. */
  compact?: boolean
}

type RetainedQuery<D> = { isSuccess: boolean; data?: D; error?: unknown }

function createRetainedScopedList<T, D>(
  query: RetainedQuery<D>,
  select: (data: D) => readonly T[],
  key: keyof T & string
) {
  const { user } = useAuth()
  const [items, setItems] = createStore<T[]>([])
  let retainedUserID = user()?.uid
  let lastData: D | undefined
  let lastDataUserID = retainedUserID

  createEffect(() => {
    const userID = user()?.uid
    const error = query.error
    // Read data only from a settled success. This avoids suspending the
    // Settings boundary during a reset while the retained store keeps the
    // current select options and tool picker rows mounted.
    const data = query.isSuccess && userID ? query.data : undefined

    if (!userID || userID !== retainedUserID) {
      retainedUserID = userID
      setItems(reconcile([], { key }))
    }
    if (!userID) return
    if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
      setItems(reconcile([], { key }))
      return
    }
    if (data === undefined) return
    // A query observer may briefly expose its previous success after an
    // account switch. Never adopt that object into the new account's list.
    if (data === lastData && userID !== lastDataUserID) return
    lastData = data
    lastDataUserID = userID
    setItems(reconcile([...select(data)], { key }))
  })

  return () => items
}

// GraphManagementCard — the per-graph management card (Tools / Generate key /
// keys list + revoke / Threads / Transfer / Archive / Delete / Promote), shared
// by DedicatedGraphsSection (owner view) and the Companies tab Graphs
// subsection (company owner/admin view). Each card owns its panel state, so it
// is self-contained; the caller only decides WHICH controls apply via can*.
const GraphManagementCard: Component<GraphManagementCardProps> = (props) => {
  const t = useT()
  const mintKey = useMintGraphKey()
  const mcpTools = useMCPTools()
  const createTransfer = useCreateGraphTransfer()
  const cancelTransferMut = useCancelGraphTransfer()
  const createGraph = useCreateDedicatedGraph()
  const updateApp = useUpdateApp()
  const deleteApp = useDeleteApp()
  const promote = usePromoteGraph()
  const companies = useCompanies()
  const { showConfirmationDialog } = useConfirmationDialog()

  const companyList = createRetainedScopedList(
    companies,
    (data) => data.companies,
    "id"
  )
  const developerCompanies = createMemo(() =>
    companyList().filter(
      (company) =>
        company.kind === "personal" ||
        company.role === "owner" ||
        company.role === "admin"
    )
  )
  const [promoteCompanyId, setPromoteCompanyId] = createSignal("")
  createEffect(() => {
    if (!developerCompanies().some((c) => c.id === promoteCompanyId())) {
      setPromoteCompanyId(developerCompanies()[0]?.id ?? "")
    }
  })

  const confirmDelete = () => {
    showConfirmationDialog({
      title: t(msg("Delete {{name}}?"), { name: props.name || props.appID }),
      content: (
        <span>
          <T>This permanently deletes the Space</T>{" "}
          <span class="font-mono">{props.appID}</span>
          <T>
            , including all of its memories and content plus its CI/agent keys.
            This can't be undone. Your other Spaces (including your Main Memory)
            are unaffected.
          </T>
        </span>
      ),
      confirmLabel: t(msg("Delete Space")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => deleteApp.mutate(props.appID),
    })
  }

  const [mintedKey, setMintedKey] = createSignal<GraphKeyResponse | null>(null)
  const [copied, setCopied] = createSignal(false)
  const [managementOpen, setManagementOpen] = createSignal(false)
  const managementRegionId = () => `graph-${props.appID}-management`
  // Existing keys are intentionally lazy. Mounting one query + an expanding
  // list per group made the settings page grow in waves and move the viewport.
  const [keysOpen, setKeysOpen] = createSignal(false)
  const keysRegionId = () => `graph-${props.appID}-keys`
  // Transfer form open state + the typed target (username/email).
  const [transferOpen, setTransferOpen] = createSignal(false)
  const [transferTarget, setTransferTarget] = createSignal("")
  // Recipient kind: an "account" (username/email) or a company addressed by its
  // @handle — ANY company, not just ones you manage. The target company's
  // manager approves the transfer in Settings → Companies.
  const [transferMode, setTransferMode] = createSignal<"account" | "company">(
    "account"
  )
  const [transferCompanySlug, setTransferCompanySlug] = createSignal("")
  // "Make it an app" panel open state. Promotion always targets an existing
  // selected personal/team company.
  const [promoteOpen, setPromoteOpen] = createSignal(false)
  // Tool picker open state + the selected tool names (null = unseeded = all).
  const [pickerOpen, setPickerOpen] = createSignal(false)
  const [toolSel, setToolSel] = createSignal<string[] | null>(null)

  const allTools = createRetainedScopedList<MCPTool, { tools: MCPTool[] }>(
    mcpTools,
    (data) => data.tools,
    "name"
  )
  const allToolNames = createMemo(() => allTools().map((t) => t.name))

  // Open/close the tool picker, seeding the selection to "all" on first open.
  // Only seed once the catalog has loaded — seeding [] before then would start
  // the picker all-unchecked (and mint a key with no tools); toolChecked falls
  // back to "all" while unseeded.
  const togglePicker = () => {
    if (pickerOpen()) {
      setPickerOpen(false)
      return
    }
    if (allToolNames().length > 0) {
      setToolSel((cur) => cur ?? [...allToolNames()])
    }
    setPickerOpen(true)
  }
  const toolChecked = (tool: string) =>
    (toolSel() ?? allToolNames()).includes(tool)
  const toggleTool = (tool: string) => {
    setToolSel((cur) => {
      const sel = cur ?? [...allToolNames()]
      return sel.includes(tool) ? sel.filter((t) => t !== tool) : [...sel, tool]
    })
  }
  // The tools to send when minting: undefined (= all) unless the user narrowed
  // it. Compare the actual tool NAMES, not just the count — if the catalog
  // changed after the picker was seeded (e.g. a tool was added), an equal-length
  // check could misread "all" as a custom subset and over-restrict the key.
  const toolsForMint = (): string[] | undefined => {
    const sel = toolSel()
    if (!sel) return undefined
    const all = allToolNames()
    if (sel.length === all.length && all.every((t) => sel.includes(t))) {
      return undefined
    }
    return sel
  }

  const onMint = () => {
    mintKey.mutate(
      { appId: props.appID, tools: toolsForMint() },
      {
        onSuccess: (res) => {
          setMintedKey(res ?? null)
          setCopied(false)
          setPickerOpen(false)
          setKeysOpen(true)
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

  const toggleTransfer = () => {
    setTransferTarget("")
    setTransferCompanySlug("")
    setTransferMode("account")
    setTransferOpen((cur) => !cur)
  }
  const sendTransfer = () => {
    if (transferMode() === "company") {
      const slug = transferCompanySlug().trim().replace(/^@/, "")
      if (!slug) return
      createTransfer.mutate(
        { appId: props.appID, targetCompanySlug: slug },
        { onSuccess: () => setTransferOpen(false) }
      )
      return
    }
    const target = transferTarget().trim()
    if (!target) return
    createTransfer.mutate(
      { appId: props.appID, target },
      { onSuccess: () => setTransferOpen(false) }
    )
  }
  const cancelTransfer = () => {
    cancelTransferMut.mutate(props.appID, {
      onSuccess: () => setTransferOpen(false),
    })
  }

  // Inline nested-group form.
  const [newGraphOpen, setNewGraphOpen] = createSignal(false)
  const [newGraphName, setNewGraphName] = createSignal("")
  const toggleNewGraph = () => {
    setNewGraphName("")
    setNewGraphOpen((cur) => !cur)
  }
  const createChildGraph = () => {
    const n = newGraphName().trim()
    if (!n) return
    createGraph.mutate(
      { name: n, parentGroupId: props.appID },
      { onSuccess: () => setNewGraphOpen(false) }
    )
  }

  const togglePromote = () => {
    setPromoteOpen((cur) => !cur)
  }
  const doPromote = () => {
    const companyId = promoteCompanyId()
    if (!companyId) return
    promote.mutate(
      { appId: props.appID, companyId },
      { onSuccess: () => setPromoteOpen(false) }
    )
  }

  const openCompanies = () => {
    requestSettings()
    setSettingsSurfaceTab("companies")
  }

  return (
    <li
      class={cn(
        "min-w-0 rounded-xl border border-border bg-muted/10 p-3",
        props.class
      )}
      data-testid="memory-management-card"
    >
      <div class="flex items-center justify-between gap-3">
        <div class="min-w-0 flex-1">
          <p class="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span
              class="min-w-0 break-words [overflow-wrap:anywhere]"
              data-testid="memory-card-name"
            >
              {props.name || props.appID}
            </span>
            <Show when={props.kind === "app"}>
              <span class="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                <T>App</T>
              </span>
            </Show>
            <Show when={props.isMain}>
              <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                <T>main</T>
              </span>
            </Show>
            <Show when={props.parentName}>
              <span class="max-w-full break-words rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground [overflow-wrap:anywhere]">
                <T>
                  in <Var>{props.parentName}</Var>
                </T>
              </span>
            </Show>
            <Show when={props.archived}>
              <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                <T>Archived</T>
              </span>
            </Show>
          </p>
          <p
            class="truncate font-mono text-xs text-muted-foreground"
            title={props.appID}
          >
            {props.appID}
          </p>
        </div>
        <Show when={props.compact}>
          <Button
            variant="outline"
            size="sm"
            class="h-11 shrink-0 self-end sm:self-center"
            aria-expanded={managementOpen()}
            aria-controls={managementRegionId()}
            aria-label={t(msg("Manage {{name}}"), {
              name: props.name || props.appID,
            })}
            onClick={() => setManagementOpen((open) => !open)}
          >
            <T>Manage</T>
            <ChevronDown
              class={cn(
                "size-4 transition-transform",
                managementOpen() && "rotate-180"
              )}
              aria-hidden="true"
            />
          </Button>
        </Show>
      </div>
      <Show when={!props.compact || managementOpen()}>
        <div
          id={managementRegionId()}
          class="mt-3 flex flex-wrap items-center gap-1 border-t border-border pt-3"
        >
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={pickerOpen()}
            onClick={togglePicker}
            title={t(msg("Choose which MCP tools this key can use"))}
          >
            <Wrench class="h-3.5 w-3.5" />
            <T>Tools</T>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={mintKey.isPending}
            onClick={onMint}
            title={t(msg("Generate a CI/agent key scoped to this Space"))}
          >
            <KeyRound class="h-3.5 w-3.5" />
            <T>Generate key</T>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={keysOpen()}
            aria-controls={keysRegionId()}
            onClick={() => setKeysOpen((open) => !open)}
            title={
              keysOpen()
                ? t(msg("Hide this Space's existing keys"))
                : t(msg("Show this Space's existing keys"))
            }
          >
            <ChevronDown
              class={cn(
                "h-3.5 w-3.5 transition-transform",
                keysOpen() && "rotate-180"
              )}
            />
            <T>Keys</T>
          </Button>
          <Show when={props.canTransfer}>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={transferOpen()}
              onClick={toggleTransfer}
              title={t(msg("Transfer this Space to another Ditto account"))}
            >
              <ArrowLeftRight class="h-3.5 w-3.5" />
              <T>Transfer</T>
            </Button>
          </Show>
          {/* Groups can contain nested groups. */}
          <Show when={props.canCreateChildGraph}>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={newGraphOpen()}
              onClick={toggleNewGraph}
              title={t(msg("Create a nested Space"))}
            >
              <Plus class="h-3.5 w-3.5" />
              <T>New Space</T>
            </Button>
          </Show>
          {/* Only a standalone graph can be turned into an app (additive —
              it stays a graph and gains app powers). */}
          <Show when={props.canPromote}>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={promoteOpen()}
              onClick={togglePromote}
              title={t(
                msg(
                  "Give this Space app powers while it stays a Space, owns more Spaces, and can be published"
                )
              )}
            >
              <Rocket class="h-3.5 w-3.5" />
              <T>Make it an app</T>
            </Button>
          </Show>
          <Show when={props.canArchive}>
            <Button
              variant="ghost"
              size="sm"
              disabled={updateApp.isPending}
              onClick={() =>
                updateApp.mutate({
                  appId: props.appID,
                  archived: !props.archived,
                })
              }
              title={
                props.archived
                  ? t(msg("Unarchive Space"))
                  : t(msg("Archive Space"))
              }
            >
              <Archive class="h-3.5 w-3.5" />
              {props.archived ? <T>Unarchive</T> : <T>Archive</T>}
            </Button>
          </Show>
          <Show when={props.canDelete}>
            <Button
              variant="ghost"
              size="sm"
              class="text-muted-foreground hover:text-destructive"
              disabled={deleteApp.isPending}
              onClick={confirmDelete}
              aria-label={t(msg("Delete Space"))}
              title={t(msg("Permanently delete this Space"))}
            >
              <Trash2 class="h-3.5 w-3.5" />
            </Button>
          </Show>
        </div>
      </Show>

      {/* Tool picker: choose the key's MCP surface. All enabled by default;
          uncheck to build a minimal custom MCP. */}
      <Show when={pickerOpen()}>
        <div class="mt-2 rounded-md border border-border p-2.5">
          <p class="mb-1.5 text-xs text-muted-foreground">
            <T>Tools this key can use (all enabled by default):</T>
          </p>
          <ToolPicker
            tools={allTools()}
            selected={(n) => toolChecked(n)}
            onToggle={(n) => toggleTool(n)}
          />
        </div>
      </Show>

      <Show when={mintedKey()?.apiKey}>
        <div class="mt-2 rounded-md border border-primary/40 bg-primary/5 p-2.5">
          <p class="mb-1.5 text-xs font-medium">
            <T>Copy this key now. You won't see it again.</T>
          </p>
          <div class="flex items-center gap-2">
            <code class="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">
              {mintedKey()?.apiKey}
            </code>
            <Button
              variant="ghost"
              size="sm"
              onClick={copyKey}
              aria-label={t(msg("Copy key"))}
            >
              <Show when={copied()} fallback={<Copy class="h-3.5 w-3.5" />}>
                <Check class={cn("h-3.5 w-3.5 text-primary")} />
              </Show>
            </Button>
          </div>
          <p class="mt-1.5 text-[11px] text-muted-foreground">
            <T>The agent's memories write only to this Space.</T>
          </p>
          <div class="mt-3 border-t border-border/60 pt-3">
            <CIInstructions
              apiKey={mintedKey()?.apiKey ?? ""}
              graphAlias={props.appID}
            />
          </div>
        </div>
      </Show>

      {/* Directed transfer: address it to a specific account. They
          approve/deny it in their own Ditto UI (and get an email).
          Nothing moves until they accept. */}
      <Show when={transferOpen()}>
        <div class="mt-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5">
          <p class="mb-1.5 text-xs font-medium">
            <T>Transfer ownership</T>
          </p>
          {/* Recipient kind: a Ditto account, or ANY company (by its
              @handle — not limited to companies you manage). */}
          <select
            class="mb-2 h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
            value={transferMode()}
            onChange={(e) =>
              setTransferMode(e.currentTarget.value as "account" | "company")
            }
            aria-label={t(msg("Recipient type"))}
          >
            <option value="account">{t(msg("A Ditto account"))}</option>
            <option value="company">{t(msg("A company (by @handle)"))}</option>
          </select>
          <form
            class="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              sendTransfer()
            }}
          >
            <Show
              when={transferMode() === "company"}
              fallback={
                <UsernameAutocomplete
                  placeholder={t(msg("@username or email"))}
                  value={transferTarget()}
                  onInput={setTransferTarget}
                  onSelect={(u) => setTransferTarget(u)}
                  onEnter={sendTransfer}
                  class="text-xs"
                />
              }
            >
              {/* Live company-handle typeahead across ALL team
                  companies (not just ones you manage), so you can
                  address a company on another account. */}
              <UsernameAutocomplete
                placeholder={t(msg("@company-handle"))}
                value={transferCompanySlug()}
                onInput={setTransferCompanySlug}
                onSelect={(slug) => setTransferCompanySlug(slug)}
                onEnter={sendTransfer}
                useSuggestions={useCompanySearch}
                class="text-xs"
              />
            </Show>
            <Button
              type="submit"
              size="sm"
              disabled={
                createTransfer.isPending ||
                (transferMode() === "company"
                  ? !transferCompanySlug().trim()
                  : !transferTarget().trim())
              }
            >
              <T>Send</T>
            </Button>
          </form>
          <p class="mt-1.5 text-[11px] text-muted-foreground">
            <Show
              when={transferMode() === "company"}
              fallback={
                <T>
                  They'll get an approve/deny request in their Ditto account
                  (and an email). On approval, this Space's memories + ownership
                  move to them and your keys for it stop working.
                </T>
              }
            >
              <T>
                A company manager approves it in Settings → Companies. On
                approval the company co-owns this Space (no data moves; your
                keys keep working).
              </T>
            </Show>
          </p>
          <button
            type="button"
            class="mt-1 text-[11px] text-muted-foreground hover:text-destructive hover:underline"
            onClick={cancelTransfer}
          >
            <T>Cancel any pending transfer for this Space</T>
          </button>
        </div>
      </Show>

      {/* New graph owned by this app (an app owns many graphs). */}
      <Show when={newGraphOpen()}>
        <div class="mt-2 rounded-md border border-primary/40 bg-primary/5 p-2.5">
          <p class="mb-1.5 text-xs font-medium">
            New Space in {props.name || props.appID}
          </p>
          <form
            class="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              createChildGraph()
            }}
          >
            <Input
              placeholder="Space name (e.g. incidents)"
              value={newGraphName()}
              onInput={(e) => setNewGraphName(e.currentTarget.value)}
              class="h-8 text-xs"
              aria-label="New Space name"
            />
            <Button
              type="submit"
              size="sm"
              disabled={createGraph.isPending || !newGraphName().trim()}
            >
              <Plus class="h-3.5 w-3.5" />
              Create
            </Button>
          </form>
          <p class="mt-1.5 text-[11px] text-muted-foreground">
            A nested Space with its own scoped keys.
          </p>
        </div>
      </Show>

      {/* Promote into an existing company. app_id/kg_id stay unchanged. */}
      <Show when={promoteOpen()}>
        <div class="mt-2 rounded-md border border-primary/40 bg-primary/5 p-2.5">
          <p class="mb-1.5 text-xs font-medium">Give this Space app powers</p>
          <p class="mb-2 text-[11px] text-muted-foreground">
            It stays right here as a Space and additionally becomes an app you
            can publish that can own more Spaces. Nothing is moved or lost; its
            memories and keys are untouched.
          </p>
          <form
            class="space-y-2"
            onSubmit={(e) => {
              e.preventDefault()
              doPromote()
            }}
          >
            <Show
              when={developerCompanies().length > 0}
              fallback={
                <Button type="button" size="sm" onClick={openCompanies}>
                  <Plus class="h-3.5 w-3.5" />
                  Create a company
                </Button>
              }
            >
              <div class="flex gap-2">
                <select
                  aria-label="Company for promoted app"
                  class="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                  value={promoteCompanyId()}
                  onChange={(e) => setPromoteCompanyId(e.currentTarget.value)}
                >
                  <For each={developerCompanies()}>
                    {(company) => (
                      <option value={company.id}>
                        {company.name} (@{company.slug})
                        {company.kind === "personal" ? " · Personal" : ""}
                      </option>
                    )}
                  </For>
                </select>
                <Button
                  type="submit"
                  size="sm"
                  disabled={promote.isPending || !promoteCompanyId()}
                >
                  <Rocket class="h-3.5 w-3.5" />
                  Make it an app
                </Button>
              </div>
            </Show>
          </form>
          <p class="mt-1.5 text-[11px] text-muted-foreground">
            Developer never creates a company automatically.
          </p>
        </div>
      </Show>

      {/* Existing keys for this graph — edit each key's tool surface. */}
      <Show when={keysOpen()}>
        <div
          id={keysRegionId()}
          role="region"
          aria-label={`Keys for ${props.name || props.appID}`}
        >
          <GraphKeysList appId={props.appID} />
        </div>
      </Show>
    </li>
  )
}

export default GraphManagementCard
