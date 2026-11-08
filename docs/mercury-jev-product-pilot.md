# Fast tools pilot — DITTO-2545

Open the chat model picker or Settings → Models and enable **Fast tools**.
The control is independent of the main-model choice. It is off by default and
stored only for the signed-in account and active workspace on this origin.

An explicitly granted user can fund Personal Main from their existing legacy
balance without migrating their plan. The control explains that the task limit
plus normal fees is temporarily reserved; unused funds return when the turn
settles. Existing prices and per-receipt rounding are preserved, with one final
parent charge. An uncertain provider outcome retains its reserve for
reconciliation. Company/shared/dedicated workspaces keep their current funding
requirements.

If the copied account has no available balance or current funding, Personal Main offers an
explicit **Set up preview test balance** action for verified staff and preview
test identities. It creates a finite $5 test grant only in this preview's
database. Production plans and cards remain unchanged; existing credit
contracts are preserved. Setup does not itself opt the user into Fast tools.

Choose a model-spend ceiling ($0.25, $1 or $5) and zero or one main-model check.
Ordinary text sends include the typed opt-in contract. Specialized document
surfaces and attachments keep their existing behavior. The backend capability
check hides the pilot from production accounts without an explicit
`chat_trajectory` user-ID grant. Staff, email/domain, company, percentage and
global grants cannot enable this flag. Preview/local remain available for QA.
The API also enforces admission on queued/direct sends and before each provider
call and memory read. Revoking the grant stops subsequent steps after the flag
cache refreshes (normally within a minute). An existing browser opt-in can still
be turned off after revocation.

The backend uses Mercury for tool candidates, Jev for bounded selection,
and the selected main model for the answer. Only scoped memory reads are
available in this pilot. Normal chat is unchanged with the option off. Model
calls in this mode use the platform OpenRouter route; BYOK and Fusion are not
supported. The model picker explains the six-step/one-minute bound, normal
credit pricing and Mercury's November 8 retirement notice. The simulator answers
capability discovery locally with the pilot off and refuses credit grants;
scenario overrides can exercise the control without network fallthrough.

After a successful reply, open its **Usage details** to see the controller's
model IDs, steps, time, priced usage cost and limit. Usage priced at catalog
rates is not a measured counterfactual saving. Provider failures stop rather
than substitute a different model; the error offers turning off Fast tools.

Verification includes opt-in/account/workspace isolation, turning off during
provider unavailability, request exclusion for document surfaces, existing chat
API and usage-display regressions, typecheck, lint and a staging build. Hosted
QA and exact preview/build references are recorded in the PR description.

Production activation order: merge/deploy backend #4402 with the flag off,
then merge/deploy frontend #4011. Verify both served builds before adding one
`user` override for the owner in Backroom; do not add domain/company/email
overrides or change global rollout. Run the owner's memory lookup in production
and a negative account check before calling activation verified. Production
encryption remains unchanged; copied production memories cannot be read by the
staging preview. Preview test-credit setup remains disabled in production.
Keep the November 9 UTC provider cutoff until a supported successor contract
is reviewed. Roll back the experiment by removing the user's override and
turning off their browser opt-in; the ordinary chat path stays available.
