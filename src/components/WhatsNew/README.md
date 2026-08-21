# App Update System

This directory contains components related to the app update notification system and the "What's New" feature that shows users what has changed in each version.

## Features

1. **Update Notifications**: Users are notified when a new version is available
2. **Forced Updates**: For outdated versions causing lazy loading errors
3. **What's New Dialog**: Shows version change details after updating
4. **Version-specific Content**: Each version's notes live in a JSON data file

## How It Works

Release notes are plain JSON data files, one per version, in the `versions`
directory (e.g. `versions/0.42.0.json`). `versionsList.ts` discovers them with
a non-eager `import.meta.glob`, so each version stays its own lazy-loaded
chunk and no registry needs manual updating. A single shared component
(`versions/VersionNotesView.tsx`) lazy-loads a version's JSON, validates it
against the Zod schema in `versions/schema.ts` (dev/test builds only), and
renders it with the components in `versions/VersionTemplate.tsx` — the only
rendering code in the system.

## How to Add a New Version

1. Confirm semantic-release has already bumped `package.json` to the released
   version. Do not change it as part of the release-notes PR.

2. Run the generator:

   ```sh
   bun run generate:whats-new
   ```

   This scaffolds `src/components/WhatsNew/versions/<version>.json`.

3. Edit the JSON with real, user-facing notes:

   ```json
   {
     "sections": [
       {
         "title": "Section Title",
         "features": [
           {
             "type": "new",
             "title": "Feature Title",
             "description": "Feature description"
           }
         ]
       }
     ]
   }
   ```

   `type` is one of `"new"`, `"improved"`, or `"fixed"`.

4. Format and lint:

   ```sh
   bun run format && bun run lint
   ```

5. Commit. Nothing else needs updating — the glob picks the file up
   automatically, and `versions/schema.test.ts` validates every JSON file in
   CI.

There is also an automated path: `.github/workflows/release-notes.yml` runs on
runs after the main release/deploy workflow and opens a release-notes PR for
the version semantic-release wrote to `package.json`.

## Testing the What's New Dialog

To test the What's New dialog for a specific version:

1. Import the `useWhatsNew` hook:

```tsx
import useWhatsNew from "@/hooks/useWhatsNew"
```

2. Use the hook and call the `openWhatsNew` function with the version you want to display:

```tsx
const { openWhatsNew } = useWhatsNew()

// Later in your code:
openWhatsNew("1.2.3") // Shows the What's New dialog for version 1.2.3
```

## Architecture

- `updateService.ts`: Core service that handles service worker registration, update detection, and notification
- `UpdateNotification.tsx`: Visual component that shows update notifications
- `WhatsNew.tsx`: Main component that manages the What's New dialog
- `useWhatsNew.tsx`: Hook to control the What's New dialog
- `useLazyLoadErrorHandler.tsx`: Hook that provides error boundaries for lazy loading errors
- `versionsList.ts`: Glob-based discovery of version JSON files; exports the sorted version list
- `versions/<x.y.z>.json`: Per-version release-notes data
- `versions/schema.ts`: Zod schema for the JSON files (+ `schema.test.ts` validating all of them)
- `versions/VersionNotesView.tsx`: Shared lazy component that loads and renders a version's JSON
- `versions/VersionTemplate.tsx`: Section/feature rendering components
- `scripts/generate-whats-new.ts`: Scaffolds a new version JSON (`bun run generate:whats-new`)
- `scripts/migrate-whats-new-to-json.ts`: One-shot codemod that converted the legacy per-version TSX files to JSON
