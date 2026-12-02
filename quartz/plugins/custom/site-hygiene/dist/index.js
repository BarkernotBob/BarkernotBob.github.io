// site-hygiene — structural guards so whole classes of "visitor sees junk" bugs
// can't come back one page at a time. Hand-written ESM (no build step), loaded
// as a transformer from quartz.config.default.yaml. Must run AFTER the
// description plugin (order 70) so it can override what that plugin derived.
//
// 1. LAUNCHER SUMMARIES. A launcher page (any page containing an element with
//    data-static-redirect) is a stub whose body is "Loading X… if it doesn't
//    open automatically, click here". That text used to become the page's
//    summary everywhere: folder/tag listings, search, popovers, link previews.
//    Here the summary becomes, in priority order: frontmatter `description:`,
//    the target app's <meta name="description">, or "Open <title>.".
//
// 2. EMPTY FOLDERS. A folder whose index.md has no published page beside it
//    (recursively) AND whose index.md is only a short intro is marked unlisted,
//    so it drops out of the sidebar, its parent's listing, search and RSS until
//    something is added to it. An index.md that is a real page on its own
//    (a heading, a link/HTML block, or more than 60 words, e.g. the
//    "Who I subscribe to" channel list) keeps its folder visible.
//    The same goes for a hand-written tag page (content/tags/<tag>.md) whose
//    tag no published page uses: it is unlisted rather than shown empty.
//
// 4. LINKS TO UNPUBLISHED NOTES. A wikilink to a note that only exists in the
//    Obsidian vault would send visitors to "page not found". Such links get
//    class "broken" and render as plain text (custom.scss). Folder pages
//    (slug/index), tag pages, and emitted files (index.xml, /static/...) count
//    as real targets — crawl-links' own disableBrokenWikilinks option doesn't
//    know about those and marked the home cards broken.
//
// 5. THUMBNAILS. Frontmatter `thumbnail:` is written relative to the page's own
//    folder (e.g. `thumbs/hexchain.webp` in content/games/). It is rewritten to a
//    site-absolute path so listings, the home cards and the content index can
//    all use it as-is. A path to a file that doesn't exist is dropped (never a
//    broken image). A video page without one gets YouTube's own thumbnail for
//    the video it embeds; a launcher (game/tool) without one gets a placeholder
//    tile, so a game or tool can never show up picture-less.
//
// 3. INLINE ADMONITIONS. Obsidian's `[!!type|text|color]` inline-admonition
//    syntax arrives as inline code. Render it as a styled callout span instead
//    of raw markup (which also keeps it out of summaries).
import fs from "node:fs"
import path from "node:path"
import { parse as parseYaml } from "yaml"

const IGNORED_DIRS = new Set(["private", "templates", ".obsidian", ".trash"])
const CONTENT_EXT = /\.(md|canvas|base)$/i

function frontmatterOf(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  return m ? m[1] : ""
}

export function isPublished(file) {
  if (!file.toLowerCase().endsWith(".md")) return true
  let fm = ""
  try {
    fm = frontmatterOf(fs.readFileSync(file, "utf8"))
  } catch {
    return false
  }
  if (/^publish:\s*["']?false["']?\s*$/m.test(fm)) return false
  if (/^draft:\s*["']?true["']?\s*$/m.test(fm)) return false
  if (/^unlisted:\s*["']?true["']?\s*$/m.test(fm)) return false
  return true
}

/** True when `dir` holds at least one published page other than its own index.md. */
export function folderHasContent(dir) {
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return false
  }
  for (const e of entries) {
    if (e.name.startsWith(".") || IGNORED_DIRS.has(e.name)) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (folderHasContent(p) || indexIsSubstantial(path.join(p, "index.md"))) return true
    } else if (CONTENT_EXT.test(e.name) && e.name.toLowerCase() !== "index.md" && isPublished(p)) {
      return true
    }
  }
  return false
}

/** Every tag used in the frontmatter of a published page under `contentDir`. */
/**
 * Tags a page carries, as Quartz sees them: frontmatter `tags` (any YAML form)
 * plus inline #tags in the body. Lower-cased. Over-counting is the safe
 * direction here: it only ever keeps a tag page visible.
 */
export function pageTags(src) {
  const out = new Set()
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  let fm = {}
  if (m) {
    try {
      fm = parseYaml(m[1]) ?? {}
    } catch {}
  }
  const raw = Array.isArray(fm.tags) ? fm.tags : typeof fm.tags === "string" ? fm.tags.split(",") : []
  for (const t of raw) if (t != null && String(t).trim()) out.add(String(t).trim().replace(/^#/, "").toLowerCase())
  const body = (m ? src.slice(m[0].length) : src).replace(/```[\s\S]*?```|`[^`\n]*`/g, "")
  for (const t of body.matchAll(/(?:^|\s)#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu)) {
    if (!/^\d+$/.test(t[1])) out.add(t[1].toLowerCase())
  }
  return out
}

// Short-lived caches: one full build reads each once, while a long-running
// `quartz build --serve` still sees edits made between rebuilds.
const CACHE_MS = 5000
const usedTagsCache = new Map()
export function usedTags(contentDir) {
  const hit = usedTagsCache.get(contentDir)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.tags
  const tags = new Set()
  const visit = (dir) => {
    let entries = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || IGNORED_DIRS.has(e.name)) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (path.relative(contentDir, p) !== "tags") visit(p)
        continue
      }
      if (!e.name.toLowerCase().endsWith(".md") || !isPublished(p)) continue
      for (const t of pageTags(fs.readFileSync(p, "utf8"))) tags.add(t)
    }
  }
  visit(contentDir)
  usedTagsCache.set(contentDir, { at: Date.now(), tags })
  return tags
}

/** True when a folder's index.md carries real content of its own, not just an intro line. */
export function indexIsSubstantial(file) {
  let src = ""
  try {
    src = fs.readFileSync(file, "utf8")
  } catch {
    return false
  }
  const body = src.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
  if (/^#{1,6}\s/m.test(body)) return true
  if (/<a\s|<div|<iframe|!\[|\[\[|\]\(/i.test(body)) return true
  return body.split(/\s+/).filter(Boolean).length > 60
}

function decodeEntities(str) {
  return str
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
}

const staticDescCache = new Map()
function staticAppDescription(contentDir, target) {
  const hit = staticDescCache.get(target)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.desc
  let desc = ""
  const rel = target.replace(/^\/static\//, "").replace(/\/$/, "/index.html")
  const candidates = [path.join(contentDir, "..", "quartz", "static", rel), path.join(process.cwd(), "quartz", "static", rel)]
  for (const c of candidates) {
    try {
      const html = fs.readFileSync(c, "utf8")
      const tag = html.match(/<meta\b[^>]*\bname=["']description["'][^>]*>/i)?.[0] ?? ""
      const m = tag.match(/\bcontent=(["'])([\s\S]*?)\1/i)
      if (m) desc = decodeEntities(m[2]).trim()
      break
    } catch {}
  }
  staticDescCache.set(target, { at: Date.now(), desc })
  return desc
}

/** Would a link to Quartz slug `target` open a real page or file? */
export function linkResolves(target, slugs) {
  const t = target.replace(/^\/+|\/+$/g, "")
  if (t === "" || t === "index") return true
  if (slugs.has(t) || slugs.has(`${t}/index`) || slugs.has(t.replace(/\/index$/, ""))) return true
  if (t === "tags" || t.startsWith("tags/")) return true // tag pages are generated for every used tag
  if (t.startsWith("static/")) return true // copied verbatim from quartz/static
  if (/\.[a-z0-9]{2,5}$/i.test(t) && !/\.md$/i.test(t)) return true // emitted files: index.xml, sitemap.xml…
  return false
}

const YT_ID = /(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?(?:[^"'\s]*&)?v=|shorts\/)|youtu\.be\/)([\w-]{11})/

/** Site-absolute thumbnail URL for a page, or "" when it has none. */
/** The URL Quartz's assets emitter publishes a content file at (same rules as its slugify, which also lower-cases). */
export function publishedAssetPath(p) {
  return p
    .split("/")
    .map((seg) => seg.replace(/\s/g, "-").replace(/&/g, "-and-").replace(/%/g, "-percent").replace(/\?/g, "").replace(/#/g, ""))
    .join("/")
    .toLowerCase()
}

export const PLACEHOLDER_THUMB = "/static/thumb-placeholder.svg"
export function resolveThumbnail(relativePath, thumbnail, embedUrls = [], contentDir = null) {
  if (typeof thumbnail === "string" && thumbnail.trim()) {
    const t = thumbnail.trim()
    if (/^https?:\/\//i.test(t)) return t
    const dir = path.posix.dirname(String(relativePath || "").split(path.sep).join("/"))
    const abs = t.startsWith("/") ? t : "/" + path.posix.normalize(path.posix.join(dir === "." ? "" : dir, t)).replace(/^\/+/, "")
    if (abs.startsWith("/static/")) return abs
    if (!contentDir || fs.existsSync(path.join(contentDir, abs))) return publishedAssetPath(abs)
  }
  for (const u of embedUrls) {
    const m = typeof u === "string" && u.match(YT_ID)
    if (m) return `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`
  }
  return ""
}

function walk(node, fn, parent = null) {
  fn(node, parent)
  if (node.children) for (const c of [...node.children]) walk(c, fn, node)
}

function textOf(node) {
  if (node.type === "text") return node.value
  return (node.children || []).map(textOf).join("")
}

const ADMONITION = /^\[!!([\w-]+)\|([\s\S]+?)(?:\|[^|\]]*)?\]$/

export function cleanSummaryText(text) {
  return text.replace(/\[!!([\w-]+)\|([\s\S]+?)(?:\|[^|\]]*)?\]/g, "$2")
}

function rehypeSiteHygiene(ctx) {
  const contentDir = ctx?.argv?.directory ?? "content"
  return () => (tree, file) => {
    const data = file.data
    const fm = data.frontmatter ?? (data.frontmatter = {})

    // 3. inline admonitions
    walk(tree, (node, parent) => {
      if (node.type !== "element" || node.tagName !== "code" || parent?.tagName === "pre") return
      const m = textOf(node).trim().match(ADMONITION)
      if (!m) return
      node.tagName = "span"
      node.properties = { className: ["inline-callout", `inline-callout-${m[1].toLowerCase()}`] }
      node.children = [{ type: "text", value: m[2].trim() }]
    })
    if (typeof data.description === "string") data.description = cleanSummaryText(data.description)
    if (typeof data.text === "string") data.text = cleanSummaryText(data.text)

    // 1. launcher summaries
    let target = null
    walk(tree, (node) => {
      if (target || node.type !== "element") return
      const t = node.properties?.dataStaticRedirect
      if (typeof t === "string" && t) target = t
    })
    if (target) {
      const title = fm.title || data.slug?.split("/").pop() || "this page"
      const desc =
        (typeof fm.description === "string" && fm.description.trim()) ||
        staticAppDescription(contentDir, target) ||
        `Open ${title}.`
      data.description = desc
      data.text = desc
    }

    // 5. thumbnails
    const embeds = []
    walk(tree, (node) => {
      if (node.type === "element" && node.tagName === "iframe" && typeof node.properties?.src === "string")
        embeds.push(node.properties.src)
    })
    const thumb = resolveThumbnail(data.relativePath, fm.thumbnail, embeds, contentDir) || (target ? PLACEHOLDER_THUMB : "")
    if (thumb) fm.thumbnail = thumb
    else delete fm.thumbnail

    // 4. links to unpublished notes
    const slugs = new Set(ctx?.allSlugs ?? [])
    if (slugs.size) {
      walk(tree, (node) => {
        if (node.type !== "element" || node.tagName !== "a") return
        const cls = node.properties?.className ?? []
        const target = node.properties?.["data-slug"] ?? node.properties?.dataSlug
        if (!Array.isArray(cls) || !cls.includes("internal") || typeof target !== "string") return
        if (cls.includes("tag-link") || cls.includes("broken")) return
        if (linkResolves(target, slugs)) return
        cls.push("broken")
        node.properties.className = cls
        node.properties.tabIndex = -1
        node.properties.ariaDisabled = "true"
      })
    }

    // 2. empty folders / unused hand-written tag pages
    const rel = data.relativePath
    const tagPage = typeof rel === "string" && rel.match(/^tags\/(.+)\.md$/i)
    if (tagPage && tagPage[1].toLowerCase() !== "index" && !usedTags(contentDir).has(tagPage[1].toLowerCase())) {
      data.unlisted = true
    }
    if (typeof rel === "string" && /(^|\/)index\.md$/i.test(rel) && rel.includes("/")) {
      const dir = path.join(contentDir, path.dirname(rel))
      if (!folderHasContent(dir) && !indexIsSubstantial(path.join(contentDir, rel))) data.unlisted = true
    }
  }
}

export const SiteHygiene = () => ({
  name: "SiteHygiene",
  htmlPlugins(ctx) {
    return [rehypeSiteHygiene(ctx)]
  },
})
