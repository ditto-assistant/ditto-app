import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MoreHorizontalIcon,
} from "lucide-solid"
import { ComponentProps, splitProps } from "solid-js"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

function Pagination(props: ComponentProps<"nav">) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <nav
      role="navigation"
      aria-label="pagination"
      data-slot="pagination"
      class={cn("mx-auto flex w-full justify-center", local.class)}
      {...rest}
    />
  )
}

function PaginationContent(props: ComponentProps<"ul">) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <ul
      data-slot="pagination-content"
      class={cn("flex flex-row items-center gap-1", local.class)}
      {...rest}
    />
  )
}

function PaginationItem(props: ComponentProps<"li">) {
  return <li data-slot="pagination-item" {...props} />
}

type PaginationLinkProps = {
  isActive?: boolean
} & Pick<ComponentProps<typeof Button>, "size"> &
  ComponentProps<"a">

function PaginationLink(props: PaginationLinkProps) {
  const [local, rest] = splitProps(props, ["class", "isActive", "size"])
  const size = () => local.size ?? "icon"
  return (
    <a
      aria-current={local.isActive ? "page" : undefined}
      data-slot="pagination-link"
      data-active={local.isActive}
      class={cn(
        buttonVariants({
          variant: local.isActive ? "outline" : "ghost",
          size: size(),
        }),
        local.class
      )}
      {...rest}
    />
  )
}

function PaginationPrevious(
  props: Omit<ComponentProps<typeof PaginationLink>, "size">
) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <PaginationLink
      aria-label="Go to previous page"
      size="default"
      class={cn("gap-1 px-2.5 sm:pl-2.5", local.class)}
      {...rest}
    >
      <ChevronLeftIcon />
      <span class="hidden sm:block">Previous</span>
    </PaginationLink>
  )
}

function PaginationNext(
  props: Omit<ComponentProps<typeof PaginationLink>, "size">
) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <PaginationLink
      aria-label="Go to next page"
      size="default"
      class={cn("gap-1 px-2.5 sm:pr-2.5", local.class)}
      {...rest}
    >
      <span class="hidden sm:block">Next</span>
      <ChevronRightIcon />
    </PaginationLink>
  )
}

function PaginationEllipsis(props: ComponentProps<"span">) {
  const [local, rest] = splitProps(props, ["class"])
  return (
    <span
      aria-hidden
      data-slot="pagination-ellipsis"
      class={cn("flex size-9 items-center justify-center", local.class)}
      {...rest}
    >
      <MoreHorizontalIcon class="size-4" />
      <span class="sr-only">More pages</span>
    </span>
  )
}

export {
  Pagination,
  PaginationContent,
  PaginationLink,
  PaginationItem,
  PaginationPrevious,
  PaginationNext,
  PaginationEllipsis,
}
