# Real app Image Studio slice (DITTO-429)

This opt-in Studio workbench lives at `/studio` in the real Ditto app when
`VITE_STUDIO_INTERNAL_PREVIEW=true`. The earlier simulator workbench remains a
task-study prototype. This slice is limited to the caller's Main Memory because
the backend's `CreateImageGeneration` request does not accept a graph KG ID.
The app does not submit image generation or editing in a company graph.

## Implemented path

- A paid-plan user can submit an image brief to the existing v2 prompt stream.
  The request asks for `create_image`; a text reply or legacy `image.completed`
  URL is not accepted as a saved result. The backend must emit
  `artifact.present` with a canonical image artifact.
- The workbench re-reads that artifact by agent ID and artifact ID, then fetches
  its bytes through the authenticated `/api/v5/agents/{agent}/artifacts/{id}/content`
  endpoint. Only an image that the browser can render enables revision/export.
- A recent Library image can start a project under its existing ID. An edit
  submits through the existing `artifact_image_edit` source and `edit_image`
  tool. The new artifact must point back to the selected source artifact ID.
  Each edit is a new canonical output artifact; the local v1 manifest records
  output references and which version is selected, without storing URLs or
  binary bodies.
- The selected version can be reopened in Library by ID. Download fetches its
  current authorized bytes from the same content endpoint. The local project
  is keyed by account, graph, and first artifact ID and discovered through
  Library's recent-file index (latest 40 opened identities).

## Backend dependencies and truthful limits

- The v2 backend exposes `create_image` only for eligible plans after its first
  15-conversation onboarding window. A new eligible account may receive text
  rather than an artifact; Studio reports that no saved image was returned.
  A typed Studio create endpoint/tool policy is needed to make this action
  available reliably during onboarding.
- Backend image create/edit currently persist through
  `agentartifacts.CreateImageGeneration` without a graph parameter. Graph
  ownership and authorization must be added before enabling company graphs.
- A successful image tool can fall back to `image.completed` if canonical
  artifact creation fails. Studio deliberately refuses to call that a saved
  project. Provider task ID, attempt, cancellation, retry reconciliation,
  cost, and durable running state are not exposed as a typed creative job yet.
- Generated/edited variants are separate artifacts. The manifest records each
  observed revision, but the current content endpoint returns the artifact's
  current body. Studio blocks export when the current artifact revision differs
  from the recorded version. Old revision body retention and version-bound
  export are not established. Local project recovery is device-only and
  localStorage revision checks are not atomic across tabs.

## Browser acceptance still required

On an authorized `http://localhost:3000/` slot serving this exact checkout,
sign in with an eligible account past onboarding. With the internal flag on,
create an image, wait for a rendered result, inspect its canonical artifact ID
in Library, revise it, select both versions, reload Studio, and download each
selected version. Decode the downloaded PNG in an independent viewer. Repeat
with a free account, Main Memory read-only state, account switch during a
pending generation, and a non-main graph. Confirm no result is reported as
saved for a text-only response or `image.completed` fallback. Record the
served commit, backend commit, model, artifact IDs, revisions, dimensions,
content type, file sizes, and output bytes. No browser or provider-output proof
is supplied by component tests.
