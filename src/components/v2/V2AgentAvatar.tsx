import { Match, Switch } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2AppMark } from "./V2Brand"

/** A stable 0–359 hue per agent id, so a bot keeps its colour everywhere. */
export function agentHue(id: string): number {
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0
  return Math.abs(hash) % 360
}

/**
 * One bot's face, used wherever a bot is listed or addressed. Main Ditto is
 * the Ditto mark, an external client keeps its brand logo, and every other bot
 * gets a soft tile with its initial in its own stable colour.
 */
export default function V2AgentAvatar(props: {
  agent: ChatAgent
  size: number
}) {
  const logoKey = () => {
    const value = props.agent.metadata.logoKey
    return typeof value === "string" ? value : ""
  }
  const initial = () => (props.agent.name.trim()[0] ?? "?").toUpperCase()
  return (
    <span
      class="v2-agent-avatar"
      aria-hidden="true"
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        "--agent-hue": String(agentHue(props.agent.id)),
        "font-size": `${Math.round(props.size * 0.42)}px`,
      }}
      data-kind={props.agent.kind}
    >
      <Switch fallback={initial()}>
        <Match when={props.agent.kind === "main"}>
          <V2AppMark size={Math.round(props.size * 0.62)} />
        </Match>
        <Match when={logoKey()}>
          <ConnectorLogo
            logoKey={logoKey()}
            mcpClient
            decorative
            size={Math.round(props.size * 0.6)}
          />
        </Match>
      </Switch>
    </span>
  )
}
