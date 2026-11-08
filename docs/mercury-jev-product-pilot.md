# Fast tools preview — DITTO-2545

Open the chat model picker or Settings → Models and enable **Fast tools**.
The control is independent of the main-model choice. It is off by default and
stored only for the signed-in account and active workspace on this origin.

If the copied account still uses legacy billing, Personal Main offers an
explicit **Set up preview test balance** action for verified staff and preview
test identities. It creates a finite $5 test grant only in this preview's
database. Production plans and cards remain unchanged; existing credit
contracts are preserved. Setup does not itself opt the user into Fast tools.

Choose a model-spend ceiling ($0.25, $1 or $5) and zero or one main-model check.
Ordinary text sends include the typed opt-in contract. Specialized document
surfaces and attachments keep their existing behavior. The backend capability
check hides the pilot outside preview/local, reports unavailable provider or
funding support, and still lets an existing opt-in be turned off.

The preview backend uses Mercury for tool candidates, Jev for bounded selection,
and the selected main model for the answer. Only scoped memory reads are
available in this pilot. Normal chat is unchanged with the option off. Model
calls in this mode use the platform OpenRouter route; BYOK and Fusion are not
supported. The model picker explains the six-step/one-minute bound, normal
credit pricing and Mercury's November 8 retirement notice.

After a successful reply, open its **Usage details** to see the controller's
model IDs, steps, time, priced usage cost and limit. Usage priced at catalog
rates is not a measured counterfactual saving. Provider failures stop rather
than substitute a different model; the error offers turning off Fast tools.

Verification includes opt-in/account/workspace isolation, turning off during
provider unavailability, request exclusion for document surfaces, existing chat
API and usage-display regressions, typecheck, lint and a staging build. Hosted
QA and exact preview/build references are recorded in the PR description.
