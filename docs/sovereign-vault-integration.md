# One vault and trusted device pairing

Draft for review. Ship the backend custody check first. Keep the rollout unchanged until migration and signed-device QA are complete.

## One local unlock

An enrolled account uses the same vault passphrase, recovery kit or compatible vault passkey for About you and new Secrets items. Each view still prompts for unlock. Purchase passkeys are a separate approval mechanism.

Secrets derives an independent item key from the unlocked vault root with HKDF and imports it as a non-exportable AES-GCM key. Item names and values are authenticated together with the account, namespace and random row ID. Only the sealed payload enters ordinary device sync and snapshots. Deleting an item syncs a tombstone. This does not erase previous ciphertext from historical envelopes. Revocation rotates the sync epoch for future writes. It cannot take back previously read data.

Secrets and About you share a sync namespace. Any namespace deletion also affects sealed items. Keep destructive operations out of this flow until a separate retention and recovery review. Browser storage and non-exportable keys cannot prevent code running on the trusted app origin from using an unlocked vault.

## Legacy accounts

The password-based API is available only while the existing custody record explicitly permits it. An unavailable policy, unknown answer or changed account must stop the client before sending credentials. The server also checks custody. Old clients can still send a request before that check, and a legacy request already in flight cannot be recalled.

Enrollment clears all legacy grant wraps and advances the grant epoch in the same transaction as removal of the server wrap. Bound schedules pause. Existing values remain encrypted. An owner with independent copies can re-enter them in Secrets after enrollment. The client reads legacy metadata only, seals the scope and name inside the new item, then reads back the saved value. This verifies the new save against the entered text. It cannot verify the text against the old record. Keep an independent copy until recovery has been tested. Do not enroll if you rely on cloud automations, legacy autofill or a value you cannot reproduce.

Cloud resolution refuses enrolled users, including manual and queued runs. No server passphrase prompt should follow a refusal. Schedules stay paused pending an approved device runtime. A future AgentFlow action must bind the account, device, exact action, destination and expiry, require local approval and return a sanitized result only. No cloud or enclave fallback is authorized.

## Pair a browser

Sign in independently on each device. On the enrolled device choose Pair another device. Transfer the signed invitation to the new device and enter the vault passphrase there. The invitation binds the account, current roster head and two-minute expiry. It does not identify a specific recipient. It is checked locally as an introduction, and provides no independent authorization or decryption capability.

The receiving device verifies the active signer and opens the existing keybag locally. The standard restore flow verifies the roster against the recovered root, generates fresh device keys and signs an ADD. A successful ADD advances the roster and invalidates the invitation. Keep PDF recovery for lost devices and passkey-only vaults. No local port or transfer of session credentials is involved.

## Desktop passkeys

The packaged app opens a sandboxed, temporary HTTPS window for purchase passkeys. It uses a separate sign-in and the hosted WebAuthn flow. Use the system browser if sign-in needs a popup, an external provider or an unsupported authenticator. Test real registration, cancellation and focus refresh on signed builds before rollout.
