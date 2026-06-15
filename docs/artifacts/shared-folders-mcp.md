# Shared Folder MCP Contract

The Ditto MCP server should expose Shared Folder tools so agents can publish multiple files behind one link without pretending the files are one memory.

## Tool Selection Rules

- Use Shared Folder tools when the user asks to share, publish, bundle, export, or send multiple files together.
- Use memory tools when the user asks to remember knowledge, summarize work, or save context.
- Use single-artifact share tools when the user asks to publish one existing file.
- Do not publish an entire live project directory unless the user explicitly selects those files. Shared Folders are snapshots.

## Proposed Tools

### create_shared_folder

Creates an unpublished folder snapshot.

Input:

```json
{
  "title": "Week in review",
  "description": "Optional public description",
  "items": [
    {
      "artifactId": "artifact-id",
      "agentId": "main",
      "title": "index.html",
      "sortOrder": 0
    },
    {
      "filename": "notes.md",
      "contentType": "text/markdown",
      "contentBase64": "IyBOb3Rlcw==",
      "sizeBytes": 7,
      "sortOrder": 1
    }
  ]
}
```

Output:

```json
{
  "id": "folder-id",
  "title": "Week in review",
  "published": false,
  "items": []
}
```

Large uploaded items may return upload instructions. The MCP client must complete required uploads before publishing.

### publish_shared_folder

Publishes a folder and returns `/f/{shareId}`.

Input:

```json
{
  "folderId": "folder-id"
}
```

Output:

```json
{
  "folderId": "folder-id",
  "shareId": "abc123",
  "published": true,
  "publicUrl": "https://share.heyditto.ai/f/abc123"
}
```

### update_shared_folder

Updates title, description, order, or item set. Updating a published folder should refresh the shared snapshot intentionally.

### list_shared_folders

Lists folders the user created through the app or MCP.

### unpublish_shared_folder

Disables the public URL without deleting source artifacts or folder metadata.

## Safety Requirements

- Before publishing, summarize the files being shared and make clear it is a public link.
- Preserve exact filenames unless the user asks to rename them.
- Never include hidden/system files by directory inference. Only selected or explicitly supplied files belong in the snapshot.
- Do not use memory publishing as a fallback for multi-file shares once Shared Folder tools are available.
