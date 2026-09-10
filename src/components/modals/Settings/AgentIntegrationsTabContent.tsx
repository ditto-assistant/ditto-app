import { ArrowRight } from "lucide-solid"
import { Component, For } from "solid-js"
import hermesAgentIcon from "@/assets/integrations/hermesagent.jpg"
import openClawIcon from "@/assets/integrations/openclaw.svg"
import AgentConnectionsCard from "@/components/agents/AgentConnectionsCard"
import AgentAccountsManager from "@/components/modals/Settings/AgentAccountsManager"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  mainSurface,
  returnFromSettings,
  setSettingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

type AgentIntegrationLink = {
  href?: string
  settingsTab?: SettingsSurfaceTab
  label: string
  description: string
  icon?: string
  iconClass?: string
  mark?: string
  context: string
}

const integrationLinks: AgentIntegrationLink[] = [
  {
    href: "/connect/claude",
    label: "Claude Code",
    description: msg("Install the Ditto plugin and create an API key."),
    mark: "CC",
    context: "connect_claude",
  },
  {
    href: "/connect/openclaw",
    label: "OpenClaw",
    description: msg("Install the ClawHub skill and create an API key."),
    icon: openClawIcon,
    iconClass: "bg-background",
    context: "connect_openclaw",
  },
  {
    href: "/connect/hermes",
    label: "Hermes Agent",
    description: msg("Add the Hermes skill tap and create an API key."),
    icon: hermesAgentIcon,
    iconClass: "bg-white",
    context: "connect_hermes",
  },
  {
    settingsTab: "mcp",
    label: "MCP Server",
    description: msg("Connect Codex, Claude, Cursor, and other MCP clients."),
    mark: "MCP",
    context: "connect_mcp",
  },
]

const IntegrationIcon: Component<{ link: AgentIntegrationLink }> = (props) => (
  <span
    class={cn(
      "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-background",
      props.link.iconClass
    )}
  >
    {props.link.icon ? (
      <img src={props.link.icon} alt="" class="h-7 w-7 object-cover" />
    ) : (
      <span class="text-[11px] font-semibold tracking-wide text-primary">
        {props.link.mark}
      </span>
    )}
  </span>
)

const AgentIntegrationCard: Component<{ link: AgentIntegrationLink }> = (
  props
) => {
  const t = useT()
  const modal = useModal()
  const closeSettingsModal = modal.createCloseHandler(ModalId.settings)

  const handleClick = (event: MouseEvent) => {
    track("agent_integrations", {
      action: "navigate",
      context: props.link.context,
    })
    if (props.link.settingsTab) {
      event.preventDefault()
      setSettingsSurfaceTab(props.link.settingsTab)
      return
    }
    if (modal.getModalState(ModalId.settings)) {
      closeSettingsModal()
    }
    if (mainSurface() === "settings") {
      returnFromSettings()
    }
  }

  return (
    <a
      href={props.link.href ?? "#"}
      class="group flex items-center gap-3 rounded-lg border bg-background/70 p-4 transition-colors hover:bg-muted"
      onClick={handleClick}
    >
      <IntegrationIcon link={props.link} />
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-semibold text-foreground">
          {props.link.label}
        </span>
        <span class="mt-1 block text-xs leading-5 text-muted-foreground">
          {t(props.link.description)}
        </span>
      </span>
      <ArrowRight class="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
    </a>
  )
}

const AgentIntegrationsTabContent: Component = () => (
  <div class="space-y-4 p-4">
    <AgentConnectionsCard />
    <AgentAccountsManager />
    <Card>
      <CardHeader>
        <CardTitle>
          <T>Agent integrations</T>
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          <T>
            Connect Ditto memory to agent tools. OpenClaw and Hermes use API
            keys through the Ditto CLI; MCP clients use the MCP server.
          </T>
        </p>
        <div class="grid gap-3 lg:grid-cols-3">
          <For each={integrationLinks}>
            {(link) => <AgentIntegrationCard link={link} />}
          </For>
        </div>
      </CardContent>
    </Card>
  </div>
)

export default AgentIntegrationsTabContent
