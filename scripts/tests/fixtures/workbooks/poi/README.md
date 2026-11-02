# Independent spreadsheet fixtures

These seven unmodified XLSX files come from Apache POI's spreadsheet regression corpus. This directory contains data only; no POI runtime or editor is installed. See `manifest.json` for pinned revision, individual download URLs and SHA-256 hashes. The upstream Apache license and notice are retained.

Coverage: numeric cells, SUM, shared formulas, date formatting, data validation, styles, merged cells, and a monthly budget with named table expressions.

`workbookFixtures.test.ts` runs actual import/export/reopen checks. Original cell and SUM expectations were inspected independently in the XLSX ZIP worksheet XML. Merge ordering is normalized; formula result caches are checked separately from formula expressions. This does not establish preservation of charts or all OOXML parts.

The previous expected failures are now ordinary passing tests. Expression names are preserved from workbook XML and through model copies; table-column references calculate from live cell values. TEXT honors the workbook date epoch. DATE/YEAR/MONTH/DAY also respect the selected calendar. All stored non-error formula results in the budget and date-format files are compared against calculations. Export/reopen preserves those files' cells, formats, validation and merge membership.

Additional regressions cover recalculation after edits, model restoration, circular expression names, quoted literals, fractional seconds, abbreviated a/p case, and styled empty cells that previously crashed the browser renderer.

This corpus does not establish support for every structured-reference syntax, every calendar function, charts, macros, or all OOXML metadata.
