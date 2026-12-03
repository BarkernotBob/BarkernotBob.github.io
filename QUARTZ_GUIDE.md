# Your Website Guide

This folder runs your personal website, **https://barkernotbob.github.io**, using
a tool called **Quartz**. Quartz turns plain text notes into web pages automatically.

You don't need to know any code to use it. This guide explains everything in plain words.

---

## The two vaults

You have two Obsidian vaults:

| Vault | Where it lives | What it's for |
|---|---|---|
| **Website** | `~/Sites/BarkernotBob.github.io/content` | Everything on your public site |
| **KnoxLox** | `~/Library/Mobile Documents/iCloud~md~obsidian/Documents/KnoxLox` | Your private notes — never published |

Open the **Website** vault in Obsidian to write, edit, and organize pages for the site.
Use the `Publish Changes` button to push them live. KnoxLox stays private — nothing
there reaches the internet automatically.

---

## The 3 things you'll actually do

### 1. Write or edit a note
- Your notes live in the **`content`** folder (inside this folder, i.e. the Website vault).
- Each note is a `.md` file (a "Markdown" file — just a text file you can type into).
  You can edit them in **Obsidian**, or any text editor.
- **Everything in the Website vault publishes by default.** You do *not* need a `publish:
  true` line — just having the note in this vault is enough.
- To keep a specific page **off** the site, add this at the top of the note:

  ```
  ---
  publish: false
  ---
  ```

  (Or `draft: true` — same effect.)

> ⚠️ **Don't confuse `publish:` with `published:`.** Some notes (especially saved web
> clippings) have a `published:` line — that's just a *date* the original was posted, and
> it does **nothing** to your site. The on/off switch is `publish:` (with no "ed"), set to
> `false` to hide a page. It's often near the **bottom** of the note's settings block,
> so scroll the whole block, not just the top.

### 2. Preview it on your own computer (private)
- **Double-click `Preview Website.command`** in this folder.
- A black window (Terminal) opens, builds your site, and your browser opens to a private
  preview at `http://localhost:8080`. Only you can see this.
- When you're done looking, close that black window (or press **Control + C** in it).

### 3. Publish it to the internet (public)
- **Double-click `Publish Changes.command`** in this folder.
- It saves your changes and sends them to GitHub. Your live site updates by itself in
  about **1–2 minutes**.
- That's it — no other steps.

---

## How publishing works (the short version)

When you double-click **Publish Changes**, your notes are sent to **GitHub** and GitHub
then automatically rebuilds your site and puts the new version live. You don't manage
any of that — it just happens.

You can watch a publish happen here (optional):
**https://github.com/BarkernotBob/barkernotbob.github.io/actions** — a green
check ✅ means it published successfully.

---

## Quickest way to publish a KnoxLox note

Because KnoxLox (private) and Website (public) are separate vaults, copy in one drag:

1. Open two Finder windows side by side:
   - Left: the KnoxLox folder containing your note
   - Right: `~/Sites/BarkernotBob.github.io/content/<section>` (e.g. `.../content/youtube/recommended`)
2. Hold **Option (⌥)** and drag the `.md` file from the left window into the right. Option-drag = **copy**, so the original stays private in KnoxLox.
3. Open the copied note in the **Website** vault (Obsidian) and review it — remove any private details.
4. Double-click **Publish Changes.command**.

> Tip: pin the section folders you use most (e.g. `youtube/recommended`, `notes`) to
> Finder's sidebar Favorites so step 1 is instant.

No Quartz Syncer needed — the drag is the sync step.

---

## Removing or hiding a page (unpublish)

You do **not** have to delete a note to take it off the website. To hide a page but keep
the note in your folder:

1. Open the note in the **`content`** folder (the real note — see the warnings below).
2. Add **`publish: false`** to its settings block (the lines between `---` at the top).
3. **Double-click `Publish Changes.command`.**
4. Wait **1–2 minutes**, then refresh the page. It's gone from the site; the note is still
   safe in your folder.

To delete it for good (off the site *and* out of your folder), just delete the `.md` file
from the `content` folder and Publish.

### Three traps that make "it won't come down!" happen

1. **Edit the note in `content`, never in `public`.** The `public` folder is a throwaway
   copy the site rebuilds from scratch every time. Deleting something from `public` does
   nothing — it comes right back. The real note lives in `content`.
2. **`publish:` not `published:`.** `published:` is a date and is ignored. The switch is
   `publish: false`. It's often the **last line** of the settings block.
3. **It's not instant.** After you Publish, the site takes ~1–2 minutes to rebuild, and your
   browser may show the old copy for a few more minutes. Force a fresh load with
   **Command + Shift + R**, or open the page in a private/incognito window.

### One exception: the game pages

The **BlockChain**, **HexChain**, and **Tax-Modeler** menu pages are special — they're
**rebuilt automatically** every time you Preview or Publish, so setting `publish: false` on
them won't stick. To remove one of those, delete its `.html` file from the `quartz/static`
folder **and** delete its line from the `GAMES` list inside both `Preview Website.command`
and `Publish Changes.command`. (Ask Claude if you want one pulled — it's a 30-second change.)

---

## Changing how the site looks or behaves

All settings — the site title, colors, fonts, menus, features — live in **one file**:

**`quartz.config.default.yaml`**

Open it in a text editor to change things like:
- `pageTitle: Quartz 5` → change `Quartz 5` to whatever you want your site called.
- Colors, fonts, and which features are on/off are all in there too.

After editing it: **Preview** to check it looks right, then **Publish**.

> Note: some Quartz help text online mentions a file called `quartz.config.yaml`. For
> *your* site, the file to edit is the one ending in `.default.yaml` shown above. That's
> the one your live site actually uses.

---

## Editing the wording on your site (in Obsidian)

All your words are plain text you edit in **Obsidian**. Open your Website vault (the
`content` folder) in Obsidian, then:

**The homepage words** (headline, intro, the card text):
1. Open the note named **`index`** (top level of `content`).
2. Switch to **source/edit mode** if it looks like a finished webpage (on desktop/iPad
   Obsidian, use the `⋯` menu → "Edit", or the `<>` toggle). You'll see the words mixed
   with some `<tags>`.
3. Type over the words you want to change — **leave the `<...>` bits alone**. For example:
   the headline `Play, build,` … `and think out loud.`, the intro starting
   `My corner of the internet —`, or a card line like `BlockChain & HexChain — …`.
4. Save, then double-click **Publish Changes.command**.

**A section's heading or intro** (Games / Tools / Notes / YouTube): open the **`index`**
note *inside* that folder (e.g. `content/games/index`) and edit the text there.

**Rename what shows at the top of a page:** change the `title:` line in the note's
settings block (between the `---` lines at the very top).

> If a homepage card ever looks broken after an edit, you probably changed a `<tag>` by
> accident. Ask Claude — it's a quick fix.

---

## Changing the order pages appear in (a list page or the sidebar)

By default, a folder's pages are listed **newest first** (by their `created` date), and the
left sidebar is **A–Z**. To force your own order instead, add one line — `order:` — to the
settings block of each page you want to place.

**How to do it (in Obsidian):**
1. Open the note (e.g. `content/games/Blockchain`).
2. Switch to **source/edit mode** so you can see the settings block — the lines between the
   two `---` markers at the very top.
3. Add an `order:` line with a number. Lower numbers come first. For example, to make the
   Games list read Blockchain → Hexchain → Ball&Chain:

   In `Blockchain`:
   ```
   ---
   title: BlockChain 3D
   order: 1
   ---
   ```
   Then `order: 2` in `Hexchain`, and `order: 3` in `BallChain`.
4. Save, then double-click **Publish Changes.command**.

**Good to know:**
- The same `order:` number controls **both** the list page (e.g. `/games`) **and** the
  left sidebar — set it once per page.
- You only need to number the pages you care about. Anything **without** an `order:` line
  falls back to the old behavior (date, then A–Z) and sorts *after* the numbered ones.
- Leave gaps if you like (`10`, `20`, `30`) so you can slip a new page in between later
  without renumbering everything.
- This works in **any** folder — Tools, Notes, etc. — not just Games.
- The top-level sidebar sections (Notes / Tools / Games / Curated YouTube) have their own
  fixed order set in `quartz.config.default.yaml`; `order:` controls the pages *inside*
  each section. Ask Claude if you want the top-level sections rearranged.

---

## "Who I subscribe to" updates itself

The **Who I subscribe to** page follows the channels you subscribe to in **YouTube for You**
(the Obsidian plugin, in your KnoxLox vault). Each time you **Preview** or **Publish**:

- A channel you newly subscribe to gets a card under **More channels I follow**, at the bottom.
- A channel you unsubscribe from loses its card. Its blurb is saved in a hidden note at the
  bottom of the file, so it comes back if you subscribe again.
- Your own cards, blurbs and groups (Theology, Educational, Fun…) are never rewritten.

To **give a new channel a blurb or a group:** in the Website vault open
`youtube/subscriptions/index`, cut its card (the whole `<a class="channel-card" …>…</a>` line)
from under *More channels I follow*, paste it under the group you want, and add
`<span class="cc-note">Your blurb.</span>` right after the `cc-name` part.

To **keep a channel off the site** without unsubscribing, add it to the page's top section:

```
hide_channels:
  - Channel Name
```

If YouTube for You's channel list can't be found, or a run would remove more than half the
cards at once (which usually means iCloud hasn't finished syncing), the page is left as it is.

---

## Adding a video to Curated YouTube

### Option A — Web Clipper (fastest)

If you have the **Obsidian Web Clipper** browser extension set up:
1. Make sure its vault is set to **Website** and the template path is `youtube/recommended`.
2. Open the YouTube video in your browser → click the Web Clipper icon → clip it.
3. The note lands in `content/youtube/recommended` automatically.
4. Double-click **Publish Changes.command** — done.

> **Haven't set the clipper up yet?** There's a ready-made template you can import in one
> click: `Website Setup/YouTube Web Clipper Template.json`. Install the extension from
> https://obsidian.md/clipper, then clipper icon → ⚙️ Settings → Templates → **Import** →
> pick that file. It fills in the title, the `publish` flag, the embed, and the
> `youtube/recommended` path for you, and auto-selects itself on any YouTube page.
> Setup notes and a field-by-field breakdown: [`Website Setup/README.md`](Website%20Setup/README.md).

### Option B — by hand in Obsidian

1. In Obsidian, open the Website vault and navigate to the **`youtube`** folder (inside
   `content`). The example note **"The first-ever YouTube video"** shows the exact pattern.
2. **Make a new note there** — easiest: right-click the example → **Make a copy**, then
   rename it.
3. Change the **`title:`** line at the top.
4. **Get the video's ID:** on YouTube, open the video → **Share** → copy the link. The ID
   is the code after `watch?v=` (or after `youtu.be/`). In
   `youtube.com/watch?v=abc123XYZ`, the ID is `abc123XYZ`.
5. In the note, replace the old ID in the embed line with yours (keep the rest):
   `<div class="video-embed"><iframe src="https://www.youtube.com/embed/PASTE_ID_HERE" title="My note" allowfullscreen></iframe></div>`
6. Write your thoughts underneath in normal text.
7. Double-click **Publish Changes.command**.

The video plays right on the page, with your note beneath it, and it auto-appears in the
list at `/youtube`. (Prefer a plain link instead of an inline player? Skip the embed line
and just paste a normal link to the video.)

---

## Adding a new card to the homepage

The homepage has four cards (Notes, Tools, Curated YouTube, Games). Each card fills
itself in: it counts what's in its folder ("5 games") and shows one **featured** item
with its picture. To add another card:

1. Open the **`index`** note (top level of `content`) in Obsidian, in source/edit mode.
2. Find one of the existing card blocks. It looks like this:
   ```
   <a class="splash-card games no-popover" href="/games" data-section="games" data-noun="game" data-nouns="games" data-feature>
     <div class="splash-ic">🎮</div>
     <div class="splash-h">Games</div>
     <div class="splash-count"></div>
     <div class="splash-feature"></div>
     <span class="splash-go">Enter the arcade →</span>
   </a>
   ```
3. **Copy the whole block** (from `<a` to `</a>`) and paste it just before the closing
   `</div>` of the card grid. In your copy, change:
   - `href="/games"` and `data-section="games"` to your folder's name,
   - `data-noun` / `data-nouns` to the word for one item and for several ("recipe" / "recipes"),
   - the **emoji**, the **title** (`splash-h`) and the **button text** (`splash-go`).
4. Leave `splash-count` and `splash-feature` empty. The site fills them in.
5. Save and **Publish**.

> The colored accents come from the word after `splash-card` (`games`, `tools`,
> `notes`, `yt`). For a brand-new color, ask Claude to add one. It's a tiny style tweak.
> Keep card titles as `<div class="splash-h">`, **not** a heading like `##` or
> `<h3>`, because headings break the card layout.

### Choosing the featured item on a card

Add `featured: true` to the top (frontmatter) of the one page you want to feature:

```
---
title: BlockChain 3D
featured: true
---
```

Only one page per section should have it. If none does, the card shows the newest item.
To change the featured item, delete the line from the old page and add it to the new one.

### Giving a game or tool a picture

Each game and tool shows a picture on its list page (and on the home card when it's
featured).

1. Take a screenshot of the game or tool. A wide picture works best (about 800 × 500).
2. Save it in the `thumbs` folder next to the page, for example
   `content/games/thumbs/hexchain.webp` (`.png` and `.jpg` work too).
3. Add one line to the top of the page:
   ```
   thumbnail: thumbs/hexchain.webp
   ```
4. Preview, then Publish.

Until a game or tool has a picture, it shows a plain placeholder tile, and the
"Site sections" check on GitHub shows a red ✗ as a reminder. It does **not** stop
the site from publishing. Video pages get YouTube's own thumbnail automatically.

---

## If something goes wrong

- **A publish shows a ⚠️ warning about "conflicts" or "couldn't combine changes":**
  This usually means the same note got edited in two places. Nothing is lost. Ask Claude
  to help untangle it.
- **The preview window shows red error text:** Copy the message and ask Claude.
- **You don't see your note on the live site:** Check it doesn't have `publish: false` at
  the top, and that you ran **Publish Changes**. Remember: everything in the Website vault
  publishes automatically — you only need to hide things explicitly.

---

## Adding apps or games (like BlockChain 3D)

A self-contained app/game is a single `.html` file. To put one on your site:

1. **Drop the `.html` file into the `quartz/static` folder.** (Your BlockChain game also
   copies itself in automatically from your vault every time you Preview or Publish.)
2. **Preview or Publish.** That's it.

When you do, two things happen automatically:
- The file is served untouched at `https://barkernotbob.github.io/static/<FileName>.html`.
- A **menu entry** appears for it. Clicking that entry takes you **straight into the
  app full-screen** — no in-between page.

So any future game you add to `quartz/static` behaves exactly like BlockChain 3D, with
zero extra setup. (If you ever *don't* want a menu entry for one, delete the matching
`.md` file that got created in the `content` folder.)

> Why a file and not a normal note: these apps run their own special start-up code that
> only works when the page loads fresh. A regular Quartz note wraps pages in the site's
> layout and uses fast in-place swapping, which stops that code from running. Serving the
> file raw (and jumping straight to it) avoids that — which is why the menu now routes you
> directly to the game.

---

## Behind-the-scenes notes (you can ignore these)

- The actual website pages are generated into a `public` folder. You never edit that —
  Quartz rewrites it every time. It's not published from your computer; GitHub builds its
  own copy.
- "Git" / "GitHub" = the system that stores your files online and triggers the rebuild.
  The two `.command` files handle all the Git steps for you.
- Your computer runs Node version 24 (the engine Quartz needs). It's already installed.
- The engine files live in a folder named **`node_modules.nosync`** with a `node_modules`
  shortcut pointing to it. If the shortcut ever breaks, **Preview Website.command**
  rebuilds it automatically — you don't need to do anything.
