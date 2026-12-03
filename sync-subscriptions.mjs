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
 *   - A channel you no longer follow loses its card, wherever it is.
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
export function channelsFromState(state) {
  if (!state || !Array.isArray(state.channels)) return []
  const gone = new Map()
  for (const e of [...(state.removedChannels ?? []), ...(state.unsubscribedChannels ?? [])]) {
    if (!e || typeof e.id !== "string") continue
    const prior = gone.get(e.id)
    if (!prior || e.at > prior) gone.set(e.id, e.at)
  }
  const latestAdded = new Map()
  for (const c of state.channels) {
    if (!c || typeof c.id !== "string") continue
    const prior = latestAdded.get(c.id)
    if (!prior || (c.addedAt ?? "") > prior) latestAdded.set(c.id, c.addedAt ?? "")
  }
  const seen = new Set()
  const out = []
  for (const c of state.channels) {
    if (!c || typeof c.id !== "string" || seen.has(c.id)) continue
    seen.add(c.id)
    const at = gone.get(c.id)
    if (at !== undefined && !((latestAdded.get(c.id) ?? "") > at)) continue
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

/**
 * Pure update of the page text. `avatarFor(channel)` returns an existing avatar
 * file name or null. Returns { page, added, removed, tagged, unmatched }.
 */
export function syncPage(page, channels, avatarFor = () => null) {
  const report = { added: [], removed: [], tagged: [], unmatched: [] }
  if (!channels.length) return { page, ...report }

  const byId = new Map(channels.map((c) => [c.id, c]))
  const hidden = new Set(hiddenNames(page).map(norm))
  const isHidden = (c) => hidden.has(norm(c.title)) || hidden.has(norm(c.id))

  // Split off the auto section; it is rebuilt from scratch each run.
  let body = page
  const s = body.indexOf(AUTO_START)
  const e = body.indexOf(AUTO_END)
  if (s >= 0 && e > s) {
    let before = body.slice(0, s)
    // Drop the auto heading that sits just above the marker.
    before = before.replace(new RegExp(`\\n*${AUTO_HEADING}\\s*$`), "\n")
    body = before.replace(/\s*$/, "\n") + body.slice(e + AUTO_END.length).replace(/^\s*/, "")
  }

  // Hand-made cards: tag, keep, or drop.
  const onPage = new Set()
  const taken = new Set()
  for (const card of body.match(CARD_RE) ?? []) {
    const id = card.match(/data-channel="([^"]+)"/)?.[1]
    if (id) taken.add(id)
  }
  body = body.replace(CARD_RE, (card) => {
    let id = card.match(/data-channel="([^"]+)"/)?.[1]
    if (!id) {
      const hit = channels.find((c) => !taken.has(c.id) && channelMatchesCard(c, card))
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
    const ch = byId.get(id)
    if (!ch || isHidden(ch)) {
      report.removed.push(cardName(card))
      return "\u0000DROP\u0000"
    }
    onPage.add(id)
    return card
  })
  // Remove dropped cards together with the blank line they sat in.
  body = body.replace(/\n*\u0000DROP\u0000\n*/g, "\n\n")
  // A ## group left with no cards keeps its heading; that's Isaiah's call.

  const fresh = channels
    .filter((c) => !onPage.has(c.id) && !isHidden(c))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }))
  report.added = fresh.map((c) => c.title)

  body = body.replace(/\s*$/, "\n")
  if (fresh.length) {
    body +=
      `\n${AUTO_HEADING}\n\n${AUTO_START}\n\n` +
      fresh.map((c) => renderCard(c, avatarFor(c))).join("\n\n") +
      `\n\n${AUTO_END}\n`
  }
  return { page: body, ...report }
}

// ---------------------------------------------------------------------------
// Avatars (network, Mac only)
// ---------------------------------------------------------------------------

export function existingAvatar(dir, channel) {
  const base = slug(channel.title)
  for (const name of [`${base}.jpg`, `${channel.id}.jpg`]) {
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
  const name = `${slug(channel.title)}.jpg`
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
  const avatars = new Map()
  // Fetch avatars only for channels that will get an auto card and have none yet.
  const dry = syncPage(page, channels, (c) => existingAvatar(avatarDir, c))
  for (const c of channels) {
    let a = existingAvatar(avatarDir, c)
    if (!a && fetchOk && dry.added.includes(c.title)) {
      try {
        a = await fetchAvatar(avatarDir, c)
        if (a) console.log(`Subscriptions: saved ${c.title}'s avatar.`)
      } catch {
        a = null
      }
    }
    avatars.set(c.id, a)
  }
  const result = syncPage(page, channels, (c) => avatars.get(c.id) ?? null)
  if (result.page !== page) fs.writeFileSync(pageFile, result.page)

  const say = (label, list) =>
    list.length && console.log(`Subscriptions: ${label}: ${list.join(", ")}`)
  say("linked your existing cards", result.tagged)
  say("removed (you unsubscribed or hid them)", result.removed)
  say("on the page, under More channels I follow", result.added)
  say("hand-made cards I couldn't match to a channel (left as they are)", result.unmatched)
  if (result.page === page) console.log("Subscriptions: page already up to date.")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    // Never block a publish over this page.
    console.log(`Subscriptions: skipped (${err.message}).`)
  })
}
