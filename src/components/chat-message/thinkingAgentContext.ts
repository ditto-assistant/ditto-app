import { type Accessor, createContext, useContext } from "solid-js"
import { DEFAULT_THINKING_AGENT_NAME } from "@/components/shell/thinkingAgentName"

/**
 * The agent a chat's in-progress text names ("Ditto is thinking…"). The chat
 * feed provides it; rows rendered elsewhere (artifact panels, traces) fall
 * back to Ditto.
 */
export const ThinkingAgentNameContext = createContext<Accessor<string>>(
  () => DEFAULT_THINKING_AGENT_NAME
)

export function useThinkingAgentName(): Accessor<string> {
  return useContext(ThinkingAgentNameContext)
}
