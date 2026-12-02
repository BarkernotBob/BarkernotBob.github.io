/**
 * Random-page regression suite.  Run: npx tsx --test tests/workflow/random-page.test.mts
 *
 * Game/tool stub pages (data-static-redirect) normally jump straight into the
 * full-screen app. The "Random page" button must never do that: it tags its
 * URL with ?random, and the redirect script then shows the stub as a landing
 * page with a launch button instead. These tests pull the two real browser
 * scripts out of componentResources.ts and run them against a stub DOM.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import vm from "node:vm"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const SRC = fs.readFileSync(path.join(ROOT, "quartz/plugins/emitters/componentResources.ts"), "utf8")

// The injected scripts are TS template literals; evaluate the literal to get
// the exact string shipped to the browser.
function script(marker: string): string {
  const blocks = [...SRC.matchAll(/afterDOMLoaded\.push\(`([\s\S]*?)`\)/g)].map((m) => m[1])
  const body = blocks.find((b) => b.includes(marker))
  assert.ok(body, `script containing ${marker} not found`)
  return new Function("return `" + body + "`")()
}

function fakeEl(tag: string, attrs: Record<string, string> = {}) {
  const el: any = {
    tag, attrs, children: [] as any[], textContent: "", parent: null as any,
    classList: {
      set: new Set<string>(),
      add(c: string) { this.set.add(c) },
      contains(c: string) { return this.set.has(c) },
    },
    getAttribute: (k: string) => attrs[k] ?? null,
    closest(sel: string) { let n = this; while (n) { if (n.tag === sel) return n; n = n.parent } return null },
    replaceChildren(...k: any[]) { el.children = k; k.forEach((c) => (c.parent = el)) },
    prepend(c: any) { el.children.unshift(c); c.parent = el },
    addEventListener(_t: string, fn: any) { el.onclick = fn },
    querySelector: () => null,
  }
  return el
}

function runRedirect(search: string, pathname = "/games/hexchain") {
  const p = fakeEl("p")
  const a = fakeEl("a", { "data-static-redirect": "/static/Hexchain.html" })
  p.replaceChildren(fakeEl("text"), a, fakeEl("text"))
  const title = fakeEl("h1"); title.textContent = " Hexchain 3D "
  const replaced: string[] = []
  const document = {
    querySelector: (s: string) => (s === "[data-static-redirect]" ? a : s === ".article-title" ? title : null),
    addEventListener() {},
  }
  const window = { location: { search, pathname, replace: (u: string) => replaced.push(u) } }
  vm.runInNewContext(script("quartzStaticRedirect"), { document, window, URLSearchParams })
  return { p, a, replaced }
}

test("a direct visit to a game stub still auto-launches it", () => {
  const { replaced } = runRedirect("")
  assert.deepEqual(replaced, ["/static/Hexchain.html"])
})

test("arriving via Random page shows a landing page, never launches", () => {
  const { p, a, replaced } = runRedirect("?random")
  assert.deepEqual(replaced, [])
  assert.equal(a.textContent, "▶ Play Hexchain 3D")
  assert.deepEqual(p.children, [a], "the 'Loading… click here' text is replaced by the button")
  assert.ok(p.classList.contains("static-landing"))
})

test("tools get 'Open', games get 'Play'", () => {
  const { a } = runRedirect("?random", "/tools/tax-modeler")
  assert.match(a.textContent, /^▶ Open /)
})

test("the Random page button always tags its URL with ?random", async () => {
  const content = fakeEl("div")
  const window: any = { location: { href: "" } }
  const document = {
    querySelector: () => null,
    querySelectorAll: (s: string) => (s === ".explorer-content" ? [content] : []),
    createElement: (t: string) => fakeEl(t),
    addEventListener() {},
  }
  const idx = { index: {}, "games/hexchain": {}, "games/index": {}, "tags/x": {} }
  const fetch = async () => ({ json: async () => idx })
  vm.runInNewContext(script("quartzRandomPage"), { document, window, fetch, console, Math })
  const btn = content.children[0]
  await btn.onclick()
  assert.equal(window.location.href, "/games/hexchain?random")
})
