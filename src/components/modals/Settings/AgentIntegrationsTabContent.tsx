import { ArrowRight } from "@/components/shell/AppIcons"
import { Component, For } from "solid-js"
import hermesAgentIcon from "@/assets/integrations/hermesagent.jpg"
import openClawIcon from "@/assets/integrations/openclaw.svg"
import AgentConnectionsCard from "@/components/agents/AgentConnectionsCard"
import AgentAccountsManager from "@/components/modals/Settings/AgentAccountsManager"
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
import {
  SettingsGroup,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"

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
    settingsTab: "ditto-mcp",
    label: "MCP Server",
    description: msg(
      "Connect ChatGPT, Claude, Codex, Cursor and other MCP clients."
    ),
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
      class="settings-row group transition-colors hover:bg-muted/60"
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
  <SettingsPage>
    <AgentConnectionsCard />
    <AgentAccountsManager />
    <SettingsGroup
      title={<T>Agent integrations</T>}
      description={
        <T>
          Connect Ditto memory to agent tools. OpenClaw and Hermes use API keys
          through the Ditto CLI; MCP clients use the MCP server.
        </T>
      }
      labelledBy="agent-integrations-heading"
    >
      <For each={integrationLinks}>
        {(link) => <AgentIntegrationCard link={link} />}
      </For>
    </SettingsGroup>
  </SettingsPage>
)

export default AgentIntegrationsTabContent
