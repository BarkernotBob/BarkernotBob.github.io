#!/usr/bin/env node
// patch-plugins.mjs — teaches two freshly-installed Quartz community plugins to honor a
// numeric `order:` frontmatter field, so you can hand-sort any folder's list page AND the
// left sidebar (see QUARTZ_GUIDE.md → "Changing the order pages appear in").
//
// WHY THIS EXISTS: the live build (and a fresh local setup) runs `npx quartz plugin install`,
// which re-downloads these plugins and wipes any hand edits to their compiled `dist/` files.
// So the order support can't live as a committed source edit — it has to be re-applied after
// every install. This script is the single source of truth for that, and is invoked from:
//   - .github/workflows/deploy.yml  (live GitHub Pages build)
//   - Publish Changes.command       (local publish)
//   - Preview Website.command       (local preview)
// right after the existing `sed` plugin patches. It is idempotent: a guard marker makes
// re-runs a no-op, and it prints what it did (or why it skipped).
//
// The two pieces:
//   1. folder-page  — sorts the items shown ON a folder's index page (e.g. /games).
//   2. content-index — adds `order` to contentIndex.json, the data the SIDEBAR reads. The
//      sidebar's own sort is the `sortFn` in quartz.config.default.yaml (committed), which
//      reads `a.data.order`; without this it'd always be undefined.

import { readFileSync, writeFileSync, existsSync } from "node:fs"

const MARKER = "/* order-frontmatter patch */"
const PUBLISH_MARKER = "/* publish-by-default patch */"
const RSS_MARKER = "/* rss-exclude-tags patch */"
let patched = 0
let skipped = 0

function patchFile(path, transform, marker = MARKER) {
  if (!existsSync(path)) {
    console.warn(`  ⚠ not found (skipped): ${path}`)
    return
  }
  const src = readFileSync(path, "utf8")
  if (src.includes(marker)) {
    skipped++
    return
  }
  const out = transform(src)
  if (out === null) {
    console.warn(`  ⚠ anchor not found, left unchanged: ${path}`)
    return
  }
  writeFileSync(path, out, "utf8")
  patched++
  console.log(`  ✓ patched ${path}`)
}

// --- 1. folder-page: order-aware comparator in byDateAndAlphabeticalFolderFirst ---
// Insert the order check right after the folder-first guard and before the date sort.
// Param names are captured by regex so this survives a bundler renaming them.
const folderPageFiles = [
  ".quartz/plugins/folder-page/dist/index.js",
  ".quartz/plugins/folder-page/dist/components/index.js",
]
const folderAnchor =
  /if \(!\w+IsFolder && \w+IsFolder\) return 1;\n([ \t]*)if \((\w+)\.dates && (\w+)\.dates\) \{/
for (const f of folderPageFiles) {
  patchFile(f, (src) => {
    const m = src.match(folderAnchor)
    if (!m) return null
    const [, indent, a, b] = m
    const block =
      `${indent}${MARKER}\n` +
      `${indent}const __ao = ${a}.frontmatter?.order;\n` +
      `${indent}const __bo = ${b}.frontmatter?.order;\n` +
      `${indent}if (typeof __ao === "number" && typeof __bo === "number") return __ao - __bo;\n` +
      `${indent}if (typeof __ao === "number") return -1;\n` +
      `${indent}if (typeof __bo === "number") return 1;\n`
    return src.replace(
      folderAnchor,
      (full) => full.replace(`${indent}if (${a}.dates`, `${block}${indent}if (${a}.dates`),
    )
  })
}

// --- 2. content-index: include `order` in each entry of contentIndex.json ---
// The frontmatter var name is captured so a rename won't silently break the patch.
const contentIndexFile = ".quartz/plugins/content-index/dist/index.js"
patchFile(contentIndexFile, (src) => {
  const fmMatch = src.match(/const (\w+) = data\.frontmatter \?\? \{\};/)
  const anchor = /description: data\.description \?\? ""\n([ \t]*)\}\);/
  if (!fmMatch || !anchor.test(src)) return null
  const fm = fmMatch[1]
  return src.replace(
    anchor,
    (_full, indent) =>
      `description: data.description ?? "", ${MARKER} order: typeof ${fm}.order === "number" ? ${fm}.order : void 0\n${indent}});`,
  )
})

// --- 3. explicit-publish: honor publishByDefault option ---
// The plugin as shipped ignores the publishByDefault option entirely — it only publishes
// notes with an explicit publish:true. This patch makes it:
//   - hide anything with publish:false or draft:true
//   - publish everything else when publishByDefault is true (set in quartz.config.default.yaml)
//   - fall back to requiring publish:true when publishByDefault is false/absent
const explicitPublishFile = ".quartz/plugins/explicit-publish/dist/index.js"
patchFile(explicitPublishFile, (src) => {
  // Accept opts so the outer function receives the plugin options from quartz config
  const withOpts = src.replace("() => ({", "(opts) => ({")
  if (withOpts === src) return null
  // Replace the shouldPublish body
  const oldReturn = "return frontmatter?.publish === true || frontmatter?.publish === \"true\";"
  const newReturn =
    `${PUBLISH_MARKER}\n` +
    `    if (frontmatter?.publish === false || frontmatter?.publish === "false") return false;\n` +
    `    if (frontmatter?.draft === true || frontmatter?.draft === "true") return false;\n` +
    `    if (opts?.publishByDefault) return true;\n` +
    `    return frontmatter?.publish === true || frontmatter?.publish === "true";`
  if (!withOpts.includes(oldReturn)) return null
  return withOpts.replace(oldReturn, newReturn)
}, PUBLISH_MARKER)

// --- 4. content-index: clean up the RSS feed ---
// The RSS emitter iterates the WHOLE content index, so auto-generated list pages pollute the
// feed and redirect-stub pages dump their raw "Loading… click here" HTML into the entry body.
// We make two changes to the feed ONLY (sitemap + search index are untouched):
//   A. FILTER OUT non-articles: tag list pages (slug under tags/) and home/folder landing
//      pages (slug "index" or ending /index, e.g. the "Theology" folder page).
//   B. CLEAN UP static-file launchers: the games/tools/essay stubs whose whole job is to
//      redirect to a /static/*.html app. Instead of their ugly raw HTML, emit a tidy
//      "Open <title> →" link (pointing at the same /static file). Detected by the
//      data-static-redirect marker. Relies on rssFullHtml:true (quartz.config.default.yaml)
//      so the launcher's HTML lands in richContent where we can see + parse that marker.
// Two anchors, both inside generateRSSFeed: the `const items = Array.from(idx).sort(` list
// builder, and the `${content.richContent ?? content.description}` description expression.
patchFile(contentIndexFile, (src) => {
  const itemsAnchor = "const items = Array.from(idx).sort("
  const descAnchor = "${content.richContent ?? content.description}"
  if (!src.includes(itemsAnchor) || !src.includes(descAnchor)) return null
  const helper =
    `function __rssBody(content, base) { ${RSS_MARKER} ` +
    `var rc = content.richContent; ` +
    `if (rc && rc.indexOf("data-static-redirect") !== -1) { ` +
    `var m = rc.match(/data-static-redirect=(?:"|&quot;)([^"&]+)/); ` +
    `if (m) return '<p><a href="https://' + base + m[1] + '">Open ' + escapeHTML(content.title || "page") + ' →</a></p>'; ` +
    `return content.description || ""; } ` +
    `var body = rc != null ? rc : content.description; ` +
    // Quartz appends a full inline <svg> icon to every external link and heading anchor;
    // in a feed those are pure clutter. Strip them (richContent is escaped, so match &lt;svg…).
    `if (typeof body === "string") body = body.replace(new RegExp("&lt;svg[^]*?&lt;/svg&gt;", "g"), ""); ` +
    `return body; }\n  `
  const filter =
    `.filter(([__slug]) => { ` +
    `if (__slug === "index" || __slug.endsWith("/index")) return false; ` +
    `if (__slug === "tags" || __slug.startsWith("tags/")) return false; ` +
    `return true; })`
  return src
    .replace(itemsAnchor, helper + `const items = Array.from(idx)${filter}.sort(`)
    .replace(descAnchor, "${__rssBody(content, base)}")
}, RSS_MARKER)

// --- 5. content-index: make RSS item bodies actually readable in feed readers ---
// Layered ON TOP of patch 4 (wraps its __rssBody), so it applies both to a fresh plugin
// install and to a local copy that patch 4 already touched. Fixes:
//   a. Double escaping: the plugin escapeHTML()s the note HTML and then ALSO wraps it in
//      CDATA, so readers showed literal "<p>…</p>" text. Undo the escape (CDATA is enough).
//   b. Relative links ("../confounding", "#heading") resolve against the reader, not the
//      site, so they broke. Rewrite href/src inside real tags to absolute URLs.
//   c. YouTube embeds: most readers strip <iframe>, leaving nothing. Add a plain link.
//   d. A note with no body (e.g. a clipped video) gave an empty item. Fall back to its
//      description, then to a link to the page.
//   e. A literal "]]>" in a note would end the CDATA early and break the XML.
// Regression check: tests/workflow/rss-feed.check.mjs (run on the built feed in deploy.yml).
const RSS_BODY_MARKER = "/* rss-readable-body patch */"
function __rssBodyV2(content, base) {
  var rc = content.richContent
  var body = __rssBody(content, base) || ""
  var isRedirect = !!rc && rc.indexOf("data-static-redirect") !== -1
  var isEscapedHtml = !!rc && !isRedirect
  if (isEscapedHtml) {
    body = body
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, "&")
  } else if (!(isRedirect && body.indexOf('<p><a href="https://') === 0)) {
    // Not note HTML and not patch 4's "Open … →" launcher link: plain-text description.
    body = body ? "<p>" + escapeHTML(body) + "</p>" : ""
  }
  var pageUrl = "https://" + base + "/" + encodeURI(content.slug)
  // Only touch attributes inside real tags, never text in <pre>/<code> (where "<" is &#x3C;).
  body = body.replace(/<[a-zA-Z][^>]*>/g, function (tag) {
    return tag.replace(/ (href|src)="([^"]*)"/g, function (all, attr, val) {
      try {
        var raw = val
          .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)) })
          .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(+d) })
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, "&")
        return " " + attr + '="' + new URL(raw, pageUrl).href.replace(/&/g, "&amp;").replace(/"/g, "%22") + '"'
      } catch (e) {
        return all
      }
    })
  })
  body = body.replace(/(<iframe\b[^>]*\bsrc="https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([^"?]*)(?:\?([^"]*))?"[^>]*>\s*<\/iframe>)/g, function (all, frame, id, query) {
    var q = (query || "").replace(/&amp;/g, "&")
    var list = (q.match(/(?:^|&)list=([^&]+)/) || [])[1]
    var start = (q.match(/(?:^|&)(?:start|t)=(\d+)/) || [])[1]
    var url
    if (id === "videoseries" && list) url = "https://www.youtube.com/playlist?list=" + list
    else if (/^[\w-]+$/.test(id)) url = "https://www.youtube.com/watch?v=" + id + (list ? "&amp;list=" + list : "") + (start ? "&amp;t=" + start : "")
    else return all
    return frame + '<a href="' + url + '">Watch on YouTube →</a>'
  })
  if (!body.replace(/<[^>]*>/g, "").trim() && !/<(iframe|img|video|audio|picture|object|embed)\b/.test(body)) {
    body = content.description
      ? "<p>" + escapeHTML(content.description) + "</p>"
      : ""
    body += '<p><a href="' + pageUrl + '">Read on the site →</a></p>'
  }
  return body.split("]]>").join("]]]]><![CDATA[>")
}
patchFile(contentIndexFile, (src) => {
  const descAnchor = "${__rssBody(content, base)}"
  const helperAnchor = "function __rssBody(content, base) {"
  if (!src.includes(descAnchor) || !src.includes(helperAnchor)) return null
  const helper = __rssBodyV2.toString().replace("{", `{ ${RSS_BODY_MARKER}`) + "\n  "
  return src
    .replace(helperAnchor, helper + helperAnchor)
    .replace(descAnchor, "${__rssBodyV2(content, base)}")
}, RSS_BODY_MARKER)

// --- 6. content-index: home-card fields ---
// The home page's Tools / YouTube / Games cards show "N items" plus one featured item,
// read from contentIndex.json. Add what they need to each entry: `thumbnail` (already
// resolved to a site path by the site-hygiene transformer), `featured`, and `ts` (the
// page date in ms, for the "newest item" fallback when nothing is marked featured).
const CARD_MARKER = "/* home-card-fields patch */"
patchFile(contentIndexFile, (src) => {
  const fmMatch = src.match(/const (\w+) = data\.frontmatter \?\? \{\};/)
  if (!fmMatch || !src.includes(MARKER + " order:")) return null
  const fm = fmMatch[1]
  // Undated pages get `new Date()` (build time) from the plugin, which would make them
  // win the "newest" fallback every build; only emit ts for a real date.
  const getDateFn = src.match(/const date = (\w+)\(data\) \?\?/)
  if (!getDateFn) return null
  return src.replace(
    MARKER + " order:",
    `${CARD_MARKER} thumbnail: typeof ${fm}.thumbnail === "string" ? ${fm}.thumbnail : void 0, ` +
      `featured: ${fm}.featured === true || ${fm}.featured === "true" ? true : void 0, ` +
      `ts: (() => { const d = ${getDateFn[1]}(data); return d instanceof Date && !isNaN(d) ? d.getTime() : void 0; })(), ${MARKER} order:`,
  )
}, CARD_MARKER)

// --- 7. folder-page: thumbnail picture on listing rows ---
// A page with `thumbnail:` frontmatter (Games and Tools; video pages get one
// automatically) shows that picture at the left of its row on its folder's list page.
// Rendered at build time with fixed width/height so nothing shifts when it loads.
const THUMB_MARKER = "/* listing-thumbnail patch */"
for (const f of folderPageFiles) {
  patchFile(f, (src) => {
    const pageVar = src.match(/const title = (\w+)\.frontmatter\?\.title;/)
    const anchor = /(\/\* @__PURE__ \*\/ )?(\w+)\("div", \{ class: "desc", children:/
    const m = src.match(anchor)
    if (!pageVar || !m) return null
    const pg = pageVar[1]
    const h = m[2]
    const img =
      `${THUMB_MARKER} ${pg}.frontmatter?.thumbnail ? ${h}("img", { class: "section-thumb", ` +
      `src: ${pg}.frontmatter.thumbnail, alt: "", loading: "lazy", decoding: "async", width: 160, height: 100 }) : null,\n      `
    return src.replace(anchor, (full) => img + full)
  }, THUMB_MARKER)
}

console.log(`order-frontmatter patch: ${patched} file(s) patched, ${skipped} already current.`)
