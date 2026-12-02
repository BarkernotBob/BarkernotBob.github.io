import { planRails, SECTION_PAIRS, type ContentIndex, type Rail } from "./rightRail"

// Fills the right-hand column on every page that has one:
//   - note pages: an outgoing "Links" box (built here from the article's own
//     internal links; the backlinks plugin already supplies incoming links),
//     then Related / More in this section / Also in… (see rightRail.ts).
//   - listing pages (section, folder, tag): Also in… boxes.
// Runs on every SPA navigation and clears what it added on the previous page.

let indexPromise: Promise<ContentIndex> | null = null
function loadIndex(): Promise<ContentIndex> {
  if (!indexPromise) {
    indexPromise = fetch("/static/contentIndex.json")
      .then((r) => r.json())
      .catch((e) => {
        indexPromise = null
        throw e
      })
  }
  return indexPromise
}

// contentIndex.json stores titles HTML-escaped ("Ball&amp;Chain"). A <textarea>
// decodes entities without parsing tags or running anything.
const decoder = document.createElement("textarea")
function decode(s: string): string {
  decoder.innerHTML = s
  return decoder.value
}

function makeRail(title: string, bodyClass: string) {
  const rail = document.createElement("div")
  rail.className = "rr-rail"
  const h = document.createElement("h3")
  h.textContent = title
  const body = document.createElement("div")
  body.className = bodyClass
  rail.appendChild(h)
  rail.appendChild(body)
  return { rail, body }
}

function outgoingLinks(article: Element): HTMLElement | null {
  const seen = new Set<string>()
  const links: { href: string; text: string }[] = []
  article.querySelectorAll<HTMLAnchorElement>("a.internal:not(.broken)").forEach((a) => {
    if (a.closest(".tags") || a.classList.contains("tag-link")) return
    let key = ""
    try {
      key = new URL(a.href).pathname
    } catch {
      return
    }
    if (!key || seen.has(key)) return
    seen.add(key)
    const text = (a.textContent || "").trim()
    if (!text) return
    links.push({ href: a.getAttribute("href") || "", text })
  })
  if (!links.length) return null
  const made = makeRail("Links", "rr-links")
  links.slice(0, 12).forEach((l) => {
    const a = document.createElement("a")
    a.className = "internal"
    a.setAttribute("href", l.href)
    a.textContent = l.text
    made.body.appendChild(a)
  })
  return made.rail
}

function renderRail(r: Rail): HTMLElement {
  const made = makeRail(r.title, "rr-links")
  r.items.forEach((item) => {
    const a = document.createElement("a")
    a.className = "internal"
    a.setAttribute("href", "/" + item.slug)
    a.appendChild(document.createTextNode(decode(item.title)))
    if (item.sub) {
      const sub = document.createElement("span")
      sub.className = "rr-sub"
      sub.textContent = item.sub
      a.appendChild(sub)
    }
    made.body.appendChild(a)
  })
  return made.rail
}

let generation = 0
async function buildRails() {
  const run = ++generation
  const right = document.querySelector(".right.sidebar")
  if (!right) return
  right.querySelectorAll(".rr-rail").forEach((el) => el.remove())
  const slug = document.body.dataset.slug || ""

  const isListing = !!document.querySelector(".page-listing")
  if (!isListing) {
    const article = document.querySelector(".center article")
    const links = article ? outgoingLinks(article) : null
    if (links) {
      right.appendChild(links)
      document.dispatchEvent(new CustomEvent("rr:links-added", { detail: links }))
    }
  }

  let index: ContentIndex
  try {
    index = await loadIndex()
  } catch (e) {
    console.error("[right-rail]", e)
    return
  }
  // A newer navigation started while the index loaded: let that run fill it.
  if (run !== generation) return
  const shown: string[] = []
  right.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((a) => {
    try {
      shown.push(decodeURIComponent(new URL(a.href).pathname).replace(/^\//, "").replace(/\/$/, ""))
    } catch {}
  })
  planRails(index, slug, isListing, SECTION_PAIRS, shown).forEach((r) => {
    const el = renderRail(r)
    right.appendChild(el)
    document.dispatchEvent(new CustomEvent("rr:links-added", { detail: el }))
  })
}

// Start loading the index right away so the boxes appear with the page
// instead of shifting content in a moment later.
loadIndex().catch(() => {})

document.addEventListener("nav", () => {
  buildRails()
})
