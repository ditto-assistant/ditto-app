import { ChevronDown, ChevronRight, MessageCircle } from "lucide-solid"
import { type Component, createSignal, Show } from "solid-js"
import ConnectorTranscript from "@/components/chat-message/ConnectorTranscript"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { msg, useT } from "@/i18n"
import {
  CHAT_PLATFORM_AGENT_SPEAKER,
  type ChatPlatformActivity,
} from "@/lib/chatPlatformActivity"

const FOLDED_ACTIVITY_TRIGGER_CLASS =
  "flex min-h-11 w-full items-center gap-2 rounded-md border border-dashed border-border px-3 py-2 text-left text-xs text-muted-foreground hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * One collapsed row for an exchange the agent's bot already handled in a chat
 * platform (DITTO-2216). The exchange stays hidden until the row is opened,
 * and then reads as the source platform showed it.
 */
export const ChatPlatformActivityRow: Component<{
  activity: ChatPlatformActivity
  pairId: string
}> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const platformName = () =>
    props.activity.platform === "discord" ? "Discord" : t(msg("a chat app"))
  const label = () =>
    props.activity.direct
      ? t(msg("Messaged in {{platform}}, agent replied"), {
          platform: platformName(),
        })
      : t(msg("Mentioned in {{platform}}, agent replied"), {
          platform: platformName(),
        })
  return (
    <Collapsible open={open()} onOpenChange={setOpen}>
      <div
        data-testid="chat-platform-activity"
        data-pair-id={props.pairId}
        data-platform={props.activity.platform}
        class="py-1"
      >
        <CollapsibleTrigger class={FOLDED_ACTIVITY_TRIGGER_CLASS}>
          <MessageCircle size={14} class="shrink-0" aria-hidden="true" />
          <span class="min-w-0 flex-1 break-words">{label()}</span>
          <Show when={open()} fallback={<ChevronRight size={14} />}>
            <ChevronDown size={14} />
          </Show>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div class="px-1 py-2" data-testid="chat-platform-activity-detail">
            <ConnectorTranscript
              messages={props.activity.messages}
              platform={props.activity.platform}
              ownerName={CHAT_PLATFORM_AGENT_SPEAKER}
            />
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  )
}
