# Release notes and app updates

Required stale-chunk recovery updates use the V2 notification store and shared top drawer. `UpdateNotification.tsx` publishes only required recovery and active/failed activation states (`outdated`, `applying`, `applyError`); the notification drawer performs `applyUpdate()` so composer drafts still flush before activation. Required updates stay actionable until applied.

Waiting PWA/web service workers apply silently on safe resume: when a tab or installed PWA returns to `visible` after being hidden for at least 2 minutes and a newer worker is already waiting, `updateService.ts` activates it without showing an update toast, provided there are no unflushed drafts, active chat streams, active Live Mode sessions, open dialogs/popovers, or focused editable inputs (`AutoUpdateResumeGuard.tsx`), bounded by a per-version `sessionStorage` cooldown to prevent reload loops.

Routine app update notifications and the `app_updates` notification category have been removed. Ditto ships updates frequently, so release notes are read on demand in Settings -> Help & feedback -> About (or by opening `WhatsNew.tsx` directly) rather than pushed through update notifications. Any legacy `app_updates` preference row stored for existing accounts is safely ignored, and any stale `whats-new-pending-version` localStorage entry is cleared on mount.

`WhatsNew.tsx` is a single `DialogContent` host mounted beside the notification host. It has its own loading and error boundaries. Settings -> About uses the same `VersionSection` renderer for historical notes.

Release notes are plain JSON data files, one per version, in `versions/` (e.g. `versions/0.42.0.json`). `versionsList.ts` discovers them with a non-eager `import.meta.glob`, so each version stays its own lazy chunk. `versions/VersionNotesView.tsx` loads a version's JSON, validates it against `versions/schema.ts` in dev/test builds, and renders it with `versions/VersionTemplate.tsx`.

## Add a release

semantic-release owns the version: each qualifying merge to `main` pushes a `vX.Y.Z` tag. `.github/workflows/release-notes.yml` then opens a PR with the generated JSON for that version, which also sets `package.json` to it. To write notes by hand instead:

1. Run `bun run generate:whats-new`. It scaffolds `versions/<version>.json` for the version in `package.json` and refuses to overwrite an existing file.
2. Fill the JSON (shape in `versions/schema.ts`). Write short user-facing headings and descriptions. Use `new`, `improved`, and `fixed` for the plain category labels. Do not add decorative emoji.
3. `versions/schema.test.ts` validates every JSON file. No manual registration is needed.

## Open a version

```tsx
import { openWhatsNewVersion } from "@/components/WhatsNew/whatsNewState"

openWhatsNewVersion("0.42.0")
```

This user-initiated action opens the selected release in the top drawer. Do not trigger the drawer automatically on app startup or publish routine app update notifications.

## Check the flow

Verify required stale-chunk updates (`Update required`), update activation and failure recovery, preserved drafts, Settings -> About historical version content, keyboard close and focus return, and readable narrow-screen scrolling. Confirm routine `update-ready` and `update-completed` events publish no notifications. The shared renderer must not contain decorative emoji, and release-note loading must never replace the app shell.
