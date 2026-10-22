# Studio app integration slice (DITTO-429)

This is a document-first integration review, separate from the simulator task
study in `creative-studio-prototype.md`. The opt-in build flag
`VITE_STUDIO_INTERNAL_PREVIEW=true` enables a real `/studio` app surface and
desktop/mobile navigation item. Without the flag, `/studio` resolves to Chats
and no Studio navigation item is rendered.

**New document** calls the Library's existing `createDocument` path. That path
creates a graph-scoped artifact, opens the same artifact in the Library editor,
and leaves revision/save/export ownership there. After a successful create,
Studio saves a local v1 project manifest keyed by that canonical artifact ID.
The manifest holds a brief and references the observed artifact revision, not
the document body. **Continue a document** finds those drafts through the
Library's account-and-graph-scoped recent-file index. Saving a brief checks the
local revision and offers an explicit reload after a stale-tab conflict.
**Reopen in Library** passes the canonical artifact ID and agent ID to the
Library's by-ID reader, which checks current access and opens the current
document. It does not restore the manifest's older observed revision.

The internal real-app Image workbench is described in
`creative-studio-image-slice.md`; it creates and edits canonical Library image
artifacts in Main Memory when the backend tools are available. It is separate
from the simulator's four-media task-study prototype.

**Browse Library** opens the canonical Library. A read-only workspace cannot
create a document but can reopen a recent Studio document. The local note is
device-only and recent-file discovery covers the latest 40 opened files; it is
not a server project or a second asset store. Video and audio creation remain
unavailable in the real app Studio surface.

## Review on the real app

When the owner of port 3000 is ready, serve this checkout with
`VITE_STUDIO_INTERNAL_PREVIEW=true bun run start --host localhost --port 3000 --strictPort`
and open exactly `http://localhost:3000/studio`. Sign in with a test account and verify the
serving worktree and commit. Check desktop and mobile navigation, direct reload
of `/studio`, and the browser Back action. In a writable graph, create a
document, edit it in the Library editor, reload, and reopen it from Studio's
recent draft and from Library; record the artifact ID, graph, saved revision,
and an independently opened export. Save a brief, reload Studio, and verify
it persists on that device. Repeat in a read-only graph to confirm creation is
disabled. Switch accounts/graphs before a pending create resolves and verify
that it cannot open or save the new artifact in the wrong scope. Finally, run
without the flag and confirm that the navigation item and document action
disappear and `/studio` returns to Chats.

Until that browser pass is complete, this is source integration only. It does
not satisfy the epic's four-media definition of done, real provider jobs,
server creative-project history or a Library-to-Studio entry for arbitrary
artifacts.
