#!/usr/bin/env node
/**
 * Rebuild "Who I subscribe to" (content/youtube/subscriptions/index.md) from the
 * channel list of the YouTube for You Obsidian plugin.
 *
 * Run by "Publish Changes.command" and "Preview Website.command" on the Mac. It
 * reads the plugin's data file in the private KnoxLox vault and writes only the
 * public page (plus any new channel avatars). Nothing else leaves KnoxLox:
 * just each channel's ID and name.
 *
 *   node sync-subscriptions.mjs [--source <subscriptions.json | .opml>] [--page <index.md>] [--no-fetch]
 *
 * How the page is kept:
 *   - Hand-made cards (your blurbs, your ## groups, your order) are never rewritten.
 *     A card is tied to its channel by a data-channel="UC…" attribute, which this
 *     script adds the first time it can match the card to a channel by name.
 *   - A channel you no longer follow (or hide) loses its card, wherever it is. The
 *     card is kept in a hidden note at the bottom of the file, so its blurb comes
 *     back if you follow (or show) the channel again.
 *   - If a run would remove more than half the cards at once, it does nothing:
 *     that looks like a stale or half-synced channel list, not real unfollows.
 *   - A newly followed channel gets a plain card in the auto section at the bottom
 *     (between the two "subscriptions:auto" markers). Move a card above the markers,
 *     into any group, and give it a blurb, and it becomes yours.
 *   - To keep a channel off the site, list its name under `hide_channels:` in the
 *     page's frontmatter.
 *   - If the channel list can't be read or is empty, the page is left alone.
 */
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { fileURLToPath } from "node:url"

const ROOT = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_PAGE = path.join(ROOT, "content/youtube/subscriptions/index.md")
export const DEFAULT_SOURCES = [
  path.join(
    os.homedir(),
    "Library/Mobile Documents/iCloud~md~obsidian/Documents/KnoxLox/.obsidian/plugins/ytfree/subscriptions.json",
  ),
  path.join(
    os.homedir(),
    "Library/Mobile Documents/iCloud~md~obsidian/Documents/KnoxLox/YouTube for You subscriptions.opml",
  ),
]
export const AUTO_START =
  "<!-- subscriptions:auto:start (made by sync-subscriptions.mjs; move a card above this line to keep and edit it) -->"
export const AUTO_END = "<!-- subscriptions:auto:end -->"
const AUTO_HEADING = "## More channels I follow"

// ---------------------------------------------------------------------------
// Reading the plugin's channel list
// ---------------------------------------------------------------------------

/**
 * Channels subscribed right now, from the plugin's subscriptions.json state.
 * Same rule as the plugin's own `subscribedChannels` (src/opml.ts): a channel
 * with a removal/unsubscribe tombstone at or after its newest `addedAt` is gone.
 */
const time = (v) => (typeof v === "number" ? v : Date.parse(v ?? "") || 0)

export function channelsFromState(state) {
  if (!state || !Array.isArray(state.channels)) return []
  const gone = new Map()
  for (const e of [...(state.removedChannels ?? []), ...(state.unsubscribedChannels ?? [])]) {
    if (!e || typeof e.id !== "string") continue
    const prior = gone.get(e.id)
    if (prior === undefined || time(e.at) > prior) gone.set(e.id, time(e.at))
  }
  const latestAdded = new Map()
  for (const c of state.channels) {
    if (!c || typeof c.id !== "string") continue
    const prior = latestAdded.get(c.id)
    if (prior === undefined || time(c.addedAt) > prior) latestAdded.set(c.id, time(c.addedAt))
  }
  const seen = new Set()
  const out = []
  for (const c of state.channels) {
    if (!c || typeof c.id !== "string" || seen.has(c.id)) continue
    seen.add(c.id)
    const at = gone.get(c.id)
    if (at !== undefined && !((latestAdded.get(c.id) ?? 0) > at)) continue
    out.push({ id: c.id, title: String(c.title ?? "").trim() || c.id })
  }
  return out
}

function decodeXml(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`, "i"))
  return m ? decodeXml(m[1]) : null
}

/** Channels from the plugin's OPML export (one <outline xmlUrl=…channel_id=UC…>). */
export function channelsFromOpml(xml) {
  const out = []
  const seen = new Set()
  for (const m of xml.matchAll(/<outline\b[^>]*>/gi)) {
    const feed = attr(m[0], "xmlUrl")
    const id = feed?.match(/channel_id=([\w-]+)/)?.[1]
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({ id, title: (attr(m[0], "title") ?? attr(m[0], "text") ?? id).trim() || id })
  }
  return out
}

export function readChannels(file) {
  const text = fs.readFileSync(file, "utf8")
  return file.toLowerCase().endsWith(".opml")
    ? channelsFromOpml(text)
    : channelsFromState(JSON.parse(text))
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/** Lowercase letters and digits only, for matching names loosely. */
export function norm(s) {
  return decodeXml(String(s))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
}

export function slug(s) {
  return (
    decodeXml(String(s))
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "channel"
  )
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** Names listed under `hide_channels:` in the frontmatter (list or inline). */
export function hiddenNames(page) {
  const fm = page.match(/^---\n([\s\S]*?)\n---/)
  if (!fm) return []
  const lines = fm[1].split("\n")
  const i = lines.findIndex((l) => /^hide_channels:/.test(l))
  if (i < 0) return []
  const inline = lines[i].replace(/^hide_channels:\s*/, "").trim()
  const unq = (s) =>
    s
      .trim()
      .replace(/^["']|["']$/g, "")
      .trim()
  if (inline.startsWith("["))
    return inline
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map(unq)
      .filter(Boolean)
  if (inline) return [unq(inline)]
  const out = []
  for (const l of lines.slice(i + 1)) {
    const m = l.match(/^\s*-\s+(.*)$/)
    if (!m) break
    out.push(unq(m[1]))
  }
  return out.filter(Boolean)
}

const CARD_RE = /<a class="channel-card"[^>]*>[\s\S]*?<\/a>/g

function cardName(card) {
  return decodeXml(card.match(/<span class="cc-name">([\s\S]*?)<\/span>/)?.[1] ?? "")
}

/** Name variants a card may be known by: "Gavin Ortlund (Truth Unites)" → both parts, and the @handle. */
function cardKeys(card) {
  const name = cardName(card)
  const keys = [name, name.replace(/\s*\(.*\)\s*/, ""), name.match(/\(([^)]*)\)/)?.[1] ?? ""]
  const handle = card.match(/href="https:\/\/www\.youtube\.com\/@([^"/?]+)/)?.[1]
  if (handle) keys.push(handle)
  return keys.map(norm).filter(Boolean)
}

function channelMatchesCard(channel, card) {
  const t = norm(channel.title)
  if (!t) return false
  return cardKeys(card).some(
    (k) => k === t || (k.length >= 5 && t.length >= 5 && (k.includes(t) || t.includes(k))),
  )
}

export function renderCard(channel, avatar) {
  const name = escapeHtml(channel.title)
  const img = avatar
    ? `<img class="cc-avatar" src="avatars/${avatar}" alt="${name} avatar">`
    : `<span class="cc-avatar cc-initial" aria-hidden="true">${escapeHtml([...channel.title.trim()][0] ?? "?")}</span>`
  return (
    `<a class="channel-card" data-channel="${escapeHtml(channel.id)}" href="https://www.youtube.com/channel/${escapeHtml(channel.id)}">` +
    `${img}<span class="cc-name">${name}</span><span class="cc-cta">Visit channel →</span></a>`
  )
}

export const REMOVED_START =
  "<!-- subscriptions:removed (cards for channels you unfollowed or hid; kept so their blurbs come back if you follow or show them again)"
const REMOVED_END = "-->"
const AUTO_SLOT = "\u0000AUTO\u0000"
const DROP = "\u0000DROP\u0000"

const cardId = (card) => card.match(/data-channel="([^"]+)"/)?.[1]

/**
 * Pure update of the page text. `avatarFor(channel)` returns an avatar file
 * name or null. Returns { page, added, removed, restored, tagged, unmatched, skipped }.
 * `skipped` is a reason string when the page was left alone on purpose.
 */
export function syncPage(page, channels, avatarFor = () => null) {
  const report = { added: [], removed: [], restored: [], tagged: [], unmatched: [], skipped: null }
  if (!channels.length) return { page, ...report, skipped: "the channel list is empty" }

  const byId = new Map(channels.map((c) => [c.id, c]))
  const hidden = new Set(hiddenNames(page).map(norm))
  const isHidden = (c) => hidden.has(norm(c.title)) || hidden.has(norm(c.id))
  const isShown = (id) => byId.has(id) && !isHidden(byId.get(id))

  let body = page

  // 1. Removed-cards store (an HTML comment at the very end): lift it out.
  const stored = new Map()
  const r = body.indexOf(REMOVED_START)
  if (r >= 0) {
    const rEnd = body.indexOf(REMOVED_END, r + REMOVED_START.length)
    if (rEnd < 0)
      return { page, ...report, skipped: "the removed-cards note at the bottom is broken" }
    for (const card of body.slice(r, rEnd).match(CARD_RE) ?? []) {
      const id = cardId(card)
      if (id) stored.set(id, card)
    }
    body = body.slice(0, r) + body.slice(rEnd + REMOVED_END.length)
  }

  // 2. Auto section: swap it for a slot, rebuilt in the same place below.
  // Found by prefix, so rewording the start comment doesn't break it.
  const s = body.indexOf("<!-- subscriptions:auto:start")
  const e = body.indexOf(AUTO_END)
  if (
    s >= 0 !== e >= 0 ||
    (s >= 0 && e < s) ||
    body.indexOf("<!-- subscriptions:auto:start", s + 1) >= 0
  ) {
    return {
      page,
      ...report,
      skipped: "one of the subscriptions:auto marker lines is missing or edited",
    }
  }
  if (s >= 0) {
    const before = body.slice(0, s).replace(new RegExp(`\\n*${AUTO_HEADING}\\s*$`), "")
    body = `${before}\n\n${AUTO_SLOT}\n\n${body.slice(e + AUTO_END.length).replace(/^\s*/, "")}`
  }

  // 3. Hand-made cards: link to a channel, keep, or move to the store.
  const cards = body.match(CARD_RE) ?? []
  const taken = new Set(cards.map(cardId).filter(Boolean))
  const pick = (card) => {
    const free = channels.filter((c) => !taken.has(c.id))
    const keys = cardKeys(card)
    const exact = free.filter((c) => keys.includes(norm(c.title)))
    if (exact.length === 1) return exact[0]
    if (exact.length > 1) return null
    const loose = free.filter((c) => channelMatchesCard(c, card))
    return loose.length === 1 ? loose[0] : null
  }
  const onPage = new Set()
  let linked = 0
  body = body.replace(CARD_RE, (card) => {
    let id = cardId(card)
    if (!id) {
      const hit = pick(card)
      if (!hit) {
        report.unmatched.push(cardName(card))
        return card
      }
      id = hit.id
      taken.add(id)
      report.tagged.push(cardName(card))
      card = card.replace(
        '<a class="channel-card"',
        `<a class="channel-card" data-channel="${escapeHtml(id)}"`,
      )
    }
    linked++
    if (!isShown(id) || onPage.has(id)) {
      if (!onPage.has(id)) stored.set(id, card)
      report.removed.push(cardName(card))
      return DROP
    }
    onPage.add(id)
    return card
  })

  // Guard against a stale or half-synced list wiping the page.
  if (report.removed.length >= 3 && report.removed.length * 2 > linked) {
    return {
      page,
      ...report,
      skipped: `it would remove ${report.removed.length} of ${linked} cards, which looks like a stale channel list`,
    }
  }
  body = body.replace(new RegExp(`\\n*${DROP}\\n*`, "g"), "\n\n")

  // 4. Channels not on the page: their old card if stored, else a plain one.
  const fresh = channels
    .filter((c) => !onPage.has(c.id) && !isHidden(c))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }))
  const autoCards = fresh.map((c) => {
    const old = stored.get(c.id)
    if (old) {
      stored.delete(c.id)
      report.restored.push(c.title)
      return old
    }
    report.added.push(c.title)
    return renderCard(c, avatarFor(c))
  })
  const auto = autoCards.length
    ? `${AUTO_HEADING}\n\n${AUTO_START}\n\n${autoCards.join("\n\n")}\n\n${AUTO_END}`
    : ""
  if (body.includes(AUTO_SLOT)) body = body.replace(AUTO_SLOT, auto)
  else if (auto) body = `${body.replace(/\s*$/, "")}\n\n${auto}`

  body = body.replace(/\n{3,}/g, "\n\n").replace(/\s*$/, "\n")
  if (stored.size) {
    body += `\n${REMOVED_START}\n\n${[...stored.values()].join("\n\n")}\n\n${REMOVED_END}\n`
  }
  return { page: body, ...report }
}

// ---------------------------------------------------------------------------
// Avatars (network, Mac only)
// ---------------------------------------------------------------------------

export function existingAvatar(dir, channel) {
  const base = slug(channel.title)
  const names = [`${channel.id}.jpg`]
  // Older hand-saved avatars are named after the channel (psallos.jpg).
  if (base !== "channel") names.push(`${base}.jpg`)
  for (const name of names) {
    if (fs.existsSync(path.join(dir, name))) return name
  }
  return null
}

async function fetchAvatar(dir, channel) {
  const ua = { "user-agent": "Mozilla/5.0 (Macintosh) site-build", "accept-language": "en-US" }
  const html = await (
    await fetch(`https://www.youtube.com/channel/${channel.id}`, {
      headers: ua,
      signal: AbortSignal.timeout(10000),
    })
  ).text()
  const url = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1]
  if (!url || !/^https:\/\/yt3\.(googleusercontent|ggpht)\.com\//.test(url)) return null
  const res = await fetch(url.replace(/=s\d+[^"]*$/, "=s176-c-k-c0x00ffffff-no-rj"), {
    headers: ua,
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok || !/^image\//.test(res.headers.get("content-type") ?? "")) return null
  const name = `${channel.id}.jpg`
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), Buffer.from(await res.arrayBuffer()))
  return name
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main(argv) {
  const opt = (name) => {
    const i = argv.indexOf(name)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const pageFile = opt("--page") ?? DEFAULT_PAGE
  const source = opt("--source") ?? DEFAULT_SOURCES.find((f) => fs.existsSync(f))
  const fetchOk = !argv.includes("--no-fetch")

  if (!source || !fs.existsSync(source)) {
    console.log(
      "Subscriptions: YouTube for You's channel list not found — leaving the page as it is.",
    )
    return
  }
  let channels
  try {
    channels = readChannels(source)
  } catch (err) {
    console.log(
      `Subscriptions: couldn't read ${path.basename(source)} (${err.message}) — leaving the page as it is.`,
    )
    return
  }
  if (!channels.length) {
    console.log("Subscriptions: the channel list is empty — leaving the page as it is.")
    return
  }

  const page = fs.readFileSync(pageFile, "utf8")
  const avatarDir = path.join(path.dirname(pageFile), "avatars")
  // Fetch avatars only for channels that will get a new card and have none yet:
  // four at a time, and never more than 60 seconds in all.
  const dry = syncPage(page, channels, () => null)
  const want = new Set(dry.added)
  const avatars = new Map(channels.map((c) => [c.id, existingAvatar(avatarDir, c)]))
  const todo = fetchOk ? channels.filter((c) => !avatars.get(c.id) && want.has(c.title)) : []
  const deadline = Date.now() + 60000
  const worker = async () => {
    for (let c; (c = todo.shift()) && Date.now() < deadline; ) {
      try {
        const a = await fetchAvatar(avatarDir, c)
        if (a) avatars.set(c.id, a)
      } catch {}
    }
  }
  await Promise.all([1, 2, 3, 4].map(worker))
  const result = syncPage(page, channels, (c) => avatars.get(c.id) ?? null)
  if (result.skipped) {
    console.log(`Subscriptions: left the page as it is, because ${result.skipped}.`)
    return
  }
  if (result.page !== page) fs.writeFileSync(pageFile, result.page)

  const say = (label, list) =>
    list.length && console.log(`Subscriptions: ${label}: ${list.join(", ")}`)
  say("linked your existing cards", result.tagged)
  say(
    "taken off the page (unfollowed or hidden; blurbs kept at the bottom of the file)",
    result.removed,
  )
  say("new, under More channels I follow", result.added)
  say("back, with your old blurb, under More channels I follow", result.restored)
  say("hand-made cards I couldn't match to a channel (left as they are)", result.unmatched)
  if (result.page === page) console.log("Subscriptions: page already up to date.")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    // Never block a publish over this page.
    console.log(`Subscriptions: skipped (${err.message}).`)
  })
}
