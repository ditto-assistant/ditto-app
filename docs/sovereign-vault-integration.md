# One vault and trusted device pairing

Proposal for review. This PR leaves both protocols unchanged.

## One account setup

Sovereign enrollment should create the account vault. After enrollment, Secrets should open with an empty list or an unlock action. Use the same unlock ceremony and recovery kit, with independent keys for memory and credentials.

Today the Secrets API in `src/api/secrets.ts` takes a passphrase in request bodies. Sovereign unlock in `src/lib/sovereign/vault.ts` runs locally. Sending the Sovereign passphrase through the existing API would break that boundary. Keep the current credentials separate until every Secrets operation supports the new protocol.

Start with a reviewed AgentFlow contract for device-authorized operations scoped to one account, item, action and expiry. Define exactly what an approved executor can read, how it authenticates and how revocation works before enabling credential use. Keep root keys, recovery codes and passphrases on the device. Preserve purchase approvals as a separate permission.

For existing vaults require explicit unlock and consent. Verify migration and recovery on another device before retiring any prior access path. Support interrupted migrations without overwriting either vault. Test account switching, lost devices, revocation, recovery and rollback using synthetic records.

## Pair a browser

Both devices sign in to the same account independently. The browser generates new non-exportable device keys locally. An enrolled desktop or mobile device reviews a short-lived pairing request, verifies the browser and account with a QR scan or matching code, and requires local user confirmation. Bind approval to the browser keys, account and single-use request.

Use an authenticated relay. Extend the signed device roster and encrypted key distribution protocol only after reviewing how the new device verifies the identity and roster history without a recovery factor. Never forward login sessions, existing device private keys, passphrases or recovery kits. Keep PDF recovery available.

Require tests for expiry, cancellation, duplicate requests, mismatched accounts, simultaneous revocation and interrupted enrollment. Verify that clearing browser storage requires a fresh pairing or recovery. Offer a clear removal path for previously paired browsers.
