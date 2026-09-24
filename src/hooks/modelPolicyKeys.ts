import { MAIN_AGENT_ID } from "@/api/modelPolicy"

export const MODEL_POLICY_QUERY_KEY = "model-policy"
export const modelPolicyQueryKey = (uid: string | undefined, agentId: string) =>
  [MODEL_POLICY_QUERY_KEY, uid ?? "", agentId || MAIN_AGENT_ID] as const
