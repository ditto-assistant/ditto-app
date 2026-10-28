# TAO, alpha and evaluation budgets

Tracking: [DITTO-75](https://omniaura-team.atlassian.net/browse/DITTO-75).
Backend dependency: [#3978](https://github.com/ditto-assistant/backend/pull/3978),
branch `codex/pay-with-tao-live-ready`.

## What changed

The earlier preview hid the crypto form unless the backend enabled synthetic
fixtures for a verified reserved QA account. A personal account could therefore
open the preview and find no TAO option. The new web funding entry is always
visible in Plans & usage, outside the collapsed card-credit section. It shows
an explicit unavailable state when the account or payment worker is not ready.
Synthetic deposit controls remain separately labeled developer fixtures.

The live entry uses USD credit presets of $25, $50, $100, $250, $500 and $1,000,
plus a custom amount; $1,000 is not a purchase ceiling. It sends exact integer
`usdCents` to the backend, which determines the source amount and credit quote.
No browser-side token-price estimate authorizes payment. TAO and any selected
subnet alpha use the native Bittensor rail. Card checkout stays on the existing
Stripe flow; an unsupported USDC option is not advertised as executable.

The user chooses Browser wallet or a provisioned TAO deposit address. Wallet
discovery occurs only on Connect wallet. The selected account and prepared
payment are invalidated when the Ditto identity, wallet or payment inputs change.
Alpha additionally identifies the source subnet and staking hotkey. The quote
shows credits, source amount, fee allowance, minimum DITTO stake and treasury.
The wallet's own approval remains explicit. No real wallet was signed in QA.

The submission admission fee is shown separately as 0.05 TAO. Evaluation
proposals show an inference estimate and a fixed maximum. Approve sends the
exact displayed cap to the authenticated backend. Cancel requests release of
unused budget; the server refuses unsafe cancellation while work is in flight.

## Trust boundary

The wallet adapter accepts exactly one bounded payment call and one immutable
intent remark inside `Utility.batch_all`:

- TAO: `Balances.transfer_keep_alive` to the pinned treasury, for the exact
  prepared source amount.
- Alpha: `SubtensorModule.transfer_stake` to that treasury, retaining the same
  source subnet and staking hotkey. Treasury conversion is a separate bounded
  worker operation, not an unbounded cross-subnet browser transfer.
- Remark: UTF-8 `ditto-pay:v1:<intent-id>` encoded as bytes.

It refuses different destinations, amounts, operations, remarks, genesis,
runtime argument layouts, expired quotes, increased fees and account changes.
Only the official Finney entrypoint/archive/lite WSS origins are accepted;
arbitrary server-supplied RPC origins and zero minimum DITTO output are refused.
The supported mainnet genesis is
`0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03`.
The backend remains responsible for authenticating the intent owner, finalized
receipt proof, credit accounting and safe treasury execution.

The client records signed transaction identity before broadcast. That hint
cannot grant credits. An ambiguous hint/broadcast result is not an invitation
to sign again: local storage and backend `transactionHash` both fence retries.
Unknown outcomes require confirmation or reconciliation. A propagated hash is
displayed as pending, never as finalized payment or completed staking.

Native billing does not mount the wallet or crypto funding surface.

## Read-only SDK qualification

Dependencies are pinned to `@polkadot/api` 17.0.2 and
`@polkadot/extension-dapp` 0.64.1. They are lazy-loaded for wallet use.

On preview-1, Node 22.23.4 composed both exact native payment batches against
Finney runtime **486**, transaction version **1**, on October 28 at 07:53:10 UTC:

| Asset | Unsigned encoded bytes | Unsigned transaction hash |
| --- | ---: | --- |
| TAO | 97 | `0x767afa0b426514d6405b47cc6254e644127f442688c731901f6e92b2d3da1d9a` |
| Alpha | 136 | `0x6c9243ded4472f244b3e8f9a71ce4eae8ddbc84404b56a94b823fd087cc4047a` |

These are encoding fixtures, not signed transactions. The public treasury
address is used as the alpha hotkey encoding fixture; this does not claim that
it is registered as a hotkey or has a spendable stake position. An initial
fixture used a mistyped public development address and failed checksum decoding;
correcting the fixture produced the evidence above.

Reproduce with `node scripts/tests/qualify-bittensor-payments.mjs`. The script
performs public metadata reads and unsigned construction only, writes its
result under `.tmp/`, and never loads a wallet or submits an extrinsic.

Tracked evidence:

- [Unsigned call metadata and hashes](evidence/pay-with-tao/finney-unsigned-composition.json).
- [Runtime event layouts and sanitized historical examples](evidence/pay-with-tao/finney-payment-event-layout.json).
- [All permitted SN118 validators ranked by delegated alpha](evidence/pay-with-tao/finney-validator-alpha-rank.json).

The second artifact also records the candidate Ditto validator's SN118 UID 0,
matching registered key and validator permit at finalized block 9,380,874.
At that same finalized block, all 256 registered keys and 12 permitted
validators were inspected: this hotkey ranks first by `TotalHotkeyAlpha`, with
205,386.544071028 DITTO. That is an SN118 alpha-stake rank, not a claim about
root-TAO-weighted stake or ownership. Ownership still uses separate operational
evidence and the owner's stated selection.

## Verification boundary

Focused tests exercise unavailable personal-account discovery, custom USD
amounts, wallet rejection/disconnection, identity changes, stale quotes,
idempotent uncertain creates, recorded-payment refusal, malicious descriptors,
runtime/fee refusal and explicit evaluation caps. SDK qualification proves
current metadata encoding, not extension signing, funded execution, provider
charges or treasury settlement. Hosted browser acceptance, real chain receipts
and a bounded live canary remain separate gates.

The remote focused suite covers 114 cases across seven files, plus full
typecheck and changed-file lint/format. Two negative controls removed the
destination check and restored the old enabled-only visibility gate. Each
failed exactly its intended regression; source was restored byte-for-byte and
the 28 wallet/UI cases passed again before the final RPC-origin regression was
added. These tests use mocked wallet approvals and never a configured wallet.

The cancellation follow-up preserves the backend's optional `stopRequested`
field. A stopped run shows that provider receipts are pending and offers no
new approval or cancellation. HTTP 409 with
`evaluation_stopped_pending_receipts` is treated as an accepted stop: its
owner-scoped cached row is fenced immediately, then refreshed. Other failures
retain the normal error-reference flow. Funds remain held until backend
reconciliation can release them safely.

This follow-up passed all 57 evaluation/billing UI tests, full typecheck and
three-file lint/format. Its three new cases fail against the previous budget
component; restoring the component byte-for-byte passes all nine budget tests.
