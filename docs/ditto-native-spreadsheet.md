# Ditto-owned spreadsheet editor

The editor is implemented in Solid and semantic HTML, with Ditto-owned layout, selection, keyboard interactions, data operations and AI review. No external editor engine or new dependency was added in this pass. Existing ExcelJS and formula parser utilities remain for file exchange and calculation.

## Current browser workflow

- XLSX import/export, multiple worksheets, local drafts and explicit Library saves.
- Format/Data/View tool groups; desktop tools wrap and mobile tools swipe horizontally.
- Cell/range navigation, drag and Shift selection, keyboard navigation, TSV copy/paste and undo/redo.
- Relative formula fill down/right with absolute-reference and quoted-string preservation.
- Fonts, font sizes, bold/italic/underline, number formats, colors, alignment and wrapping.
- Find, filters, sorting supported ordinary ranges, column resizing and first-row freezing.
- Editable dropdown validation; literal list rules are checked before typing, paste and AI patches.
- Selection count/sum/average and grouped summaries into separate editable worksheets. These summaries are snapshots, not live pivot tables.
- AI proposals with before/after review and apply/undo.
- New/imported workbooks use separate draft identities and save as copies rather than overwrite the original.

## Outstanding parity work

Do not call this Google Sheets parity. Remaining work includes charts, configurable live pivots, conditional-format rule UI, comprehensive validation types, formula-aware structural insert/delete and sorting, arbitrary multi-row/column freezing, virtualized large sheets, server version history, concurrent co-editing, comments and protection UI, richer print/export fidelity and broader accessibility acceptance. Row/column operations and sorting reject formula-bearing ranges where reference preservation is not implemented. Current bounds are 5,000 rows, 100 columns, 100,000 populated cells and 20 MB import.

## Verification

20 workbook operation, engine and legacy recovery tests; typecheck and production build. Live checks on localhost:3000 cover formula fills and undo, address/range selection, find, dropdown edits, grouped summaries and persisted fixture reopening. Phone viewport containment checked at 390px. Actual normal-browser download remains an acceptance task.
