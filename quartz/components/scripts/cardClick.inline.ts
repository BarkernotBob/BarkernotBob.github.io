import {
  CARD_LINK_SELECTOR,
  CARD_SELECTOR,
  INTERACTIVE_SELECTOR,
  decideCardClick,
} from "./cardClick"

// One delegated listener on document: survives SPA navigation without
// rebinding, and never touches the title link's hover-preview (popover)
// listeners — hovering the card body does not open a preview.
function onCardClick(e: MouseEvent) {
  const target = e.target as Element | null
  const card = target?.closest?.(CARD_SELECTOR) ?? null
  const link = card?.querySelector<HTMLAnchorElement>(CARD_LINK_SELECTOR) ?? null
  const action = decideCardClick({
    button: e.button,
    defaultPrevented: e.defaultPrevented,
    onInteractive: !!target?.closest?.(INTERACTIVE_SELECTOR),
    selectionText: window.getSelection()?.toString() ?? "",
    cardHref: link?.href ?? null,
    newTab: e.ctrlKey || e.metaKey || e.shiftKey,
    altKey: e.altKey,
  })
  if (!link || action === "none") return
  e.preventDefault()
  if (action === "new-tab") {
    window.open(link.href, "_blank", "noopener")
  } else {
    // Route through the real link so Quartz's SPA router handles it.
    link.click()
  }
}

if (!(window as any).__cardClickBound) {
  ;(window as any).__cardClickBound = true
  document.addEventListener("click", onCardClick)
  document.addEventListener("auxclick", (e) => {
    if (e.button === 1) onCardClick(e)
  })
  // Stop middle-button autoscroll (Windows/Linux) on the row body, so a
  // middle-click just opens the new tab like it would on a real link.
  document.addEventListener("mousedown", (e) => {
    const t = e.target as Element | null
    if (e.button === 1 && t?.closest?.(CARD_SELECTOR) && !t.closest(INTERACTIVE_SELECTOR)) {
      e.preventDefault()
    }
  })
}
