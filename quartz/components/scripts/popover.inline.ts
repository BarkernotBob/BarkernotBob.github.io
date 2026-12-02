import { computePosition, flip, inline, shift } from "@floating-ui/dom"
import { normalizeRelativeURLs } from "../../util/path"
import { fetchCanonical } from "./util"
import { PopoverIntent } from "./popover-intent"

const p = new DOMParser()
// last cursor position over a link, used to place the preview next to it
let lastPoint = { clientX: 0, clientY: 0 }

const intent = new PopoverIntent<HTMLAnchorElement>({
  open: (link) =>
    void openPopover(link)
      .catch(console.error)
      .finally(() => {
        // fetch failed or the page has nothing to preview: don't treat it as open
        if (!document.querySelector(".popover.active-popover")) intent.abandon(link)
      }),
  close: clearActivePopover,
})

async function openPopover(link: HTMLAnchorElement) {
  const { clientX, clientY } = lastPoint
  if (link.dataset.noPopover === "true") {
    return
  }

  async function setPosition(popoverElement: HTMLElement) {
    const { x, y } = await computePosition(link, popoverElement, {
      strategy: "fixed",
      middleware: [inline({ x: clientX, y: clientY }), shift(), flip()],
    })
    Object.assign(popoverElement.style, {
      transform: `translate(${x.toFixed()}px, ${y.toFixed()}px)`,
    })
  }

  function showPopover(popoverElement: HTMLElement) {
    clearActivePopover()
    popoverElement.classList.add("active-popover")
    setPosition(popoverElement as HTMLElement)

    if (hash !== "") {
      const inner = popoverElement.querySelector(".popover-inner") as HTMLElement | null
      if (inner) {
        const targetAnchor = `#popover-internal-${hash.slice(1)}`
        const heading = inner.querySelector(targetAnchor) as HTMLElement | null
        if (heading) {
          // leave ~12px of buffer when scrolling to a heading
          inner.scroll({ top: heading.offsetTop - 12, behavior: "instant" })
        }
      }
    }
  }

  const targetUrl = new URL(link.href)
  const hash = decodeURIComponent(targetUrl.hash)
  targetUrl.hash = ""
  targetUrl.search = ""
  const popoverId = `popover-${link.pathname}`
  const prevPopoverElement = document.getElementById(popoverId)

  // dont refetch if there's already a popover
  if (!!document.getElementById(popoverId)) {
    showPopover(prevPopoverElement as HTMLElement)
    return
  }

  const response = await fetchCanonical(targetUrl).catch((err) => {
    console.error(err)
  })

  if (!response) return
  const rawContentType = response.headers.get("Content-Type")
  if (!rawContentType) return
  const [contentType] = rawContentType.split(";")
  const [contentTypeCategory, typeInfo] = contentType.split("/")

  const popoverElement = document.createElement("div")
  popoverElement.id = popoverId
  popoverElement.classList.add("popover")
  popoverElement.addEventListener("mouseenter", () => intent.popoverEnter())
  popoverElement.addEventListener("mouseleave", () => intent.popoverLeave())
  const popoverInner = document.createElement("div")
  popoverInner.classList.add("popover-inner")
  popoverInner.dataset.contentType = contentType ?? undefined
  popoverElement.appendChild(popoverInner)

  switch (contentTypeCategory) {
    case "image":
      const img = document.createElement("img")
      img.src = targetUrl.toString()
      img.alt = targetUrl.pathname

      popoverInner.appendChild(img)
      break
    case "application":
      switch (typeInfo) {
        case "pdf":
          const pdf = document.createElement("iframe")
          pdf.src = targetUrl.toString()
          popoverInner.appendChild(pdf)
          break
        default:
          break
      }
      break
    default:
      const contents = await response.text()
      const html = p.parseFromString(contents, "text/html")
      normalizeRelativeURLs(html, targetUrl)
      // prepend all IDs inside popovers to prevent duplicates
      html.querySelectorAll("[id]").forEach((el) => {
        const targetID = `popover-internal-${el.id}`
        el.id = targetID
      })
      const elts = [...html.getElementsByClassName("popover-hint")]
      if (elts.length === 0) return

      elts.forEach((elt) => popoverInner.appendChild(elt))
  }

  if (!!document.getElementById(popoverId)) {
    return
  }

  document.body.appendChild(popoverElement)
  if (!intent.isCurrent(link)) {
    return
  }

  showPopover(popoverElement)
}

function clearActivePopover() {
  const allPopoverElements = document.querySelectorAll(".popover")
  allPopoverElements.forEach((popoverElement) => popoverElement.classList.remove("active-popover"))
}

function onLinkEnter(this: HTMLAnchorElement, e: MouseEvent) {
  lastPoint = { clientX: e.clientX, clientY: e.clientY }
  intent.linkEnter(this)
}

function onLinkMove(e: MouseEvent) {
  lastPoint = { clientX: e.clientX, clientY: e.clientY }
}

function onLinkLeave() {
  intent.linkLeave()
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape") intent.closeNow()
}

function onPointerDown(e: PointerEvent) {
  // right/middle click (context menu, open in new tab) leaves the preview alone
  if (e.button !== 0) return
  const target = e.target as Element | null
  if (target?.closest?.(".popover")) return
  intent.closeNow()
}

document.addEventListener("keydown", onKeyDown)
document.addEventListener("pointerdown", onPointerDown, true)

function bindLinks(root: ParentNode) {
  // Skip links opting out with `.no-popover` (e.g. the home nav cards, whose
  // target pages have no body text and would show an empty preview strip).
  const links = [...root.querySelectorAll("a.internal:not(.no-popover)")] as HTMLAnchorElement[]
  for (const link of links) {
    link.addEventListener("mouseenter", onLinkEnter)
    link.addEventListener("mousemove", onLinkMove)
    link.addEventListener("mouseleave", onLinkLeave)
    window.addCleanup(() => {
      link.removeEventListener("mouseenter", onLinkEnter)
      link.removeEventListener("mousemove", onLinkMove)
      link.removeEventListener("mouseleave", onLinkLeave)
    })
  }
}

function setupPopovers() {
  bindLinks(document)
  // page changed: drop any preview or pending open from the old page
  window.addCleanup(() => intent.closeNow())
}

// Scripts that add links after the page has loaded (the right-column boxes in
// rightRail.inline.ts) send this with the new element so its links get previews
// too, without re-running every plugin the way a "render" event would.
document.addEventListener("rr:links-added", (e) => {
  const root = (e as CustomEvent<Element>).detail
  if (root) bindLinks(root)
})
document.addEventListener("nav", setupPopovers)
document.addEventListener("render", setupPopovers)
