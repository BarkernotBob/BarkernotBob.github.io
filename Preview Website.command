#!/bin/zsh
# Double-click this file to preview your website on THIS computer.
# It opens at http://localhost:8080 in your browser.
# Nothing here is published to the internet — this is just for you to look at.
# To stop the preview: close this Terminal window, or press Control + C.

# Move into the folder this script lives in.
cd "$(dirname "$0")" || exit 1

# Make sure the computer can find "node" (the program that runs Quartz).
export PATH="$HOME/.local/node/bin:$PATH"

# --- The website's engine files live in "node_modules.nosync". The ".nosync"
# --- ending tells iCloud to leave that folder completely alone (iCloud was
# --- deleting parts of it, which broke the preview). "node_modules" is just a
# --- shortcut pointing to it. If the shortcut or engine is missing/broken,
# --- this block rebuilds it automatically — you don't have to do anything.
if [ ! -L node_modules ] || [ ! -e "node_modules/preact/package.json" ]; then
  echo "Setting up the website engine (this can take up to a minute)..."
  # Clear whatever "node_modules" currently is (a broken shortcut or a folder).
  if [ -L node_modules ]; then rm -f node_modules
  elif [ -e node_modules ]; then mv node_modules "node_modules.old.$$" 2>/dev/null || rm -rf node_modules; fi
  # If the engine isn't already saved in node_modules.nosync, install it there.
  if [ ! -e "node_modules.nosync/preact/package.json" ]; then
    rm -rf node_modules.nosync 2>/dev/null
    npm install --no-audit --no-fund || { echo "Setup failed — ask Claude for help."; echo "Press Return to close."; read; exit 1; }
    mv node_modules node_modules.nosync
  fi
  # Point "node_modules" at the protected folder.
  ln -s node_modules.nosync node_modules
  # Tidy up any leftover backup folders ((N) = quietly do nothing if none exist).
  rm -rf node_modules.old.*(N) 2>/dev/null &
fi

# --- Pull in the latest game/app builds so the preview always shows your newest
# --- versions. Each GAMES line is "<full path to the built file>|<Name>.html"; the file
# --- is copied to quartz/static/<Name>.html. To add a game or app, add a line here AND in
# --- "Publish Changes.command". (Games live in ~/Projects/<repo>.)
GAMES=(
  "$HOME/Projects/blockchain/Hexchain.standalone.html|Hexchain.html"
  "$HOME/Projects/blockchain/BallChain.standalone.html|BallChain.html"
  "$HOME/Projects/blockchain/Dodecachain.standalone.html|Dodecachain.html"
  "$HOME/Projects/tax-modeling/Tax Modeler.html|Tax-Modeler.html"
)
# Blockchain is a folder (the page plus its assets), built with `node game/build.mjs` in ~/Projects/blockchain.
# quartz/static/Blockchain.html only forwards there; the old game stays at /static/blockchain-classic/.
BC_DIST="$HOME/Projects/blockchain/game/dist"
if [ -f "$BC_DIST/index.html" ]; then
  if ! diff -rq "$BC_DIST" quartz/static/blockchain >/dev/null 2>&1; then
    rm -rf quartz/static/blockchain && mkdir -p quartz/static/blockchain && cp -R "$BC_DIST/." quartz/static/blockchain/ && echo "Updated Blockchain."
  fi
else
  echo "Note: couldn't find Blockchain's build at $BC_DIST (run: node game/build.mjs) — using the copy already in the site folder."
fi
for entry in "${GAMES[@]}"; do
  src="${entry%%|*}"; dst="quartz/static/${entry##*|}"; name="${dst:t:r}"
  if [ ! -f "$src" ]; then
    echo "Note: couldn't find ${name} at ${src} — showing the copy already in the site folder."
  elif ! cmp -s "$src" "$dst" 2>/dev/null; then
    cp "$src" "$dst" && echo "Updated ${name} to your latest version."
  fi
done

# --- Auto-create a menu launcher for any standalone app/game in quartz/static.
# --- Drop an .html file into quartz/static and a matching menu page appears
# --- that jumps straight into it full-screen. Existing pages are never touched.
SITE_ORIGIN="https://barkernotbob.github.io"
# Which menu folder each app belongs in (default: games). Add a line per new app.
typeset -A LAUNCH_FOLDER
LAUNCH_FOLDER=(Blockchain games Hexchain games BallChain games Dodecachain games VeggieTales-Chess games Tax-Modeler tools Logos-Concordance tools)
# Apps that stay HIDDEN: no menu/sidebar page is made; share their /static URL directly.
typeset -A LAUNCH_SKIP
LAUNCH_SKIP=(Trashback 1 Backlog 1)
for f in quartz/static/*.html(N); do
  fname="${f:t}"; base="${f:t:r}"
  if [ -n "${LAUNCH_SKIP[$base]}" ]; then continue; fi
  folder="${LAUNCH_FOLDER[$base]:-games}"
  note="content/${folder}/${base}.md"
  # Already has a page ANYWHERE in content/ (e.g. a theology note under notes/ whose
  # file name has spaces)? Then don't make a second one. Checking only the default
  # folder is what once dropped 4 notes into Games.
  # (Pages marked "publish: false" don't count: they never reach the site.)
  if grep -rlF --include='*.md' "data-static-redirect=\"/static/${fname}\"" content \
     | xargs -I{} grep -L '^publish: *false' {} | grep -q .; then continue; fi
  if [ ! -f "$note" ]; then
    mkdir -p "content/${folder}"
    cat > "$note" <<EOF
---
title: ${base}
publish: true
---

Loading **${base}**… if it doesn't open automatically, <a href="${SITE_ORIGIN}/static/${fname}" data-static-redirect="/static/${fname}" data-router-ignore>click here</a>.
EOF
    echo "Created a menu launcher for ${fname} in ${folder}/."
  fi
done

# Small plugin tweaks applied before each build:
#  - search matches within words (substring), not just word-starts
#  - the file-tree explorer slides over as a drawer at all screen sizes
sed -i '' 's/tokenize:"forward"/tokenize:"full"/g' \
  .quartz/plugins/search/dist/index.js \
  .quartz/plugins/search/dist/components/index.js 2>/dev/null
sed -i '' 's/max-width: *800px/max-width: 99999px/g' \
  .quartz/plugins/explorer/dist/index.js \
  .quartz/plugins/explorer/dist/components/index.js 2>/dev/null

#  - teach plugins to honor the `order:` frontmatter field (list pages + sidebar).
#    Idempotent; mirrors the same step in .github/workflows/deploy.yml. See QUARTZ_GUIDE.md.
node patch-plugins.mjs 2>/dev/null

# 0c. Rebuild "Who I subscribe to" from YouTube for You's channel list (KnoxLox).
#     Keeps your hand-written cards; adds new channels, drops unfollowed ones.
#     Never blocks: if the list can't be read, the page is left as it is.
node ./sync-subscriptions.mjs
echo ""

echo "Building your website and starting the preview..."
echo "When you see a web address (http://localhost:8080), it's ready."
echo ""

# Start the local preview server in the background.
npx quartz build --serve &
SERVER_PID=$!

# Give it a few seconds to start, then open the side-by-side (desktop + phone)
# preview in your browser. It has an "Open full size" link if you want just one.
sleep 5
open "design/side-by-side-preview.html"

echo ""
echo "Preview is running. Leave this window open while you look at the site."
echo "Close this window (or press Control + C) when you're done."

# Keep the script alive until the server stops.
wait $SERVER_PID
