/**
 * A message Live Mode's Voice Agent sent into a chat on the user's behalf
 * (`prompt_agent`, ditto-app#3910). It is submitted through the user's own
 * composer, so it is the user's message, but it was not typed: the feed labels
 * it "Voice Agent message". The send carries this mark to the backend, which
 * records it on the saved pair's `metadata` (`chatv2_conversation_start.go`);
 * the key must match there. Display only.
 */
export const VOICE_AGENT_METADATA_KEY = "voiceAgent"

export const voiceAgentMetadata = (): Record<string, unknown> => ({
  [VOICE_AGENT_METADATA_KEY]: true,
})

/** Whether a pair was sent by the Voice Agent. */
export function isVoiceAgentMessage(pair: {
  metadata?: Record<string, unknown>
}): boolean {
  return pair.metadata?.[VOICE_AGENT_METADATA_KEY] === true
}
