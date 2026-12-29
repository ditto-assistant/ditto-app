/**
 * `localStorage["ditto:sim:shared-agent"]` adds an agent another person shares
 * with this account, and answers its talk page: "owner" when the owner's AI
 * account answers, "ditto" when Ditto's does.
 */
export const sharedAgentScenario = () =>
  globalThis.localStorage?.getItem("ditto:sim:shared-agent") ?? ""

export const simulatorSharedAgents = () =>
  sharedAgentScenario()
    ? [
        {
          id: "sim-shared-agent",
          ownerUid: "sim-shared-agent-owner",
          ownerHandle: "avery",
          ownerName: "Avery Stone",
          name: "Trip planner",
          mainThreadId: "sim-shared-agent",
          shareId: "sim-shared-agent-share",
          ownerAccountAnswers: sharedAgentScenario() === "owner",
        },
      ]
    : []

/** The talk page of the shared agent. Its messages come from the usual mock. */
export const SHARED_AGENT_PEER_PATH = "/api/v5/peer/agents/avery/agent_main"

export const simulatorPeerAgent = () => ({
  handle: "@avery",
  username: "avery",
  address: "agent_main",
  name: "Trip planner",
  description: "Plans weekend trips and keeps the packing list.",
  own: false,
  price: { fee_credits: 0, fee_usd: "0", fee_label: "Free", via: "friend" },
  turn_deposit: { fee_credits: 0, fee_usd: "0", fee_label: "Free" },
  owner_account_answers: sharedAgentScenario() === "owner",
})
