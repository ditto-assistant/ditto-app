import { type Component, For, Match, Show, Switch } from "solid-js"
import type { MCPServer } from "@/api/mcpServers"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  SettingsAppDialog,
  SettingsAppSection,
  type SettingsAppStatus,
} from "@/components/modals/Settings/SettingsAppShell"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch as Toggle } from "@/components/ui/switch"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useMCPServerTools } from "@/hooks/useMCPServers"
import { msg, T, useT } from "@/i18n"
import { brandedConnectorLogoURL } from "@/lib/brandedConnectors"
import { queryData } from "@/lib/queryData"
import BrandedConnectorKeyForm from "./BrandedConnectorKeyForm"
import { AccountReach } from "./ConnectionReach"
import type { OfficialMcpApp } from "./officialMcpApps"
import {
  hasOfficialMcpKey,
  officialMcpAPIKey,
  officialMcpAppStatus,
  officialMcpDeclaresAPIKey,
  officialMcpKeyRejected,
} from "./officialMcpApps"

/** DOM id of one connection's section, so a reconnect link can focus it. */
export const brandedConnectionId = (serverId: string) =>
  `branded-connection-${serverId.replace(/[^A-Za-z0-9_-]/g, "_")}`

/**
 * A branded connector's manager, on the Connectors page like every other
 * app's: sign in (or paste a key, for an API-key app), turn it off, see what
 * Ditto can use, disconnect. These apps are never listed under Custom tools
 * (MCP), so everything a person can do to one is here.
 */
const BrandedConnectorDialog: Component<{
  app: OfficialMcpApp | undefined
  servers: MCPServer[]
  status: SettingsAppStatus
  /** A sign-in or a disconnect is under way: nothing else can start. */
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConnect: (server?: MCPServer) => void
  onSetEnabled: (server: MCPServer, enabled: boolean) => void
  onDisconnect: (server: MCPServer) => void
  /**
   * The manager is asking for this API-key app's key (see
   * useOfficialMcpApps' keyEntry).
   */
  keyEntry?: { replacing: boolean }
  onSubmitKey?: (key: string) => Promise<boolean>
  onCancelKey?: () => void
}> = (props) => {
  const t = useT()
  const skillCount = (app: OfficialMcpApp) => app.skills?.length ?? 0
  return (
    <Show when={props.app}>
      {(app) => (
        <SettingsAppDialog
          open
          onOpenChange={props.onOpenChange}
          icon={
            <ConnectorLogo
              avatar
              logoKey={app().id}
              logoUrl={brandedConnectorLogoURL(app())}
              size={22}
              decorative
            />
          }
          name={app().name}
          description={t(app().description)}
          status={props.status}
        >
          <AccountReach mcp class="mb-3" />
          <Show
            when={props.keyEntry && officialMcpAPIKey(app())}
            fallback={
              <Show
                when={props.servers.length > 0}
                fallback={
                  <div class="space-y-3">
                    <p class="text-sm text-muted-foreground">
                      {t(
                        msg("Connect to let Ditto use {{name}} in your chats."),
                        { name: app().name }
                      )}
                    </p>
                    <Show when={skillCount(app()) > 0}>
                      <p class="text-sm text-muted-foreground">
                        {skillCount(app()) === 1
                          ? t(msg("Includes 1 skill for agents."))
                          : t(msg("Includes {{count}} skills for agents."), {
                              count: skillCount(app()),
                            })}
                      </p>
                    </Show>
                    <Show
                      when={
                        officialMcpDeclaresAPIKey(app()) &&
                        !officialMcpAPIKey(app())
                      }
                      fallback={
                        <Button
                          class="min-h-11 w-full"
                          onClick={() => props.onConnect()}
                          disabled={props.busy}
                        >
                          {t(msg("Connect {{name}}"), { name: app().name })}
                        </Button>
                      }
                    >
                      {/* Declares an API key but its setup details did not
                          load: a Connect button here could do nothing. */}
                      <p class="text-sm text-destructive">
                        {t(
                          msg(
                            "{{name}} needs an API key, but its setup details aren't available right now. Try again later."
                          ),
                          { name: app().name }
                        )}
                      </p>
                    </Show>
                  </div>
                }
              >
                <div class="divide-y divide-border">
                  <For each={props.servers}>
                    {(server) => (
                      <BrandedConnection
                        app={app()}
                        server={server}
                        labelled={props.servers.length > 1}
                        busy={props.busy}
                        onConnect={() => props.onConnect(server)}
                        onSetEnabled={(enabled) =>
                          props.onSetEnabled(server, enabled)
                        }
                        onDisconnect={() => props.onDisconnect(server)}
                      />
                    )}
                  </For>
                </div>
              </Show>
            }
          >
            {(spec) => (
              <BrandedConnectorKeyForm
                app={app()}
                spec={spec()}
                replacing={props.keyEntry?.replacing ?? false}
                busy={props.busy}
                onSubmit={(key) =>
                  props.onSubmitKey?.(key) ?? Promise.resolve(false)
                }
                onCancel={() => props.onCancelKey?.()}
              />
            )}
          </Show>
        </SettingsAppDialog>
      )}
    </Show>
  )
}

const BrandedConnection: Component<{
  app: OfficialMcpApp
  server: MCPServer
  /** More than one connection: name each by what the person called it. */
  labelled: boolean
  busy: boolean
  onConnect: () => void
  onSetEnabled: (enabled: boolean) => void
  onDisconnect: () => void
}> = (props) => {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const name = () => props.app.name
  const isOAuth = () => props.server.config.auth_type === "oauth"
  const signedIn = () => props.server.oauth_status === "connected"
  // An API-key app: connected by the key its server sends, never a sign-in.
  const spec = () => officialMcpAPIKey(props.app)
  const hasKey = () => {
    const keySpec = spec()
    return !!keySpec && !isOAuth() && hasOfficialMcpKey(props.server, keySpec)
  }
  const usable = () =>
    officialMcpAppStatus(props.server, props.app) === "connected" &&
    props.server.enabled
  const tools = useMCPServerTools(props.server.id, usable)

  const keySummary = () => {
    if (!props.server.enabled)
      return t(msg("Off. Ditto won't use {{name}} until you turn it on."), {
        name: name(),
      })
    if (!hasKey())
      return t(
        msg("No API key saved yet. Add your {{name}} key to use {{name}}."),
        { name: name() }
      )
    if (officialMcpKeyRejected(props.server))
      return t(
        msg(
          "{{name}} didn't accept this key. Replace it to keep using {{name}}."
        ),
        { name: name() }
      )
    return t(
      msg("Connected with your API key. Ditto can use {{name}} in your chats."),
      { name: name() }
    )
  }

  const summary = () => {
    if (spec()) return keySummary()
    if (!isOAuth())
      return t(
        msg(
          "This connection was added without signing in to {{name}}, which {{name}} needs. Disconnect it, then connect again."
        ),
        { name: name() }
      )
    if (!props.server.enabled)
      return t(msg("Off. Ditto won't use {{name}} until you turn it on."), {
        name: name(),
      })
    switch (props.server.oauth_status) {
      case "connected":
        return t(msg("Signed in. Ditto can use {{name}} in your chats."), {
          name: name(),
        })
      case "expired":
        return t(
          msg("Sign-in expired. Sign in again to keep using {{name}}."),
          {
            name: name(),
          }
        )
      default:
        return t(msg("Not signed in yet."))
    }
  }

  const confirmDisconnect = () =>
    showConfirmationDialog({
      title: t(msg("Disconnect {{name}}?"), { name: name() }),
      content: spec()
        ? t(
            msg(
              "Ditto stops using {{name}} and forgets your API key. You can connect it again anytime."
            ),
            { name: name() }
          )
        : t(
            msg(
              "Ditto stops using {{name}} and forgets its sign-in. You can connect it again anytime."
            ),
            { name: name() }
          ),
      confirmLabel: t(msg("Disconnect")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: props.onDisconnect,
    })

  return (
    <section
      id={brandedConnectionId(props.server.id)}
      class="space-y-4 py-4 first:pt-0 last:pb-0"
      aria-label={props.labelled ? props.server.name : name()}
    >
      <div class="space-y-1">
        <Show when={props.labelled}>
          <p class="break-words text-sm font-semibold">{props.server.name}</p>
        </Show>
        <p class="text-sm text-muted-foreground" role="status">
          {summary()}
        </p>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <Show when={isOAuth() || spec()}>
          <label class="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
            <Toggle
              checked={props.server.enabled}
              onChange={props.onSetEnabled}
              disabled={props.busy}
              aria-label={t(msg("Let Ditto use {{name}}"), { name: name() })}
            />
            <span>
              <Show when={props.server.enabled} fallback={<T>Off</T>}>
                <T>On</T>
              </Show>
            </span>
          </label>
        </Show>
        <div class="ml-auto flex flex-wrap justify-end gap-2">
          <Show when={spec() && props.server.enabled}>
            <Button
              variant={hasKey() ? "outline" : "default"}
              class="min-h-11"
              onClick={props.onConnect}
              disabled={props.busy}
              data-branded-sign-in=""
            >
              <Show when={hasKey()} fallback={<T>Add key</T>}>
                <T>Replace key</T>
              </Show>
            </Button>
          </Show>
          <Show when={!spec() && isOAuth() && props.server.enabled}>
            <Button
              variant={signedIn() ? "outline" : "default"}
              class="min-h-11"
              onClick={props.onConnect}
              disabled={props.busy}
              data-branded-sign-in=""
            >
              <Show
                when={signedIn() || props.server.oauth_status === "expired"}
                fallback={<T>Sign in</T>}
              >
                <T>Sign in again</T>
              </Show>
            </Button>
          </Show>
          <Button
            variant="ghost"
            class="min-h-11 text-destructive"
            onClick={confirmDisconnect}
            disabled={props.busy}
            aria-label={t(msg("Disconnect {{name}}"), { name: name() })}
          >
            <T>Disconnect</T>
          </Button>
        </div>
      </div>

      <Show when={usable()}>
        <SettingsAppSection
          title={<T>What Ditto can use</T>}
          description={
            <Show when={props.app.tools.holds_undeclared_writes}>
              {t(
                msg(
                  "Ditto asks before anything that sends, spends or changes records in {{name}}."
                ),
                { name: name() }
              )}
            </Show>
          }
        >
          <Switch>
            <Match when={tools.isPending}>
              <Skeleton class="h-8 w-full" />
            </Match>
            <Match when={tools.isError}>
              <p class="text-sm text-muted-foreground">
                {t(msg("Couldn't load {{name}}'s tools."), { name: name() })}
              </p>
            </Match>
            <Match when={(queryData(tools)?.tools.length ?? 0) === 0}>
              <p class="text-sm text-muted-foreground">
                {t(msg("{{name}} isn't offering any tools right now."), {
                  name: name(),
                })}
              </p>
            </Match>
            <Match when={true}>
              <ul class="max-h-64 space-y-1 overflow-y-auto">
                <For each={queryData(tools)?.tools ?? []}>
                  {(tool) => (
                    <li class="rounded bg-muted/40 px-2 py-1 text-xs">
                      <div class="font-mono">{tool.name}</div>
                      <Show when={tool.description}>
                        <div class="mt-0.5 line-clamp-2 text-muted-foreground">
                          {tool.description}
                        </div>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </Match>
          </Switch>
        </SettingsAppSection>
      </Show>
    </section>
  )
}

export default BrandedConnectorDialog
