#!/bin/sh
# Builds the real-card test corpus in /tmp/realdata from Forge's open-source card scripts (GitHub: Card-Forge/forge).
# Only the card scripts and Commander precon lists are fetched (sparse, shallow). Used by tools/daily.mjs.
set -e
OUT=${1:-/tmp/realdata}
[ -f "$OUT/cards.json" ] && [ -f "$OUT/precons.json" ] && [ -f "$OUT/allcards.json" ] && [ -d /tmp/forge-src/forge-gui/res/quest/commanderprecons ] && { echo "realdata already in $OUT"; exit 0; }
DIR=/tmp/forge-src
if [ ! -d "$DIR/forge-gui/res/cardsfolder" ]; then
  rm -rf "$DIR"
  git clone --depth 1 --filter=blob:none --sparse https://github.com/Card-Forge/forge.git "$DIR"
  git -C "$DIR" sparse-checkout set forge-gui/res/cardsfolder forge-gui/res/editions "forge-gui/res/adventure/Realm of Legends/decks/starter/commanderprecon"
fi
[ -d "$DIR/forge-gui/res/editions" ] || git -C "$DIR" sparse-checkout add forge-gui/res/editions
# v1.150: tools/priority.mjs — every Wizards Commander precon (popularity) and the Commander banned list
[ -d "$DIR/forge-gui/res/quest/commanderprecons" ] || git -C "$DIR" sparse-checkout add forge-gui/res/quest/commanderprecons forge-gui/res/formats
node "$(dirname "$0")/forge_import.mjs" "$DIR/forge-gui/res" "$OUT"
