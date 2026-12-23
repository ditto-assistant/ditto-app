type DocxPreviewOptions = Parameters<
  typeof import("docx-preview").renderAsync
>[3]

export async function renderDocxPreview(
  data: Blob,
  bodyContainer: HTMLElement,
  styleContainer: HTMLElement,
  options: DocxPreviewOptions
) {
  const { renderAsync } = await import("docx-preview")
  return renderAsync(data, bodyContainer, styleContainer, options)
}
