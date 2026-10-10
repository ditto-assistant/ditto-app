# Published document QA fixtures

`manifest.json` records exact download URLs and SHA-256 hashes.

The five Word files come from Apache POI's document test suite at revision
`ae62bb5116b9aee19ebd5834e3a82066132c9f7f`. Full upstream license and notice files
are retained as `POI-LICENSE` and `POI-NOTICE`.

`commonmark-0.31.2.json` is the official CommonMark 0.31.2 example corpus (652
examples). `CommonMark-LICENSE` retains the specification license. The regression
suite currently selects 26 examples across 13 sections, running both the legacy
Markdown codec and rich editor against published expected HTML and reopening the
serialized result. This is sample coverage, not a claim of full CommonMark
conformance.

Word tests independently compare every body text run against the parsed document,
compare synchronous and asynchronous parsing, edit an eligible paragraph, reopen
it, and verify that every ZIP entry other than `word/document.xml` is unchanged.
Protected documents are parsed but never edited.
