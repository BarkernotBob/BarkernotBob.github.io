/**
 * Subscriptions-sync regression suite.  Run: npx tsx --test tests/workflow/subscriptions-sync.test.mts
 *
 * "Who I subscribe to" is rebuilt from the YouTube for You plugin's channel list
 * by sync-subscriptions.mjs on every Preview/Publish. These tests pin the rules
 * that protect Isaiah's hand-written cards, and check the publish scripts still
 * run the sync.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
// @ts-ignore — plain .mjs module
import * as sync from "../../sync-subscriptions.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const PAGE = fs.readFileSync(path.join(ROOT, "content/youtube/subscriptions/index.md"), "utf8")

const card = (handle: string, name: string, note: string, id?: string) =>
  `<a class="channel-card"${id ? ` data-channel="${id}"` : ""} href="https://www.youtube.com/@${handle}"><img class="cc-avatar" src="avatars/x.jpg" alt="${name} avatar"><span class="cc-name">${name}</span><span class="cc-note">${note}</span><span class="cc-cta">Visit channel →</span></a>`

const page = (fm: string, ...cards: string[]) =>
  `---\ntitle: Who I subscribe to\n${fm}---\n\nIntro.\n\n## Theology\n\n${cards.join("\n\n")}\n`

test("hand-written card is matched by name, tagged, and kept word for word", () => {
  const src = page("", card("TruthUnites", "Gavin Ortlund (Truth Unites)", "My blurb."))
  const { page: out, tagged } = sync.syncPage(src, [{ id: "UCaaa", title: "Truth Unites" }])
  assert.deepEqual(tagged, ["Gavin Ortlund (Truth Unites)"])
  assert.match(out, /data-channel="UCaaa" href="https:\/\/www\.youtube\.com\/@TruthUnites"/)
  assert.match(out, /My blurb\./)
  assert.ok(!out.includes(sync.AUTO_START), "no auto section when nothing is new")
})

test("unsubscribed channel's card is removed; others and headings stay", () => {
  const src = page("", card("a", "Alpha", "A.", "UC1"), card("b", "Beta", "B.", "UC2"))
  const { page: out, removed } = sync.syncPage(src, [{ id: "UC2", title: "Beta" }])
  assert.deepEqual(removed, ["Alpha"])
  assert.ok(!out.includes("Alpha"))
  assert.match(out, /## Theology\n\n<a class="channel-card" data-channel="UC2"/)
})

test("new channel gets an auto card; rerun is stable; moving it up keeps it", () => {
  const src = page("", card("a", "Alpha", "A.", "UC1"))
  const chans = [
    { id: "UC1", title: "Alpha" },
    { id: "UC9", title: "Zeta & Co" },
  ]
  const once = sync.syncPage(src, chans).page
  assert.match(once, /## More channels I follow/)
  assert.match(once, /data-channel="UC9" href="https:\/\/www\.youtube\.com\/channel\/UC9"/)
  assert.match(once, /<span class="cc-name">Zeta &amp; Co<\/span>/)
  assert.match(once, /cc-initial[^>]*>Z</, "no avatar file → letter placeholder")
  assert.equal(sync.syncPage(once, chans).page, once, "second run changes nothing")

  // Isaiah moves the auto card into Theology: it is no longer re-added below.
  const auto = once.match(/<a class="channel-card" data-channel="UC9"[^]*?<\/a>/)![0]
  const moved = src.replace("\n\n## Theology\n\n", `\n\n## Theology\n\n${auto}\n\n`)
  const out = sync.syncPage(moved, chans).page
  assert.equal(out.split('data-channel="UC9"').length, 2, "exactly one UC9 card")
  assert.ok(!out.includes(sync.AUTO_START))
})

test("hide_channels keeps a channel off the page", () => {
  const src = page(
    "hide_channels:\n  - Beta\n",
    card("a", "Alpha", "A.", "UC1"),
    card("b", "Beta", "B.", "UC2"),
  )
  const out = sync.syncPage(src, [
    { id: "UC1", title: "Alpha" },
    { id: "UC2", title: "Beta" },
    { id: "UC3", title: "Gamma" },
  ])
  assert.ok(!out.page.includes(">Beta<"))
  assert.deepEqual(out.added, ["Gamma"])
})

test("empty or unreadable list never touches the page", () => {
  const src = page("", card("a", "Alpha", "A.", "UC1"))
  assert.equal(sync.syncPage(src, []).page, src)
})

test("unmatched hand-made card (no id) is left alone", () => {
  const src = page("", card("x", "Some Friend", "Hi."))
  const out = sync.syncPage(src, [{ id: "UC1", title: "Totally Different" }])
  assert.deepEqual(out.unmatched, ["Some Friend"])
  assert.match(out.page, /Some Friend/)
})

test("reads the plugin's subscriptions.json with its unsubscribe rule", () => {
  const chans = sync.channelsFromState({
    version: 1,
    channels: [
      { id: "UC1", title: "Kept", addedAt: "2026-01-01" },
      { id: "UC2", title: "Gone", addedAt: "2026-01-01" },
      { id: "UC3", title: "Resubscribed", addedAt: "2026-03-01" },
    ],
    items: [],
    lastPolledAt: null,
    unsubscribedChannels: [
      { id: "UC2", at: "2026-02-01" },
      { id: "UC3", at: "2026-02-01" },
    ],
  })
  assert.deepEqual(
    chans.map((c: any) => c.id),
    ["UC1", "UC3"],
  )
})

test("reads the plugin's OPML export", () => {
  const xml = `<?xml version="1.0"?><opml version="2.0"><body><outline text="YouTube for You" title="YouTube for You">
    <outline type="rss" text="A &amp; B" title="A &amp; B" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UCab" htmlUrl="https://www.youtube.com/channel/UCab"/>
  </outline></body></opml>`
  assert.deepEqual(sync.channelsFromOpml(xml), [{ id: "UCab", title: "A & B" }])
})

test("the live page round-trips unchanged when every card's channel is still followed", () => {
  const ids = [...PAGE.matchAll(/data-channel="([^"]+)"/g)].map((m) => m[1])
  if (!ids.length) return // not linked yet: first Mac publish adds the ids
  const names = [...PAGE.matchAll(/data-channel="([^"]+)"[^]*?cc-name">([^<]*)</g)].map((m) => ({
    id: m[1],
    title: m[2],
  }))
  assert.equal(sync.syncPage(PAGE, names).page, PAGE)
})

test("Publish and Preview scripts both run the sync", () => {
  for (const f of ["Publish Changes.command", "Preview Website.command"]) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8")
    assert.match(src, /node \.\/sync-subscriptions\.mjs/, `${f} must run sync-subscriptions.mjs`)
  }
})
