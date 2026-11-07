import { createSignal, Match, Switch } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import PaperAvatar, {
  centeredMarkSize,
  createOnScreen,
  storedPaperLook,
} from "./PaperAvatar"
import { AppMark } from "./Brand"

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
export default function AgentAvatar(props: {
  agent: ChatAgent
  size: number
  /** A reply is in flight: the face shows its working motion. */
  working?: boolean
}) {
  const logoKey = () => {
    const value = props.agent.metadata.logoKey
    return typeof value === "string" ? value : ""
  }
  const paper = () => props.agent.kind !== "main" && !logoKey()
  // A paper face pauses itself; a mark that rocks needs its own observer.
  const [root, setRoot] = createSignal<HTMLSpanElement>()
  const onScreen = createOnScreen(() =>
    props.working && !paper() ? root() : undefined
  )
  return (
    <span
      ref={setRoot}
      class="agent-avatar"
      aria-hidden="true"
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        "--agent-hue": String(agentHue(props.agent.id)),
        "font-size": `${Math.round(props.size * 0.42)}px`,
      }}
      data-kind={props.agent.kind}
      data-paper={paper() ? "" : undefined}
      data-working={props.working ? "" : undefined}
      data-motion={
        props.working && !paper()
          ? onScreen()
            ? "running"
            : "paused"
          : undefined
      }
    >
      <Switch
        fallback={
          <PaperAvatar
            id={props.agent.id}
            size={props.size}
            look={storedPaperLook(props.agent.metadata.avatar)}
            working={props.working}
          />
        }
      >
        <Match when={props.agent.kind === "main"}>
          <AppMark size={centeredMarkSize(props.size, 0.62)} />
        </Match>
        <Match when={logoKey()}>
          <ConnectorLogo
            logoKey={logoKey()}
            mcpClient
            decorative
            swayable
            size={centeredMarkSize(props.size, 0.6)}
          />
        </Match>
      </Switch>
    </span>
  )
}
