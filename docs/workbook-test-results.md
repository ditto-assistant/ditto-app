# Spreadsheet regression test results

## Automated verification

- 40 passing spreadsheet tests across workbookEngine, workbookOperations, legacyWorkbookSnapshot and workbookRegression.
- 148 passing existing Library and file-preview tests across V2FilePreview, V2FilesDirectory, V2FileDirectoryTree, v2FilesState and v2FilePreviewChrome.
- Total: 188 tests in nine selected files. This is not a full-repository test run.
- Full application typecheck passes; scoped lint has zero warnings/errors; production build and service-worker generation pass.

## Bugs found and fixed

1. Relative formula fill changed function names such as `LOG10 (A1)` when whitespace preceded the opening parenthesis. Function and sheet qualifiers now retain their spelling.
2. Internal clipboard round trips and explicitly quoted typing converted text such as `=not a formula` and `001234` into formulas or numbers. Literal intent is now carried through clipboard parsing and workbook edits. XLSX export/reopen tests distinguish literal text from actual formulas.
3. Undo restored frozen-pane workbook data but left the visual frozen row enabled. Undo/redo now synchronize the active sheet and frozen-row visual state with the restored model.

## Live localhost:3000 checks

- Explicit literal formula typing, actual clipboard copy/paste and undo.
- 18pt font formatting renders at 24 CSS pixels; undo restores original formatting.
- Keyboard column resize increases width from 112px to 119px; undo restores the model.
- Freeze toggle, undo and redo agree with the rendered frozen-row class.
- Budget/Transactions switching preserves the expected Budget total of -270.
- Tab and Shift+Tab move B2 -> C2 -> B2.
- A new workbook draft accepts an edit; reopening the original URL still shows Category, both original sheets, and the original total rather than the draft edit.
- Test edits to the original fixture were undone. No Library writes or commits were made during these live checks.

## Remaining acceptance boundaries

Normal-browser file download, broad mobile touch interaction, concurrent collaboration and complete Excel fidelity are not established by these tests. The existing Library test environment prints harmless unimplemented scrollTo messages; its selected tests all passed.

## Independent public XLSX corpus (latest run)

All seven pinned Apache POI XLSX fixtures now pass import/export/reopen checks. The latest selected suite reports **208 passing tests in 10 files**: 60 spreadsheet checks and 148 Library/file-preview checks. No expected failures remain. Typecheck, scoped lint and production build pass.

Fixed in this pass:

- Expression-defined names were discarded on import. They now survive model copies, local persistence and export; simple table-column references resolve to current sheet cells.
- TEXT now respects the 1904 calendar, fractional seconds and abbreviated a/p case. DATE/YEAR/MONTH/DAY respect both calendars.
- Styled empty cells and merged-cell text access could crash the live renderer. Safe text access covers every imported fixture cell.
- Creating an import draft triggered restoration that overwrote the imported file with a blank workbook. Draft adoption is now batched and cancels stale restoration.

Additional checks compare all non-error stored formula results in the budget/date fixtures, verify budget edits and exported cached totals, retain names through model restoration, and bound circular expression names.

Live localhost:3000 verification: imported simple-monthly-budget.xlsx; E4 displayed 2336; changing C11 from 800 to 1000 changed E4 to 2536; undo restored 2336. The original Library workbook was reopened afterward. No cloud saves or commits were made. Browser file-chooser automation took several minutes per interaction; application import latency was not independently measured. Screenshot: /private/tmp/ditto-budget-fixture-verified.png.

Remaining boundaries: all structured-reference variants, advanced calendar functions, charts/macros and complete OOXML fidelity are not established by this corpus. This is not a full-repository test run.
