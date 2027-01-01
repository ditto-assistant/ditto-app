# @heyditto/sovereign-memory

An encrypted memory vault for the browser. Keys are made and kept on the
person's devices. A relay stores and passes on sealed records, and never
receives a key that opens them.

The Ditto app uses this package from the workspace. It is not published, and
the relay accepts only Ditto's own sign-in today.

## What is in it

| Module                                 | What it does                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| `vault`                                | Set up a vault, restore it on another device, push and pull records, remove a device  |
| `unlock`, `passkey`, `recoveryScan`    | Open the vault with a passphrase, passkey or recovery code                            |
| `pair`, `deviceLock`                   | Add a device from one that is already trusted, and keep two tabs from writing at once |
| `spaces`, `agents`                     | Keys for single spaces, and agents limited to one space                               |
| `shamir`, `deviceProof`                | Split an epoch key across key brokers for an attested enclave                         |
| `dse1`, `crypto`, `bytes`, `kdfParams` | The record format and the primitives                                                  |
| `opfsStore`                            | The device's own encrypted storage in the browser                                     |
| `wire`                                 | The relay's request and response shapes, and the `SovereignTransport` interface       |
| `testing/relay`                        | An in-memory relay that follows the server's rules, for tests                         |

## What the host app supplies

- **A transport.** Implement `SovereignTransport` from `wire`. Ditto's is
  `src/api/sovereignMemory.ts`.
- **A signed-in user ID.** It is bound into every signature.
- **Screens.** The package has none.
- **A build that compiles TypeScript.** The exports point at source files.
  `shamir` reads `import.meta.env.VITE_SOVEREIGN_LAUNCH_MEASURE`, and key
  splitting stays off without it.

On-device search, chats, facts and secrets are still in the app, under
`src/lib/sovereign`.

## Before another app can use it

- The relay needs a sign-in for partners.
- Passkey prompts say "Ditto" (`passkey.ts`).
- Record IDs, and how two edits of one record merge, are built for Ditto's
  memories. Another app's records need their own rules.
- The packaged code needs an independent security review.

## Checks

```sh
bun run --cwd packages/sovereign-memory test
bun run --cwd packages/sovereign-memory typecheck
```

`src/__fixtures__` holds vectors made by the server's Go code. The tests check
this client against them byte for byte.
