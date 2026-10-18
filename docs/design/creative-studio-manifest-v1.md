# Creative project manifest v1 (DITTO-429)

`src/lib/creativeProjectManifest.ts` defines a small, strict project record.
It has a project ID, title, media type, graph KG ID, prompt/script/brief, source
artifact ID plus revision, job ID plus attempt/provider/model/parameters,
output artifact IDs, a selected output revision, an export recipe, and
provenance. Its artifact references contain no content, storage URL, or binary
body. Library artifacts remain the source of bytes and permissions; agent jobs
remain the source of execution state. A selected output must be one of the
listed outputs, and every reference must belong to the manifest's graph.

The local draft envelope adds the signed-in UID, graph, project ID, storage
version, and local revision. The key includes all three identity fields so a
different account, graph, or project cannot read this recovery record through
the API. Reads reject malformed and future-version records; writes return
`saved`, `conflict`, `invalid`, or `unavailable` instead of silently replacing
them. A saved result means only that browser storage accepted the record.

The internal Studio document entry uses the created Library document's
canonical artifact ID as its first project ID and saves a local brief against
that ID. It uses Library's recent-file index for discovery and the by-ID reader
for reopening. That index retains at most 40 opened files; evicted drafts may
remain in local storage without appearing in Studio. Reopen fetches the current
document and does not promise access to the observed older revision.

The manifest store does not create a server project, artifact, job, or Library entry.
It does not query authorization or grant rights from a locally stored ref.
Before displaying or using any referenced artifact/job, the app must re-read
it through the graph-scoped API and confirm the current caller's access.
Local revision checks catch ordinary stale writes, but `localStorage` has no
atomic compare-and-swap across tabs; the backend needs an authoritative
versioned manifest endpoint and conflict contract before this becomes durable
cross-device project state. Artifact `revision` identifies the observed body;
the current API does not establish that every old revision's bytes can be
reopened. Do not offer restore or version-bound export until retention is
verified. Provider task IDs, attempts, callbacks, billing, and output ingestion
also need backend integration before they can drive a Studio workbench.

The internal Studio app flag remains off by default. This module does not add
creation controls for image, video, or audio, or claim the epic's real-output
acceptance.
