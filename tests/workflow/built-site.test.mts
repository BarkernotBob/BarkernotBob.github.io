/**
 * Built-site checks.  Run AFTER `npx quartz build`:
 *   npx tsx --test tests/workflow/built-site.test.mts
 *
 * Reads public/ — the exact files that get deployed — so it catches what only
 * shows up once plugins have run. Guards (Dec 2026 UI/UX review):
 *   - links that send a visitor to "page not found"
 *   - launcher stubs leaking "Loading X… click here" into summaries/search
 *   - tag pages and folders that list nothing
 *   - raw `[!!info|…]` inline-admonition markup on a page
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { planRails, SECTION_PAIRS } from "../../quartz/components/scripts/rightRail"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const PUBLIC = path.join(ROOT, "public")

if (!fs.existsSync(path.join(PUBLIC, "index.html"))) {
  throw new Error("public/ is missing — run `npx quartz build` first")
}

function htmlFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return p === path.join(PUBLIC, "static") ? [] : htmlFiles(p)
    return e.name.endsWith(".html") ? [p] : []
  })
}

// Quartz pages only: public/static/ holds the standalone apps, which have their own suites.
const pages = htmlFiles(PUBLIC)
  .map((f) => ({ f, rel: path.relative(PUBLIC, f), html: fs.readFileSync(f, "utf8") }))
  .filter((p) => !p.html.includes('http-equiv="refresh"')) // alias redirect stubs
const index: Record<string, any> = JSON.parse(fs.readFileSync(path.join(PUBLIC, "static/contentIndex.json"), "utf8"))

const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")

function resolves(fromFile: string, href: string): boolean {
  const clean = decodeURIComponent(decode(href).split(/[#?]/)[0])
  if (!clean) return true
  const target = clean.startsWith("/") ? path.join(PUBLIC, clean) : path.join(path.dirname(fromFile), clean)
  return [target, `${target}.html`, path.join(target, "index.html")].some((t) => {
    try {
      return fs.statSync(t).isFile()
    } catch {
      return false
    }
  })
}

test("every clickable internal link opens a real page, and no real page is made unclickable", () => {
  const dead: string[] = []
  const wronglyBroken: string[] = []
  for (const p of pages) {
    for (const m of p.html.matchAll(/<a\s([^>]*)>/g)) {
      const attrs = m[1]
      const href = attrs.match(/href="([^"]*)"/)?.[1]
      if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) continue
      const ok = resolves(p.f, href)
      if (/class="[^"]*\bbroken\b/.test(attrs)) {
        // Unpublished note: rendered as plain text. But a real page wrongly
        // marked broken would be an unclickable link — e.g. the home cards.
        if (ok) wronglyBroken.push(`${p.rel} → ${href}`)
        continue
      }
      if (!ok) dead.push(`${p.rel} → ${href}`)
    }
  }
  assert.deepEqual([...new Set(dead)], [], "links to pages that don't exist")
  assert.deepEqual([...new Set(wronglyBroken)], [], "real pages rendered as unclickable plain text")
})

test("no summary or search text is launcher placeholder text", () => {
  const leaks = Object.entries(index)
    .filter(([, e]) => /if it doesn.t open automatically/i.test(String(e.content ?? "")))
    .map(([slug]) => slug)
  assert.deepEqual(leaks, [])
})

test("no page shows raw inline-admonition markup", () => {
  const raw = pages.filter((p) => /<code[^>]*>\[!![\w-]+\|/.test(p.html)).map((p) => p.rel)
  assert.deepEqual(raw, [])
})

test("every listed tag page has at least one page with that tag", () => {
  const tagged = new Set(
    Object.entries(index)
      .filter(([slug]) => !slug.startsWith("tags/"))
      .flatMap(([, e]) => (e.tags ?? []).map((t: string) => t.toLowerCase())),
  )
  const empty = Object.keys(index)
    .filter((s) => s.startsWith("tags/") && s !== "tags/index")
    .filter((s) => !tagged.has(s.slice(5).toLowerCase()))
  assert.deepEqual(empty, [])
})

test("every listed folder has something in it", async () => {
  // Same rule as the site-hygiene plugin, which hides folders at build time.
  const { indexIsSubstantial } = await import("../../quartz/plugins/custom/site-hygiene/dist/index.js")
  const slugs = Object.keys(index)
  const empty = slugs
    .filter((s) => s.endsWith("/index") && !s.startsWith("tags/"))
    .filter((s) => {
      const prefix = s.slice(0, -"index".length)
      const hasChild = slugs.some((o) => o !== s && o.startsWith(prefix))
      return !hasChild && !indexIsSubstantial(path.join(ROOT, "content", String(index[s].filePath)))
    })
  assert.deepEqual(empty, [])
})

test("every site-wide script parses (one syntax error silently kills the sidebar, filters and search)", async () => {
  const vm = await import("node:vm")
  const bad: string[] = []
  const scriptsDir = path.join(PUBLIC, "static", "scripts")
  const files = [
    ...fs.readdirSync(PUBLIC).filter((f) => f.endsWith(".js")),
    ...(fs.existsSync(scriptsDir) ? fs.readdirSync(scriptsDir).filter((f) => f.endsWith(".js")).map((f) => `static/scripts/${f}`) : []),
  ]
  for (const f of files) {
    const src = fs.readFileSync(path.join(PUBLIC, f), "utf8")
    try {
      new vm.Script(src, { filename: f })
    } catch (e) {
      // ES-module output can't compile as a classic script; only syntax errors matter.
      if (e instanceof SyntaxError && !/import|export|await/.test(e.message)) bad.push(`${f}: ${e.message}`)
    }
  }
  assert.deepEqual(bad, [])
})

// ---- Home cards + listing pictures (Dec 2026) --------------------------------
test("listing pictures render and every one is deployed", () => {
  for (const p of pages) {
    for (const m of p.html.matchAll(/<img class="section-thumb" src="([^"]+)"/g)) {
      const t = decode(m[1])
      if (/^https?:/.test(t)) continue
      assert.ok(fs.existsSync(path.join(PUBLIC, t)), `${p.rel}: listing picture not deployed: ${t}`)
    }
  }
  // Pictures actually render (patch-plugins.mjs patch 7 applied). Which rows need
  // one is the non-blocking site-sections suite's job.
  for (const sec of ["games", "tools"]) {
    const html = fs.readFileSync(path.join(PUBLIC, sec, "index.html"), "utf8")
    assert.ok(/<img class="section-thumb"/.test(html), `${sec}: list page shows no pictures`)
  }
})

test("content index carries what the home cards need", () => {
  for (const sec of ["games", "tools", "youtube"]) {
    const items = Object.entries(index).filter(([s]) => s.startsWith(sec + "/") && !s.endsWith("/index"))
    assert.ok(items.length > 0, `${sec}: nothing in the content index`)
    assert.ok(items.every(([, e]) => typeof e.ts === "number"), `${sec}: entries missing ts (patch-plugins.mjs patch 6 not applied?)`)
    if (sec !== "youtube") assert.ok(items.every(([, e]) => typeof e.thumbnail === "string"), `${sec}: entries missing thumbnail`)
  }
})

test("every page with a right-hand column gets something in it, and every suggestion opens a real page", () => {
  const empty: string[] = []
  const dead: string[] = []
  for (const p of pages) {
    if (!/class="right sidebar"/.test(p.html)) continue
    const slug = p.html.match(/<body[^>]*data-slug="([^"]*)"/)?.[1]
    if (slug === undefined) continue
    const rails = planRails(index, decode(slug), p.html.includes("page-listing"), SECTION_PAIRS)
    if (!rails.some((r) => r.items.length > 0)) empty.push(p.rel)
    for (const r of rails)
      for (const it of r.items) if (!resolves(p.f, "/" + it.slug)) dead.push(`${p.rel} → ${r.title}: ${it.slug}`)
  }
  assert.deepEqual(empty, [], "pages whose right column would be empty")
  assert.deepEqual(dead, [], "right-column suggestions that lead to page not found")
})
