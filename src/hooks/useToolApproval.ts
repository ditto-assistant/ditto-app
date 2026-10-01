import type { Accessor } from "solid-js"
import { toolApprovalPath, ToolApprovalSchema } from "@/api/chatToolApprovals"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { hasErrorStatus } from "@/types/errors"

export const toolApprovalQueryKey = (approvalId: string) =>
  ["tool-approval", approvalId] as const

// While the server is running an approved call the row reads "applying". The
// approve request can outlive a proxy timeout, so keep re-reading until the
// row settles instead of leaving the card on "Running…".
const APPLYING_POLL_MS = 2000

/**
 * The live queue row for one held tool call. Every card showing the same id
 * shares this cache entry, so a decision made on one card, another device or
 * the console reaches all of them.
 */
export function useToolApproval(approvalId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => toolApprovalQueryKey(approvalId()),
    url: () => toolApprovalPath(approvalId()),
    schema: ToolApprovalSchema,
    staleTime: 0,
    refetchOnWindowFocus: true,
    // 404 means this viewer cannot decide the row (or it does not exist), and
    // any other failure gets a "Try again" button on the card.
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === "applying" ? APPLYING_POLL_MS : false,
  })
}

export const isToolApprovalUnavailable = (error: unknown) =>
  hasErrorStatus(error, 404)
