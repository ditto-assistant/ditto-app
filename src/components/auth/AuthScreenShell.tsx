import { JSX, splitProps } from "solid-js"
import { cn } from "@/lib/utils"

type AuthScreenShellProps = {
  children: JSX.Element
  class?: string
  panelClass?: string
}

export function AuthScreenShell(props: AuthScreenShellProps) {
  const [local] = splitProps(props, ["children", "class", "panelClass"])

  return (
    <div
      class={cn(
        "relative flex min-h-dvh w-full justify-center overflow-y-auto bg-background px-4 py-6 text-foreground sm:px-6",
        local.class
      )}
      style={{
        background: "var(--app-background, var(--background))",
        "background-attachment": "fixed",
      }}
    >
      <div
        class="pointer-events-none fixed inset-0 opacity-70"
        style={{ background: "var(--glass-sheen)" }}
        aria-hidden="true"
      />
      <div
        class={cn(
          "glass-panel relative z-10 my-auto w-full max-w-md overflow-hidden rounded-lg border shadow-[0_24px_70px_-48px_color-mix(in_oklch,var(--foreground)_45%,transparent)]",
          local.panelClass
        )}
      >
        {local.children}
      </div>
    </div>
  )
}

type AuthPanelHeaderProps = {
  icon?: JSX.Element
  title: JSX.Element
  description?: JSX.Element
}

export function AuthPanelHeader(props: AuthPanelHeaderProps) {
  return (
    <header class="glass-chrome border-b px-6 py-6 text-center sm:px-8">
      {props.icon && (
        <div class="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-border/55 bg-[color:var(--glass-control)] text-primary shadow-[inset_0_1px_0_var(--glass-highlight)]">
          {props.icon}
        </div>
      )}
      <h1 class="text-2xl font-semibold leading-tight text-foreground">
        {props.title}
      </h1>
      {props.description && (
        <p class="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
          {props.description}
        </p>
      )}
    </header>
  )
}
