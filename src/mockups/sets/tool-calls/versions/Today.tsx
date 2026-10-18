import MessagePartsRenderer from "@/components/chat-message/MessagePartsRenderer"
import { usePlayback } from "../../../define"
import { TurnFrame } from "../components/shared"
import { createTurn } from "../scenario"

/** The shipped renderer, fed the scripted stream. */
export default function Today() {
  const { turn, streamingArgs, timeline } = createTurn()
  usePlayback(timeline)
  return (
    <TurnFrame>
      <MessagePartsRenderer
        parts={turn.parts}
        keyPrefix="out"
        streamingArgs={streamingArgs}
        isMessageStreaming={turn.streaming}
        compactAssistant
        genUIEnabled
      />
    </TurnFrame>
  )
}
