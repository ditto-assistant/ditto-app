# Create Release Notes for HeyDitto

You are tasked with creating release notes for a new version of HeyDitto.

## Instructions

1. **Check current version in `package.json`**

2. **Check branch changes against main**
   - Run: `git diff main --name-only` to identify what changed
   - Run: `git log main..HEAD --oneline` to see commit messages

3. **Bump version in `package.json`**
   - Increment version appropriately (e.g., from 0.17.4 to 0.18.0)
   - Minor version (0.X.0) for new features and significant improvements
   - Patch version (0.0.X) for bug fixes and small improvements

4. **Generate WhatsNew version file**
   - Run: `bun run generate:whats-new`
   - This creates a new JSON data file at `src/components/WhatsNew/versions/<version>.json` (e.g. `0.18.0.json`)
   - Nothing else needs wiring up — `versionsList.ts` discovers the JSON automatically

5. **Edit the newly generated JSON file**
   - Shape: `{ "sections": [{ "title": ..., "features": [{ "type": "new" | "improved" | "fixed", "title": ..., "description": ... }] }] }` (see `src/components/WhatsNew/versions/schema.ts`)
   - Focus on user-facing changes and benefits
   - Create user-friendly descriptions of visual updates or features
   - Organize into relevant sections:
     - **New Features**: Brand new capabilities
     - **Major Improvements**: Significant enhancements to existing features
     - **Bug Fixes & Polish**: Bug fixes and UI refinements
     - **Developer Experience**: Technical improvements (optional)
   - For **patch releases** (0.0.X): include a "Highlights from 0.X" section that calls out the major features from the current minor version, so users who missed the minor release still see what's new
   - Avoid technical implementation details in release notes
   - Use the previous versions' JSON files as reference for tone and style

6. **Format code**
   - Run: `bun run format`

7. **Check for unused dependencies and lint**
   - Run: `bun run knip` to check for unused dependencies, exports, and types
   - Run: `bun run lint` to check for linting issues (uses oxlint)

8. **Stage all changes**
   - Run: `git add .`

9. **Create descriptive commit**
   - If no files are staged, prompt the user
   - Do not mention Claude in the commit message
   - Use format like: "Release v0.18.0: Read Aloud, Memory Links, and major UI improvements"

## Release Notes Guidelines

- **User-Centric**: Describe what the user can now do, not what the code does
- **Clear Benefits**: Explain why the change matters to users
- **Avoid Jargon**: Use simple language that any user can understand
- **Group Logically**: Organize related changes together
- **Be Concise**: Keep descriptions to 1-2 sentences maximum
- **Highlight Impact**: Lead with the most impactful changes

## Example Feature Descriptions

Good:

- "HeyDitto can now read messages aloud! Look for the speaker icon on messages to hear responses in natural-sounding speech."

Bad:

- "Implemented text-to-speech API integration with audio streaming support"

Good:

- "The model selector has been completely redesigned with a Spotify-inspired interface"

Bad:

- "Refactored ModelDropdown component to use new CSS Grid layout"
