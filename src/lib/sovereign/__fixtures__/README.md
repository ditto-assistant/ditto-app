# Sovereign Memory Go reference vectors

`go-reference-vectors.json` holds byte-exact outputs of the relay's Go
reference code (`ditto-assistant/backend`,
`pkg/services/sovereignsync/{sovereigncrypto,dse1}` and `pkg/services/mpcbroker`,
from backend PR #6205). `crypto.vectors.test.ts` checks this client against
them.

To regenerate after a contract change, copy `go-reference-vectors.go.txt` to
`backend/.tmp/sovvec/main.go` in a backend checkout and run:

```sh
go run ./.tmp/sovvec gen > go-reference-vectors.json
```

The same program's `check` mode reads a JSON export of this client's
enrollment, roster, envelopes, rotation and quorum shares on stdin and runs the
relay's own parsers and verifiers over them (`go run ./.tmp/sovvec check`).

Every key in the vectors is a fixed test value (bytes such as `0x11...`), not
key material from any account.

`go-agent-vectors.json` holds what a device signs to start a space or approve an
agent, what the root key signs for the vault's passkeys, made the same way by `go-agent-vectors.go.txt` (no argument), and what an
agent signs for a request. `agents.vectors.test.ts` checks this client against it.
