# Share

The Solid 2 server entry renders public profiles, gated shares, sign-in, errors
and artifact pages. The Go share service checks access and passes a JSON view
model to server.js in a fresh Goja runtime. Load runtime.js first. It contains
the Solid dependencies so page changes can be reviewed separately.
Only sanitized Markdown and bundled
scripts may enter innerHTML. User-authored HTML runs on the isolated artifact
origin. The link bridge and loading controller must run during parsing.

The browser entry mounts account actions and the existing Space graph. The inline
composer posts to the same-origin profile chat action. History stays in page
memory and is cleared when leaving, switching accounts or changing topics.
Only Send creates a chat. The viewer's main agent resolves fresh public notes
on every message. The browser never supplies seed text or a graph grant.

Run `bun apps/share/build.ts` at the app root. With sibling checkouts, run
`./scripts/share-tailwind.sh` from backend to build and import both bundles
and fingerprint CSS and client JS. Commit the generated updates in a paired
backend PR. Keep previous fingerprints for cached documents. Run
`go tool xgo test ./cmd/share/...` to check the actual embedded renderer.

Link previews (og:image) use `CardURL` from the view model. The backend draws
that image in `cmd/share/card` and leaves the URL empty for shares that must
not reveal their title to a link scraper.

Notes use the public graph response. The interactive map downloads only after
Map is chosen. Desktop keeps the conversation beside the library. Mobile
switches the same panes with Notes, Map and Ask Ditto, preserving drafts.
Keep the SSR shell on system fonts, avoid loading application providers, and
compare cold navigations to Share and app.heyditto.ai before release.
