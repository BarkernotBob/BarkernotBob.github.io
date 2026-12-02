#!/usr/bin/env node
// rss-feed.check.mjs — sanity-checks the BUILT feed (public/index.xml) so a plugin update
// or patch drift can't silently ship a feed that readers show as garbage.
// Run after `npx quartz build`:  node tests/workflow/rss-feed.check.mjs [path]
// Runs in deploy.yml right after the build step (gates the deploy).
// The fixes it guards live in patch-plugins.mjs (patches 4 and 5, content-index).

import { readFileSync } from "node:fs"

const file = process.argv[2] ?? "public/index.xml"
const xml = readFileSync(file, "utf8")
const failures = []
const fail = (msg) => failures.push(msg)

if (!xml.startsWith('<?xml version="1.0"')) fail("missing XML declaration")
if (!/<rss version="2.0">/.test(xml)) fail("missing <rss version=\"2.0\">")
if (!/<channel>[^]*<\/channel>/.test(xml)) fail("missing <channel>")

const items = [...xml.matchAll(/<item>([^]*?)<\/item>/g)].map((m) => m[1])
if (items.length < 5) fail(`only ${items.length} items (expected at least 5)`)

for (const item of items) {
  const title = item.match(/<title>([^]*?)<\/title>/)?.[1] ?? "(no title)"
  const link = item.match(/<link>([^]*?)<\/link>/)?.[1] ?? ""
  const where = `"${title}"`
  if (!link.startsWith("https://")) fail(`${where}: link is not absolute: ${link}`)
  if (/\/(index|tags(\/[^/]*)?)$/.test(link)) fail(`${where}: folder/tag page leaked into feed`)
  if (!/<pubDate>[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} /.test(item)) fail(`${where}: bad or missing pubDate`)

  const cdata = item.match(/<description><!\[CDATA\[([^]*)\]\]><\/description>/)
  if (!cdata) {
    fail(`${where}: description is not a single CDATA block`)
    continue
  }
  const body = cdata[1]
  if (/&lt;\/?(p|a|h\d|ul|li|iframe|div|span)\b/.test(body))
    fail(`${where}: HTML is double-escaped (readers would show literal tags)`)
  if (!body.replace(/<[^>]*>/g, "").trim() && !/<(iframe|img|video|audio|picture|object|embed)\b/.test(body)) fail(`${where}: empty description`)
  if (/Loading…|Loading\.\.\./.test(body)) fail(`${where}: placeholder "Loading…" text in description`)
  if (/<svg\b/.test(body)) fail(`${where}: inline <svg> icon clutter in description`)
  for (const tag of body.match(/<[a-zA-Z][^>]*>/g) ?? [])
    for (const [, attr, val] of tag.matchAll(/ (href|src)="([^"]*)"/g))
      if (!/^[a-z][a-z0-9+.-]*:/i.test(val)) fail(`${where}: relative ${attr}="${val}" (breaks in readers)`)
  if (/<iframe[^>]*youtube(-nocookie)?\.com\/embed/.test(body) && !/youtube\.com\/(watch\?v=|playlist\?list=)/.test(body))
    fail(`${where}: YouTube embed without a plain "Watch on YouTube" link`)
}

if (failures.length) {
  console.error(`✗ RSS feed check failed (${file}):`)
  for (const f of failures) console.error("  - " + f)
  process.exit(1)
}
console.log(`✓ RSS feed OK: ${items.length} items in ${file}`)
