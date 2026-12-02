/**
 * Site-sections regression suite.  Run: npx tsx --test tests/workflow/site-sections.test.mts
 *
 * Guards the bug where four theology notes showed up under Games. The publish /
 * preview scripts auto-make a "launcher" page for every quartz/static/*.html. They
 * only checked content/<default folder>/<Name>.md, so a note that already
 * launched the same file from elsewhere (notes/Theology/Word Study Fallacies.md)
 * got a second copy dropped into games/, the default folder.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import { execFileSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parse as parseYaml } from "yaml"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const CONTENT = path.join(ROOT, "content")
const STATIC = path.join(ROOT, "quartz", "static")
const SCRIPTS = ["Publish Changes.command", "Preview Website.command"]

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? walk(p) : e.name.endsWith(".md") ? [p] : []
  })
}

/** Every content page that launches a /static file, keyed by that file. */
function launchers(): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const file of walk(CONTENT)) {
    const src = fs.readFileSync(file, "utf8")
    if (/^publish:\s*false\s*$/m.test(src)) continue
    for (const m of src.matchAll(/data-static-redirect="\/static\/([^"]+)"/g)) {
      const rel = path.relative(CONTENT, file)
      out.set(m[1], [...(out.get(m[1]) ?? []), rel])
    }
  }
  return out
}

/** Parse a zsh `NAME=(k v k v)` associative-array line out of a launcher script. */
function assoc(script: string, name: string): Map<string, string> {
  const m = script.match(new RegExp(`^${name}=\\(([^)]*)\\)`, "m"))
  assert.ok(m, `${name}=(...) not found`)
  const words = m[1].trim().split(/\s+/)
  const map = new Map<string, string>()
  for (let i = 0; i < words.length; i += 2) map.set(words[i], words[i + 1])
  return map
}

const scripts = SCRIPTS.map((s) => ({ name: s, src: fs.readFileSync(path.join(ROOT, s), "utf8") }))
const folderMap = assoc(scripts[0].src, "LAUNCH_FOLDER")
const skip = assoc(scripts[0].src, "LAUNCH_SKIP")

test("no static app has two published launcher pages", () => {
  const dupes = [...launchers()].filter(([, pages]) => pages.length > 1)
  assert.deepEqual(dupes, [], "same app launched from more than one page (one is probably misfiled)")
})

test("Publish and Preview agree on where apps go", () => {
  for (const s of scripts.slice(1)) {
    assert.deepEqual(assoc(s.src, "LAUNCH_FOLDER"), folderMap, `${s.name} LAUNCH_FOLDER differs`)
    assert.deepEqual(assoc(s.src, "LAUNCH_SKIP"), skip, `${s.name} LAUNCH_SKIP differs`)
  }
})

test("launcher scripts skip apps that already have a published page anywhere in content/", () => {
  // Run each script's real guard (bash-compatible) against a scratch content/ tree.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "launch-guard-"))
  const page = (rel: string, fname: string, extra = "") => {
    fs.mkdirSync(path.dirname(path.join(tmp, "content", rel)), { recursive: true })
    fs.writeFileSync(
      path.join(tmp, "content", rel),
      `---\ntitle: x\n${extra}---\n<a data-static-redirect="/static/${fname}">go</a>\n`,
    )
  }
  page("notes/Theology/Has A Page.md", "HasPage.html")
  page("notes/Draft Only.md", "DraftOnly.html", "publish: false\n")
  try {
    for (const s of scripts) {
      const m = s.src.match(/^\s*(if grep -rlF[^]*?then continue; fi)$/m)
      assert.ok(m, `${s.name} lost the duplicate-page guard`)
      const skips = (fname: string) =>
        execFileSync("bash", ["-c", `fname='${fname}'; for _ in 1; do ${m[1]}; echo create; done`], {
          cwd: tmp,
          encoding: "utf8",
        }).trim() === ""
      assert.equal(skips("HasPage.html"), true, `${s.name}: would duplicate a page filed elsewhere`)
      assert.equal(skips("DraftOnly.html"), false, `${s.name}: an unpublished note hid the app`)
      assert.equal(skips("Brand-New.html"), false, `${s.name}: a new app got no page`)
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("every static app is hidden or already has its page (nothing falls into the default folder)", () => {
  const pages = launchers()
  const missing = fs
    .readdirSync(STATIC)
    .filter((f) => f.endsWith(".html"))
    .filter((f) => !skip.has(f.replace(/\.html$/, "")) && !pages.has(f))
  assert.deepEqual(missing, [], "add these to LAUNCH_FOLDER (or LAUNCH_SKIP) in both scripts")
})

test("launcher pages for mapped apps live in their mapped section", () => {
  const wrong: string[] = []
  for (const [file, pages] of launchers()) {
    const folder = folderMap.get(file.replace(/\.html$/, ""))
    if (!folder) continue
    for (const p of pages) if (p.split(path.sep)[0] !== folder) wrong.push(`${p} (expected ${folder}/)`)
  }
  assert.deepEqual(wrong, [])
})

test("games/ only holds game launchers", () => {
  const games = new Set([...folderMap].filter(([, f]) => f === "games").map(([b]) => `${b}.md`))
  const stray = fs
    .readdirSync(path.join(CONTENT, "games"))
    .filter((f) => f.endsWith(".md") && f !== "index.md" && !games.has(f))
  assert.deepEqual(stray, [], "non-game page in games/ — move it, or add it to LAUNCH_FOLDER as a game")
})

test("YouTube videos sit in a subsection, not loose in youtube/", () => {
  const loose = fs
    .readdirSync(path.join(CONTENT, "youtube"))
    .filter((f) => f.endsWith(".md") && f !== "index.md")
  assert.deepEqual(loose, [], "move into recommended/, chapel-messages/ or my-content/")
})

test("listing excerpts decode HTML entities (no 'Ball&amp;Chain')", () => {
  const src = fs.readFileSync(path.join(ROOT, "quartz/plugins/emitters/componentResources.ts"), "utf8")
  const fn = src.slice(src.indexOf("async function quartzListingDesc"))
  assert.match(fn.slice(0, 2000), /dec\.innerHTML = entry\.content/)
  assert.doesNotMatch(fn.slice(0, 2000), /const text = entry\.content/)
})

// Non-blocking on purpose (this suite never stops a publish): a brand-new app
// still gets a tidy "Open <title>." summary from the site-hygiene plugin, so a
// missing description is a nudge, not an outage.
test("every launcher page has a real summary (frontmatter or the app's <meta description>)", () => {
  const missing: string[] = []
  for (const [fname, pagesFor] of launchers()) {
    for (const rel of pagesFor) {
      const src = fs.readFileSync(path.join(CONTENT, rel), "utf8")
      const fm = src.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? ""
      if (/^description:\s*\S/m.test(fm)) continue
      const file = fname.endsWith("/") ? `${fname}index.html` : fname
      let html = ""
      try {
        html = fs.readFileSync(path.join(STATIC, file), "utf8")
      } catch {}
      if (!/<meta\s+(name=["']description["']\s+content|content=["'][^"']+["']\s+name=["']description)/i.test(html)) missing.push(rel)
    }
  }
  assert.deepEqual(missing, [], "add a one-sentence `description:` to these pages' frontmatter")
})

// The sidebar's "Sections" heading is the explorer's collapse toggle, but
// custom.scss forces the tree always-open on inner pages, so the toggle only
// flipped its chevron and read as an empty dropdown. Keep it a plain label.
test("sidebar 'Sections' heading is a plain label, not a dead dropdown", () => {
  const scss = fs.readFileSync(path.join(ROOT, "quartz", "styles", "custom.scss"), "utf8")
  assert.match(scss, /button\.desktop-explorer\s*\{[^}]*pointer-events:\s*none/)
  assert.match(scss, /button\.desktop-explorer\s+\.fold\s*\{[^}]*display:\s*none/)
})

// ---- Home cards + listing pictures (Dec 2026) --------------------------------
// Non-blocking on purpose (this suite is outside deploy's `needs`): a missing
// picture already falls back to a placeholder tile and an empty section to
// "Coming soon", so these flag work to do without stopping a publish.
type Page = { rel: string; fm: Record<string, any>; body: string }
const isTrue = (v: unknown) => v === true || v === "true"
const pages: Page[] = walk(CONTENT)
  .map((file) => {
    const src = fs.readFileSync(file, "utf8")
    const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
    let fm: Record<string, any> = {}
    try { fm = (m && parseYaml(m[1])) || {} } catch {}
    return { rel: path.relative(CONTENT, file).split(path.sep).join("/"), fm, body: m ? src.slice(m[0].length) : src }
  })
  .filter((p) => !(p.fm.publish === false || p.fm.publish === "false" || isTrue(p.fm.draft) || isTrue(p.fm.unlisted)))


const homeSrc = fs.readFileSync(path.join(CONTENT, "index.md"), "utf8")
const homeCards = [...homeSrc.matchAll(/<a\s+class="splash-card[^"]*"[^>]*>/g)].map((m) => m[0])
const sectionOf = (p: Page) => p.rel.split("/")[0]
const isFolderIndex = (p: Page) => p.rel.endsWith("/index.md") || p.rel === "index.md"
const isLauncher = (p: Page) => /data-static-redirect="/.test(p.body)

test("every home card is wired to a section that has something in it", () => {
  assert.ok(homeCards.length > 0, "no .splash-card found in content/index.md")
  const problems = homeCards.flatMap((tag) => {
    const sec = tag.match(/data-section="([^"]+)"/)?.[1]
    if (!sec) return [`card has no data-section (it would stay empty): ${tag}`]
    if (!/data-nouns?="[^"]+"[\s\S]*data-nouns?="[^"]+"/.test(tag)) return [`${sec}: card needs data-noun and data-nouns`]
    const n = pages.filter((p) => sectionOf(p) === sec && !isFolderIndex(p)).length
    return n === 0 ? [`${sec}: no published pages, so the card would say "Coming soon"`] : []
  })
  assert.deepEqual(problems, [])
})

test("every game and tool has a picture for its list row", () => {
  const missing = pages
    .filter((p) => ["games", "tools"].includes(sectionOf(p)) && !isFolderIndex(p) && isLauncher(p))
    .filter((p) => typeof p.fm.thumbnail !== "string" || !p.fm.thumbnail.trim())
    .map((p) => p.rel)
  assert.deepEqual(missing, [], "add `thumbnail: thumbs/<name>.webp` to the page's frontmatter (see QUARTZ_GUIDE.md)")
})

test("every thumbnail path points at a real file", () => {
  const bad = pages
    .filter((p) => typeof p.fm.thumbnail === "string" && !/^https?:\/\//i.test(p.fm.thumbnail))
    .filter((p) => {
      const t = p.fm.thumbnail.trim()
      const file = t.startsWith("/static/")
        ? path.join(STATIC, t.slice("/static/".length))
        : t.startsWith("/") ? path.join(CONTENT, t) : path.join(CONTENT, path.dirname(p.rel), t)
      return !fs.existsSync(file)
    })
    .map((p) => `${p.rel}: ${p.fm.thumbnail}`)
  assert.deepEqual(bad, [], "the picture file is missing or the path is misspelled")
})

test("at most one featured item per section", () => {
  const bySec = new Map<string, string[]>()
  for (const p of pages.filter((p) => isTrue(p.fm.featured))) bySec.set(sectionOf(p), [...(bySec.get(sectionOf(p)) ?? []), p.rel])
  const dupes = [...bySec].filter(([, v]) => v.length > 1)
  assert.deepEqual(dupes, [], "remove `featured: true` from all but one page in the section")
})
