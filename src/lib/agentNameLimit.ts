import { shortenText } from "./shortenText"

/** Longest agent name the backend accepts (MaxChatAgentNameRunes), in characters. */
export const MAX_AGENT_NAME_LENGTH = 100

/** Longest name shown inside a sentence, such as a notice or a dialog title. */
const MAX_NAME_IN_SENTENCE = 60

// Spread counts code points, as the backend does, so an emoji is not cut in half.
export const agentNameTooLong = (name: string): boolean =>
  [...name.trim()].length > MAX_AGENT_NAME_LENGTH

/**
 * An agent's name for use inside a sentence. Names saved before the limit can
 * be hundreds of characters long and would fill the notice or dialog.
 */
export const agentNameInSentence = (name: string, suffix = ""): string => {
  // Preserve the entire distinguishing suffix, even for long namesakes.
  const room = Math.max(1, MAX_NAME_IN_SENTENCE - [...suffix].length)
  return shortenText(name, room) + suffix
}
