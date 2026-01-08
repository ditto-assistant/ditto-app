import { Component, createEffect, For, onCleanup, Show } from "solid-js"
import "./SlidingMenu.css"
import { Crown } from "lucide-solid"
import type { JSX } from "solid-js"
import { Portal } from "solid-js/web"
import { useModal } from "@/hooks/useModal"
import { useUser } from "@/hooks/useUser"

interface MenuItem {
  icon: JSX.Element
  text: string
  onClick: () => void
  minimumTier?: number
}

interface SlidingMenuProps {
  menuItems: MenuItem[]
  isOpen: boolean
  onClose: () => void
  triggerRef?: HTMLElement
  menuTitle?: string
}

const SlidingMenu: Component<SlidingMenuProps> = (props) => {
  let menuRef!: HTMLDivElement
  const userQuery = useUser()
  const { createOpenHandler } = useModal()

  const isItemLocked = (minimumTier?: number) => {
    if (!minimumTier) return false
    const userTier = userQuery.data?.planTier || 0
    return userTier < minimumTier
  }

  const handleItemClick = (item: MenuItem, e: MouseEvent) => {
    e.stopPropagation()
    if (isItemLocked(item.minimumTier)) {
      // Create a new handler with the general tab specified
      const openSettingsWithGeneralTab = createOpenHandler(
        "settings",
        "general"
      )
      openSettingsWithGeneralTab()
    } else {
      item.onClick()
      props.onClose()
    }
  }

  // Close menu when clicking outside
  createEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        props.isOpen &&
        menuRef &&
        !menuRef.contains(event.target as Node) &&
        (!props.triggerRef || !props.triggerRef.contains(event.target as Node))
      ) {
        // Always close when clicking outside, even if pinned
        props.onClose()
      }
    }

    document.addEventListener("mousedown", handleClickOutside)
    onCleanup(() => {
      document.removeEventListener("mousedown", handleClickOutside)
    })
  })

  // Render menu in a portal so it's positioned relative to viewport
  return (
    <Portal mount={document.body}>
      <div class={`sliding-menu-overlay ${props.isOpen ? "open" : ""}`}>
        <div ref={menuRef} class={`sliding-menu ${props.isOpen ? "open" : ""}`}>
          <div class="sliding-menu-header">
            <img src="/assets/logo.png" alt="Ditto" />
          </div>
          <Show when={props.menuTitle}>
            <div class="menu-title">{props.menuTitle}</div>
          </Show>
          <For each={props.menuItems}>
            {(item) => {
              const locked = isItemLocked(item.minimumTier)
              return (
                <div
                  class={`menu-item ${locked ? "premium" : ""}`}
                  onClick={(e) => handleItemClick(item, e)}
                  aria-label={item.text}
                >
                  <div class="menu-item-content">
                    {item.icon}
                    <span>{item.text}</span>
                  </div>
                  <Show when={locked}>
                    <div class="premium-indicator">
                      <div class="premium-badge">
                        <Crown class="crown-icon" />
                        <span>PRO</span>
                      </div>
                      <div class="upgrade-tooltip">
                        <span>Upgrade to unlock</span>
                        <Crown class="crown-icon" />
                      </div>
                    </div>
                  </Show>
                </div>
              )
            }}
          </For>
        </div>
        <div class="sliding-menu-backdrop" onClick={props.onClose} />
      </div>
    </Portal>
  )
}

export default SlidingMenu
