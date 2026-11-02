# Ditto Frontend Domain Context

## Surface Coordinator

The frontend Module that owns transitions between primary app surfaces. Its
Interface coordinates surface selection, active chat thread, Settings and
Memories tabs, return intent, and URL hydration without changing provider or
route lifetimes.

## Files

The user-facing primary Surface at `/files`. It exposes Docs, Projects, Images,
and Audio while retaining ownership of directory state and commands: category,
search query, results, selected artifact, editor/create/list view, project
opening, document creation, and the real device upload picker. Memories is a
folder within Files; it exposes Memories and Graphs while its existing
graph-scoped surfaces remain the data owners. Desktop sidebar and mobile
main-pane renderers are presentation Adapters over these real owners.

**Storage** is not an alias for this Surface. Use Storage only for the actual
storage provider, connection state, quota, or Settings destination (including
DittoStorage). Legacy `v2-storage-*` implementation class names do not define
product language and must not leak into visible navigation or headings.

## Conversation Surface

The mounted frontend Module containing conversation history, streaming rows,
scroll preservation, and the composer. Surface navigation must not remount it
or duplicate its transport and state.
