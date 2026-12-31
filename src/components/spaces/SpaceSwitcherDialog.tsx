import { Building2, List } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  FLAG_COMPANY_CREATION_WHITELIST,
  FLAG_SPACE_TEMPLATES,
} from "@/api/features"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import { BrandIcon } from "@/components/shell/Brand"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies } from "@/hooks/useCompanies"
import { useFeature } from "@/hooks/useFeatures"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useUser } from "@/hooks/useUser"
import { useWorkspaceDirectory } from "@/hooks/useWorkspaceDirectory"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { createCopyFeedback } from "@/lib/createCopyFeedback"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { createHotkey } from "@/lib/hotkeys"
import {
  interfaceMotionEnabled,
  interfaceSpatialMotionAllowed,
} from "@/lib/interfaceMotion"
import { registerableKeyboardShortcut } from "@/lib/keyboardShortcuts"
import {
  captureDialogOpener,
  getModalReturnFocusDefault,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"
import { planTierDisplayName } from "@/lib/planTierNames"
import { serviceURL } from "@/lib/previewEnvironment"
import { queryData } from "@/lib/queryData"
import { getRecentSpaces, rememberSpace } from "@/lib/recentSpaces"
import { buildSpaceLink } from "@/lib/spaceLink"
import {
  hasBlockingSurfaceLeaveGuard,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import { toast } from "@/lib/toast"
import { todoSpaceSupported } from "@/lib/todoRoute"
import {
  type CloudGroup,
  cloudGroups,
  type CloudSpace,
  layoutCloud,
  layoutMatches,
  nestingLines,
  searchCloud,
} from "./spaceCloudLayout"
import { SpaceCloudEngine } from "./SpaceCloudEngine"
import "./SpaceSwitcher.css"

const CreateSpaceDialog = lazy(
  () => import("@/components/shell/CreateSpaceDialog"),
  { export: "CreateSpaceDialog" }
)

const COMPANY_TIER = 3
const RECENT_COUNT = 4
const VIEW_KEY = "ditto:space-switcher-view"
/** The new Space is on screen under the colour by now. */
const WASH_COVERED_MS = 230

function prefersList(): boolean {
  try {
    return localStorage.getItem(VIEW_KEY) === "list"
  } catch {
    return false
  }
}

function rememberView(list: boolean): void {
  try {
    localStorage.setItem(VIEW_KEY, list ? "list" : "cloud")
  } catch {
    // The choice still holds while the switcher is open.
  }
}

/** The colour of the Space fills the window from its bubble, then clears. */
function washFrom(
  color: string,
  from: { x: number; y: number; radius: number }
): void {
  const wash = document.createElement("div")
  if (typeof wash.animate !== "function") return
  wash.className = "space-cloud-wash"
  wash.setAttribute("aria-hidden", "true")
  wash.style.background = color
  wash.style.left = `${from.x}px`
  wash.style.top = `${from.y}px`
  document.body.append(wash)
  const cover = Math.hypot(window.innerWidth, window.innerHeight) / 36
  wash.animate(
    [
      { transform: `scale(${from.radius / 40})`, opacity: 1, offset: 0 },
      { transform: `scale(${cover})`, opacity: 1, offset: 0.55 },
      { transform: `scale(${cover})`, opacity: 0, offset: 1 },
    ],
    { duration: 480, easing: "cubic-bezier(0.4, 0, 0.3, 1)", fill: "forwards" }
  ).onfinish = () => wash.remove()
  window.setTimeout(() => wash.remove(), 900)
}

function SpaceMark(props: { space: CloudSpace; class?: string }): JSX.Element {
  return (
    <span
      class={["space-mark", props.class ?? ""]}
      style={{ background: props.space.color }}
      aria-hidden="true"
    >
      <Show when={props.space.graph.isMain} fallback={props.space.initials}>
        <BrandIcon name="memory-dropdown" />
      </Show>
    </span>
  )
}

export interface SpaceSwitcherDialogProps {
  /** Called when it is done; the owner then removes the component. */
  onClose: () => void
  /** The control it opened from: it grows from there and focus returns there. */
  opener?: () => HTMLElement | undefined
  /** Beside the sidebar control, or centred when a shortcut opened it. */
  anchor?: "sidebar" | "window"
  /** Say which Space it is now, where no visible control names it. */
  announce?: boolean
  /** Called after going somewhere else, so a phone can put the sidebar away. */
  onNavigate?: () => void
}

/**
 * The Space switcher: every Space the person can open as a cloud of bubbles,
 * one cloud for their own and one for each organization. The whole of it also
 * works from the search field, and as a plain list.
 */
export default function SpaceSwitcherDialog(
  props: SpaceSwitcherDialogProps
): JSX.Element {
  const t = useT()
  const { user: authUser } = useAuth()
  const directory = useWorkspaceDirectory()
  const surfaces = useSurfaceCoordinator()
  const companies = useCompanies()
  const user = useUser()
  const canSeeTodos = useFeature("todo_boards")
  const canSeeTemplates = useFeature(FLAG_SPACE_TEMPLATES)
  const hasCompanyCreationWhitelist = useFeature(
    FLAG_COMPANY_CREATION_WHITELIST
  )
  const phone = useMediaQuery("(max-width: 719px)")
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const touch = useMediaQuery("(pointer: coarse)")
  const still = () => untrack(reducedMotion) || !untrack(interfaceMotionEnabled)

  const instant = !interfaceSpatialMotionAllowed()

  const [stage, setStage] = createSignal<"cloud" | "create">("cloud")
  const [query, setQuery] = createSignal("")
  const [asList, setAsList] = createSignal(prefersList())
  const [highlighted, setHighlighted] = createSignal<string>()
  const [newName, setNewName] = createSignal("")
  // The dialog mounts its content when its turn comes, so what needs the sky
  // waits for it.
  const [sky, setSky] = createSignal<HTMLElement>()
  const [keyboardInset, setKeyboardInset] = createSignal(0)
  const recents = getRecentSpaces(untrack(authUser)?.uid)
  const opener = untrack(() => props.opener?.()) ?? captureDialogOpener()

  let engine: SpaceCloudEngine | undefined
  let closed = false
  // Handlers can run twice before a signal settles; this is always current.
  let lit: string | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLDivElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let inputRef: HTMLInputElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let canvasRef: HTMLCanvasElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let crownRef: HTMLDivElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let listRef: HTMLDivElement | undefined

  const groupName = (group: CloudGroup): string => {
    if (group.kind === "company") return group.label
    if (group.kind === "shared") return t(msg("Shared with me"))
    if (group.kind === "subscribed") return t(msg("Subscribed"))
    return t(msg("Personal"))
  }
  const groups = createMemo(() =>
    cloudGroups(directory.workspaces()).map((group) => ({
      ...group,
      label: groupName(group),
    }))
  )
  const spaces = createMemo(() => groups().flatMap((group) => group.spaces))
  const searching = () => query().trim() !== ""
  const matches = createMemo(() => searchCloud(groups(), query()))
  const matchIds = createMemo(() => new Set(matches().map((space) => space.id)))
  const spaceById = (id: string | undefined) =>
    spaces().find((space) => space.id === id)
  const current = () => spaceById(directory.activeWorkspace()?.alias)
  const chosen = () => spaceById(highlighted())
  const recentSpaces = createMemo(() =>
    recents
      .map(spaceById)
      .filter(
        (space): space is CloudSpace => !!space && space.id !== current()?.id
      )
      .slice(0, RECENT_COUNT)
  )
  const readOnly = (space: CloudSpace) =>
    !space.graph.isMain && !space.graph.canWrite

  const detail = (space: CloudSpace): string => {
    if (space.graph.isMain)
      return t(msg("Your own agents, chats, and memories"))
    const parts: string[] = []
    if (space.parentPath)
      parts.push(t(msg("Inside {{path}}"), { path: space.parentPath }))
    // A subscribed Space is known by its "@handle".
    else if (space.id.startsWith("@")) parts.push(space.id)
    else {
      const group = groups().find((entry) => entry.key === space.groupKey)
      if (group && group.label !== space.name) parts.push(group.label)
    }
    if (readOnly(space)) parts.push(t(msg("Read-only")))
    return parts.join(" · ")
  }
  const optionLabel = (space: CloudSpace): string =>
    [
      space.name,
      space.graph.isMain || space.parentPath || readOnly(space)
        ? detail(space)
        : "",
      space.id === current()?.id ? t(msg("Current Space")) : "",
    ]
      .filter(Boolean)
      .join(", ")

  const highlight = (id: string | undefined) => {
    lit = id
    setHighlighted(id)
    engine?.highlight(id, nestingLines(untrack(spaces), id))
  }

  const close = () => {
    if (closed) return
    closed = true
    props.onClose()
    // What opened it may have closed as well (a menu, a sidebar).
    queueMicrotask(() =>
      restoreFocusAfterModalClose(
        opener?.isConnected && !opener.closest("[inert], [aria-hidden='true']")
          ? opener
          : getModalReturnFocusDefault()
      )
    )
  }

  const openSpace = (space: CloudSpace, then?: () => void) => {
    if (closed) return
    const isCurrent = space.id === current()?.id
    if (isCurrent && !then) {
      close()
      return
    }
    const from =
      !untrack(asList) &&
      interfaceSpatialMotionAllowed() &&
      !hasBlockingSurfaceLeaveGuard()
        ? engine?.bubbleOnPage(space.id)
        : undefined
    if (from && !isCurrent) washFrom(space.color, from)
    const uid = authUser()?.uid
    const leaving = current()?.id
    // An unsaved draft may ask first; it asks once this is out of the way.
    runAfterSurfaceLeave(() => {
      if (!isCurrent) {
        track("graph_switcher", {
          action: "switch",
          readonly: !space.graph.canWrite,
        })
        directory.selectWorkspace(space.graph)
        if (leaving) rememberSpace(uid, leaving)
        rememberSpace(uid, space.id)
        if (props.announce)
          toast.success(t(msg("Switched to {{name}}"), { name: space.name }))
      }
      then?.()
    })
    if (from && !isCurrent) window.setTimeout(close, WASH_COVERED_MS)
    else close()
  }

  const openTodos = (space: CloudSpace) =>
    openSpace(space, () => {
      surfaces.openTodoBoard()
      props.onNavigate?.()
    })

  // FB-114: a link to send the Space's members. Personal Space is each
  // viewer's own and a subscribed Space (@handle) is not a membership.
  const canLink = (space: CloudSpace) =>
    !space.graph.isMain && !space.id.startsWith("@")
  const linkCopy = createCopyFeedback(4_000)
  const copyLink = async (space: CloudSpace): Promise<void> => {
    const link = buildSpaceLink(space.id)
    if (!link) return
    track("graph_switcher", { action: "copy_link" })
    await linkCopy.copy(link)
  }
  const linkResult = (space: CloudSpace) => {
    const link = canLink(space) && buildSpaceLink(space.id)
    const outcome = link ? linkCopy.outcome(link) : undefined
    if (outcome === "copied")
      return t(msg("Link copied. Only members of this Space can open it."))
    return outcome === "failed" ? t(msg("Failed to copy link")) : ""
  }

  const startNewSpace = (name = "") => {
    setNewName(name)
    setStage("create")
  }

  // The template gallery lives in Settings → Spaces & sharing → Templates.
  const openTemplates = () => {
    track("graph_switcher", { action: "from_template" })
    requestSettings("groups")
    props.onNavigate?.()
    close()
  }

  // One company each, for the top plan or an explicit per-person allowance.
  const companyLocked = () => {
    const hasTier =
      !user.isLoading &&
      !user.isPending &&
      effectivePlanTier(queryData(user)) >= COMPANY_TIER
    const hasCompany =
      !companies.isLoading &&
      !companies.isPending &&
      (queryData(companies)?.companies ?? []).some(
        (company) => company.kind === "company"
      )
    return !(hasTier || hasCompanyCreationWhitelist()) || hasCompany
  }
  const newCompany = () => {
    const locked = companyLocked()
    track("graph_switcher", { action: "new_company", locked })
    if (locked) {
      requestSettings()
      setSettingsSurfaceTab("usage")
      props.onNavigate?.()
    } else {
      window.open(serviceURL("admin"), "_blank", "noopener,noreferrer")
    }
    close()
  }

  const arrange = () => {
    if (!engine) return
    const found = untrack(matches)
    if (untrack(searching))
      engine.arrange(
        { places: layoutMatches(found), headings: [] },
        { clouds: false }
      )
    else
      engine.arrange(layoutCloud(untrack(groups), engine.aspect), {
        clouds: true,
      })
  }

  let looked = false
  let arrangedFor: { query: string; list: boolean } | undefined
  createEffect(
    () => ({
      groups: groups(),
      found: matches(),
      query: query().trim(),
      list: asList(),
      skyElement: sky(),
    }),
    ({ found, query: text, list, skyElement }) => {
      if (!skyElement?.isConnected || !canvasRef) return
      engine ??= new SpaceCloudEngine({
        sky: skyElement,
        canvas: canvasRef,
        crown: () => crownRef,
        phone: () => untrack(phone),
        still,
        onHighlight: highlight,
        onOpen: (id) => {
          const space = untrack(() => spaceById(id))
          if (space) openSpace(space)
          else engine?.release()
        },
        // On a phone the cloud needs the room the keyboard takes.
        onDragStart: () => {
          if (untrack(touch)) inputRef?.blur()
        },
      })
      const before = arrangedFor
      arrangedFor = { query: text, list }
      engine.measure()
      if (!found.length) {
        arrange()
        highlight(undefined)
        return
      }
      const here = untrack(current)?.id
      const previous = untrack(recentSpaces)[0]?.id
      const searched = before !== undefined && before.query !== text
      if (searched) {
        engine.stopCentring()
        highlight(text ? found[0].id : (previous ?? here ?? found[0].id))
      } else if (!lit || !found.some((space) => space.id === lit)) {
        // Opening on the last Space makes the shortcut and Enter go back.
        highlight(
          (untrack(phone) ? here : previous) ?? here ?? previous ?? found[0].id
        )
      } else highlight(lit)
      arrange()
      const lookAround = () =>
        engine?.lookAt(
          text ? lit : (here ?? lit),
          text || untrack(phone) ? undefined : previous
        )
      if (!looked) {
        looked = true
        lookAround()
        if (instant) engine.jumpToAim()
        else engine.pullBackFrom(here)
      } else if (searched) lookAround()
      else if (before && before.list !== list) engine.lookAt(lit)
    }
  )
  onCleanup(() => engine?.destroy())

  // The sky changes size with the window, the keyboard and the list.
  createEffect(sky, (element) => {
    if (!element || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      if (!engine?.measure()) return
      arrange()
      engine.lookAt(lit)
    })
    observer.observe(element)
    return () => observer.disconnect()
  })

  // An on-screen keyboard covers the search field at the bottom of a phone
  // unless the panel ends above it.
  createEffect(phone, (small) => {
    const viewport = window.visualViewport
    if (!small || !viewport) {
      setKeyboardInset(0)
      return
    }
    const measure = () =>
      setKeyboardInset(
        Math.max(
          0,
          Math.round(window.innerHeight - viewport.height - viewport.offsetTop)
        )
      )
    measure()
    viewport.addEventListener("resize", measure)
    viewport.addEventListener("scroll", measure)
    return () => {
      viewport.removeEventListener("resize", measure)
      viewport.removeEventListener("scroll", measure)
    }
  })

  // A long list keeps the highlighted row in sight.
  createEffect(
    () => (asList() ? highlighted() : undefined),
    (id) => {
      if (!id) return
      const row = [
        ...(listRef?.querySelectorAll<HTMLElement>("[data-space-row]") ?? []),
      ].find((element) => element.dataset.spaceRow === id)
      row?.scrollIntoView?.({ block: "nearest" })
    }
  )

  const move = (dx: number, dy: number) => {
    const order = matches()
    if (!lit) {
      highlight(order[0]?.id)
      return
    }
    if (asList()) {
      const index = order.findIndex((space) => space.id === lit)
      const next = Math.max(0, Math.min(order.length - 1, index + (dy || dx)))
      highlight(order[next]?.id)
      return
    }
    const next = engine?.neighbour(lit, dx, dy)
    if (!next) return
    highlight(next)
    engine?.reveal(next)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return
    if (event.target === crownRef) {
      const factor = { ArrowUp: 1.25, ArrowDown: 0.8 }[event.key]
      if (!factor) return
      event.preventDefault()
      engine?.stepZoom(factor)
      return
    }
    // Sideways keys edit what is typed; an empty field has nothing to edit.
    const inText = event.target === inputRef && !!inputRef?.value
    const step: [number, number] | undefined = {
      ArrowUp: [0, -1] as [number, number],
      ArrowDown: [0, 1] as [number, number],
      ArrowLeft: inText ? undefined : ([-1, 0] as [number, number]),
      ArrowRight: inText ? undefined : ([1, 0] as [number, number]),
    }[event.key]
    if (step) {
      event.preventDefault()
      move(...step)
    } else if (event.key === "Enter" && event.target === inputRef) {
      event.preventDefault()
      const space = spaceById(lit)
      if (space && matchIds().has(space.id)) openSpace(space)
      else if (searching()) startNewSpace(query().trim())
    }
  }

  // The shortcut that opens the switcher also closes it.
  createHotkey(
    () => registerableKeyboardShortcut("switch-workspace"),
    (event: KeyboardEvent) => {
      event.preventDefault()
      if (!event.repeat) close()
    },
    () => ({ ignoreInputs: false, enabled: stage() === "cloud" })
  )

  const optionId = (space: CloudSpace) =>
    `space-${asList() ? "row" : "bubble"}-${spaces().indexOf(space)}`
  const activeOption = () => {
    const space = chosen()
    return space && matchIds().has(space.id) ? optionId(space) : undefined
  }

  const setView = (list: boolean) => {
    rememberView(list)
    engine?.stopCentring()
    setAsList(list)
  }

  // It grows out of the control that opened it.
  const placeOrigin = (panel: HTMLElement) => {
    const from = opener?.getBoundingClientRect()
    const box = panel.getBoundingClientRect()
    if (!from?.width || !box.width || untrack(() => props.anchor) !== "sidebar")
      return
    panel.style.setProperty(
      "--space-cloud-x",
      `${from.left + Math.min(24, from.width / 2) - box.left}px`
    )
    panel.style.setProperty(
      "--space-cloud-y",
      `${from.top + from.height / 2 - box.top}px`
    )
  }

  let crownAt: number | undefined
  const endCrown = () => {
    crownAt = undefined
  }

  const search = () => (
    <label class="space-cloud-search">
      <BrandIcon name="search" />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-controls="space-switcher-options"
        aria-activedescendant={activeOption()}
        aria-label={t(msg("Search Spaces"))}
        placeholder={t(msg("Search Spaces…"))}
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        enterkeyhint="go"
        value={query()}
        onInput={(event) => setQuery(event.currentTarget.value)}
      />
    </label>
  )

  const row = (space: () => CloudSpace, depth: () => number) => (
    <div
      id={asList() ? optionId(space()) : undefined}
      role="option"
      class="space-cloud-row"
      data-space-row={space().id}
      data-highlighted={space().id === highlighted() ? "" : undefined}
      aria-selected={space().id === highlighted() ? "true" : "false"}
      aria-current={space().id === current()?.id ? "true" : undefined}
      aria-label={optionLabel(space())}
      style={{ "padding-left": `${10 + Math.min(depth(), 6) * 22}px` }}
      onPointerMove={() => {
        if (lit !== space().id) highlight(space().id)
      }}
      onClick={() => openSpace(space())}
    >
      <SpaceMark space={space()} />
      <span class="space-cloud-row-name">{space().name}</span>
      <Show when={searching() && space().parentPath}>
        <small>{t(msg("Inside {{path}}"), { path: space().parentPath })}</small>
      </Show>
      <Show when={readOnly(space())}>
        <small>
          <T>Read-only</T>
        </small>
      </Show>
      <Show when={space().id === current()?.id}>
        <BrandIcon name="check" />
      </Show>
    </div>
  )

  return (
    <>
      <Show when={stage() === "cloud"}>
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close()
          }}
        >
          <DialogContent
            ref={panelRef}
            data-space-palette
            data-anchor={props.anchor ?? "window"}
            data-instant={instant ? "" : undefined}
            hideCloseButton
            aria-label={t(msg("Switch Space"))}
            class="space-switcher"
            style={{ "--space-cloud-keyboard": `${keyboardInset()}px` }}
            onKeyDown={onKeyDown}
            onEscapeKeyDown={(event: KeyboardEvent) => {
              if (!inputRef?.value) return
              event.preventDefault()
              setQuery("")
            }}
            onOpenAutoFocus={(event: Event) => {
              event.preventDefault()
              if (panelRef) placeOrigin(panelRef)
              // Focusing the field on a touch screen would cover half the
              // cloud with a keyboard nobody asked for.
              const first = touch()
                ? panelRef?.querySelector<HTMLElement>("[data-close]")
                : inputRef
              first?.focus({ preventScroll: true })
            }}
            onCloseAutoFocus={(event: Event) => event.preventDefault()}
          >
            <div class="space-cloud-head">
              <Show when={phone()} fallback={search()}>
                <h2>
                  <T>Spaces</T>
                </h2>
              </Show>
              <button
                type="button"
                class="space-cloud-icon-button"
                aria-pressed={asList() ? "true" : "false"}
                aria-label={t(msg("Show as list"))}
                title={t(msg("Show as list"))}
                onClick={() => setView(!asList())}
              >
                <List size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                data-close
                class="space-cloud-icon-button"
                aria-label={t(msg("Close Space switcher"))}
                title={t(msg("Close"))}
                onClick={close}
              >
                <BrandIcon name="close" />
              </button>
            </div>
            <div
              ref={setSky}
              class="space-cloud-sky"
              hidden={asList()}
              id={asList() ? undefined : "space-switcher-options"}
              role="listbox"
              aria-label={t(msg("Spaces"))}
            >
              <canvas ref={canvasRef} aria-hidden="true" />
              <For each={groups()} keyed={(group) => group.key}>
                {(group) => (
                  <div role="group" aria-label={group().label}>
                    <div
                      class="space-cloud-heading"
                      data-space-heading={group().key}
                      aria-hidden="true"
                    >
                      {group().label}
                    </div>
                    <For each={group().spaces} keyed={(space) => space.id}>
                      {(space) => (
                        <div
                          id={asList() ? undefined : optionId(space())}
                          role="option"
                          class="space-cloud-bubble"
                          data-space-bubble={space().id}
                          data-space-group={space().groupKey}
                          data-highlighted={
                            space().id === highlighted() ? "" : undefined
                          }
                          aria-hidden={
                            matchIds().has(space().id) ? undefined : "true"
                          }
                          aria-selected={
                            space().id === highlighted() ? "true" : "false"
                          }
                          aria-current={
                            space().id === current()?.id ? "true" : undefined
                          }
                          aria-label={optionLabel(space())}
                          onClick={() => {
                            // Taps are read from the sky; this is a click
                            // from assistive technology.
                            if (!engine?.handledClick) openSpace(space())
                          }}
                        >
                          <span
                            class="space-cloud-face"
                            style={{ background: space().color }}
                            aria-hidden="true"
                          >
                            <Show
                              when={space().graph.isMain}
                              fallback={space().initials}
                            >
                              <BrandIcon name="memory-dropdown" />
                            </Show>
                            <Show
                              when={space().id === current()?.id}
                              fallback={
                                <Show when={readOnly(space())}>
                                  <span class="space-cloud-badge is-quiet">
                                    <BrandIcon name="eye" />
                                  </span>
                                </Show>
                              }
                            >
                              <span class="space-cloud-badge">
                                <BrandIcon name="check" />
                              </span>
                            </Show>
                          </span>
                          <span class="space-cloud-name" aria-hidden="true">
                            {space().name}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                )}
              </For>
              <Show when={phone()}>
                <div
                  ref={crownRef}
                  class="space-cloud-crown"
                  role="slider"
                  tabindex="0"
                  aria-label={t(msg("Zoom"))}
                  aria-orientation="vertical"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  aria-valuenow="50"
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    event.currentTarget.setPointerCapture(event.pointerId)
                    crownAt = event.clientY
                  }}
                  onPointerMove={(event) => {
                    if (crownAt === undefined) return
                    engine?.turnCrown(crownAt - event.clientY)
                    crownAt = event.clientY
                  }}
                  onPointerUp={endCrown}
                  onPointerCancel={endCrown}
                />
              </Show>
            </div>
            <Show when={asList()}>
              <div
                ref={listRef}
                class="space-cloud-list"
                id="space-switcher-options"
                role="listbox"
                aria-label={t(msg("Spaces"))}
              >
                <Show
                  when={searching()}
                  fallback={
                    <For each={groups()} keyed={(group) => group.key}>
                      {(group) => (
                        <div role="group" aria-label={group().label}>
                          <div class="space-cloud-list-heading">
                            {group().label}
                          </div>
                          <For
                            each={group().spaces}
                            keyed={(space) => space.id}
                          >
                            {(space) =>
                              row(space, () =>
                                space().parentPath
                                  ? space().parentPath.split(" / ").length
                                  : 0
                              )
                            }
                          </For>
                        </div>
                      )}
                    </For>
                  }
                >
                  <For each={matches()} keyed={(space) => space.id}>
                    {(space) => row(space, () => 0)}
                  </For>
                </Show>
              </div>
            </Show>
            <Show when={!matches().length}>
              <div class="space-cloud-status">
                <Show
                  when={spaces().length}
                  fallback={
                    <>
                      <p role="status">
                        <Show
                          when={!directory.isPending()}
                          fallback={<T>Loading Spaces…</T>}
                        >
                          <Show
                            when={directory.error()}
                            fallback={<T>No Spaces available.</T>}
                          >
                            <T>Couldn’t load Spaces.</T>
                          </Show>
                        </Show>
                      </p>
                      <Show when={!directory.isPending() && directory.error()}>
                        <button
                          type="button"
                          class="space-cloud-button is-primary"
                          {...busyControlAttrs(directory.isFetching())}
                          onClick={() => {
                            if (directory.isFetching()) return
                            // Retry goes away while it loads; keep focus here.
                            inputRef?.focus({ preventScroll: true })
                            void directory.refetch()
                          }}
                        >
                          {directory.isFetching()
                            ? t(msg("Retrying…"))
                            : t(msg("Retry"))}
                        </button>
                      </Show>
                    </>
                  }
                >
                  <p>
                    <T>
                      No Spaces match “<Var>{query().trim()}</Var>”
                    </T>
                  </p>
                  <button
                    type="button"
                    class="space-cloud-button is-primary"
                    onClick={() => startNewSpace(query().trim())}
                  >
                    {t(msg("Create “{{name}}”"), { name: query().trim() })}
                  </button>
                </Show>
              </div>
            </Show>
            <div class="space-cloud-card" data-testid="space-switcher-card">
              <Show when={activeOption() ? chosen() : undefined}>
                {(space) => (
                  <>
                    <SpaceMark space={space()} class="is-large" />
                    <div class="space-cloud-card-text">
                      <b>{space().name}</b>
                      <Show
                        when={linkResult(space())}
                        fallback={
                          <small>
                            {space().id === current()?.id
                              ? t(msg("You are here"))
                              : detail(space())}
                          </small>
                        }
                      >
                        {(text) => <small class="is-notice">{text()}</small>}
                      </Show>
                      <span class="sr-only" role="status">
                        {linkResult(space())}
                      </span>
                    </div>
                    <Show when={canLink(space())}>
                      <button
                        type="button"
                        class="space-cloud-icon-button"
                        data-testid="copy-space-link"
                        aria-label={t(msg("Copy link to {{name}}"), {
                          name: space().name,
                        })}
                        title={t(msg("Copy link to this Space"))}
                        onClick={() => void copyLink(space())}
                      >
                        <BrandIcon
                          name={
                            linkCopy.copied(buildSpaceLink(space().id) ?? "")
                              ? "check"
                              : "link"
                          }
                        />
                      </button>
                    </Show>
                    <Show
                      when={canSeeTodos() && todoSpaceSupported(space().graph)}
                    >
                      <button
                        type="button"
                        class="space-cloud-button"
                        aria-label={t(msg("Open to-dos"))}
                        onClick={() => openTodos(space())}
                      >
                        <Show when={phone()} fallback={<T>Open to-dos</T>}>
                          <T>To-dos</T>
                        </Show>
                      </button>
                    </Show>
                    <Show when={space().id !== current()?.id}>
                      <button
                        type="button"
                        class="space-cloud-button is-primary"
                        onClick={() => openSpace(space())}
                      >
                        <T>Open</T>
                      </button>
                    </Show>
                  </>
                )}
              </Show>
            </div>
            <Show when={recentSpaces().length}>
              <div
                class="space-cloud-recents"
                role="group"
                aria-label={t(msg("Recent Spaces"))}
              >
                <For each={recentSpaces()} keyed={(space) => space.id}>
                  {(space) => (
                    <button type="button" onClick={() => openSpace(space())}>
                      <SpaceMark space={space()} />
                      <span>{space().name}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
            <Show when={phone()}>{search()}</Show>
            <div class="space-cloud-create">
              <button type="button" onClick={() => startNewSpace()}>
                <BrandIcon name="plus" size={18} />
                <T>New Space</T>
              </button>
              <Show when={canSeeTemplates()}>
                <button type="button" onClick={openTemplates}>
                  <BrandIcon name="copy" size={18} />
                  <T>From a template</T>
                </button>
              </Show>
              <button
                type="button"
                title={
                  companyLocked()
                    ? t(msg("Upgrade to {{plan}}"), {
                        plan: planTierDisplayName(COMPANY_TIER),
                      })
                    : t(msg("A collection of shared Spaces for your team"))
                }
                onClick={newCompany}
              >
                <Show
                  when={companyLocked()}
                  fallback={<Building2 size={18} aria-hidden="true" />}
                >
                  <BrandIcon name="lock" size={18} />
                </Show>
                <T>New company</T>
              </button>
            </div>
            <Show when={spaces().length}>
              <p class="sr-only" role="status">
                {searching()
                  ? t(msg("Spaces found: {{count}}"), {
                      count: String(matches().length),
                    })
                  : ""}
              </p>
            </Show>
          </DialogContent>
        </Dialog>
      </Show>
      <Show when={stage() === "create"}>
        <OptionalLazyBoundary name="CreateSpaceDialog">
          <Loading fallback={null}>
            <CreateSpaceDialog
              open
              onOpenChange={(open) => {
                if (!open) close()
              }}
              initialName={newName()}
              onCreated={() => props.onNavigate?.()}
              returnFocusTo={() => opener ?? undefined}
              workspaces={directory.workspaces}
            />
          </Loading>
        </OptionalLazyBoundary>
      </Show>
    </>
  )
}
