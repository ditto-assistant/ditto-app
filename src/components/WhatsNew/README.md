# Release notes and app updates

Update available, update required, and update completed events use the V2 notification store and shared top drawer. `UpdateNotification.tsx` publishes the events; the notification drawer performs `applyUpdate()` so composer drafts still flush before activation. Required updates stay actionable until applied.

After a successful installation, `updateService.ts` emits `UPDATE_COMPLETED` with the installed version. The resulting notification opens that exact version. Publishing a notification does not mark its release notes read. Opening the notes acknowledges the version locally and through the existing preferences API.

`WhatsNew.tsx` is a single `DialogContent` host mounted beside the notification host. It has its own loading and error boundaries. Settings → About uses the same `VersionSection` renderer for historical notes.

## Add a release

1. Follow the release notes skill to select an authorized version and update `package.json`.
2. Run `bun run generate:whats-new`. The generator refuses to overwrite an existing version.
3. Edit `src/components/WhatsNew/versions/Vx_xx_x.tsx`. Use the shared `Section` and `VersionSection` types and components, with Solid's `<For>` control flow.
4. Write short user-facing headings and descriptions. Use `new`, `improved`, and `fixed` for the plain category labels. Do not add decorative emoji or independent per-release styling.
5. `versionsList.ts` discovers files automatically with `import.meta.glob`. No manual registration is needed.

The shared `VersionTemplate.tsx` and `WhatsNew.css` render every historic and future version consistently with V2.

## Open a version

```tsx
import { openWhatsNewVersion } from "@/components/WhatsNew/whatsNewState"

openWhatsNewVersion("0.42.0")
```

This user-initiated action opens the selected release in the top drawer. Do not trigger the drawer automatically on app startup; publish an update notification instead.

## Check the flow

Verify ready → Later → reopen → Update now, required updates, and update completion after reload. Confirm one installed-version notification, preserved drafts, correct historical version content, keyboard close and focus return, and readable narrow-screen scrolling. The shared renderer must not contain decorative emoji, and release-note loading must never replace the app shell.
