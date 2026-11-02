---
name: create-release-notes
description: Use when creating HeyDitto release notes, bumping the app version, generating WhatsNew version files, or turning branch changes into user-facing update notes for ditto-app.
---

# Create Release Notes

Use this skill to prepare HeyDitto app release notes from the current branch.

## Workflow

1. Read the current version in `package.json`.
2. Inspect branch changes against `main`:
   - `git diff main --name-only`
   - `git log main..HEAD --oneline`
   - Also check unstaged changes with `git status --short`.
3. Choose the version bump:
   - Patch for bug fixes and small improvements.
   - Minor for new features or significant user-facing improvements.
   - Follow an explicit user-requested bump when provided.
4. Update `package.json`.
5. Run `bun run generate:whats-new`.
6. Edit the generated `src/components/WhatsNew/versions/Vx_xx_xx.tsx`.
7. Format and validate:
   - `bun run format`
   - `bun run knip`
   - `bun run lint`
   - Run typecheck/build if the release notes or nearby changes touch TypeScript behavior.
8. Stage and commit only when the user explicitly asks for packaging or a PR.

## Release Note Content

- Write for users, not implementers.
- Lead with what users can now do or what feels better.
- Avoid technical details, internal component names, and API jargon.
- Keep each description to one or two concise sentences.
- Do not add decorative emoji to headings, feature labels, or descriptions. Use the shared V2 release note renderer; it supplies plain category labels for every version.
- Never include dev-facing changes, internal tooling, staging behavior, API plumbing, test infrastructure, build fixes, developer UX improvements, or maintainer-only changes in user release notes.
- Bug fixes must describe problems users could already experience in shipped functionality. Do not list fixes for bugs introduced and fixed within the same unreleased feature branch; treat those as launch polish or omit them.
- If a change only helps test, ship, stage, debug, integrate, or maintain the app, omit it from user-facing release notes.
- Group changes under useful sections:
  - `New Features`
  - `Major Improvements`
  - `Bug Fixes & Polish`
- For patch releases, include a `Highlights from 0.X` section so users who missed the minor release still see the larger changes from that minor version.

## Style

Good:

- "HeyDitto can now read messages aloud. Use the speaker icon on a message to hear the response in a natural voice."
- "The file viewer is calmer and easier to edit, with fewer metadata details competing with the document."

Bad:

- "Implemented text-to-speech API integration with audio streaming support."
- "Refactored ArtifactsModal and added contentEditable markdown conversion."

## Notes

- `bun run generate:whats-new` fails if the target version file already exists. If that happens, inspect the existing file and update it directly.
- Use previous files in `src/components/WhatsNew/versions/` for structure and tone.
- If a command needs multiline text, write the body to a temporary file and pass a file path when supported.
