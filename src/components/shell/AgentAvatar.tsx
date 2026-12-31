import { createSignal, Show } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import type { ChatEmoteMood } from "@/lib/chatEmote"
import type { PixelWish } from "@/components/pixel3d/studio"
import { centeredMarkSize, createOnScreen } from "./avatarMark"
import PixelAvatar, {
  PIXEL_PALETTES,
  pixelLookFor,
  restingPixel,
  storedPixelLook,
} from "./PixelAvatar"
import { storedPaperLook } from "./storedPaperLook"

/** A stable 0–359 hue per agent id, so a bot keeps its colour everywhere. */
export function agentHue(id: string): number {
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0
  return Math.abs(hash) % 360
}

function agentPixelLook(agent: ChatAgent) {
  const description = agent.metadata.description
  return pixelLookFor({
    id: agent.id,
    kind: agent.kind,
    name: agent.name,
    description: typeof description === "string" ? description : "",
    paperLook: storedPaperLook(agent.metadata.avatar),
    pixelLook: storedPixelLook(agent.metadata.avatar),
  })
}

/** The colour an agent's Pixel wears, for surfaces about that agent. */
export function agentAccent(agent: ChatAgent): string {
  return PIXEL_PALETTES[agentPixelLook(agent).color].accent
}

/** An agent's small Pixel at rest, to draw outside the app (the launcher). */
export function agentPixelWish(agent: ChatAgent, size: number): PixelWish {
  return restingPixel(agentPixelLook(agent), agent.id, size)
}

/**
 * One bot's face, used wherever a bot is listed or addressed. External MCP /
 * connector clients keep their brand logo, while Main Ditto and every Ditto
 * agent render as a matte Pixel variant (colour, head shape, and prop)
 * with live working & emotive animations.
 */
export default function AgentAvatar(props: {
  agent: ChatAgent
  size: number
  /** A reply is in flight: the face shows its working motion. */
  working?: boolean
  /** Currently open agent. */
  active?: boolean
  /** Optional live emotive mood (e.g. from the active Jev emote stream). */
  mood?: ChatEmoteMood
  /** On the home screen or in the left pane, among other agents. */
  listed?: boolean
}) {
  const logoKey = () => {
    const value = props.agent.metadata.logoKey
    return typeof value === "string" ? value : ""
  }
  const isPixel = () => !logoKey()
  const pixelLook = () => agentPixelLook(props.agent)
  const description = () => {
    const value = props.agent.metadata.description
    return typeof value === "string" ? value : ""
  }
  const accentColor = () => PIXEL_PALETTES[pixelLook().color].accent

  // PixelAvatar pauses itself; an external connector mark that rocks needs its
  // own observer.
  const [root, setRoot] = createSignal<HTMLSpanElement>()
  const onScreen = createOnScreen(() =>
    props.working && !isPixel() ? root() : undefined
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
        "--agent-pixel-accent": accentColor(),
        "font-size": `${Math.round(props.size * 0.42)}px`,
      }}
      data-kind={props.agent.kind}
      data-pixel={isPixel() ? "" : undefined}
      data-working={props.working ? "" : undefined}
      data-motion={
        props.working && !isPixel()
          ? onScreen()
            ? "running"
            : "paused"
          : undefined
      }
    >
      <Show
        when={logoKey()}
        fallback={
          <PixelAvatar
            id={props.agent.id}
            kind={props.agent.kind}
            name={props.agent.name}
            description={description()}
            size={props.size}
            paperLook={storedPaperLook(props.agent.metadata.avatar)}
            pixelLook={storedPixelLook(props.agent.metadata.avatar)}
            working={props.working}
            active={props.active}
            mood={props.mood}
            listed={props.listed}
          />
        }
      >
        <ConnectorLogo
          logoKey={logoKey()}
          mcpClient
          decorative
          swayable
          size={centeredMarkSize(props.size, 0.6)}
        />
      </Show>
    </span>
  )
}
