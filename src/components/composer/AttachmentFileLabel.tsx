import { formatFileSize } from "@/components/files/fileSize"

/** An attached file's name and size. A long name keeps its extension. */
export function AttachmentFileLabel(props: {
  file: { name: string; size: number }
}) {
  const split = () => {
    const dot = props.file.name.lastIndexOf(".")
    // A long "extension" is part of the name, as in "notes.final version".
    return dot > 0 && props.file.name.length - dot <= 6
      ? dot
      : props.file.name.length
  }
  return (
    <span class="composer-attachment-label" title={props.file.name}>
      <span class="composer-attachment-name">
        <span>{props.file.name.slice(0, split())}</span>
        <span>{props.file.name.slice(split())}</span>
      </span>
      <span class="composer-attachment-size">
        {formatFileSize(props.file.size)}
      </span>
    </span>
  )
}
