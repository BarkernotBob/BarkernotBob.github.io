/**
 * Site-content lint.  Run: npx tsx --test tests/workflow/site-content.test.mts
 *
 * Pure Node, reads content/ only (no build). Each test guards a whole class of
 * "visitor sees junk" bug found in the Dec 2026 UI/UX review, not just the one
 * page where it was first seen:
 *   - a junk tag ("w") from a web clip, and a clip that kept YouTube's
 *     sponsor/affiliate blurb as its description
 *   - a clipped video page with no video on it
 *   - a home-page tag chip pointing at a tag no page uses (#language)
 *   - setup instructions ("create a new file in the content/ folder") shown
 *     to visitors on empty sections
 * The site-hygiene plugin (quartz/plugins/custom/site-hygiene) also guards
 * several of these at build time; this suite catches them before publish.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"
// The build-time plugin's own rules, so this gate and the live site agree.
import { pageTags } from "../../quartz/plugins/custom/site-hygiene/dist/index.js"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const CONTENT = path.join(ROOT, "content")
const IGNORED = new Set(["private", "templates", ".obsidian", ".trash"])

type Page = { rel: string; fm: Record<string, any>; body: string; src: string }

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith(".") || IGNORED.has(e.name)) return []
    const p = path.join(dir, e.name)
    return e.isDirectory() ? walk(p) : e.name.endsWith(".md") ? [p] : []
  })
}

function load(file: string): Page {
  const src = fs.readFileSync(file, "utf8")
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  let fm: Record<string, any> = {}
  if (m) {
    try {
      fm = parse(m[1]) ?? {}
    } catch {
      fm = {}
    }
  }
  return { rel: path.relative(CONTENT, file).split(path.sep).join("/"), fm, body: m ? src.slice(m[0].length) : src, src }
}

const isTrue = (v: unknown) => v === true || v === "true"
const isFalse = (v: unknown) => v === false || v === "false"
// Matches the site-hygiene plugin's isPublished: unlisted pages don't count as content.
const isPublished = (p: Page) => !(isFalse(p.fm.publish) || isTrue(p.fm.draft) || isTrue(p.fm.unlisted))

const pages = walk(CONTENT).map(load).filter(isPublished)
const tagsOf = (p: Page): string[] => [...pageTags(p.src)]

test("every tag is a real word (no 1-letter clipper leftovers like 'w')", () => {
  const bad = pages.flatMap((p) => tagsOf(p).filter((t) => t.length < 2 || /\s/.test(t)).map((t) => `${p.rel}: "${t}"`))
  assert.deepEqual(bad, [], "fix these tags in the note's frontmatter")
})

test("descriptions are short summaries, not pasted video blurbs", () => {
  const bad = pages
    .filter((p) => typeof p.fm.description === "string")
    .filter((p) => p.fm.description.length > 300 || /https?:\/\//.test(p.fm.description))
    .map((p) => p.rel)
  assert.deepEqual(bad, [], "keep `description:` under 300 characters with no links")
})

test("every video page actually embeds its video", () => {
  const missing = pages
    .filter((p) => p.rel.startsWith("youtube/") && !p.rel.endsWith("/index.md") && !p.rel.startsWith("youtube/subscriptions/"))
    .filter((p) => !/!\[[^\]]*\]\(https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\/|<iframe[^>]+youtube/i.test(p.body))
    .map((p) => p.rel)
  assert.deepEqual(missing, [], "add a line like ![](https://www.youtube.com/watch?v=...) to the note body")
})

test("every home-page tag chip points at a tag some page uses", () => {
  const home = fs.readFileSync(path.join(CONTENT, "index.md"), "utf8")
  const chips = [...home.matchAll(/href="\/tags\/([^"]+)"/g)].map((m) => decodeURIComponent(m[1]).toLowerCase())
  const used = new Set(pages.filter((p) => !p.rel.startsWith("tags/")).flatMap(tagsOf))
  assert.deepEqual(chips.filter((c) => !used.has(c)), [], "remove the chip from content/index.md or tag a page with it")
})

test("no page shows site-setup instructions to visitors", () => {
  const leaks = pages
    .filter((p) => /create a new file in the `?content\/|No (videos|messages|notes) added yet/i.test(p.body))
    .map((p) => p.rel)
  assert.deepEqual(leaks, [], "move authoring notes to QUARTZ_GUIDE.md, not a published page")
})
