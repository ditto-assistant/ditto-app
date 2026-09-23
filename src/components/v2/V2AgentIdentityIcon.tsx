import claudeSvg from "@lobehub/icons-static-svg/icons/claude.svg?raw"
import anthropicSvg from "@lobehub/icons-static-svg/icons/anthropic.svg?raw"
import codexSvg from "@lobehub/icons-static-svg/icons/codex.svg?raw"
import cursorSvg from "@lobehub/icons-static-svg/icons/cursor.svg?raw"
import openaiSvg from "@lobehub/icons-static-svg/icons/openai.svg?raw"
import { createMemo, Match, Switch } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import hermesIcon from "@/assets/integrations/hermesagent.jpg"
import openclawSvg from "@/assets/integrations/openclaw.svg?raw"
import ConnectorLogo, {
  presentationalSvg,
} from "@/components/connectors/ConnectorLogo"
import { V2AppMark, V2Icon } from "@/components/v2/V2Brand"
import {
  type ChatAgentIcon,
  resolveChatAgentPresentation,
} from "@/lib/chatAgentPresentation"

const BRAND_SVGS: Partial<Record<ChatAgentIcon["key"], string>> = {
  anthropic: anthropicSvg,
  claude: claudeSvg,
  codex: codexSvg,
  cursor: cursorSvg,
  openai: openaiSvg,
  openclaw: openclawSvg,
}

/** Decorative identity mark; the adjacent agent name supplies the accessible label. */
export function V2AgentIdentityIcon(props: {
  agent: ChatAgent
  size?: number
}) {
  const icon = createMemo(() => resolveChatAgentPresentation(props.agent).icon)
  const symbol = createMemo(() => {
    const identity = icon()
    return identity.type === "symbol" ? identity : undefined
  })
  const size = () => props.size ?? 24
  return (
    <span
      aria-hidden="true"
      class="inline-flex shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full"
      style={{ width: `${size()}px`, height: `${size()}px` }}
    >
      <Switch>
        <Match when={icon().type === "ditto"}>
          <V2AppMark size={size()} />
        </Match>
        <Match when={icon().type === "connector"}>
          <ConnectorLogo logoKey={icon().key} size={size()} />
        </Match>
        <Match when={icon().key === "hermes"}>
          <img
            src={hermesIcon}
            alt=""
            class="h-full w-full rounded-sm object-contain"
          />
        </Match>
        <Match when={icon().type === "brand"}>
          <span
            class="inline-flex h-full w-full items-center justify-center [&>svg]:h-full [&>svg]:w-full"
            innerHTML={presentationalSvg(BRAND_SVGS[icon().key] ?? "")}
          />
        </Match>
        <Match when={symbol()}>
          {(value) => <V2Icon name={value().key} size={size()} />}
        </Match>
      </Switch>
    </span>
  )
}
