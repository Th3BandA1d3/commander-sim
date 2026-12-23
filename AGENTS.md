# Instructions for coding agents (Jules and others)

Commander Realms is a Magic: The Gathering Commander simulator in plain JavaScript (no build step, Node 22 for tests).
The app is always called "Commander Realms" in user-facing text.

## Your job: one card-fix issue = one small pull request
Each issue labelled `jules` names ONE card the game can't fully read yet ("Card fix: <name>"), with its Oracle text and
the sentences the game hands back to the player. Make the game read those sentences correctly, the general way, so every
other card with the same wording benefits too.

### Setup
```
sh tools/get-realdata.sh          # card data → /tmp/realdata (clones Forge from GitHub; takes a minute)
```
Check a card (prints its Oracle text and the sentences that still aren't read):
```
node -e "import('./js/cards.js').then(({makeDef,unhandledOf})=>{const c=require('/tmp/realdata/allcards.json').find(x=>x.name===process.argv[1]);console.log(c.oracle_text);console.log(unhandledOf(makeDef(c)))})" "Card Name"
```

### How to fix (in this order of preference)
1. A general parser rule in `js/cards.js`: `rule(/^…$/, (m) => ({ type: '…', … }))` for one-shot effects, or `parseStatic` /
   `CONDITIONS` / `KW_EXPAND` for always-on abilities, conditions and keywords. **grep for a similar wording first and extend
   it** — most effects already exist (damage, draw, pump, counters, tokens, destroy, exile, bounce, reanimate …).
2. If the effect itself is new: a `case '<type>':` in `runEffect` in `js/engine.js` (or `js/mana.js` for mana).
3. Never "fix" a card by ignoring its text. Never edit `js/rulefixes.js` SHIPPED_FIXES unless nothing else works.
4. Every new effect type, static kind or condition needs a plain-English line in `js/ui/explain.js` (a test checks this).

### Prove it
- Add a test at the end of `tests/tokens.mjs` (inside the last `if (haveRD) { … }` style block, see the existing ones):
  build the card with `real('Card Name')`, play the effect in a small `Game`, and assert the real result (life, zones,
  counters, tapped …), not only that it parses. Also assert `unhandledOf(real('Card Name'))` is `[]`.
- All of these must pass before you open the PR:
```
node tests/tokens.mjs && node tests/run.mjs && node tests/tutorials.mjs
for f in tests/*.mjs; do case $f in *fixtures.mjs) ;; *) node $f | tail -1;; esac; done
node tools/realsim.mjs 8 /tmp/realdata 1     # must say "errors: 0"
```

### Rules
- The card's real Oracle text (in /tmp/realdata/allcards.json) and the Magic Comprehensive Rules always win over the issue text.
- Small, focused changes. Don't reformat or reorganise existing code. Keep the existing one-line style.
- Do NOT bump the version (sw.js VERSION / js/devfixes.js APP_VERSION), edit README/DEV.md, or touch `data/published-fixes.json`,
  the Dev passcode, or anything under `.claude/`. Claude releases versions after reviewing your PR.
- PR title: `Card fix: <card name>`; body: the wording you supported, where (file + function), the test name, and
  `Closes #<issue>`. If the card can't be done in a small change (needs a whole new game system), don't open a PR:
  comment on the issue why, and stop.
