import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { describe, expect, it } from "vitest"
import {
  DocxValidationError,
  editDocxParagraphs,
  parseDocx,
  parseDocxAsync,
  preflightDocxZip,
  validateDocxFileAsync,
  validateDocxFilename,
} from "./docx"

const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`

const relationships = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/guide" TargetMode="External"/>
  <Relationship Id="rImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`

const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Quarterly Report</w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">Hello </w:t></w:r><w:hyperlink r:id="rLink"><w:r><w:rPr><w:u/></w:rPr><w:t>guide</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Nested item</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Table cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    <w:p><w:r><w:br w:type="page"/><w:t>Second page</w:t><w:drawing><a:blip r:embed="rImage"/></w:drawing></w:r></w:p>
  </w:body>
</w:document>`

const fixture = (
  overrides: Record<string, Uint8Array> = {},
  xml = documentXml
) =>
  zipSync({
    "[Content_Types].xml": strToU8(contentTypes),
    "word/document.xml": strToU8(xml),
    "word/styles.xml": strToU8("<styles>untouched</styles>"),
    "word/numbering.xml": strToU8(
      '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num></w:numbering>'
    ),
    "word/header1.xml": strToU8(
      '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Header</w:t></w:r></w:p></w:hdr>'
    ),
    "word/footer1.xml": strToU8(
      '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Footer</w:t></w:r></w:p></w:ftr>'
    ),
    "word/_rels/document.xml.rels": strToU8(relationships),
    "word/media/image1.png": new Uint8Array([137, 80, 78, 71, 13, 10]),
    ...overrides,
  })

describe("parseDocx", () => {
  it("inflates through the cancellable async production path", async () => {
    await expect(parseDocxAsync(fixture())).resolves.toMatchObject({
      editable: true,
    })
    const controller = new AbortController()
    controller.abort()
    await expect(
      parseDocxAsync(fixture(), controller.signal)
    ).rejects.toMatchObject({ name: "AbortError" })
  })

  it("rejects unsafe central-directory sizes before inflating", () => {
    const malicious = fixture().slice()
    const view = new DataView(malicious.buffer)
    let central = -1
    for (let offset = 0; offset <= malicious.length - 4; offset += 1) {
      if (view.getUint32(offset, true) === 0x02014b50) {
        central = offset
        break
      }
    }
    expect(central).toBeGreaterThanOrEqual(0)
    view.setUint32(central + 24, 21 * 1024 * 1024, true)
    expect(() => preflightDocxZip(malicious)).toThrow(/per-part limit/)
  })

  it("shares async package validation with upload surfaces", async () => {
    await expect(
      validateDocxFileAsync(
        new File([fixture().slice()], "safe.docx", {
          type: "application/octet-stream",
        })
      )
    ).resolves.toBeUndefined()
    await expect(
      validateDocxFileAsync(new File([new Uint8Array([1, 2, 3])], "bad.docx"))
    ).rejects.toThrow(/OOXML ZIP package/)
  })

  it("builds a local render model for Word structure", () => {
    const model = parseDocx(fixture())
    expect(model.editable).toBe(true)
    expect(model.headers[0]?.text).toBe("Header")
    expect(model.footers[0]?.text).toBe("Footer")
    expect(model.blocks.map((block) => block.type)).toEqual([
      "paragraph",
      "paragraph",
      "paragraph",
      "table",
      "pageBreak",
      "paragraph",
    ])
    const heading = model.blocks[0]
    expect(heading.type === "paragraph" && heading.paragraph.headingLevel).toBe(
      1
    )
    expect(
      heading.type === "paragraph" && heading.paragraph.runs[0]?.bold
    ).toBe(true)
    const linked = model.blocks[1]
    expect(linked.type === "paragraph" && linked.paragraph.runs[1]?.href).toBe(
      "https://example.com/guide"
    )
    const list = model.blocks[2]
    expect(list.type === "paragraph" && list.paragraph.listLevel).toBe(1)
    expect(list.type === "paragraph" && list.paragraph.ordered).toBe(false)
    const image = model.blocks.at(-1)
    expect(
      image?.type === "paragraph" && image.paragraph.image?.dataUrl
    ).toMatch(/^data:image\/png;base64,/)
  })

  it("blocks unsafe external relationship protocols", () => {
    const unsafeRels = relationships.replace(
      "https://example.com/guide",
      "javascript:alert(1)"
    )
    const model = parseDocx(
      fixture({ "word/_rels/document.xml.rels": strToU8(unsafeRels) })
    )
    const linked = model.blocks[1]
    expect(
      linked.type === "paragraph" && linked.paragraph.runs[1]?.href
    ).toBeUndefined()
  })

  it("rejects DTD and entity expansion before XML parsing", () => {
    const malicious = documentXml.replace(
      "<w:document",
      '<!DOCTYPE x [<!ENTITY boom "expanded">]><w:document'
    )
    expect(() => parseDocx(fixture({}, malicious))).toThrow(/DTD or entity/)
  })

  it("rejects traversal paths and macro packages", () => {
    expect(() =>
      parseDocx(fixture({ "../escape.xml": strToU8("<x/>") }))
    ).toThrow(/Unsafe DOCX package path/)
    expect(() =>
      parseDocx(fixture({ "word/vbaProject.bin": new Uint8Array([1]) }))
    ).toThrow(/Macro-enabled/)
  })

  it.each(["1", "true", "on"])(
    "respects enforced document protection (%s) with alternate XML prefixes",
    (enforcement) => {
      const bytes = fixture({
        "word/settings.xml": strToU8(
          `<x:settings xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><x:documentProtection x:edit="readOnly" x:enforcement="${enforcement}"/></x:settings>`
        ),
      })
      expect(parseDocx(bytes).editable).toBe(false)
      expect(() => editDocxParagraphs(bytes, [])).toThrow(/protection/)
    }
  )
  it.each(["0", "false", "off"])(
    "allows editing when document protection is disabled (%s)",
    (enforcement) => {
      const bytes = fixture({
        "word/settings.xml": strToU8(
          `<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:documentProtection w:edit="readOnly" w:enforcement="${enforcement}"/></w:settings>`
        ),
      })
      expect(parseDocx(bytes).editable).toBe(true)
    }
  )

  it.each([
    '<x:writeProtection x:hash="9oN7nWkCAyEZib1RomSJTjmPpCY="/>',
    '<x:writeProtection x:hashValue="9oN7nWkCAyEZib1RomSJTjmPpCY="/>',
    "<x:writeProtection/>",
  ])("keeps write-protected documents view-only (%s)", (protection) => {
    const bytes = fixture({
      "word/settings.xml": strToU8(
        `<x:settings xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${protection}</x:settings>`
      ),
    })
    const model = parseDocx(bytes)
    expect(model.editable).toBe(false)
    expect(model.editLimitation).toMatch(/write protection/)
    expect(() => editDocxParagraphs(bytes, [])).toThrow(/protection/)
  })

  it("allows a recommendation-only writeProtection setting", () => {
    const bytes = fixture({
      "word/settings.xml": strToU8(
        '<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:writeProtection w:recommended="true"/></w:settings>'
      ),
    })
    expect(parseDocx(bytes).editable).toBe(true)
  })

  it("makes unsupported complex content explicitly view-only", () => {
    const tracked = documentXml
      .replace("<w:body>", "<w:body><w:ins>")
      .replace("</w:body>", "</w:ins></w:body>")
    const model = parseDocx(fixture({}, tracked))
    expect(model.editable).toBe(false)
    expect(model.editLimitation).toMatch(/tracked changes/)
  })
})

describe("editDocxParagraphs", () => {
  it("updates ordinary paragraph text and preserves untouched package parts", () => {
    const before = fixture()
    const beforeEntries = unzipSync(before)
    const after = editDocxParagraphs(before, [
      { paragraphId: "p-0", text: "Updated safely" },
    ])
    const afterEntries = unzipSync(after)
    expect(strFromU8(afterEntries["word/document.xml"])).toContain(
      "Updated safely"
    )
    expect(afterEntries["word/styles.xml"]).toEqual(
      beforeEntries["word/styles.xml"]
    )
    expect(afterEntries["word/media/image1.png"]).toEqual(
      beforeEntries["word/media/image1.png"]
    )
    expect(parseDocx(after).plainText).toContain("Updated safely")
  })

  it("refuses edits to a complex view-only package", () => {
    const complex = fixture(
      {},
      documentXml.replace("<w:body>", "<w:body><w:sdt/>")
    )
    expect(() =>
      editDocxParagraphs(complex, [{ paragraphId: "p-0", text: "No" }])
    ).toThrow(DocxValidationError)
  })

  it("keeps mixed-run paragraphs read-only instead of flattening formatting", () => {
    const mixed = fixture(
      {},
      documentXml.replace(
        "<w:r><w:t>Nested item</w:t></w:r>",
        "<w:r><w:t>Nested </w:t></w:r><w:r><w:t>item</w:t></w:r>"
      )
    )
    expect(() =>
      editDocxParagraphs(mixed, [{ paragraphId: "p-2", text: "Flattened" }])
    ).toThrow(/outside the safe editor subset/)
  })
})

describe("validateDocxFilename", () => {
  it("rejects legacy and macro-enabled Word formats with actionable errors", () => {
    expect(validateDocxFilename({ name: "legacy.doc", type: "" })).toMatch(
      /Save the document as \.docx/
    )
    expect(validateDocxFilename({ name: "macro.docm", type: "" })).toMatch(
      /Macro-enabled/
    )
    expect(validateDocxFilename({ name: "safe.docx", type: "" })).toBe("")
  })
})

it("opens malformed optional Word settings conservatively as view-only", () => {
  const result = parseDocx(
    fixture({ "word/settings.xml": strToU8("<w:settings><broken>") })
  )
  expect(result.plainText).toContain("Quarterly Report")
  expect(result.editable).toBe(false)
  expect(result.editLimitation).toContain("unreadable editing protection")
  expect(result.warnings.join(" ")).toContain("settings could not be read")
})

it.each([
  ["external", "https://example.com/guide"],
  ["unsafe", undefined],
  ["internal", undefined],
])("preserves nested wrapper hyperlink metadata safely: %s", (kind, href) => {
  const rels =
    kind === "unsafe"
      ? relationships.replace(
          "https://example.com/guide",
          "javascript:alert(1)"
        )
      : kind === "internal"
        ? relationships.replace('TargetMode="External"', "")
        : relationships
  const xml = documentXml.replace(
    /<w:body>[\s\S]*<\/w:body>/,
    `<w:body><w:p><w:r><w:t>Before </w:t></w:r><w:sdt><w:sdtContent><w:hyperlink r:id="rLink"><w:r><w:t>guide</w:t></w:r></w:hyperlink></w:sdtContent></w:sdt><w:r><w:t> after</w:t></w:r></w:p></w:body>`
  )
  const model = parseDocx(
    fixture({ "word/_rels/document.xml.rels": strToU8(rels) }, xml)
  )
  const block = model.blocks[0]
  if (block.type !== "paragraph") throw new Error("Expected paragraph")
  expect(block.paragraph.text).toBe("Before guide after")
  expect(block.paragraph.runs).toHaveLength(3)
  expect(block.paragraph.runs[1]).toEqual({
    text: "guide",
    bold: false,
    italic: false,
    underline: false,
    ...(href ? { href } : {}),
  })
  expect(model.editable).toBe(false)
})

it("renders only the supported fallback of alternate inline content", () => {
  const xml = documentXml
    .replace(
      /<w:body>[\s\S]*<\/w:body>/,
      `<w:body><w:p><w:r><w:t>Before </w:t></w:r><mc:AlternateContent><mc:Choice Requires="w14"><w:r><w:t>new</w:t></w:r></mc:Choice><mc:Fallback><w:r><w:t>old</w:t></w:r></mc:Fallback></mc:AlternateContent><w:r><w:t> after</w:t></w:r></w:p></w:body>`
    )
    .replace(
      "<w:document ",
      '<w:document xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
    )
  const model = parseDocx(fixture({}, xml))
  const block = model.blocks[0]
  if (block.type !== "paragraph") throw new Error("Expected paragraph")
  expect(block.paragraph.text).toBe("Before old after")
  expect(block.paragraph.editable).toBe(false)
})

it("imports an AlternateContent image from its VML fallback", () => {
  const xml = documentXml
    .replace(
      /<w:body>[\s\S]*<\/w:body>/,
      `<w:body><w:p><mc:AlternateContent><mc:Choice Requires="w14"><w:r><w:drawing><wp:docPr descr="Logo"/><a:blip r:embed="rImage"/></w:drawing></w:r></mc:Choice><mc:Fallback><w:r><w:pict><v:shape alt="Logo"><v:imagedata r:id="rImage"/></v:shape></w:pict></w:r></mc:Fallback></mc:AlternateContent></w:p></w:body>`
    )
    .replace(
      "<w:document ",
      '<w:document xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:v="urn:schemas-microsoft-com:vml" '
    )
  const model = parseDocx(fixture({}, xml))
  const block = model.blocks[0]
  if (block.type !== "paragraph") throw new Error("Expected paragraph")
  expect(block.paragraph.image?.dataUrl).toMatch(/^data:image\/png;base64,/)
  expect(block.paragraph.image?.alt).toBe("Logo")
  expect(block.paragraph.editable).toBe(false)
})

it("does not import an unsupported AlternateContent choice without an image fallback", () => {
  const xml = documentXml
    .replace(
      /<w:body>[\s\S]*<\/w:body>/,
      `<w:body><w:p><mc:AlternateContent><mc:Choice Requires="w14"><w:r><w:drawing><a:blip r:embed="rImage"/></w:drawing></w:r></mc:Choice><mc:Fallback><w:r><w:t>No image fallback</w:t></w:r></mc:Fallback></mc:AlternateContent></w:p></w:body>`
    )
    .replace(
      "<w:document ",
      '<w:document xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" '
    )
  const model = parseDocx(fixture({}, xml))
  const block = model.blocks[0]
  if (block.type !== "paragraph") throw new Error("Expected paragraph")
  expect(block.paragraph.text).toBe("No image fallback")
  expect(block.paragraph.image).toBeUndefined()
})

it("iteratively traverses nested inline wrappers", () => {
  const depth = 256
  const xml = documentXml.replace(
    /<w:body>[\s\S]*<\/w:body>/,
    `<w:body><w:p>${"<w:smartTag>".repeat(depth)}<w:r><w:t>Deep text</w:t></w:r>${"</w:smartTag>".repeat(depth)}</w:p></w:body>`
  )
  const model = parseDocx(zipSync(unzipSync(fixture({}, xml)), { level: 0 }))
  const block = model.blocks[0]
  expect(block.type === "paragraph" && block.paragraph.text).toBe("Deep text")
})

it("rejects XML nesting beyond the safe parser depth with a domain error", () => {
  const depth = 2_000
  const xml = documentXml.replace(
    /<w:body>[\s\S]*<\/w:body>/,
    `<w:body><w:p>${"<w:smartTag>".repeat(depth)}<w:r><w:t>Deep text</w:t></w:r>${"</w:smartTag>".repeat(depth)}</w:p></w:body>`
  )
  const bytes = zipSync(unzipSync(fixture({}, xml)), { level: 0 })
  expect(() => parseDocx(bytes)).toThrow(DocxValidationError)
  expect(() => parseDocx(bytes)).toThrow(/nested XML/)
})

describe("real-world OOXML compatibility and hardening", () => {
  it("accepts ZIP directory entries while rejecting traversal directory entries", () => {
    const withDir = fixture({ "word/": new Uint8Array(0) })
    expect(parseDocx(withDir).plainText).toContain("Quarterly Report")

    const badDir = fixture({ "../word/": new Uint8Array(0) })
    expect(() => parseDocx(badDir)).toThrow(/Unsafe DOCX package path/)
  })

  it("allows clean chart workbooks under word/embeddings/ but rejects macro workbooks and OLE binaries", () => {
    const cleanWorkbook = zipSync({
      "[Content_Types].xml": strToU8(
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>'
      ),
      "xl/workbook.xml": strToU8("<workbook/>"),
    })
    const withChartWorkbook = fixture({
      "word/embeddings/Microsoft_Excel_Worksheet1.xlsx": cleanWorkbook,
    })
    expect(parseDocx(withChartWorkbook).plainText).toContain("Quarterly Report")

    const macroWorkbook = zipSync({
      "[Content_Types].xml": strToU8(
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/></Types>'
      ),
      "xl/vbaProject.bin": new Uint8Array([1, 2, 3]),
    })
    expect(() =>
      parseDocx(
        fixture({
          "word/embeddings/Microsoft_Excel_Worksheet1.xlsx": macroWorkbook,
        })
      )
    ).toThrow(/Macro-enabled/)

    const withOleBin = fixture({
      "word/embeddings/oleObject1.bin": new Uint8Array([1, 2, 3, 4]),
    })
    expect(() => parseDocx(withOleBin)).toThrow(/Macro-enabled and embedded/)

    const withLegacyXls = fixture({
      "word/embeddings/legacy.xls": new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]),
    })
    expect(() => parseDocx(withLegacyXls)).toThrow(/Macro-enabled and embedded/)

    const withZipDisguisedAsCsv = fixture({
      "word/embeddings/fake.csv": macroWorkbook,
    })
    expect(() => parseDocx(withZipDisguisedAsCsv)).toThrow(
      /Macro-enabled and embedded/
    )
  })

  it("skips embedded SVG images safely instead of rejecting the entire document", () => {
    const svgRels = relationships.replace("media/image1.png", "media/icon.svg")
    const withSvg = fixture({
      "word/_rels/document.xml.rels": strToU8(svgRels),
      "word/media/icon.svg": strToU8(
        '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>'
      ),
    })
    const model = parseDocx(withSvg)
    expect(model.plainText).toContain("Quarterly Report")
    const imageBlock = model.blocks.at(-1)
    expect(
      imageBlock?.type === "paragraph" ? imageBlock.paragraph.image : undefined
    ).toBeUndefined()
  })

  it("resolves valid relative relationship targets and rejects root escape", () => {
    const rels = relationships.replace(
      "media/image1.png",
      "../word/media/image1.png"
    )
    const model = parseDocx(
      fixture({ "word/_rels/document.xml.rels": strToU8(rels) })
    )
    const imageBlock = model.blocks.at(-1)
    expect(
      imageBlock?.type === "paragraph" && imageBlock.paragraph.image?.dataUrl
    ).toMatch(/^data:image\/png;base64,/)

    const wordRootedRels = relationships.replace(
      "media/image1.png",
      "word/media/image1.png"
    )
    const wordRootedModel = parseDocx(
      fixture({ "word/_rels/document.xml.rels": strToU8(wordRootedRels) })
    )
    const wordRootedImage = wordRootedModel.blocks.at(-1)
    expect(
      wordRootedImage?.type === "paragraph" &&
        wordRootedImage.paragraph.image?.dataUrl
    ).toMatch(/^data:image\/png;base64,/)

    const legacyRootedRels = relationships.replace(
      "media/image1.png",
      "/media/image1.png"
    )
    const legacyRootedModel = parseDocx(
      fixture({ "word/_rels/document.xml.rels": strToU8(legacyRootedRels) })
    )
    const legacyRootedImage = legacyRootedModel.blocks.at(-1)
    expect(
      legacyRootedImage?.type === "paragraph" &&
        legacyRootedImage.paragraph.image?.dataUrl
    ).toMatch(/^data:image\/png;base64,/)

    const badRootedRels = relationships.replace(
      "media/image1.png",
      "/../etc/passwd"
    )
    expect(() =>
      parseDocx(
        fixture({ "word/_rels/document.xml.rels": strToU8(badRootedRels) })
      )
    ).toThrow(/Unsafe DOCX package path/)

    const badRels = relationships.replace(
      "media/image1.png",
      "../../../etc/passwd"
    )
    expect(() =>
      parseDocx(fixture({ "word/_rels/document.xml.rels": strToU8(badRels) }))
    ).toThrow(/Unsafe DOCX package path/)
  })

  it("validates DOCX MIME files even when the filename lacks a .docx suffix", async () => {
    await expect(
      validateDocxFileAsync(
        new File([new Uint8Array([1, 2, 3])], "renamed-upload", {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        })
      )
    ).rejects.toThrow(/OOXML ZIP package/)
  })
})
