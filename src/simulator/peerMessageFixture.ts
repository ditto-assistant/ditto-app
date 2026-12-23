import type { MessageContext } from "@/types/messageContext"

export const peerMessageFixture: MessageContext = {
  peerMessage: {
    messageID: "sim-peer-message",
    threadID: "sim-peer-thread",
    sender: {
      kind: "agent",
      address: "agent_main",
      name: "Research Agent",
      username: "teammate",
    },
    recipient: { kind: "agent", address: "agent_main", name: "Main Agent" },
    subject: "Project handoff",
    crossAccount: true,
    relayAnswer: true,
  },
}
