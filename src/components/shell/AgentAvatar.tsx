import { createSignal, Show } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import type { ChatEmoteMood } from "@/lib/chatEmote"
import {
  centeredMarkSize,
  createOnScreen,
  storedPaperLook,
} from "./PaperAvatar"
import PixelAvatar, {
  PIXEL_PALETTES,
  pixelLookFor,
  storedPixelLook,
} from "./PixelAvatar"

/** A stable 0–359 hue per agent id, so a bot keeps its colour everywhere. */
export function agentHue(id: string): number {
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0
  return Math.abs(hash) % 360
}

/**
 * One bot's face, used wherever a bot is listed or addressed. External MCP /
 * connector clients keep their brand logo, while Main Ditto and every Ditto
 * agent render as a holographic Pixel variant (colour, head shape, and prop)
 * with live working & emotive animations.
 */
export default function AgentAvatar(props: {
  agent: ChatAgent
  size: number
  /** A reply is in flight: the face shows its working motion. */
  working?: boolean
  /** Currently open agent. */
  active?: boolean
  /**
   * Sidebar/rail slot only: this agent has burrowed down out of its slot
   * because its live Pixel companion is currently on stage in the chat.
   */
  departed?: boolean
  /** Incrementing pulse counter for memory recall highlights on the sidebar orb. */
  memoryPulse?: number
  /** Optional live emotive mood (e.g. from the active Jev emote stream). */
  mood?: ChatEmoteMood
}) {
  const logoKey = () => {
    const value = props.agent.metadata.logoKey
    return typeof value === "string" ? value : ""
  }
  const description = () => {
    const value = props.agent.metadata.description
    return typeof value === "string" ? value : ""
  }
  const isPixel = () => !logoKey()
  const pixelLook = () =>
    pixelLookFor({
      id: props.agent.id,
      kind: props.agent.kind,
      name: props.agent.name,
      description: description(),
      paperLook: storedPaperLook(props.agent.metadata.avatar),
      pixelLook: storedPixelLook(props.agent.metadata.avatar),
    })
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
            departed={props.departed}
            memoryPulse={props.memoryPulse}
            mood={props.mood}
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
