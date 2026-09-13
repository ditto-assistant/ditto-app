import { MAIN_AGENT_ID } from "@/api/modelPolicy"

export const MODEL_POLICY_QUERY_KEY = "model-policy"

/** `["model-policy", uid, agentId]` — CONTRACT §5. */
export function modelPolicyQueryKey(
  uid: string | undefined,
  agentId: string
): readonly [string, string, string] {
  return [MODEL_POLICY_QUERY_KEY, uid ?? "", agentId || MAIN_AGENT_ID] as const
}
