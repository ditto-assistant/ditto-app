# Preserved study assets

This archive preserves the unique visual assets and their supporting metadata,
export scripts, historical PR drafts and validation logs from the task's ignored
scratch folder and chat-owned visualization folder. Original sources remain in
place. Nothing was deleted.

`manifest.json` maps every included original file to committed bytes and records
its size and SHA-256. Identical assets already committed elsewhere in `review/`
are referenced there; new unique content lives under `app-scratch/` or
`task-visualizations/`. The two excluded files are explicitly listed operational
inventory/process-control scratch, not design assets. Dependencies, credentials
and reproducible builds are outside the asset scope.

From the app clone, verify recovery with:

```sh
python3 src/mockups/sets/agent-avatars/review/archive/preserve_assets.py --check
```

To restore an original scratch file, copy the manifest's `stored` file to
`.tmp/<path>` for `app-scratch` entries. For visualization entries, copy it to a
chosen visualization folder at `<path>`. Some original recording metadata and
export scripts contain absolute task paths; adjust those paths when restoring
into another workspace. The raw frame bytes are preserved unchanged.

Earlier cropped captures can restart CSS loops. Their GIFs and frame sequences
are scene references, not proof of continuous animation timing. The final native
recording attempt was blocked by browser automation stalls. Incomplete log files
are preserved as incomplete; use the set README and Jira for validation scope.

The accepted direction and implementation status are tracked in DITTO-1491,
DITTO-1527 and DITTO-203. The original ten directions are preserved for reference;
Paper family is the selected direction.
