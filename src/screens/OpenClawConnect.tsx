import { useNavigate, useSearchParams } from "@solidjs/router"
import { Check, ClipboardCopy, ExternalLink, Key, Trash2 } from "lucide-solid"
import {
  Component,
  createEffect,
  createSignal,
  For,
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
  useCreateMCPKey,
  useMCPKeysList,
  useRevokeMCPKey,
} from "@/hooks/useMCPKeys"
import { track } from "@/lib/analytics"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { getCurrentMCPURL } from "@/lib/mcpUrls"
import { cn } from "@/lib/utils"

const LINKS = {
  skill: "https://clawhub.ai/ditto/ditto",
  openclawDocs: "https://docs.openclaw.ai/",
  clawhubDocs: "https://documentation.openclaw.ai/clawhub",
} as const

const INSTALL_CLI = "openclaw skills install ditto"

const INSTALL_PROMPT = `Install the skill "Ditto" (ditto/ditto) from ClawHub.
Skill page: https://clawhub.ai/ditto/ditto
Keep the work scoped to this skill only.
After install, inspect the skill metadata and help me finish setup.
Required binaries: ditto
Use only the metadata you can verify from ClawHub; do not invent missing requirements.
Ask before making any broader environment changes.`

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(date))
}

const KeyRow: Component<{
  keyItem: MCPAPIKeyListItem
  onRevoke: (id: number) => void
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
      onClick={() => props.onRevoke(props.keyItem.id)}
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

const InstallCard: Component = () => {
  const [tab, setTab] = createSignal<"cli" | "prompt">("cli")

  const handleTabChange = (next: "cli" | "prompt") => {
    if (tab() === next) return
    setTab(next)
    track("connect_openclaw", {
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
              value={INSTALL_CLI}
              ariaLabel="Copy install command"
            />
          </Match>
          <Match when={tab() === "prompt"}>
            <CopyableCode
              value={INSTALL_PROMPT}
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
}> = (props) => (
  <a
    href={props.href}
    target="_blank"
    rel="noopener noreferrer"
    class="flex items-center justify-between gap-3 rounded-md border bg-background/60 px-3 py-2 text-sm hover:bg-muted transition-colors"
    onClick={() =>
      track("connect_openclaw", {
        action: "navigate",
        context: props.context,
      })
    }
  >
    <span>{props.label}</span>
    <ExternalLink class="h-3.5 w-3.5 text-muted-foreground" />
  </a>
)

const OpenClawConnect: Component = () => {
  const auth = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams<{ source?: string }>()
  const keysQuery = useMCPKeysList()
  const createKeyMutation = useCreateMCPKey()
  const revokeKeyMutation = useRevokeMCPKey()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [newKeyName, setNewKeyName] = createSignal("")
  const [newlyCreatedKey, setNewlyCreatedKey] = createSignal<string | null>(
    null
  )

  // Auth gate — preserve return path so users land back here after sign-in.
  // Uses `?next=` for the documented URL pattern.
  createEffect(() => {
    if (auth.isLoading()) return
    if (!canAccessAuthenticatedRoutes(auth.user())) {
      const query = searchParams.source
        ? `/connect/openclaw?source=${encodeURIComponent(searchParams.source)}`
        : "/connect/openclaw"
      navigate(`/login?next=${encodeURIComponent(query)}`, { replace: true })
    }
  })

  // Fire landing event once after auth resolves
  let hasTracked = false
  createEffect(() => {
    if (hasTracked || auth.isLoading()) return
    if (!canAccessAuthenticatedRoutes(auth.user())) return
    hasTracked = true
    track("connect_openclaw", {
      action: "view",
      source: searchParams.source ?? "direct",
    })
  })

  const activeKeys = () => {
    if (keysQuery.isLoading) return []
    return (keysQuery.data?.keys ?? []).filter((k) => !k.revokedAt)
  }

  const handleCreateKey = async (e: Event) => {
    e.preventDefault()
    const name = newKeyName().trim() || "OpenClaw"
    try {
      track("mcp_keys", { action: "create", context: "connect_openclaw" })
      const result = await createKeyMutation.mutateAsync(name)
      if (result.key) setNewlyCreatedKey(result.key)
      setNewKeyName("")
    } catch {
      // Error toast handled by the mutation hook
    }
  }

  const handleRevokeKey = (keyId: number) => {
    showConfirmationDialog({
      title: "Revoke API Key",
      content:
        "Are you sure you want to revoke this API key? OpenClaw will lose access to your Ditto memories immediately.",
      confirmLabel: "Revoke",
      cancelLabel: "Cancel",
      onConfirm: () => {
        track("mcp_keys", { action: "revoke", context: "connect_openclaw" })
        revokeKeyMutation.mutate(keyId)
      },
      variant: "destructive",
    })
  }

  // `flex-1 overflow-y-auto` because global.css locks html/body/#root with
  // overflow:hidden — the chat app relies on internal scrollers, so this
  // standalone page has to be its own scroll container.
  return (
    <main class="flex-1 overflow-y-auto flex justify-center px-4 py-8 sm:py-12 bg-background">
      <div class="w-full max-w-lg space-y-6">
        {/* Header */}
        <header class="flex flex-col items-center text-center space-y-3">
          <img src={DITTO_AVATAR} alt="Ditto" class="h-14 w-14 rounded-full" />
          <div class="space-y-1">
            <h1 class="text-2xl font-bold tracking-tight">
              Ditto for OpenClaw
            </h1>
            <p class="text-sm text-muted-foreground">
              Create an API key, paste it into OpenClaw as{" "}
              <code class="rounded bg-muted px-1 py-0.5 text-xs">
                DITTO_API_KEY
              </code>
              .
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
            {/* Newly created key */}
            <Show when={newlyCreatedKey()}>
              {(key) => (
                <NewKeyDisplay
                  apiKey={key()}
                  onDismiss={() => setNewlyCreatedKey(null)}
                />
              )}
            </Show>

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

            {/* Existing keys (if any) */}
            <Show when={activeKeys().length > 0}>
              <Card>
                <CardHeader>
                  <CardTitle class="text-base">Your Keys</CardTitle>
                </CardHeader>
                <CardContent>
                  <div class="space-y-2">
                    <For each={activeKeys()}>
                      {(keyItem) => (
                        <KeyRow keyItem={keyItem} onRevoke={handleRevokeKey} />
                      )}
                    </For>
                  </div>
                </CardContent>
              </Card>
            </Show>

            {/* Install the skill */}
            <InstallCard />

            {/* MCP endpoint */}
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

            {/* Helpful links */}
            <Card>
              <CardHeader>
                <CardTitle class="text-base">Learn more</CardTitle>
              </CardHeader>
              <CardContent class="space-y-2">
                <FooterLink
                  href={LINKS.skill}
                  label="Ditto skill on ClawHub"
                  context="skill"
                />
                <FooterLink
                  href={LINKS.openclawDocs}
                  label="OpenClaw docs"
                  context="openclaw_docs"
                />
                <FooterLink
                  href={LINKS.clawhubDocs}
                  label="ClawHub docs"
                  context="clawhub_docs"
                />
              </CardContent>
            </Card>
          </Match>
        </Switch>
      </div>
    </main>
  )
}

export default OpenClawConnect
