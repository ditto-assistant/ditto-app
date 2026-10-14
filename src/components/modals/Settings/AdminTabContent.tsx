import {
  Archive,
  Building2,
  Check,
  ChevronDown,
  ClipboardCopy,
  ExternalLink,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "@/components/v2/V2AppIcons"
import { useSearchParams } from "@solidjs/router"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import { createStore, reconcile } from "solid-js/store"
import { z } from "zod"
import type { AdminKey, AdminScope } from "@/api/adminKeys"
import {
  type AppResponse,
  fileToBase64,
  type PublishRequest,
  PublishRequestSchema,
  TryoutLinkSchema,
} from "@/api/appStore"
import AppIcon from "@/components/apps/AppIcon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import { AppMetadataEditor } from "@/components/modals/Settings/AppMetadataEditor"
import { AppOAuthConfig } from "@/components/modals/Settings/AppOAuthConfig"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  adminKeyDisplayName,
  useAdminKeysList,
  useAdminScopeCatalog,
  useCreateAdminKey,
  useRevokeAdminKey,
  useUpdateAdminKey,
} from "@/hooks/useAdminKeys"
import type { Company } from "@/api/companies"
import { useCompanies } from "@/hooks/useCompanies"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { FEATURE_ACCESS_QUERY_KEY, useFeatureAccess } from "@/hooks/useFeatures"
import {
  untrackedQueryData,
  useQueryCacheRevision,
} from "@/lib/untrackedQueryData"
import {
  useApps,
  useCreateApp,
  useDeleteApp,
  usePutTryoutLink,
  useSubmitPublishRequest,
  useUpdateApp,
  useUploadAppIcon,
} from "@/hooks/useAppStore"
import { isMainScope, scopeLabel } from "@/hooks/useAppGrants"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT, Var } from "@/i18n"
import { usageFor, useEntitlements } from "@/hooks/useEntitlements"
import { atLimit, RESOURCE_APP, usageLabel } from "@/api/entitlements"
import { FLAG_COMPANIES } from "@/api/features"
import { getAPIBaseURL } from "@/lib/apiBase"
import { copyTextToClipboard } from "@/lib/clipboard"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"

const SUPERSCOPE = "*"
const MAX_ICON_BYTES = 512 * 1024
const ALLOWED_ICON_TYPES = ["image/png", "image/jpeg", "image/webp"]

function statusBadge(status: string) {
  switch (status) {
    case "approved":
      return (
        <Badge variant="secondary">
          <T>Approved and listed</T>
        </Badge>
      )
    case "rejected":
      return (
        <Badge variant="destructive">
          <T>Rejected</T>
        </Badge>
      )
    case "pending":
      return (
        <Badge variant="secondary">
          <T>In review</T>
        </Badge>
      )
    default:
      return (
        <Badge variant="outline">
          <T>Not submitted</T>
        </Badge>
      )
  }
}

function swaggerURL(): string {
  return `${getAPIBaseURL().replace(/\/$/, "")}/api/admin/v1/swagger/`
}

/** Maps a key's stored scopes to a selected-set of catalog keys. "*" selects all. */
function selectionFromScopes(
  scopes: string[],
  catalog: AdminScope[]
): Set<string> {
  if (scopes.includes(SUPERSCOPE)) {
    return new Set(catalog.map((s) => s.key))
  }
  return new Set(scopes.filter((s) => catalog.some((c) => c.key === s)))
}

// ===== scope selector (high-level Read/Write + Advanced per-scope) =====

const ScopeSelector: Component<{
  catalog: AdminScope[]
  selected: Set<string>
  onChange: (next: Set<string>) => void
}> = (props) => {
  const t = useT()
  const [advancedOpen, setAdvancedOpen] = createSignal(false)

  const groupKeys = (action: "read" | "write") =>
    props.catalog.filter((s) => s.action === action).map((s) => s.key)

  const countSelected = (action: "read" | "write") =>
    groupKeys(action).filter((k) => props.selected.has(k)).length

  const groupState = (action: "read" | "write"): "all" | "some" | "none" => {
    const keys = groupKeys(action)
    const n = countSelected(action)
    if (keys.length > 0 && n === keys.length) return "all"
    return n > 0 ? "some" : "none"
  }

  const toggleGroup = (action: "read" | "write") => {
    const keys = groupKeys(action)
    const next = new Set(props.selected)
    if (groupState(action) === "all") keys.forEach((k) => next.delete(k))
    else keys.forEach((k) => next.add(k))
    props.onChange(next)
  }

  const toggleScope = (key: string) => {
    const next = new Set(props.selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    props.onChange(next)
  }

  const GroupCard = (gprops: {
    action: "read" | "write"
    title: string
    description: string
  }) => {
    const state = () => groupState(gprops.action)
    return (
      <button
        type="button"
        onClick={() => toggleGroup(gprops.action)}
        aria-pressed={state() === "all"}
        class={cn(
          "flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors",
          state() === "all"
            ? "border-primary bg-primary/10"
            : state() === "some"
              ? "border-primary/50 bg-primary/5"
              : "border-border hover:bg-muted/50"
        )}
      >
        <span
          class={cn(
            "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border",
            state() === "none"
              ? "border-muted-foreground/40"
              : "border-primary bg-primary text-primary-foreground"
          )}
        >
          <Show when={state() === "all"}>
            <Check class="h-3.5 w-3.5" />
          </Show>
          <Show when={state() === "some"}>
            <span class="h-0.5 w-2.5 rounded bg-primary-foreground" />
          </Show>
        </span>
        <span class="min-w-0">
          <span class="block text-sm font-medium">{gprops.title}</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">
            {gprops.description}
          </span>
        </span>
      </button>
    )
  }

  return (
    <div class="space-y-3">
      <div class="grid gap-2 sm:grid-cols-2">
        <GroupCard
          action="read"
          title={t(msg("Read access"))}
          description={t(
            msg("View provisioned users and their agent accounts")
          )}
        />
        <GroupCard
          action="write"
          title={t(msg("Write access"))}
          description={t(
            msg("Provision users and create / link agent accounts")
          )}
        />
      </div>

      <div>
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          aria-expanded={advancedOpen()}
        >
          <ChevronDown
            class={cn(
              "h-3.5 w-3.5 transition-transform",
              advancedOpen() && "rotate-180"
            )}
          />
          <T>Advanced: individual scopes</T>
        </button>
        <Show when={advancedOpen()}>
          <div class="mt-2 flex flex-wrap gap-2">
            <For each={props.catalog}>
              {(scope) => {
                const on = () => props.selected.has(scope.key)
                return (
                  <button
                    type="button"
                    onClick={() => toggleScope(scope.key)}
                    aria-pressed={on()}
                    title={scope.description}
                    class={cn(
                      "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs transition-colors",
                      on()
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:bg-muted/50"
                    )}
                  >
                    <Show when={on()} fallback={<span class="h-3.5 w-3.5" />}>
                      <Check class="h-3.5 w-3.5 text-primary" />
                    </Show>
                    {scope.key}
                  </button>
                )
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  )
}

/** One-time display of a freshly minted plaintext key. */
const NewKeyBanner: Component<{ apiKey: string; onDismiss: () => void }> = (
  props
) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const handleCopy = async () => {
    if (await copyTextToClipboard(props.apiKey)) {
      setCopied(true)
      toast.success(t(msg("Key copied to clipboard")))
      setTimeout(() => setCopied(false), 2000)
    } else {
      toast.error(t(msg("Failed to copy")))
    }
  }
  return (
    <div class="space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-4">
      <div class="flex items-center justify-between">
        <span class="text-sm font-medium text-primary">
          <T>New admin key created</T>
        </span>
        <Button
          variant="ghost"
          size="sm"
          class="h-6 w-6 p-0"
          onClick={props.onDismiss}
          aria-label={t(msg("Dismiss"))}
        >
          <X class="h-4 w-4" />
        </Button>
      </div>
      <p class="text-xs text-muted-foreground">
        <T>Copy this key now. You won't be able to see it again.</T>
      </p>
      <div class="flex items-center gap-2">
        <code class="flex-1 select-all break-all rounded bg-muted px-3 py-2 font-mono text-xs">
          {props.apiKey}
        </code>
        <Button
          variant="outline"
          size="sm"
          onClick={handleCopy}
          aria-label={t(msg("Copy key"))}
        >
          <Show when={copied()} fallback={<ClipboardCopy class="h-4 w-4" />}>
            <Check class="h-4 w-4 text-green-500" />
          </Show>
        </Button>
      </div>
    </div>
  )
}

/** A single key row: summary by default, inline editor when editing. */
const KeyRow: Component<{
  apiKey: AdminKey
  catalog: AdminScope[]
  editing: boolean
  saving: boolean
  revoking: boolean
  onEdit: () => void
  onCancel: () => void
  onSave: (name: string, scopes: string[]) => void
  onRevoke: () => void
}> = (props) => {
  const t = useT()
  const [name, setName] = createSignal(props.apiKey.name)
  const [scopes, setScopes] = createSignal<Set<string>>(new Set())

  const startEdit = () => {
    setName(props.apiKey.name)
    setScopes(selectionFromScopes(props.apiKey.scopes, props.catalog))
    props.onEdit()
  }

  return (
    <div
      class="rounded-lg border border-border/60 p-4"
      classList={{ "opacity-60": props.apiKey.revoked }}
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium">
              {adminKeyDisplayName(props.apiKey.name)}
            </span>
            <Show when={props.apiKey.revoked}>
              <Badge variant="destructive">
                <T>revoked</T>
              </Badge>
            </Show>
          </div>
          <p class="mt-0.5 text-xs text-muted-foreground">
            <T>
              Created <Var>{props.apiKey.createdAt.toLocaleDateString()}</Var>
            </T>
            <Show when={props.apiKey.lastUsedAt}>
              {" · "}
              <T>last used</T> {props.apiKey.lastUsedAt?.toLocaleDateString()}
            </Show>
          </p>
          <Show when={!props.editing}>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <Show
                when={props.apiKey.scopes.length > 0}
                fallback={
                  <span class="text-xs text-muted-foreground">
                    <T>no scopes</T>
                  </span>
                }
              >
                <For each={props.apiKey.scopes}>
                  {(s) => (
                    <span class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {s === SUPERSCOPE ? <T>full access (*)</T> : s}
                    </span>
                  )}
                </For>
              </Show>
            </div>
          </Show>
        </div>
        <Show when={!props.apiKey.revoked && !props.editing}>
          <div class="flex flex-shrink-0 gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={startEdit}
              aria-label={t(msg("Edit key"))}
            >
              <Pencil class="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class="text-destructive"
              disabled={props.revoking}
              onClick={props.onRevoke}
              aria-label={t(msg("Revoke key"))}
            >
              <Trash2 class="h-4 w-4" />
            </Button>
          </div>
        </Show>
      </div>

      <Show when={props.editing}>
        <div class="mt-4 space-y-3 border-t border-border/60 pt-4">
          <div class="space-y-2">
            <Label for={`edit-name-${props.apiKey.id}`}>
              <T>Name</T>
            </Label>
            <Input
              id={`edit-name-${props.apiKey.id}`}
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </div>
          <div class="space-y-2">
            <Label>
              <T>Scopes</T>
            </Label>
            <ScopeSelector
              catalog={props.catalog}
              selected={scopes()}
              onChange={setScopes}
            />
          </div>
          <div class="flex gap-2">
            <Button
              size="sm"
              disabled={props.saving || !name().trim() || scopes().size === 0}
              onClick={() => props.onSave(name().trim(), Array.from(scopes()))}
            >
              {props.saving ? <T>Saving…</T> : <T>Save</T>}
            </Button>
            <Button size="sm" variant="ghost" onClick={props.onCancel}>
              <T>Cancel</T>
            </Button>
          </div>
        </div>
      </Show>
    </div>
  )
}

// ===== keys management =====

export const AdminKeysManager: Component<{ appId: string }> = (props) => {
  const t = useT()
  const scopeCatalog = useAdminScopeCatalog()
  const keysQuery = useAdminKeysList(() => props.appId)
  const createKey = useCreateAdminKey()
  const updateKey = useUpdateAdminKey()
  const revokeKey = useRevokeAdminKey()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const confirmRevoke = (key: AdminKey) => {
    showConfirmationDialog({
      title: t(msg("Revoke this key?")),
      content: (
        <span>
          <span class="font-medium">{adminKeyDisplayName(key.name)}</span>{" "}
          <T>
            will stop working immediately for any integration using it. This
            can't be undone.
          </T>
        </span>
      ),
      confirmLabel: t(msg("Revoke key")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () =>
        revokeKey.mutate({ appId: props.appId, id: key.id, name: key.name }),
    })
  }

  const [catalogStore, setCatalogStore] = createStore<{ items: AdminScope[] }>({
    items: [],
  })
  const [keyStore, setKeyStore] = createStore<{ items: AdminKey[] }>({
    items: [],
  })
  const [catalogResolved, setCatalogResolved] = createSignal(false)
  const [keysResolved, setKeysResolved] = createSignal(false)
  let dataScope = `${user()?.uid ?? ""}:${props.appId}`

  createEffect(() => {
    void scopeCatalog.dataUpdatedAt
    void keysQuery.dataUpdatedAt
    const nextScope = `${user()?.uid ?? ""}:${props.appId}`
    const catalogError = scopeCatalog.error
    const keysError = keysQuery.error
    if (
      nextScope !== dataScope ||
      !user()?.uid ||
      hasErrorStatus(catalogError, 401) ||
      hasErrorStatus(catalogError, 403) ||
      hasErrorStatus(keysError, 401) ||
      hasErrorStatus(keysError, 403)
    ) {
      dataScope = nextScope
      setCatalogStore("items", [])
      setKeyStore("items", [])
      setCatalogResolved(false)
      setKeysResolved(false)
      if (
        !user()?.uid ||
        hasErrorStatus(catalogError, 401) ||
        hasErrorStatus(catalogError, 403) ||
        hasErrorStatus(keysError, 401) ||
        hasErrorStatus(keysError, 403)
      )
        return
    }
    if (scopeCatalog.isSuccess && !scopeCatalog.isPlaceholderData) {
      const catalogData = queryClient.getQueryData<{
        scopes: AdminScope[]
        all: string
      }>(["adminScopes", user()?.uid])
      if (catalogData !== undefined) {
        setCatalogStore("items", reconcile(catalogData.scopes, { key: "key" }))
        setCatalogResolved(true)
      }
    }
    if (keysQuery.isSuccess && !keysQuery.isPlaceholderData) {
      const keysData = queryClient.getQueryData<{ keys: AdminKey[] }>([
        "adminKeys",
        props.appId,
        user()?.uid,
      ])
      if (keysData !== undefined) {
        setKeyStore("items", reconcile(keysData.keys, { key: "id" }))
        setKeysResolved(true)
      }
    }
  })
  const catalog = () => catalogStore.items
  const keys = () => keyStore.items

  const [newName, setNewName] = createSignal("")
  const [newScopes, setNewScopes] = createSignal<Set<string>>(new Set())
  const [createdKey, setCreatedKey] = createSignal<string | null>(null)
  const [editingId, setEditingId] = createSignal<number | null>(null)

  const canCreate = createMemo(
    () => newName().trim().length > 0 && newScopes().size > 0
  )

  const submitCreate = async () => {
    if (!canCreate()) return
    const res = await createKey.mutateAsync({
      appId: props.appId,
      name: newName().trim(),
      scopes: Array.from(newScopes()),
    })
    setCreatedKey(res.key)
    setNewName("")
    setNewScopes(new Set<string>())
    toast.success(t(msg("Admin key created")))
  }

  const submitEdit = async (id: number, name: string, scopes: string[]) => {
    await updateKey.mutateAsync({ appId: props.appId, id, name, scopes })
    setEditingId(null)
  }

  return (
    <div class="space-y-6">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 class="flex items-center gap-2 text-sm font-medium">
            <KeyRound class="h-4 w-4" /> <T>API keys</T>
          </h3>
          <p class="mt-1 max-w-prose text-sm text-muted-foreground">
            <T>
              Create and manage keys for the Ditto Admin API. Each key carries
              only the access you grant.
            </T>
          </p>
        </div>
        <Button
          as="a"
          href={swaggerURL()}
          target="_blank"
          rel="noopener noreferrer"
          variant="outline"
          size="sm"
          class="self-start"
        >
          <T>API docs</T>
          <ExternalLink class="ml-1.5 h-3.5 w-3.5" />
        </Button>
      </div>

      <Show when={createdKey()}>
        {(key) => (
          <NewKeyBanner apiKey={key()} onDismiss={() => setCreatedKey(null)} />
        )}
      </Show>

      {/* Create */}
      <div class="space-y-4 rounded-lg border border-border/60 p-4">
        <h3 class="text-sm font-medium">
          <T>Create a new key</T>
        </h3>
        <div class="space-y-2">
          <Label for="admin-key-name">
            <T>Name</T>
          </Label>
          <Input
            id="admin-key-name"
            placeholder={t(msg("e.g. Katana production"))}
            value={newName()}
            onInput={(e) => setNewName(e.currentTarget.value)}
          />
        </div>
        <div class="space-y-2">
          <Label>
            <T>Access</T>
          </Label>
          <Switch>
            <Match when={scopeCatalog.isError && catalog().length === 0}>
              <div class="space-y-2">
                <p class="text-xs text-destructive">
                  <T>
                    Failed to load scopes. Keys can't be created until they
                    load.
                  </T>
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => scopeCatalog.refetch()}
                >
                  <T>Retry</T>
                </Button>
              </div>
            </Match>
            <Match when={!catalogResolved() && scopeCatalog.isPending}>
              <p class="text-xs text-muted-foreground">
                <T>Loading scopes…</T>
              </p>
            </Match>
            <Match when={catalog().length > 0}>
              <ScopeSelector
                catalog={catalog()}
                selected={newScopes()}
                onChange={setNewScopes}
              />
            </Match>
          </Switch>
        </div>
        <Button
          onClick={submitCreate}
          disabled={!canCreate() || createKey.isPending}
        >
          <Plus class="mr-1.5 h-4 w-4" />
          {createKey.isPending ? <T>Creating…</T> : <T>Create key</T>}
        </Button>
      </div>

      {/* Existing keys */}
      <div class="space-y-3">
        <h3 class="text-sm font-medium">
          <T>Your keys</T>
        </h3>
        <Switch>
          <Match when={keysQuery.isError && keys().length === 0}>
            <ErrorState
              title={t(msg("Couldn't load keys"))}
              message={t(msg("Something went wrong loading your API keys."))}
              onRetry={() => keysQuery.refetch()}
            />
          </Match>
          <Match
            when={
              !keysResolved() && (keysQuery.isLoading || keysQuery.isPending)
            }
          >
            <p class="text-sm text-muted-foreground">
              <T>Loading keys…</T>
            </p>
          </Match>
          <Match when={keys().length === 0}>
            <p class="text-sm text-muted-foreground">
              <T>No keys yet.</T>
            </p>
          </Match>
          <Match when={keys().length > 0}>
            <div class="space-y-3">
              <For each={keys()}>
                {(key) => (
                  <KeyRow
                    apiKey={key}
                    catalog={catalog()}
                    editing={editingId() === key.id}
                    saving={updateKey.isPending}
                    revoking={revokeKey.isPending}
                    onEdit={() => setEditingId(key.id)}
                    onCancel={() => setEditingId(null)}
                    onSave={(name, scopes) => submitEdit(key.id, name, scopes)}
                    onRevoke={() => confirmRevoke(key)}
                  />
                )}
              </For>
            </div>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

// Always auto-granted on accept: an app's access to its OWN isolated per-user KG
// (its sandbox). Shown as static, informational chips — NOT pre-request
// checkboxes — because the user can't opt out of an app using its own memory.
const TRYOUT_AUTO_GRANTED_SCOPES = [
  "memories:read:app",
  "memories:create:app",
  "memories:update:app",
  "memories:delete:app",
  "memories:archive:app",
] as const

// Opt-in scopes a tryout link may pre-request. Main-KG verbs ARE grantable via a
// tryout now: the accept screen is the consent surface, so a user who explicitly
// checks one of these at accept grants it. They're flagged sensitive there.
const TRYOUT_REQUESTABLE_SCOPES = [
  "memories:read:main",
  "memories:create:main",
  "memories:update:main",
  "memories:delete:main",
  "memories:archive:main",
  "memories:read:subscriptions",
  "profile:read:name",
  "profile:read:username",
] as const

// ===== strict per-app GETs: 404 = legit "create new"; real errors surface =====
//
// The useAppStore variants of these queries (useTryoutLink / usePublishRequest)
// swallow EVERY failure into an empty fallback — useDittoQuery's `fallback`
// resolves errors as success — so a network/500/validation failure was
// indistinguishable from "nothing exists yet", and a quick admin action could
// PUT empty scopes / blank listing metadata over real server state (PR #2078
// P1-5). These local variants keep the same query keys (so the existing
// mutations' invalidations still prefix-match) and the same data shapes, but
// only a true HTTP 404 maps to the "none" sentinel; any other failure becomes
// a real error state so the dependent write controls stay disabled and the
// section renders a retryable error.

const TryoutLinkResponseSchema = z.object({ tryoutLink: TryoutLinkSchema })
type TryoutLinkResponse = z.infer<typeof TryoutLinkResponseSchema>

/** Sentinel for "no tryout link exists yet" (legit 404 → create-new state). */
export const NO_TRYOUT_LINK: TryoutLinkResponse = {
  tryoutLink: {
    appID: "",
    token: "",
    acceptURL: "",
    enabled: false,
    requestedScopes: [],
    scopesLocked: false,
    createdAt: "",
    rotatedAt: null,
  },
}

/** Sentinel for "never submitted" (legit 404 → create-new state). */
export const NO_PUBLISH_REQUEST: PublishRequest = {
  appId: "",
  name: "",
  tagline: "",
  description: "",
  iconUrl: "",
  status: "none",
  reviewNotes: "",
  requestedAt: "",
  reviewedAt: null,
}

/** GET the app's tryout link; ONLY a 404 (never created) yields the sentinel. */
export async function fetchTryoutLinkOrNone(
  appId: string
): Promise<TryoutLinkResponse> {
  try {
    const data = await fetchDittoAPIOrThrow(
      `/api/v5/admin/apps/${encodeURIComponent(appId)}/tryout-link`,
      TryoutLinkResponseSchema
    )
    // 204 / empty body → same "none" state as a 404.
    return data ?? NO_TRYOUT_LINK
  } catch (error) {
    if (hasErrorStatus(error, 404)) return NO_TRYOUT_LINK
    throw error
  }
}

/** GET the publish request; ONLY a 404 (never submitted) yields the sentinel. */
export async function fetchPublishRequestOrNone(
  appId: string
): Promise<PublishRequest> {
  try {
    const data = await fetchDittoAPIOrThrow(
      `/api/v5/admin/apps/${encodeURIComponent(appId)}/publish-request`,
      PublishRequestSchema
    )
    return data ?? NO_PUBLISH_REQUEST
  } catch (error) {
    if (hasErrorStatus(error, 404)) return NO_PUBLISH_REQUEST
    throw error
  }
}

// Same mount discipline as the useAppStore hooks these replace: mount per app
// row inside the expanded <Show> (appId always truthy) so the appId()-scoped
// key isolates per-app caches. userId is appended exactly like useDittoQuery
// does, keeping the cache keys byte-compatible with the previous hooks.
function useTryoutLinkStrict(appId: Accessor<string>) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: ["appTryoutLink", appId(), user()?.uid],
    queryFn: () => fetchTryoutLinkOrNone(appId()),
    enabled: !!user()?.uid,
    staleTime: 30 * 1000,
  }))
}

function usePublishRequestStrict(appId: Accessor<string>) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: ["appPublishRequest", appId(), user()?.uid],
    queryFn: () => fetchPublishRequestOrNone(appId()),
    enabled: !!user()?.uid,
    staleTime: 30 * 1000,
  }))
}

// ===== dev: per-app tryout link (toggle / rotate / copy / pre-requested scopes) =====
//
// The single, toggleable, rotatable tryout link is the only invite mechanism for
// an app (the per-user CreateAppInvite path is retired). Toggling it on enables
// redemption; rotating mints a fresh token, invalidating any leaked copy. The
// pre-requested scopes are advisory chips shown to the user at accept time (main
// KG is never pre-checked); they freeze after the first redemption.
export const TryoutLinkSection: Component<{ appId: string }> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const linkQuery = useTryoutLinkStrict(() => props.appId)
  const putLink = usePutTryoutLink()
  const [copied, setCopied] = createSignal(false)
  const queryClient = useQueryClient()

  // Writes may only derive from a SETTLED read: success, which includes the
  // legit 404 → "none" sentinel. While pending (no data yet) or errored (data
  // missing or stale) the write controls are disabled AND the handlers no-op,
  // so a quick click can't PUT loading/error defaults over server state.
  const settled = () => linkQuery.isSuccess

  // isPending guards the suspense-hazard read; in the error state .data is
  // safe to read and keeps any stale link rendered (read-only) during a
  // failed background refetch.
  const [resolvedLink, setResolvedLink] = createSignal<TryoutLinkResponse>()
  let linkScope = `${user()?.uid ?? ""}:${props.appId}`
  createEffect(() => {
    void linkQuery.dataUpdatedAt
    const nextScope = `${user()?.uid ?? ""}:${props.appId}`
    const error = linkQuery.error
    if (
      nextScope !== linkScope ||
      !user()?.uid ||
      hasErrorStatus(error, 401) ||
      hasErrorStatus(error, 403)
    ) {
      linkScope = nextScope
      setResolvedLink(undefined)
      if (
        !user()?.uid ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      )
        return
    }
    if (linkQuery.isSuccess) {
      const data = queryClient.getQueryData<TryoutLinkResponse>([
        "appTryoutLink",
        props.appId,
        user()?.uid,
      ])
      if (data !== undefined) setResolvedLink(data)
    }
  })
  const link = () => resolvedLink()?.tryoutLink
  const exists = createMemo(() => !!link()?.token)
  const enabled = createMemo(() => !!link()?.enabled)
  const scopes = createMemo<string[]>(() => link()?.requestedScopes ?? [])
  const scopesLocked = createMemo(() => !!link()?.scopesLocked)
  // Absolute accept URL: prefer the server-provided one, else build it locally.
  const acceptURL = createMemo(() => {
    const l = link()
    if (!l?.token) return ""
    return l.acceptURL || `${window.location.origin}/apps/tryout/${l.token}`
  })

  const put = (input: { enabled: boolean; rotate?: boolean }) => {
    // Defense in depth: never PUT scopes/enabled derived from an unsettled read.
    if (!settled()) return
    putLink.mutate({
      appId: props.appId,
      enabled: input.enabled,
      requestedScopes: scopes(),
      rotate: input.rotate,
    })
  }

  // Create-and-enable when no link exists yet, otherwise flip the toggle.
  const onToggle = () => put({ enabled: !enabled() })

  const onRotate = () => put({ enabled: enabled(), rotate: true })

  const toggleScope = (scope: string) => {
    if (!settled() || scopesLocked()) return
    const next = scopes().includes(scope)
      ? scopes().filter((s) => s !== scope)
      : [...scopes(), scope]
    putLink.mutate({
      appId: props.appId,
      enabled: enabled(),
      requestedScopes: next,
    })
  }

  const onCopy = async () => {
    const url = acceptURL()
    if (!url) return
    if (await copyTextToClipboard(url)) {
      setCopied(true)
      toast.success(t(msg("Tryout link copied")))
      setTimeout(() => setCopied(false), 2000)
    } else {
      toast.error(t(msg("Failed to copy")))
    }
  }

  return (
    <section class="space-y-3 border-t border-border pt-3">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h4 class="text-sm font-medium">
            <T>Tryout link</T>
          </h4>
          <p class="text-xs text-muted-foreground">
            <T>
              Share one link so anyone can try your app before it's public.
              Accepting provisions an isolated memory for the app. Your link's
              pre-requested permissions are shown for the user to approve.
            </T>
          </p>
        </div>
        <Button
          variant={enabled() ? "secondary" : "default"}
          size="sm"
          disabled={putLink.isPending || !settled()}
          onClick={onToggle}
        >
          {enabled() ? (
            <T>Disable</T>
          ) : exists() ? (
            <T>Enable</T>
          ) : (
            <T>Create link</T>
          )}
        </Button>
      </div>

      <Switch>
        {/* Real failure with nothing to show: DON'T pretend "no link yet" —
            surface a retryable error and keep writes disabled. A failed
            background refetch with stale data falls through and keeps the
            link rendered (read-only). */}
        <Match when={linkQuery.isError && !link()}>
          <ErrorState
            class="p-4"
            title={t(msg("Couldn't load tryout link"))}
            message={t(
              msg("Something went wrong loading this app's tryout link.")
            )}
            onRetry={() => linkQuery.refetch()}
          />
        </Match>
        <Match when={linkQuery.isPending && !link()}>
          <p class="text-xs text-muted-foreground">
            <T>Loading tryout link…</T>
          </p>
        </Match>
        <Match when={settled() || link()}>
          <Show
            when={exists()}
            fallback={
              <p class="text-xs text-muted-foreground">
                <T>
                  No tryout link yet — create one to start inviting testers.
                </T>
              </p>
            }
          >
            <Show
              when={enabled()}
              fallback={
                <p class="text-xs text-muted-foreground">
                  <T>
                    This link is disabled. Re-enable it to let users redeem it.
                  </T>
                </p>
              }
            >
              <div class="flex items-center gap-2">
                <code class="flex-1 select-all truncate rounded bg-muted px-3 py-2 font-mono text-xs">
                  {acceptURL()}
                </code>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onCopy}
                  aria-label={t(msg("Copy tryout link"))}
                >
                  <Show
                    when={copied()}
                    fallback={<ClipboardCopy class="h-4 w-4" />}
                  >
                    <Check class="h-4 w-4 text-green-500" />
                  </Show>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={putLink.isPending || !settled()}
                  onClick={onRotate}
                  aria-label={t(msg("Rotate tryout link"))}
                  title={t(
                    msg("Rotate to mint a new link and invalidate the old one")
                  )}
                >
                  <RefreshCw class="h-4 w-4" />
                </Button>
              </div>
            </Show>

            {/* Cap usage: unapproved apps are capped at the free-user limit; approved
            apps are unlimited. The live count isn't exposed to the dev API yet,
            so this is informational guidance. */}
            <p class="text-xs text-muted-foreground">
              <T>
                Free tryouts are capped at 100 users while your app is
                unapproved. Approved apps are unlimited.
              </T>
            </p>

            <div class="space-y-1.5">
              <p class="text-xs font-medium">
                <T>Pre-requested permissions</T>
                <Show when={scopesLocked()}>
                  <span class="ml-1.5 font-normal text-muted-foreground">
                    <T>(locked after first redemption)</T>
                  </span>
                </Show>
              </p>
              <p class="text-xs text-muted-foreground">
                <T>
                  Your app always gets its own isolated app memory. Anything
                  below is shown to users at accept time; they choose which to
                  approve. Main-memory permissions are sensitive and never
                  granted unless the user opts in.
                </T>
              </p>

              {/* Always-on: the app's own sandbox KG. Informational, not toggleable. */}
              <div class="flex flex-wrap gap-2">
                <For each={TRYOUT_AUTO_GRANTED_SCOPES}>
                  {(scope) => (
                    <span
                      class="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground"
                      title={t(
                        msg("Always granted — your app's own isolated memory")
                      )}
                    >
                      <Check class="h-3.5 w-3.5 text-muted-foreground" />
                      {scopeLabel(scope)}
                      <span class="text-[10px] uppercase tracking-wide opacity-70">
                        <T>always</T>
                      </span>
                    </span>
                  )}
                </For>
              </div>

              {/* Opt-in pre-requests (incl. sensitive main-memory verbs). */}
              <div class="flex flex-wrap gap-2">
                <For each={TRYOUT_REQUESTABLE_SCOPES}>
                  {(scope) => {
                    const on = () => scopes().includes(scope)
                    const sensitive = isMainScope(scope)
                    return (
                      <button
                        type="button"
                        onClick={() => toggleScope(scope)}
                        aria-pressed={on()}
                        disabled={
                          scopesLocked() || putLink.isPending || !settled()
                        }
                        class={cn(
                          "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-60",
                          on()
                            ? sensitive
                              ? "border-amber-500 bg-amber-500/10 text-foreground"
                              : "border-primary bg-primary/10 text-foreground"
                            : "border-border text-muted-foreground hover:bg-muted/50"
                        )}
                        title={
                          sensitive
                            ? t(msg("Sensitive: main-memory access"))
                            : undefined
                        }
                      >
                        <Show
                          when={on()}
                          fallback={<span class="h-3.5 w-3.5" />}
                        >
                          <Check
                            class={cn(
                              "h-3.5 w-3.5",
                              sensitive ? "text-amber-500" : "text-primary"
                            )}
                          />
                        </Show>
                        {scopeLabel(scope)}
                      </button>
                    )
                  }}
                </For>
              </div>
            </div>
          </Show>
        </Match>
      </Switch>
    </section>
  )
}

// ===== dev: publish form + icon + tryout link (per app) =====
export const PublishSection: Component<{ appId: string; appName: string }> = (
  props
) => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const req = usePublishRequestStrict(() => props.appId)
  const submit = useSubmitPublishRequest()
  const uploadIcon = useUploadAppIcon()

  // Same settled discipline as TryoutLinkSection: writes may only derive from
  // a successful read (incl. the legit 404 → "none" sentinel). Otherwise a
  // submit while pending/errored would replace real listing metadata with the
  // unseeded blank form.
  const settled = () => req.isSuccess

  const [current, setCurrent] = createSignal<PublishRequest>()
  // The store listing always uses the app's own name (props.appName) — there's
  // a single editable name, at the app level. Only the listing extras live here.
  const [tagline, setTagline] = createSignal("")
  const [description, setDescription] = createSignal("")
  const [iconURL, setIconURL] = createSignal("")
  const [seeded, setSeeded] = createSignal(false)
  let fileInput: HTMLInputElement | undefined

  let requestScope = `${user()?.uid ?? ""}:${props.appId}`
  createEffect(() => {
    void req.dataUpdatedAt
    const nextScope = `${user()?.uid ?? ""}:${props.appId}`
    const error = req.error
    if (
      nextScope !== requestScope ||
      !user()?.uid ||
      hasErrorStatus(error, 401) ||
      hasErrorStatus(error, 403)
    ) {
      requestScope = nextScope
      setCurrent(undefined)
      setSeeded(false)
      if (
        !user()?.uid ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      )
        return
    }
    if (req.isSuccess) {
      const data = queryClient.getQueryData<PublishRequest>([
        "appPublishRequest",
        props.appId,
        user()?.uid,
      ])
      if (data !== undefined) setCurrent(data)
    }
  })

  // Seed the form from the existing request once it loads (one-way; the dev
  // edits freely after). Seeding mutates signals, so it must live in a
  // createEffect, not a createMemo — side effects in a memo can loop/misbehave.
  createEffect(() => {
    const c = current()
    if (c && c.status !== "none" && !seeded() && c.name) {
      setTagline(c.tagline)
      setDescription(c.description)
      setIconURL(c.iconUrl)
      setSeeded(true)
    }
  })

  const onPickIcon = async (e: Event) => {
    // Defense in depth: the picker button is disabled until the listing read
    // settles (a mid-load upload would be clobbered by the seeding effect).
    if (!settled()) return
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ""
    if (!file) return
    if (!ALLOWED_ICON_TYPES.includes(file.type)) {
      toast.error(t(msg("Icon must be PNG, JPEG, or WebP")))
      return
    }
    if (file.size > MAX_ICON_BYTES) {
      toast.error(t(msg("Icon must be 512 KB or smaller")))
      return
    }
    const dataBase64 = await fileToBase64(file)
    const result = await uploadIcon.mutateAsync({
      appId: props.appId,
      contentType: file.type,
      dataBase64,
    })
    const url = (result as { iconURL?: string } | undefined)?.iconURL
    if (url) setIconURL(url)
  }

  const onSubmit = () => {
    // Defense in depth: never submit listing metadata from an unsettled read —
    // the form would still hold loading/error defaults, not server state.
    if (!settled()) return
    submit.mutate({
      appId: props.appId,
      name: props.appName.trim(),
      tagline: tagline().trim(),
      description: description().trim(),
      iconURL: iconURL(),
    })
  }

  return (
    <section class="space-y-4">
      <div class="flex items-center justify-between gap-2">
        <div>
          <h3 class="text-sm font-semibold">
            <T>Publish your app</T>
          </h3>
          <p class="text-xs text-muted-foreground">
            <T>
              Submit your app for review to list it publicly. Until approved you
              can still share it directly with the tryout link below.
            </T>
          </p>
        </div>
        <Show when={current()}>{statusBadge(current()?.status ?? "none")}</Show>
      </div>

      <Switch>
        {/* Real failure with nothing to show: DON'T render the blank form as if
            nothing was ever submitted — a submit from it would overwrite the
            real listing. Surface a retryable error instead. A failed background
            refetch with stale data falls through and keeps the seeded form. */}
        <Match when={req.isError && !current()}>
          <ErrorState
            class="p-4"
            title={t(msg("Couldn't load listing"))}
            message={t(
              msg("Something went wrong loading this app's publish status.")
            )}
            onRetry={() => req.refetch()}
          />
        </Match>
        <Match when={req.isPending && !current()}>
          <p class="text-xs text-muted-foreground">
            <T>Loading listing…</T>
          </p>
        </Match>
        <Match when={settled() || current()}>
          <Show
            when={current()?.status === "rejected" && current()?.reviewNotes}
          >
            <p class="rounded-md bg-destructive/10 p-2 text-xs text-destructive">
              <T>
                Reviewer notes: <Var>{current()?.reviewNotes}</Var>
              </T>
            </p>
          </Show>

          <div class="flex items-start gap-3">
            <AppIcon url={iconURL()} alt={t(msg("app icon"))} />
            <div class="space-y-1">
              <input
                ref={(el) => (fileInput = el)}
                type="file"
                accept={ALLOWED_ICON_TYPES.join(",")}
                class="hidden"
                onChange={onPickIcon}
              />
              <Button
                variant="outline"
                size="sm"
                disabled={uploadIcon.isPending || !settled()}
                onClick={() => fileInput?.click()}
              >
                <Upload class="mr-1.5 h-4 w-4" />
                {uploadIcon.isPending ? <T>Uploading…</T> : <T>Upload icon</T>}
              </Button>
              <p class="text-xs text-muted-foreground">
                <T>PNG/JPEG/WebP, ≤512 KB.</T>
              </p>
            </div>
          </div>

          <div class="space-y-2">
            <p class="text-xs text-muted-foreground">
              <T>
                Listed publicly as{" "}
                <Var>
                  <span class="font-medium">{props.appName}</span>
                </Var>
                . Rename the app above to change it.
              </T>
            </p>
            <Input
              placeholder={t(msg("Tagline (one line)"))}
              value={tagline()}
              onInput={(e) => setTagline(e.currentTarget.value)}
            />
            <Textarea
              placeholder={t(msg("Description"))}
              value={description()}
              onInput={(e) => setDescription(e.currentTarget.value)}
            />
            <Button
              disabled={submit.isPending || !settled()}
              onClick={onSubmit}
            >
              {current()?.status === "none" ? (
                <T>Submit for review</T>
              ) : (
                <T>Re-submit for review</T>
              )}
            </Button>
          </div>
        </Match>
      </Switch>

      <TryoutLinkSection appId={props.appId} />
    </section>
  )
}

// ===== my apps: list + create + per-app expand into publish + keys =====
export const MyAppsSection: Component<{ companyId: string }> = (props) => {
  const t = useT()
  // The parent company query returns fresh objects. Memoize the primitive ID
  // so an unchanged company does not rebuild this query observer/resource and
  // wake the Settings Suspense boundary after an unrelated company refresh.
  const companyId = createMemo(() => props.companyId)
  const apps = useApps(companyId)
  const createApp = useCreateApp()
  const updateApp = useUpdateApp()
  const deleteApp = useDeleteApp()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // App entitlement (DB-configured tier limit). Used to show "X of Y" and
  // pre-disable Create at the cap; the backend still enforces (402). On free
  // (t0) the app limit is 0, so Create is disabled with an upgrade hint.
  const entitlements = useEntitlements()
  // Guard the .data read with isLoading||isPending: an unguarded read while the
  // query is pending suspends the nearest boundary (app-wide AppSkeleton) — the
  // documented #1 regression class. Returns undefined until resolved (badge hides).
  const appUsage = createMemo(() =>
    entitlements.isLoading || entitlements.isPending
      ? undefined
      : usageFor(entitlements.data, RESOURCE_APP)
  )
  const appsAtLimit = createMemo(() => atLimit(appUsage()))
  const appUsageLabel = createMemo(() => usageLabel(appUsage()))

  const [expandedAppId, setExpandedAppId] = createSignal("")
  const [newAppName, setNewAppName] = createSignal("")
  const [appStore, setAppStore] = createStore<{ items: AppResponse[] }>({
    items: [],
  })
  const [appsResolved, setAppsResolved] = createSignal(false)
  let appScope = `${user()?.uid ?? ""}:${props.companyId}`
  createEffect(() => {
    void apps.dataUpdatedAt
    const nextScope = `${user()?.uid ?? ""}:${props.companyId}`
    const error = apps.error
    if (
      nextScope !== appScope ||
      !user()?.uid ||
      hasErrorStatus(error, 401) ||
      hasErrorStatus(error, 403)
    ) {
      appScope = nextScope
      setAppStore("items", [])
      setAppsResolved(false)
      setExpandedAppId("")
      setNewAppName("")
      if (
        !user()?.uid ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      )
        return
    }
    if (apps.isSuccess && !apps.isPlaceholderData) {
      const appsData = queryClient.getQueryData<{ apps: AppResponse[] }>([
        "adminApps",
        props.companyId,
        user()?.uid,
      ])
      if (appsData !== undefined) {
        setAppStore("items", reconcile(appsData.apps, { key: "appID" }))
        setAppsResolved(true)
      }
    }
  })
  const list = () => appStore.items

  const onCreateApp = async () => {
    const name = newAppName().trim()
    if (!name) return
    const r = await createApp.mutateAsync({ name, companyId: props.companyId })
    setNewAppName("")
    if (r?.appID) setExpandedAppId(r.appID)
  }

  const confirmDelete = (app: AppResponse) => {
    showConfirmationDialog({
      title: t(msg("Delete {{name}}?"), { name: app.name || app.appID }),
      content: (
        <span>
          <T>
            This permanently deletes <span class="font-mono">{app.appID}</span>,
            its API keys, store listing, and tester invites. It cannot be
            undone.
          </T>
          <br />
          <br />
          <T>
            Your users keep their app memory: the workspaces this app created
            stay in each user's Ditto account. You can't delete user memories
            this way.
          </T>
        </span>
      ),
      confirmLabel: t(msg("Delete app")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => {
        deleteApp.mutate(app.appID)
        if (expandedAppId() === app.appID) setExpandedAppId("")
      },
    })
  }

  return (
    <section class="space-y-4">
      <div>
        <h3 class="text-sm font-semibold">
          <T>My apps</T>
        </h3>
        <p class="text-xs text-muted-foreground">
          <T>
            Each app has its own API keys, publish request, and tester invites.
          </T>
        </p>
      </div>

      <div class="flex min-w-0 flex-col gap-2 sm:flex-row">
        <Input
          aria-label={t(msg("New app name"))}
          placeholder={t(msg("New app name"))}
          value={newAppName()}
          onInput={(e) => setNewAppName(e.currentTarget.value)}
          disabled={createApp.isPending || appsAtLimit()}
        />
        <Button
          disabled={
            createApp.isPending || newAppName().trim() === "" || appsAtLimit()
          }
          onClick={onCreateApp}
          title={
            appsAtLimit()
              ? t(msg("You've reached your app limit for this plan"))
              : undefined
          }
        >
          <Plus class="mr-1.5 h-4 w-4" />
          {createApp.isPending ? <T>Creating…</T> : <T>Create app</T>}
        </Button>
      </div>
      <Show when={appUsageLabel()}>
        <p class="text-xs text-muted-foreground">
          <T>
            <Var>{appUsageLabel()}</Var> apps used
          </T>
          <Show when={appsAtLimit()}>
            <T>. Upgrade your plan to create more.</T>
          </Show>
        </p>
      </Show>

      <Switch
        fallback={
          <p class="text-sm text-muted-foreground">
            <T>
              Create your first app to publish, invite testers, and mint API
              keys.
            </T>
          </p>
        }
      >
        <Match when={!appsResolved() && (apps.isLoading || apps.isPending)}>
          <p class="text-sm text-muted-foreground">
            <T>Loading apps…</T>
          </p>
        </Match>
        <Match when={!appsResolved() && apps.isError}>
          <ErrorState
            title={t(msg("Couldn't load apps"))}
            message={t(msg("Something went wrong loading your apps."))}
            onRetry={() => apps.refetch()}
          />
        </Match>
        <Match when={list().length > 0}>
          <div class="space-y-3">
            <For each={list()}>
              {(app) => {
                const expanded = () => expandedAppId() === app.appID
                const [renameVal, setRenameVal] = createSignal(app.name || "")
                return (
                  <div class="rounded-lg border border-border/60">
                    <button
                      type="button"
                      class="flex w-full items-center justify-between gap-3 p-4 text-left"
                      aria-expanded={expanded()}
                      onClick={() =>
                        setExpandedAppId(expanded() ? "" : app.appID)
                      }
                    >
                      <span class="flex items-center gap-2">
                        <span class="font-medium">{app.name || app.appID}</span>
                        <Show when={app.archived}>
                          <Badge variant="outline" class="text-amber-500">
                            <T>Archived</T>
                          </Badge>
                        </Show>
                        <Badge variant={app.enabled ? "secondary" : "outline"}>
                          {app.enabled ? <T>Enabled</T> : <T>Disabled</T>}
                        </Badge>
                      </span>
                      <ChevronDown
                        class={cn(
                          "h-4 w-4 shrink-0 transition-transform",
                          expanded() && "rotate-180"
                        )}
                      />
                    </button>
                    {/* Per-app hooks (usePublishRequestStrict / useTryoutLinkStrict /
                      useAdminKeysList) mount ONLY inside this <Show>, where
                      app.appID is always truthy, so each row gets a fresh hook
                      instance with an appId()-scoped queryKey. Do not hoist them
                      above this <Show> or two apps would share one cache entry
                      (cross-app key/tryout-link/publish bleed). */}
                    <Show when={expanded()}>
                      <div class="space-y-6 border-t border-border/60 p-4">
                        {/* App name — the single, editable name (used as the
                          public store-listing name too). */}
                        <div class="space-y-1">
                          <label class="text-xs font-medium text-muted-foreground">
                            <T>App name</T>
                          </label>
                          <div class="flex gap-2">
                            <Input
                              value={renameVal()}
                              onInput={(e) =>
                                setRenameVal(e.currentTarget.value)
                              }
                            />
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={
                                updateApp.isPending ||
                                renameVal().trim() === "" ||
                                renameVal().trim() === app.name
                              }
                              onClick={() =>
                                updateApp.mutate({
                                  appId: app.appID,
                                  name: renameVal().trim(),
                                })
                              }
                            >
                              <T>Rename</T>
                            </Button>
                          </div>
                        </div>
                        <AppMetadataEditor app={app} />
                        <AppOAuthConfig app={app} />
                        <PublishSection
                          appId={app.appID}
                          appName={app.name || app.appID}
                        />
                        <AdminKeysManager appId={app.appID} />
                        {/* App lifecycle: archive (delist, keep working) + delete. */}
                        <div class="space-y-2 border-t border-border/60 pt-4">
                          <div class="flex flex-wrap items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={updateApp.isPending}
                              onClick={() =>
                                updateApp.mutate({
                                  appId: app.appID,
                                  archived: !app.archived,
                                })
                              }
                            >
                              <Archive class="mr-1.5 h-4 w-4" />
                              {app.archived ? (
                                <T>Unarchive</T>
                              ) : (
                                <T>Archive app</T>
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              class="text-destructive"
                              disabled={deleteApp.isPending}
                              onClick={() => confirmDelete(app)}
                            >
                              <Trash2 class="mr-1.5 h-4 w-4" />
                              <T>Delete app</T>
                            </Button>
                          </div>
                          <p class="text-xs text-muted-foreground">
                            <T>
                              Archiving delists the app from the public store
                              and flags it as no longer maintained, but its keys
                              keep working for existing users. Deleting removes
                              the app permanently — your users keep their app
                              memory either way.
                            </T>
                          </p>
                        </div>
                      </div>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Match>
      </Switch>
    </section>
  )
}

const AdminTabContent: Component = () => {
  const t = useT()
  const companies = useCompanies()
  const companyFlags = useFeatureAccess()
  const { user } = useAuth()
  const companyFlagsRevision = useQueryCacheRevision(() => [
    FEATURE_ACCESS_QUERY_KEY,
    user()?.uid,
  ])
  const companiesEnabled = () => {
    void user()?.uid
    void companyFlagsRevision()
    return (
      !companyFlags.isPending &&
      !companyFlags.isLoading &&
      untrackedQueryData(companyFlags)?.features[FLAG_COMPANIES] === true
    )
  }
  const companyAccessPending = () =>
    companyFlags.isPending || companyFlags.isLoading
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const CompanyAccessState = (props: { unavailable: string }) => (
    <Show
      when={companyFlags.isError}
      fallback={
        <Show when={companyAccessPending()} fallback={props.unavailable}>
          <T>Checking company access…</T>
        </Show>
      }
    >
      <span>
        <T>Company access couldn't be checked.</T>
      </span>{" "}
      <button
        type="button"
        disabled={companyFlags.isFetching}
        onClick={() => void companyFlags.refetch()}
        class="underline"
      >
        <T>Retry company access</T>
      </button>
    </Show>
  )

  // A focus refetch can briefly report this query as pending even after it
  // already resolved. Keep the last authoritative company list so the parent
  // Developer surface does not dispose endpoint editors during that refresh.
  const [resolvedCompanies, setResolvedCompanies] = createSignal<Company[]>([])
  const [hasResolvedCompanies, setHasResolvedCompanies] = createSignal(false)
  let resolvedCompanyScope = ""
  createEffect(() => {
    void companies.dataUpdatedAt
    const scope = user()?.uid ?? ""
    const error = companies.error
    // Never carry a prior account's developer/company data over a re-auth
    // boundary while the new scoped query is still pending.
    if (
      scope !== resolvedCompanyScope ||
      !scope ||
      hasErrorStatus(error, 401) ||
      hasErrorStatus(error, 403)
    ) {
      resolvedCompanyScope = scope
      setResolvedCompanies([])
      setHasResolvedCompanies(false)
      if (!scope || hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        return
    }
    if (!companies.isSuccess) return
    const data = queryClient.getQueryData<{ companies: Company[] }>([
      "companies",
      scope,
    ])
    if (data !== undefined) {
      setResolvedCompanies(data.companies)
      setHasResolvedCompanies(true)
    }
  })
  const developerCompanies = createMemo<Company[]>(() =>
    resolvedCompanies().filter(
      (company) =>
        company.kind === "personal" ||
        company.role === "owner" ||
        company.role === "admin"
    )
  )

  const selectedCompany = createMemo(() => {
    const list = developerCompanies()
    return (
      list.find((company) => company.id === searchParams.company) ?? list[0]
    )
  })

  createEffect(() => {
    const selected = selectedCompany()
    if (selected && searchParams.company !== selected.id) {
      setSearchParams({ company: selected.id })
    }
  })

  const openCompanies = () => {
    requestSettings()
    setSettingsSurfaceTab("companies")
  }

  return (
    <Show
      when={hasResolvedCompanies() || companies.isError}
      fallback={
        <div class="p-6 text-sm text-muted-foreground">
          <T>Loading…</T>
        </div>
      }
    >
      <V2SettingsPage class="v2-settings-developer-page">
        <V2SettingsIntro
          title={<T>Ditto Admin</T>}
          description={
            <T>Provision and manage Ditto user accounts programmatically.</T>
          }
        />

        <Show
          when={selectedCompany()}
          fallback={
            <div class="space-y-3 rounded-lg border border-border/60 p-4">
              <div>
                <h3 class="text-sm font-medium">
                  <T>App development needs an eligible company</T>
                </h3>
                <p class="mt-1 max-w-prose text-sm text-muted-foreground">
                  <Show
                    when={resolvedCompanies().length > 0}
                    fallback={
                      <T>
                        Developer apps and API keys require a personal company
                        or a team company where your role is Owner or Admin.
                      </T>
                    }
                  >
                    <T>
                      Your company membership is available, but developer apps
                      and API keys require a personal company or the Owner or
                      Admin role in a team company.
                    </T>
                  </Show>
                </p>
              </div>
              <Show
                when={companiesEnabled()}
                fallback={
                  <p class="text-xs text-muted-foreground">
                    <CompanyAccessState
                      unavailable={t(
                        msg(
                          "Company settings are not available for this account."
                        )
                      )}
                    />
                  </p>
                }
              >
                <Button onClick={openCompanies}>
                  <Building2 class="mr-1.5 h-4 w-4" />
                  <T>Open Companies</T>
                </Button>
              </Show>
            </div>
          }
        >
          {(company) => (
            <>
              <section class="space-y-2">
                <Label for="developer-company">
                  <T>Company</T>
                </Label>
                <div class="flex flex-col gap-2 sm:flex-row">
                  <select
                    id="developer-company"
                    class="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
                    value={company().id}
                    onChange={(e) =>
                      setSearchParams({ company: e.currentTarget.value })
                    }
                  >
                    <For each={developerCompanies()}>
                      {(option) => (
                        <option value={option.id}>
                          {option.name} (@{option.slug})
                          {option.kind === "personal"
                            ? ` · ${t(msg("Personal"))}`
                            : ""}
                        </option>
                      )}
                    </For>
                  </select>
                  <Show when={companiesEnabled()}>
                    <Button variant="outline" onClick={openCompanies}>
                      <Building2 class="mr-1.5 h-4 w-4" />
                      <T>Create a company</T>
                    </Button>
                  </Show>
                </div>
                <p class="text-xs text-muted-foreground">
                  <span>
                    <T>
                      Apps and API keys below belong to @
                      <Var>{company().slug}</Var>.
                    </T>
                  </span>{" "}
                  <Show
                    when={companiesEnabled()}
                    fallback={
                      <CompanyAccessState
                        unavailable={t(
                          msg(
                            "Company management is not available for this account."
                          )
                        )}
                      />
                    }
                  >
                    <T>
                      Manage names, handles, members, and domains in Companies.
                    </T>
                  </Show>
                </p>
              </section>
              <MyAppsSection companyId={company().id} />
            </>
          )}
        </Show>
      </V2SettingsPage>
    </Show>
  )
}

export default AdminTabContent
