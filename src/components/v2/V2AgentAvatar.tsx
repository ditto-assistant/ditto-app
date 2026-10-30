import { Match, Switch } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import V2PaperAvatar, { storedPaperLook } from "./V2PaperAvatar"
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
 * is a Paper family character that stays the same everywhere it appears.
 */
export default function V2AgentAvatar(props: {
  agent: ChatAgent
  size: number
}) {
  const logoKey = () => {
    const value = props.agent.metadata.logoKey
    return typeof value === "string" ? value : ""
  }
  const paper = () => props.agent.kind !== "main" && !logoKey()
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
      data-paper={paper() ? "" : undefined}
    >
      <Switch
        fallback={
          <V2PaperAvatar
            id={props.agent.id}
            size={props.size}
            look={storedPaperLook(props.agent.metadata.avatar)}
          />
        }
      >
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
