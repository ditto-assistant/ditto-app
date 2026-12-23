---
name: WhatsApp tool approval feedback
mode: Operate
targets:
  - src/components/chat-message/ToolApprovalCard.tsx
status: incumbent refinement; source review pending
---

# WhatsApp tool approval feedback

Use PRODUCT.md and DESIGN.md as the product and visual authorities. Preserve the existing card, typography, tokens, exact-argument disclosure and explicit approval. Show message text from the trusted server row before approval. After approval, distinguish the in-flight send, a succeeded self-send receipt, and an uncertain outcome. The accepted card becomes neutral and says Approved. Only a confirmed receipt says WhatsApp message sent. Uncertain delivery asks the person to check the conversation before sending again; it offers no resend action.

Settle from the authoritative POST response without awaiting background refresh. Keep the outcome scoped to the authenticated owner and approval ID; ignore late decisions after a scope change. Existing settings, provider identity and send safety remain authoritative.

## Finish and provenance

The October 20, 2026 browser captures in ../review/whatsapp-\*.png use the actual card in the local simulator on branch codex/whatsapp-send-reconnect, based on app main d8c981216c14. The visible card source was a416286d282da99325f164bddba0b3cd56fca716; the subsequent owner-generation guard changes asynchronous state handling without changing the captured presentation. Reproduce at ?feedback=whatsapp-approval and ?feedback=whatsapp-uncertain, click Approve, and observe the settled outcome. These fixtures return a synthetic result after 800ms and delay the next GET by 5 seconds.

Phone captures are 393 x 852; the desktop capture is 1280 x 900. Both phone states fit inside the viewport without document overflow. The confirmed state has no remaining Approve action; the uncertain state never claims delivery. Manual visual review preserves the incumbent Operate system and records no blocking visual issue. Mechanical detector: no findings on the changed UI targets. Account-switch safety and no-duplicate-send behavior are checked separately in component and backend tests.

These synthetic captures do not prove WhatsApp provider latency, real message delivery, native push delivery, or production deployment. The dedicated fixture overlay is simulator-only and keeps the surrounding shell visible.
