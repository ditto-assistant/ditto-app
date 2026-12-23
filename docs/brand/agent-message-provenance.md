# Agent messages in a conversation

DITTO-1610 distinguishes messages delivered through `send_message_to_agent`
from messages typed in the app. They stay in the same conversation and use
the same ordering, replies and message controls.

The server stores `message_origin = 'mcp'` separately from caller-owned metadata
on the queue row and persisted memory pair. HTTP/WS request bodies cannot set
this field. Queue retries and edits preserve the original column. The live
stream and history response carry `messageOrigin`; source strings, `sentFrom`,
message prefixes and MCP initialize `clientInfo` never establish origin.

Ordinary MCP messages use **Agent message · via MCP**, before the message text and
outside hover-only controls. Failed turns retain the same label on their
recovery card alongside Retry and Dismiss. Queued turns, including the queue
edit form, retain the same label in the composer queue list. No client name is shown: the current eligible MCP
path has no authenticated display name, and handshake names are self-reported.
Older messages without recorded origin are left unclassified rather than
backfilled from unreliable hints.

Peer-inbox deliveries instead carry server-owned `messageContext.peerMessage`.
Show its sender name (falling back to the address), account username and subject;
keep only the peer's body in input. The same context travels through queue,
failure, stream and history projections. Never infer peer identity from a text
prefix, input part or caller metadata. Backend handling instructions are system
messages and are not part of this public field. Existing legacy peer wrappers
are not rewritten by this change.

The treatment uses the existing canonical kit roles: a 94% surface / 6% action
mix with ink, a hairline mixed from action and rule, and sentence-case text.
Human-message styles, composer state and scroll machinery remain unchanged.
Roles were checked against brand-kit commit `26a718d67306` (the app's existing
integration is documented in `brand-kit-integration-2026-09-14.md`). No new
font, palette literal or mark is introduced.

Validation and paired preview receipts belong in the implementation PRs.
The simulator's Agent Message QA conversation covers short/multiline agent
turns, adjacent human turns, and forged metadata/text on an ordinary turn.

## Cross-agent replies inside another agent's chat

When another Ditto agent steps into the active conversation via an
agent-to-agent mention handoff (for example, Travel bringing Main Agent into
the Travel chat), the server projects top-level `respondingAgent` and
`mentionChain` fields on both the v5 conversation feed and live WebSocket
stream frames.

Behind the `collapse_cross_agent_messages` feature flag (off by default, fails
closed), agent-to-agent mention handoff replies whose server-owned
`respondingAgent.id` differs from the resolved host chat agent collapse by
default into an inline preview row showing the responding agent's name,
`mentioned by <agent>` provenance, a clipped text preview, any hop-cap notice,
and an explicit Expand/Collapse control. Expanding reveals the full assistant
message inline with all markdown, cards, attachments, and message actions
intact; collapsing hides it again.

Only top-level server-owned `respondingAgent` and `mentionChain` establish
cross-agent handoff identity (never caller `metadata.respondingAgent`, text
prefixes, or `source`). Replies from the host agent itself, turns with an
unresolved host agent ID or missing responder ID, direct human `@Agent`
questions (without an agent-to-agent `mentionChain`), interrupted turns, and
turns waiting on the person (unanswered tool calls or unsettled
approval/proposal cards) remain expanded inline. Personal Main (`main`) and a
Space's Main (`main:<kg>`) are kept distinct, matching `foldedAgentID`.
