# Studio app integration slice (DITTO-429)

This is a document-first integration review, separate from the simulator task
study in `creative-studio-prototype.md`. The opt-in build flag
`VITE_STUDIO_INTERNAL_PREVIEW=true` enables a real `/studio` app surface and
desktop/mobile navigation item. Without the flag, `/studio` resolves to Chats
and no Studio navigation item is rendered.

The surface offers one supported action: **New document** calls the Library's
existing `createDocument` path. That path creates a graph-scoped artifact,
opens the same artifact in the Library editor, and leaves revision/save/export
ownership there. **Browse Library** opens the canonical Library. A read-only
workspace cannot create a document. Studio does not keep a second project or
asset store. No image, video, or audio creation choice is exposed here.

## Review on the real app

When the owner of port 3000 is ready, serve this checkout with
`VITE_STUDIO_INTERNAL_PREVIEW=true bun run start --host localhost --port 3000 --strictPort`
and open exactly `http://localhost:3000/studio`. Sign in with a test account and verify the
serving worktree and commit. Check desktop and mobile navigation, direct reload
of `/studio`, and the browser Back action. In a writable graph, create a
document, edit it in the Library editor, reload, and reopen it from Library;
record the artifact ID, graph, saved revision, and an independently opened
export. Repeat in a read-only graph to confirm creation is disabled. Switch
accounts/graphs before a pending create resolves and verify that it cannot open
the new artifact in the wrong scope. Finally, run without the flag and confirm
that the navigation item and document action disappear and `/studio` returns
to Chats.

Until that browser pass is complete, this is source integration only. It does
not satisfy the epic's four-media definition of done, real provider jobs,
creative-project manifest/history, or Library-to-Studio round trip.
