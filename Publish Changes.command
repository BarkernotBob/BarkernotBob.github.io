#!/bin/zsh
# Double-click this file to PUBLISH your latest notes to your live website.
# It saves your changes and sends them to GitHub, which rebuilds the public
# site at https://barkernotbob.github.io (this usually takes 1-2 minutes).

cd "$(dirname "$0")" || exit 1
# Node lives here on this Mac (same line as in "Preview Website.command").
export PATH="$HOME/.local/node/bin:$PATH"

# When Studio runs this script it has no terminal to wait on, so the
# "Press Return to close" pauses are skipped. Double-clicking still pauses.
pause() {
  if [ -z "$STUDIO" ]; then
    echo "Press Return to close this window."
    read
  fi
}

echo "Publishing your changes to the website..."
echo ""

# 0. Pull in the latest game/app builds so the newest versions get published.
#    versions. Each GAMES line is "<full path to the built file>|<Name>.html"; the file
#    is copied to quartz/static/<Name>.html. To add a game or app, add a line here AND in
#    "Preview Website.command". (Games live in ~/Projects/<repo>.)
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
    rm -rf quartz/static/blockchain && mkdir -p quartz/static/blockchain && cp -R "$BC_DIST/." quartz/static/blockchain/ && echo "Picked up your latest Blockchain."
  fi
else
  echo "Note: couldn't find Blockchain's build at $BC_DIST (run: node game/build.mjs) — using the copy already in the site folder."
fi
for entry in "${GAMES[@]}"; do
  src="${entry%%|*}"; dst="quartz/static/${entry##*|}"; name="${dst:t:r}"
  if [ ! -f "$src" ]; then
    echo "Note: couldn't find ${name} at ${src} — publishing the copy already in the site folder."
  elif ! cmp -s "$src" "$dst" 2>/dev/null; then
    cp "$src" "$dst" && echo "Picked up your latest ${name}."
  fi
done

# 0b. Auto-create a menu launcher for any standalone app/game in quartz/static.
#     Drop an .html file into quartz/static and a matching menu page appears
#     that jumps straight into it full-screen. Existing pages are never touched.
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

# 0c. Rebuild "Who I subscribe to" from YouTube for You's channel list (KnoxLox).
#     Keeps your hand-written cards; adds new channels, drops unfollowed ones.
#     Never blocks: if the list can't be read, the page is left as it is.
node ./sync-subscriptions.mjs
echo ""

# 1. Save (commit) everything you've changed locally FIRST. Git won't let us
#    sync with the online copy while there are unsaved changes lying around.
echo "Step 1 of 3: Saving your changes..."
git add -A
if git diff --cached --quiet; then
  echo "  Nothing new since last time — checking the online copy anyway."
else
  git commit -m "Update notes"
  echo "  Saved."
fi

# 2. Combine with any newer changes made elsewhere (e.g. GitHub's web editor).
echo ""
echo "Step 2 of 3: Checking for any newer changes online..."
if ! git pull --rebase; then
  echo ""
  echo "⚠️  Couldn't automatically combine your changes with the online ones."
  echo "    This can happen if the same note was edited in two places."
  echo "    Don't worry — nothing is lost. Ask Claude for help to sort it out."
  echo ""
  pause
  exit 1
fi

# 3. Send the saved changes up to GitHub (this triggers the website rebuild).
echo ""
echo "Step 3 of 3: Sending changes to GitHub..."
if git push; then
  echo ""
  echo "✅ Done! Your changes are on their way."
  echo "   Your live site will update in about 1-2 minutes:"
  echo "   https://barkernotbob.github.io"
else
  echo ""
  echo "⚠️  Couldn't send the changes to GitHub."
  echo "    If this is your first time, you probably need to log in once. Open a"
  echo "    NEW Terminal window and run this command, then follow the prompts:"
  echo ""
  echo "        gh auth login -h github.com -p https -w"
  echo ""
  echo "    After logging in, just run this Publish file again. Or ask Claude."
  echo ""
  pause
  exit 1
fi

echo ""
pause
