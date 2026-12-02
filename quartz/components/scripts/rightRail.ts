// Right-hand column ("rail") content. Kept DOM-free so the rules are
// unit-testable (rightRail.test.ts) and checkable against the real built site
// (tests/workflow/built-site.test.mts).
//
// The rule this module guarantees: on any page that has a right column, the
// column is never empty. Every page gets at least one box, by this chain:
//   note pages:    Related (shares a tag) → More in this section → Also in <other sections>
//   listing pages: Also in <other sections>   (folder, section and tag pages)
// Backlinks / Links / Table of contents are separate and sit above these.

export interface IndexEntry {
  title?: string
  tags?: string[]
}
export type ContentIndex = Record<string, IndexEntry>

export interface RailItem {
  slug: string
  title: string
  /** Small grey note after the title, e.g. "#bible #theology". */
  sub?: string
}
export interface Rail {
  title: string
  items: RailItem[]
}

/** The site's top-level sections, in top-nav order. Also drives the top nav
 * (frames/DefaultFrame.tsx), so the nav and the "Also in" boxes can't drift. */
export const SITE_SECTIONS: { label: string; href: string; match: string }[] = [
  { label: "Notes", href: "/notes", match: "notes" },
  { label: "Tools", href: "/tools", match: "tools" },
  { label: "Games", href: "/games", match: "games" },
  { label: "YouTube", href: "/youtube", match: "youtube" },
]
export const SECTION_PAIRS: [string, string][] = SITE_SECTIONS.map((s) => [s.match, s.label])

export const RELATED_LIMIT = 5
export const SIBLING_LIMIT = 6
export const PER_SECTION_LIMIT = 3

/** Real content pages: not tag pages, not folder/section index pages, not home. */
export function isContentPage(slug: string): boolean {
  if (!slug || slug === "index" || slug.endsWith("/index")) return false
  return !slug.startsWith("tags/")
}

export function sectionOf(slug: string): string {
  return slug.split("/")[0]
}

function folderOf(slug: string): string {
  const parts = slug.split("/")
  return parts.slice(0, -1).join("/")
}

function pages(index: ContentIndex, exclude: string): [string, IndexEntry][] {
  return Object.entries(index).filter(([k, v]) => k !== exclude && isContentPage(k) && !!v?.title)
}

/** Pages sharing at least one tag with `slug`, most shared tags first. */
export function relatedPages(
  index: ContentIndex,
  slug: string,
  limit = RELATED_LIMIT,
  alreadyShown: string[] = [],
): RailItem[] {
  const tags = index[slug]?.tags ?? []
  if (!tags.length) return []
  return pages(index, slug)
    .filter(([k]) => !alreadyShown.includes(k))
    .map(([k, v], i) => ({ k, v, i, shared: (v.tags ?? []).filter((t) => tags.includes(t)) }))
    .filter((x) => x.shared.length > 0)
    .sort((a, b) => b.shared.length - a.shared.length || a.i - b.i)
    .slice(0, limit)
    .map((x) => ({ slug: x.k, title: x.v.title!, sub: x.shared.map((t) => "#" + t).join(" ") }))
}

/** Other pages in `folder` (default: the page's own folder) and its subfolders. */
export function siblingPages(
  index: ContentIndex,
  slug: string,
  limit = SIBLING_LIMIT,
  alreadyShown: string[] = [],
  folder = folderOf(slug),
): RailItem[] {
  if (!folder) return []
  return pages(index, slug)
    .filter(([k]) => k.startsWith(folder + "/") && !alreadyShown.includes(k))
    .slice(0, limit)
    .map(([k, v]) => ({ slug: k, title: v.title! }))
}

/**
 * One "Also in <Section> · <count>" box per site section other than `current`.
 * `sections` maps section folder → display name, in the order to show them
 * (the top nav's order). Sections with no pages are skipped.
 */
export function otherSections(
  index: ContentIndex,
  current: string,
  sections: [string, string][],
  limit = PER_SECTION_LIMIT,
): Rail[] {
  const all = pages(index, "")
  return sections
    .filter(([folder]) => folder !== current)
    .map(([folder, name]) => {
      const inSection = all.filter(([k]) => sectionOf(k) === folder)
      return {
        title: `Also in ${name} · ${inSection.length}`,
        items: inSection.slice(0, limit).map(([k, v]) => ({ slug: k, title: v.title! })),
      }
    })
    .filter((r) => r.items.length > 0)
}

/**
 * The boxes to add to the right column. `isListing` = the page shows a list of
 * pages (section, folder or tag page). Never returns an empty list as long as
 * the site has any content page outside the current section.
 */
export function planRails(
  index: ContentIndex,
  slug: string,
  isListing: boolean,
  sections: [string, string][],
  /** Slugs already linked in the column (Backlinks, Links): not repeated under Related. */
  alreadyShown: string[] = [],
): Rail[] {
  const elsewhere = () => otherSections(index, sectionOf(slug), sections)
  if (isListing) return elsewhere()
  const related = relatedPages(index, slug, RELATED_LIMIT, alreadyShown)
  if (related.length) return [{ title: "Related", items: related }]
  // Same folder first; a note alone in a subfolder falls back to its whole section.
  let siblings = siblingPages(index, slug, SIBLING_LIMIT, alreadyShown)
  if (!siblings.length)
    siblings = siblingPages(index, slug, SIBLING_LIMIT, alreadyShown, sectionOf(slug))
  if (siblings.length) return [{ title: "More in this section", items: siblings }]
  return elsewhere()
}
