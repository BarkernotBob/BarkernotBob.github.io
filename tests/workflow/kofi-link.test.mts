/**
 * Ko-fi link regression suite.  Run: npx tsx --test tests/workflow/kofi-link.test.mts
 *
 * Guards that the Ko-fi support link stays on the site in both places Isaiah chose:
 * the home splash (next to "Subscribe via RSS") and the site-wide footer.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const KOFI = "https://ko-fi.com/theprofit"

test("home splash links to Ko-fi in a new tab, without a hover popover", () => {
  const src = fs.readFileSync(path.join(ROOT, "content", "index.md"), "utf8")
  const a = src.match(new RegExp(`<a[^>]*href="${KOFI.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>`))
  assert.ok(a, "content/index.md has no Ko-fi link")
  assert.match(a[0], /no-popover/)
  assert.match(a[0], /target="_blank"/)
})

test("footer plugin is enabled and its links point at Ko-fi", () => {
  const cfg = fs.readFileSync(path.join(ROOT, "quartz.config.default.yaml"), "utf8")
  const block = cfg.match(/- source: github:quartz-community\/footer\n((?: {4}.*\n|\s*\n)*)/)
  assert.ok(block, "footer plugin entry missing from quartz.config.default.yaml")
  assert.match(block[1], /enabled: true/)
  assert.ok(block[1].includes(KOFI), "footer links lack the Ko-fi URL")
  assert.ok(!block[1].includes("jackyzha0"), "footer still shows Quartz's default links")
})
