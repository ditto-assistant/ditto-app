# Release notes and app updates

Update required and opted-in What's New notifications use the V2 notification store and shared top drawer. `UpdateNotification.tsx` publishes the events; the notification drawer performs `applyUpdate()` so composer drafts still flush before activation. Required updates stay actionable until applied regardless of notification preferences.

App update notifications (`app_updates`) are disabled by default and opt-in under Settings → Notifications. When opted in, Ditto notifies only once a release's What's New JSON is available, showing a short blurb extracted from `versions/<version>.json` (`releaseNotesBlurb.ts`) alongside the "See what changed" action that opens that exact version. Generic pre-reload "Update available" and no-notes notices are skipped; if a release ships before its notes merge, the version is remembered until its notes arrive. Publishing a notification does not mark its release notes read. Opening the notes acknowledges the version locally and through the existing preferences API.

`WhatsNew.tsx` is a single `DialogContent` host mounted beside the notification host. It has its own loading and error boundaries. Settings → About uses the same `VersionSection` renderer for historical notes.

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

This user-initiated action opens the selected release in the top drawer. Do not trigger the drawer automatically on app startup; publish an update notification instead.

## Check the flow

Verify ready → Later → reopen → Update now, required updates, and update completion after reload. Confirm one installed-version notification, preserved drafts, correct historical version content, keyboard close and focus return, and readable narrow-screen scrolling. The shared renderer must not contain decorative emoji, and release-note loading must never replace the app shell.
