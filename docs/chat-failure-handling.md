# Chat Failure Handling and Neutral Stream Terminals

This document describes how `ditto-app` turns backend chat failure codes and
WebSocket stream terminal frames into user-facing copy, actions, and queue
state.

## User-Facing Error Mapping (`src/lib/errors/userFacingError.ts`)

`toUserFacingError` maps machine-readable `code`, `action`, and HTTP `status`
fields onto fixed localized copy and never renders raw backend error text.

| Backend Code                     | Title                                        | Action            | Retryable | Reportable |
| -------------------------------- | -------------------------------------------- | ----------------- | --------- | ---------- |
| `generation_failed`              | `Ditto couldn't respond`                     | `retry`           | true      | true       |
| `response_not_saved`             | `Ditto couldn't save the response`           | `retry`           | true      | true       |
| `turn_interrupted`               | `Ditto was interrupted`                      | `retry`           | true      | true       |
| `moderation_unavailable`         | `Safety checks are temporarily unavailable`  | `retry`           | true      | true       |
| `turn_setup_failed`              | `Ditto couldn't start this response`         | `retry`           | true      | true       |
| `provider_stream_incomplete`     | `The response was cut off`                   | `retry`           | true      | true       |
| `inference_provider_unavailable` | `The AI provider is temporarily unavailable` | `retry`           | true      | true       |
| `worker_timeout`                 | `Ditto stopped before finishing`             | `retry`           | true      | true       |
| `resource_access_denied`         | `Organization license required`              | `request_access`  | false     | false      |
| `resource_subscription_required` | `Organization funding requires a Pro plan`   | `upgrade`         | false     | false      |
| `resource_subscription_expired`  | `Subscription expired`                       | `upgrade`         | false     | false      |
| `resource_payment_hold`          | `Billing needs attention`                    | `update_settings` | false     | false      |

## Failed Prompt Card (`src/components/chat-message/FailedChatPrompt.tsx`)

- Uses `toUserFacingError({ code, ref })` so the card title and explanation
  reflect the actual failure cause rather than collapsing all non-credit errors
  into generic `Message needs attention`.
- Hides the `Send feedback` button when `failure().reportable` is false (for
  example billing, license, or space-archive refusals that require an account
  or admin action rather than a bug report).
- Offers a `Usage settings` button for billing-fixable codes
  (`resource_payment_hold`, `resource_subscription_expired`,
  `resource_subscription_required`).

## Neutral `stream.done` Frames (`src/lib/chatSocketBridge.ts`, `src/lib/chatTurnAcceptance.ts`)

Under backend `chat_failure_classification_v2`, non-error terminations emit
`stream.done` with structured `data` flags instead of synthetic `stream.error`
frames:

- `stream.done` with `data: { canceled: true }`:
  - `isStoppedStreamTerminal` returns `true` even on devices that did not
    initiate the stop.
  - `planQueueMessage` maps it to `canceled` (removing the active queue row).
  - `watchTurnAcceptance` records terminal outcome `canceled` (not `completed`).
- `stream.done` with `data: { requeued: true }`:
  - `planQueueMessage` keeps the row in `queued` status instead of removing it
    as `completed`.
  - `watchTurnAcceptance` treats it as accepted and non-terminal (`null`
    outcome) so the composer keeps tracking the requeued turn.
