import { createEffect } from "solid-js"
import { useFormStatus } from "solid-js/web"
import { getPlatformInfo } from "@/lib/platform"
import { ModalButton } from "./ModalButton"

interface SubmitButtonProps
  extends Omit<ComponentProps<typeof ModalButton>, "children"> {
  submittingText?: string
  submitText?: string
  enableKeyboardShortcut?: boolean
}

export const SubmitButton: Component<SubmitButtonProps> = ({
  submittingText = "Submitting...",
  submitText = "Submit",
  variant = "default",
  className = "",
  enableKeyboardShortcut = true,
  ...props
}) => {
  const { pending } = useFormStatus()
  const { isMobile } = getPlatformInfo()

  createEffect(() => {
    if (isMobile || !enableKeyboardShortcut) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault()
        const form = (e.target as HTMLElement).closest("form")
        form?.requestSubmit()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [enableKeyboardShortcut, isMobile])

  return (
    <ModalButton
      type="submit"
      variant={variant}
      isLoading={pending}
      disabled={pending}
      className={`submit-button ${className}`}
      {...props}
    >
      {pending ? submittingText : submitText}
      {!isMobile && enableKeyboardShortcut && (
        <span className="shortcut-hint">⌘↵</span>
      )}
    </ModalButton>
  )
}
