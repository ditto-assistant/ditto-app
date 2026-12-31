import type { Accessor } from "solid-js"
import { ConnectorMessagesPageSchema } from "@/api/connectors"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const awayLatestKey = (sessionID: string) => [
  "away-latest-message",
  sessionID,
]

/** The newest message, read from the conversation itself each time. */
export function useAwayLatestMessage(sessionID: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => awayLatestKey(sessionID()),
    url: (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionID())}/messages?limit=1`,
    schema: ConnectorMessagesPageSchema,
    staleTime: 15_000,
    retry: false,
  })
}
