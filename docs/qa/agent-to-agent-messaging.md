# Agent-to-agent messaging preview

This preview pairs the first-party chat bridge in `codex/agent-to-agent-messaging` with the agent-message provenance UI from ditto-app#3549 (adapted to the current Solid 2 shell). It is an integration preview, not a replacement for that original PR.

## Primary acceptance test

Use the `encrypted` persona from the PR's sticky test-account comment. The preview login screen can fill its email; the password stays in the access-controlled PR comment, never in the app bundle or URL. Production-encrypted memories intentionally cannot open in staging.

The encrypted persona uses a fresh staging vault and the normal graph `/encryption/enable` API. Content, subject text and embeddings must read back as encrypted, unattended access must work, and all six seeded memories must report encrypted before provisioning advertises readiness. There are no copied production keys or provider credentials. Finance, Life Coach, and Omniaura and HeyDitto have distinct synthetic context; the company agent's connected-app snapshot is explicitly fake. Main is the fourth agent. Existing unencrypted personas remain controls.

The reusable scenario is `encrypted-agents-v1` in `scripts/preview-encrypted-scenario.ts`. It refuses production, shared QA lanes, other PR lanes, non-reserved identities and foreign-environment vaults. Existing specialists are reused only after their context reads back. Isolated app previews gain this persona by default when there is capacity; explicit PR roster overrides remain authoritative and must request `{ "handle": "encrypted", "planTier": "hero", "balanceTokens": 50000000000, "memories": { "seed": 404, "count": 6 }, "scenario": "encrypted-agents-v1" }`. Required encryption and messaging flags are added to that persona automatically. Every run revalidates the scenario instead of trusting an old ready comment.

Test prompt: “Ask my Omniaura and HeyDitto agent for its synthetic company briefing. Send it a direct agent message and wait for the actual reply. Do not search your own memories or invent live company information. Attribute the reply and include its thread link.” Expected marker: COMPANY_ORCHID_91. Similarly consult Finance (FINANCE_CEDAR_42) and Life Coach (COACH_WILLOW_73).

Send Main Agent:

> Ask my “Omniaura and HeyDitto” agent directly for the current lay of the land at Omniaura and HeyDitto. Use list_agents to find it, then send_message_to_agent. Ask it to use its own context and connected apps to explain current priorities, recent changes, blockers, upcoming decisions, and what needs my attention. Wait for its actual response; if pending or running, keep collecting it with get_agent_message using the same message_id. Do not answer this from your own memory searches, and do not send the request again. Once it replies, give me a concise briefing that clearly attributes its findings and links its conversation. If the handoff fails, tell me its actual status instead of filling in an answer yourself.

Expected evidence: Main calls the recipient rather than search_memories; the recipient's thread shows the incoming agent message and reply; Main receives that same answer as a tool result before summarizing. A pending result is not a completed answer.

## Work in progress

1. Start a multi-tool task in a specialist agent.
2. While it is running, ask Main to send that specialist an update, explicitly requesting `delivery: "steer"`.
3. The specialist finishes its next tool-result round and saves that turn, then the steered message runs next. Existing output is preserved. This is a durable boundary handoff, not token-by-token injection into a model stream.
4. Try the reverse direction (specialist to Main) and a second pair such as finance to life coach. Every agent must have the messaging tools enabled by its existing tool policy.
5. A recipient answers its incoming request directly; it does not send a new synchronous request back to its waiting caller. Circular delegation is refused.

## Jira and PR triage, October 30, 2026

- DITTO-1027, Verify: shared agent-chat tools. Backend#3592 merged October 19. First-party chat wiring is the gap addressed by this preview.
- DITTO-1714, Done: generative UI answer content. Backend#4038 merged October 29 and is included in the backend base.
- DITTO-1759, Verify: real queued-turn aborts and memory recall degradation. Backend#4057 merged October 30 and is included in the backend base.
- DITTO-1610, Verify: agent-message attribution. Backend#3986 and #3991 merged; ditto-app#3549 remains open. Its UI is included here for integration testing.
- DITTO-1063, Triage: a broader scoped inbox/outbox for separately connected clients and agents. No matching implementation PR found. This preview provides direct Ditto-agent requests and replies, not peer registration or a general mailbox.
- DITTO-1626, Triage: multiple agents participating in a private Ask thread. No matching implementation PR found. Shared-thread participation and invitations are separate from this direct messaging path.
- DITTO-1028, Triage: durable MCP Tasks across restarts. Bounded waiting and message polling already work; the broader Tasks acceptance criteria remain separate.
- DITTO-1124, Triage: queue policy and lease ownership. Backend#3627 shipped queue-wide permission checks; remaining lease and legacy WebSocket concerns are not solved here.
- Backend#3725 remains open: named company-space agent routing through MCP. Not included; internal source chats in this preview are personal account chats.
- DITTO-1811, In Review: directory unread/latest-message data and paging, backend#4077 and ditto-app#3608. Not required for this bridge; this backend raises the bounded agent directory cap to 500.

No Jira status was changed by this investigation. “Verify” is not proof that the production user flow has passed.
