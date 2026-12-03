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
  const visible = out.split(sync.REMOVED_START)[0]
  assert.ok(!visible.includes("Alpha"), "card gone from the visible page")
  assert.match(out.split(sync.REMOVED_START)[1], /A\.<\/span>/, "blurb kept in the removed store")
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
  assert.ok(!out.page.split(sync.REMOVED_START)[0].includes(">Beta<"))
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

test("unfollow then re-follow brings the hand-written blurb back", () => {
  const src = page("", card("a", "Alpha", "Alpha blurb.", "UC1"), card("b", "Beta", "B.", "UC2"))
  const gone = sync.syncPage(src, [{ id: "UC2", title: "Beta" }]).page
  const back = sync.syncPage(gone, [
    { id: "UC1", title: "Alpha" },
    { id: "UC2", title: "Beta" },
  ])
  assert.deepEqual(back.restored, ["Alpha"])
  assert.ok(!back.page.includes(sync.REMOVED_START), "store emptied")
  assert.match(back.page, /More channels I follow[^]*Alpha blurb\./)
})

test("a stale list that would wipe most cards leaves the page alone", () => {
  const src = page(
    "",
    card("a", "Alpha", "A.", "UC1"),
    card("b", "Beta", "B.", "UC2"),
    card("c", "Gamma", "C.", "UC3"),
    card("d", "Delta", "D.", "UC4"),
  )
  const out = sync.syncPage(src, [{ id: "UC4", title: "Delta" }])
  assert.equal(out.page, src)
  assert.match(out.skipped, /stale/)
})

test("ambiguous name match is not linked; exact match wins over substring", () => {
  const src = page("", card("MarkRober", "Mark Rober", "MR."))
  const out = sync.syncPage(src, [
    { id: "UClive", title: "Mark Rober Live" },
    { id: "UCreal", title: "Mark Rober" },
  ])
  assert.match(out.page, /data-channel="UCreal" href="https:\/\/www\.youtube\.com\/@MarkRober"/)
  const two = sync.syncPage(page("", card("x", "Science Guy", "S.")), [
    { id: "UC1", title: "Science Guy Live" },
    { id: "UC2", title: "Science Guy Shorts" },
  ])
  assert.deepEqual(two.unmatched, ["Science Guy"])
})

test("text after the auto section stays put and keeps its blank line", () => {
  const chans = [
    { id: "UC1", title: "Alpha" },
    { id: "UC9", title: "Zeta" },
  ]
  const once =
    sync.syncPage(page("", card("a", "Alpha", "A.", "UC1")), chans).page +
    "\nThanks for visiting!\n"
  const twice = sync.syncPage(once, chans).page
  assert.match(twice, /<!-- subscriptions:auto:end -->\n\nThanks for visiting!\n$/)
})

test("a broken auto marker leaves the page alone", () => {
  const chans = [
    { id: "UC1", title: "Alpha" },
    { id: "UC9", title: "Zeta" },
  ]
  const once = sync.syncPage(page("", card("a", "Alpha", "A.", "UC1")), chans).page
  const broken = once.replace(/<!-- subscriptions:auto:start[^>]*-->/, "")
  const out = sync.syncPage(broken, chans)
  assert.equal(out.page, broken)
  assert.ok(out.skipped)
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
  const visible = PAGE.split(sync.REMOVED_START)[0]
  const cards = visible.match(/<a class="channel-card"[^>]*>[^]*?<\/a>/g) ?? []
  const decode = (t: string) =>
    t
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
  const chans: { id: string; title: string }[] = []
  const avatars = new Map<string, string>()
  for (const c of cards) {
    const id = c.match(/data-channel="([^"]+)"/)?.[1]
    if (!id) continue
    chans.push({ id, title: decode(c.match(/cc-name">([^<]*)</)?.[1] ?? id) })
    const img = c.match(/src="avatars\/([^"]+)"/)?.[1]
    if (img) avatars.set(id, img)
  }
  if (!chans.length) return // not linked yet: first Mac publish adds the ids
  const out = sync.syncPage(PAGE, chans, (c: { id: string }) => avatars.get(c.id) ?? null)
  assert.equal(out.skipped, null)
  assert.equal(out.page, PAGE)
})

test("every avatar the page uses exists", () => {
  const dir = path.join(ROOT, "content/youtube/subscriptions")
  for (const m of PAGE.split(sync.REMOVED_START)[0].matchAll(/src="(avatars\/[^"]+)"/g)) {
    assert.ok(fs.existsSync(path.join(dir, m[1])), `missing ${m[1]}`)
  }
})

test("Publish and Preview scripts both run the sync", () => {
  for (const f of ["Publish Changes.command", "Preview Website.command"]) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8")
    assert.match(src, /node \.\/sync-subscriptions\.mjs/, `${f} must run sync-subscriptions.mjs`)
  }
})
