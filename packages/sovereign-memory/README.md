# @heyditto/sovereign-memory

Encrypted records for a browser app, with sync between devices. Keys are made
and kept on the person's devices. A relay stores the locked records, and never
receives a key that opens them.

**Status:** test version, for made-up data only. It is not on npm, and it has
not had an independent security review. Calls may change.

## Try it in five minutes

You need Node 22 or later and the packed file you were given.

```sh
npm install ./heyditto-sovereign-memory-0.1.0.tgz
npx sovereign-memory-test-relay
```

Open `http://127.0.0.1:8787`. The page is a small example app, and the same
command runs a test relay on your computer. Nothing goes to Ditto.

1. Enter a passphrase and choose **Set up**. Save a made-up chat.
2. Copy the user ID and the recovery code.
3. Clear the site's data in your browser and reload. Enter the same user ID and
   choose **Restore**.
4. Open the page in a second browser with the same user ID, restore there too,
   and save another chat. Choose **Sync** in the first browser.
5. Choose **Show what the server holds**, and look for your text. It should not
   be there.

The test relay keeps everything in memory and forgets it when it stops. Anyone
who can reach it can use it, so keep it on your own computer. Set `PORT` to
change the port. The example's source is in `example/main.ts`.

## Use it in your app

```ts
import {
  createEncryptedRecords,
  createHttpTransport,
} from "@heyditto/sovereign-memory"

const chats = createEncryptedRecords({
  userId, // a random ID for this user, always the same one
  transport: createHttpTransport({
    baseUrl: "http://127.0.0.1:8787",
    getToken: () => `test:${userId}`, // the test relay's token
  }),
  collection: "chats",
})

const state = await chats.state()
if (state === "new") {
  const { recoveryCode } = await chats.setUp({ passphrase })
  // Show the code once, and ask the person to keep it.
} else if (state === "locked") {
  await chats.restore({ passphrase }) // or { recoveryCode }
}

await chats.save({ id: "chat-1", value: { title: "Trip", messages: [] } })
await chats.sync()
const all = await chats.list()
```

| Call                  | What it does                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `state()`             | `new`: no vault yet. `locked`: a vault exists, and this browser can't open it. `ready`: can read and write |
| `setUp({passphrase})` | Makes the vault and returns the recovery code. The passphrase needs 12 characters or more                  |
| `restore(...)`        | Opens the vault in a new or cleared browser with `passphrase` or `recoveryCode`, and downloads the records |
| `save(...records)`    | Encrypts and sends records. An existing ID is replaced                                                     |
| `remove(...ids)`      | Deletes records on every device, once each one syncs                                                       |
| `sync()`              | Fetches what other devices saved. Call it on open and now and then: the relay sends no notifications       |
| `list()`              | The records in this browser, decrypted, newest first. Works offline                                        |
| `forgetThisBrowser()` | Removes the keys and records from this browser only                                                        |

## Rules to build by

- **A record is a JSON object with an ID you choose.** When two devices change
  one record, the later save replaces all of it. Save each message as its own
  record if two devices may add to one chat.
- **`save` and `remove` need a connection.** They fail when the relay can't be
  reached. Keep the change in your app and try again.
- **The server sees** the user ID, device IDs, and the size, type and time of
  each locked record. Put nothing private in the user ID.
- **The server never needs** the passphrase, the recovery code or a record's
  content. Never send them or write them to a log.
- **If someone loses every device, the passphrase and the recovery code,**
  nobody can open the records. Say so before they set up.
- **Scripts on your page can read unlocked records.** Encryption does not
  protect against a harmful script on your own site.
- **Errors:** `VaultError.code` names a problem on the device. `RelayHttpError`
  has the relay's `status` and `code`. A wrong passphrase or code makes
  `restore` throw.
- **Serve the app over HTTPS or from localhost.** Browsers turn off their
  encryption functions elsewhere.

## Before real users

- Sign-in for partner apps on Ditto's relay. Today it accepts only Ditto's own.
- An independent security review of this package.
- A tested way to move an app's existing local records in.
- Passkeys for partner apps. The passkey prompt says "Ditto" today, so the calls
  above leave passkeys out.

## For people working on Ditto

The Ditto app imports single modules from the workspace, such as
`@heyditto/sovereign-memory/vault`, and compiles the source itself.

| Module                                 | What it does                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| `records`, `http`                      | The calls above, and the relay over HTTP                                              |
| `vault`                                | Set up a vault, restore it on another device, push and pull records, remove a device  |
| `unlock`, `passkey`, `recoveryScan`    | Open the vault with a passphrase, passkey or recovery code                            |
| `pair`, `deviceLock`                   | Add a device from one that is already trusted, and keep two tabs from writing at once |
| `spaces`, `agents`                     | Keys for single spaces, and agents limited to one space                               |
| `shamir`, `deviceProof`                | Split an epoch key across key brokers for an attested enclave                         |
| `dse1`, `crypto`, `bytes`, `kdfParams` | The record format and the primitives                                                  |
| `opfsStore`                            | The device's own encrypted storage in the browser                                     |
| `wire`                                 | The relay's request and response shapes, and the `SovereignTransport` interface       |
| `testing/relay`, `testing/server`      | The test relay: in memory, and over HTTP                                              |

`shamir` reads `import.meta.env.VITE_SOVEREIGN_LAUNCH_MEASURE`. Key splitting
stays off without it, and the packed file never has it.

```sh
bun run --cwd packages/sovereign-memory test
bun run --cwd packages/sovereign-memory typecheck
bun run --cwd packages/sovereign-memory pack:local
```

`pack:local` makes the installable file and publishes nothing.
`src/__fixtures__` holds vectors made by the server's Go code. The tests check
this client against them byte for byte.
