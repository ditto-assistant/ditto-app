# Shared Folders

Shared Folders are public, shareable collections of Ditto files. They solve the multi-file publishing case where a user wants one link that contains an HTML page, images, PDFs, Markdown files, audio, or other artifacts that belong together.

## Product Contract

- A Shared Folder is a snapshot of selected files, not a live workspace directory.
- Publishing a folder creates one public URL: `/f/{shareId}`.
- Folder items preserve title, filename, content type, file type, sort order, size, preview URL, and download URL.
- The public page shows folder title, description, item list, preview when supported, and download/open actions.
- Unpublishing the folder disables the public folder URL without deleting source artifacts.
- Source artifacts remain owned by the user and can still be renamed, moved, or deleted independently.

## Why Snapshot

Snapshot semantics make sharing predictable. If a user shares five files, those five files stay in the shared folder until the user explicitly updates it. This avoids accidental leakage when a project directory later gains secrets, internal notes, or unrelated generated files.

## Data Model

```text
shared_folders
  id
  user_id
  title
  description
  share_id
  published
  created_at
  updated_at

shared_folder_items
  id
  folder_id
  artifact_id
  agent_id
  title
  filename
  content_type
  file_type
  size_bytes
  preview_url
  download_url
  sort_order
  created_at
  updated_at
```

`artifact_id` and `agent_id` point back to Ditto artifacts when the item comes from Files. Backend may also support uploaded item blobs for MCP-created folders, but the public shape should stay the same.

## API Contract

Authenticated app endpoints:

- `GET /api/v5/shared-folders?page=&pageSize=`
- `POST /api/v5/shared-folders`
- `GET /api/v5/shared-folders/{folderId}`
- `PATCH /api/v5/shared-folders/{folderId}`
- `DELETE /api/v5/shared-folders/{folderId}`
- `PUT /api/v5/shared-folders/{folderId}/share`
- `DELETE /api/v5/shared-folders/{folderId}/share`

Public share endpoint:

- `GET /api/v5/shared-folders/public/{shareId}`

The app should treat missing share state as unpublished, matching single-artifact shares.

## Frontend Behavior

- Files can keep Projects, Docs, Images, Audio, and Bookmarks as browsing surfaces.
- Shared Folder creation should start from multi-select or project actions, not from a new top-level artifact type.
- Folder item previews should reuse existing artifact preview components.
- The public share viewer should use a folder-specific route and not overload single-artifact `/s/{shareId}` routes.

## MCP Behavior

MCP clients should use Shared Folder tools whenever the user asks to publish or share multiple files together. Memory publishing remains for knowledge records; single-artifact sharing remains for one file.

See `docs/artifacts/shared-folders-mcp.md` for tool-level instructions.
