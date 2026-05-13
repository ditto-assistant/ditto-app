import { useNavigate, useSearchParams } from "@solidjs/router"
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ClipboardCopy,
  ExternalLink,
  Key,
  Trash2,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createSignal,
  For,
  JSX,
  Match,
  Show,
  Switch,
} from "solid-js"
import { MCPAPIKeyListItem } from "@/api/mcpKeys"
import NewKeyDisplay from "@/components/MCPKeys/NewKeyDisplay"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { DITTO_AVATAR } from "@/constants"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  getMCPKeyDisplayName,
  useCreateMCPKey,
  useMCPKeysList,
  useRevokeMCPKey,
} from "@/hooks/useMCPKeys"
import { track } from "@/lib/analytics"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { getCurrentMCPURL } from "@/lib/mcpUrls"
import { cn } from "@/lib/utils"

export type ConnectFooterLink = {
  href: string
  label: string
  context: string
}

export type ConnectBrand = {
  /** Plausible event name fired on landing + nav, e.g. "connect_openclaw". */
  trackEvent: string
  /** `mcp_keys` `context` value used for create/revoke events. */
  trackContext: string
  /** Auth-gate redirect path, e.g. "/connect/openclaw". */
  routePath: string
  /** Hero title, e.g. "Ditto for OpenClaw". */
  heroTitle: string
  /**
   * Hero description renderer. A function (not a stored JSX.Element) so the DOM
   * isn't created at module load — SolidJS JSX produces real nodes eagerly, and
   * a stored node would move on every re-render.
   */
  heroDescription: () => JSX.Element
  /** Default name for new keys when the user leaves the input blank. */
  defaultKeyName: string
  /** Revoke confirmation body — name the platform that loses access. */
  revokeMessage: (keyName: string) => string
  /** Command shown under the "CLI" tab. Multi-line strings render verbatim. */
  installCli: string
  /** Prompt shown under the "Prompt" tab — meant to paste back into the agent. */
  installPrompt: string
  /** Some integrations only need the API key and should not show MCP URL setup. */
  showMcpEndpoint?: boolean
  /** Footer "Learn more" links. Match OpenClaw's count of 3 for consistent layout. */
  links: ReadonlyArray<ConnectFooterLink>
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(date))
}

const KeyRow: Component<{
  keyItem: MCPAPIKeyListItem
  onRevoke: (keyItem: MCPAPIKeyListItem) => void
}> = (props) => (
  <div class="flex items-center justify-between py-3 px-4 rounded-lg border bg-card">
    <div class="flex flex-col gap-1 min-w-0">
      <div class="flex items-center gap-2">
        <Key class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span class="text-sm font-medium truncate">
          {props.keyItem.name || "Unnamed Key"}
        </span>
      </div>
      <span class="text-xs text-muted-foreground">
        Created {formatDate(props.keyItem.createdAt)}
      </span>
    </div>
    <Button
      variant="ghost"
      size="sm"
      class="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
      onClick={() => props.onRevoke(props.keyItem)}
      aria-label={`Revoke key ${props.keyItem.name || "Unnamed Key"}`}
    >
      <Trash2 class="h-4 w-4" />
    </Button>
  </div>
)

const CopyableCode: Component<{ value: string; ariaLabel: string }> = (
  props
) => {
  const [copied, setCopied] = createSignal(false)
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Silent fail; icon swap provides feedback
    }
  }
  return (
    <div class="flex items-start gap-2">
      <pre class="flex-1 overflow-x-auto whitespace-pre-wrap break-words rounded bg-muted px-2.5 py-2 text-xs font-mono select-all">
        {props.value}
      </pre>
      <Button
        variant="ghost"
        size="sm"
        class="h-8 w-8 p-0 shrink-0"
        onClick={handleCopy}
        aria-label={props.ariaLabel}
      >
        <Show when={copied()} fallback={<ClipboardCopy class="h-3.5 w-3.5" />}>
          <Check class="h-3.5 w-3.5 text-green-500" />
        </Show>
      </Button>
    </div>
  )
}

const InstallCard: Component<{
  trackEvent: string
  installCli: string
  installPrompt: string
}> = (props) => {
  const [tab, setTab] = createSignal<"cli" | "prompt">("cli")

  const handleTabChange = (next: "cli" | "prompt") => {
    if (tab() === next) return
    setTab(next)
    track(props.trackEvent, {
      action: "navigate",
      context: `install_tab_${next}`,
    })
  }

  return (
    <Card>
      <CardHeader>
        <div class="flex items-center justify-between gap-3">
          <CardTitle class="text-base">Install the skill</CardTitle>
          <div
            role="tablist"
            aria-label="Install method"
            class="inline-flex rounded-md border bg-background p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab() === "cli"}
              onClick={() => handleTabChange("cli")}
              class={cn(
                "rounded-sm px-2.5 py-1 font-mono uppercase tracking-wide transition-colors",
                tab() === "cli"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              CLI
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab() === "prompt"}
              onClick={() => handleTabChange("prompt")}
              class={cn(
                "rounded-sm px-2.5 py-1 font-mono uppercase tracking-wide transition-colors",
                tab() === "prompt"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Prompt
            </button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <Switch>
          <Match when={tab() === "cli"}>
            <CopyableCode
              value={props.installCli}
              ariaLabel="Copy install command"
            />
          </Match>
          <Match when={tab() === "prompt"}>
            <CopyableCode
              value={props.installPrompt}
              ariaLabel="Copy install prompt"
            />
          </Match>
        </Switch>
      </CardContent>
    </Card>
  )
}

const FooterLink: Component<{
  href: string
  label: string
  context: string
  trackEvent: string
}> = (props) => (
  <a
    href={props.href}
    target="_blank"
    rel="noopener noreferrer"
    class="flex items-center justify-between gap-3 rounded-md border bg-background/60 px-3 py-2 text-sm hover:bg-muted transition-colors"
    onClick={() =>
      track(props.trackEvent, {
        action: "navigate",
        context: props.context,
      })
    }
  >
    <span>{props.label}</span>
    <ExternalLink class="h-3.5 w-3.5 text-muted-foreground" />
  </a>
)

const ConnectShell: Component<{ brand: ConnectBrand }> = (props) => {
  const auth = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams<{ source?: string }>()
  const keysQuery = useMCPKeysList()
  const createKeyMutation = useCreateMCPKey()
  const revokeKeyMutation = useRevokeMCPKey()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [newKeyName, setNewKeyName] = createSignal("")
  const [keysExpanded, setKeysExpanded] = createSignal(false)
  const [newlyCreatedKey, setNewlyCreatedKey] = createSignal<string | null>(
    null
  )

  // Auth gate — preserve return path so users land back here after sign-in.
  // Uses `?next=` for the documented URL pattern.
  createEffect(() => {
    if (auth.isLoading()) return
    if (!canAccessAuthenticatedRoutes(auth.user())) {
      const query = searchParams.source
        ? `${props.brand.routePath}?source=${encodeURIComponent(searchParams.source)}`
        : props.brand.routePath
      navigate(`/login?next=${encodeURIComponent(query)}`, { replace: true })
    }
  })

  // Fire landing event once after auth resolves
  let hasTracked = false
  createEffect(() => {
    if (hasTracked || auth.isLoading()) return
    if (!canAccessAuthenticatedRoutes(auth.user())) return
    hasTracked = true
    track(props.brand.trackEvent, {
      action: "view",
      source: searchParams.source ?? "direct",
    })
  })

  const activeKeys = () => {
    if (keysQuery.isLoading) return []
    return (keysQuery.data?.keys ?? []).filter((k) => !k.revokedAt)
  }

  const shouldShowMcpEndpoint = () => props.brand.showMcpEndpoint !== false

  const handleCreateKey = async (e: Event) => {
    e.preventDefault()
    const name = newKeyName().trim() || props.brand.defaultKeyName
    try {
      track("mcp_keys", { action: "create", context: props.brand.trackContext })
      const result = await createKeyMutation.mutateAsync(name)
      if (result.key) setNewlyCreatedKey(result.key)
      setNewKeyName("")
    } catch {
      // Error toast handled by the mutation hook
    }
  }

  const handleRevokeKey = (keyItem: MCPAPIKeyListItem) => {
    const keyName = getMCPKeyDisplayName(keyItem.name)
    showConfirmationDialog({
      title: "Revoke API Key",
      content: props.brand.revokeMessage(keyName),
      confirmLabel: "Revoke",
      cancelLabel: "Cancel",
      onConfirm: () => {
        track("mcp_keys", {
          action: "revoke",
          context: props.brand.trackContext,
        })
        revokeKeyMutation.mutate({ id: keyItem.id, name: keyItem.name })
      },
      variant: "destructive",
    })
  }

  const handleKeysToggle = () => {
    const expanded = !keysExpanded()
    setKeysExpanded(expanded)
    track(props.brand.trackEvent, {
      action: "navigate",
      context: expanded ? "keys_expand" : "keys_collapse",
    })
  }

  // `flex-1 overflow-y-auto` because global.css locks html/body/#root with
  // overflow:hidden — the chat app relies on internal scrollers, so this
  // standalone page has to be its own scroll container.
  return (
    <main class="flex-1 overflow-y-auto flex justify-center px-4 py-8 sm:py-12 bg-background">
      <Button
        as="a"
        href="/"
        variant="ghost"
        size="sm"
        class="fixed left-3 top-3 z-10 bg-background/80 text-muted-foreground backdrop-blur hover:text-foreground sm:left-4 sm:top-4"
        onClick={() =>
          track(props.brand.trackEvent, {
            action: "navigate",
            context: "back_to_ditto",
          })
        }
      >
        <ArrowLeft class="h-4 w-4" />
        Back to Ditto
      </Button>

      <div class="w-full max-w-lg space-y-6">
        {/* Header */}
        <header class="flex flex-col items-center text-center space-y-3">
          <img src={DITTO_AVATAR} alt="Ditto" class="h-14 w-14 rounded-full" />
          <div class="space-y-1">
            <h1 class="text-2xl font-bold tracking-tight">
              {props.brand.heroTitle}
            </h1>
            <p class="text-sm text-muted-foreground">
              {props.brand.heroDescription()}
            </p>
          </div>
        </header>

        <Switch>
          <Match when={auth.isLoading() || keysQuery.isLoading}>
            <Card>
              <CardHeader>
                <Skeleton class="h-6 w-32" />
              </CardHeader>
              <CardContent class="space-y-4">
                <Skeleton class="h-12 w-full" />
                <Skeleton class="h-12 w-full" />
              </CardContent>
            </Card>
          </Match>
          <Match when={auth.user()}>
            {/* Install the skill */}
            <InstallCard
              trackEvent={props.brand.trackEvent}
              installCli={props.brand.installCli}
              installPrompt={props.brand.installPrompt}
            />

            {/* Create form (always visible, pre-focused) */}
            <Card>
              <CardHeader>
                <CardTitle class="text-base">Create API Key</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={handleCreateKey}
                  class="flex items-center gap-2"
                >
                  <Input
                    placeholder="Key name (optional)"
                    aria-label="API key name"
                    value={newKeyName()}
                    onInput={(e) => setNewKeyName(e.currentTarget.value)}
                    class="h-9"
                    autofocus
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={createKeyMutation.isPending}
                  >
                    <Show when={createKeyMutation.isPending} fallback="Create">
                      Creating...
                    </Show>
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Newly created key */}
            <Show when={newlyCreatedKey()}>
              {(key) => (
                <NewKeyDisplay
                  apiKey={key()}
                  onDismiss={() => setNewlyCreatedKey(null)}
                />
              )}
            </Show>

            {/* Existing keys (if any) */}
            <Show when={activeKeys().length > 0}>
              <Card>
                <CardHeader class="pb-0">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 text-left"
                    aria-expanded={keysExpanded()}
                    onClick={handleKeysToggle}
                  >
                    <span class="flex min-w-0 items-baseline gap-2">
                      <CardTitle class="text-base">Your Keys</CardTitle>
                      <span class="text-xs text-muted-foreground">
                        {activeKeys().length}
                      </span>
                    </span>
                    <ChevronDown
                      class={cn(
                        "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                        keysExpanded() && "rotate-180"
                      )}
                    />
                  </button>
                </CardHeader>
                <Show when={keysExpanded()}>
                  <CardContent class="pt-4">
                    <div class="space-y-2">
                      <For each={activeKeys()}>
                        {(keyItem) => (
                          <KeyRow
                            keyItem={keyItem}
                            onRevoke={handleRevokeKey}
                          />
                        )}
                      </For>
                    </div>
                  </CardContent>
                </Show>
              </Card>
            </Show>

            {/* MCP endpoint */}
            <Show when={shouldShowMcpEndpoint()}>
              <Card>
                <CardHeader>
                  <CardTitle class="text-base">MCP Endpoint</CardTitle>
                </CardHeader>
                <CardContent class="space-y-2">
                  <p class="text-xs text-muted-foreground">
                    Use this URL with your API key as a Bearer token.
                  </p>
                  <CopyableCode
                    value={getCurrentMCPURL()}
                    ariaLabel="Copy MCP endpoint URL"
                  />
                </CardContent>
              </Card>
            </Show>

            {/* Helpful links */}
            <Card>
              <CardHeader>
                <CardTitle class="text-base">Learn more</CardTitle>
              </CardHeader>
              <CardContent class="space-y-2">
                <For each={props.brand.links}>
                  {(link) => (
                    <FooterLink
                      href={link.href}
                      label={link.label}
                      context={link.context}
                      trackEvent={props.brand.trackEvent}
                    />
                  )}
                </For>
              </CardContent>
            </Card>
          </Match>
        </Switch>
      </div>
    </main>
  )
}

export default ConnectShell
