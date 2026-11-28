# Work in progress: Sliver Swarm + Turtle Power! review (branch `wip-v35-slivers-turtles`)

Request: make every card in the Slivers deck (Forge precon "CMM - Sliver Swarm") and the Turtles deck
("TMC - Turtle Power!"; the user's own list is Leonardo + Michelangelo, 5-colour — ask for it from My decks) work
accurately, then upgrade the Dev tools so problems like these are easier to fix.

## Done on this branch (tests pass: run.mjs 42, tokens.mjs 48; nothing released yet)
- cards.js: `grantedAbilities()` + `groupGrant` static ("Sliver creatures you control have '…'", "All Slivers have",
  "Foods you control have"); afflict grants; many new effect rules in the block marked
  "Sliver Swarm / Turtle Power! review (v35)"; statics (targetTax, noLegendRule, grantEncore, grantReplicate, flashFor,
  castFromTop, typeAdd, selfChosenType, blockOnlyBy, plusMutagen, vigor, doubleDamage, drawTriggersTwice,
  costLessPerOppAttacked, coinOfMastery); new triggers (dealtDamage, tapped, attacks a player, countersPut,
  second-card draws, "~ or another … leaves"); conds (attacked, monarch, greatestPower, selfPower);
  Mona Lisa X-power mana, Exploding Barrel afterCounter; parseGroup non-creature subtypes (food, treasure…);
  `makeDef(sf, { noOverride })`.
- engine.js: grantsFor/activatedOf (also in ai.js, board.js, mana.js); event queue (`queueEvent`/`flushEvents`) for
  dealt damage, counters put, tapped; Vigor, Raphael doubling, Krang extra draw triggers, legend-rule exemption,
  hasSubtype chosen-type additions, Shifting Sliver blocks, Donatello extra Mutagen (`extraMutagen`),
  Diffusion tax (`payTargetTax`, wired for triggers only), Shredder copies + end-of-combat sacrifice,
  eotTrigger, returnOnDeath, reviveDiedThisTurn, Shellshock (perOppCreature/damageChosen), tokenPerOpp,
  sacSubject(Draw), milledToBattlefield, countersOnDealers, irmaCopy (effect only), encore effect, windfall,
  Harsh Mercy, Crippling Fear, For the Ancestors (lookTop/takeLooked), Descendants' Fury, kwCounter, setBase.

## Still to do
1. Wire up the remaining engine pieces the parser already produces:
   - payTargetTax for activated abilities (activate) and spells (at resolution in resolveItem).
   - grantEncore: legalActions entry for Sliver creature cards in the graveyard (sorcery speed, cost = {MV}) → run `encore`;
     tokens with flags.mustAttack should attack that opponent.
   - grantReplicate (Hatchery Sliver): use the card's mana cost as replicate cost for Slivers; replicate copies of
     permanent spells must become tokens (resolveItem: isCopy + isPermanentCard → createTokenFromSf).
   - flashFor (Quick Sliver) in legalActions `fast`; castFromTop (Realmwalker) castable top card of chosen type.
   - costLessPerOppAttacked in castCost (pl.attackedOpps / attackedTurn); abilityCostLess (Exploding Barrel) in
     ability cost; mana.js: dynamic '@power' and afterCounter (put counter when tapped for mana) + queue 'tapped'
     events when tapping sources, then `await game.flushEvents()`.
   - Irma: parser rule for "~ becomes a copy of up to one other target creature you control, except her name is ~ and
     she has this ability" → irmaCopy (other, upTo); "then put a +1/+1 counter on her" (irmaCopy already adds it → noop).
   - Foot Chopper: parseCond "you do" → {k:'didIt'}; Mole Module rule needs optional "you may".
   - Rukarumel's real text says "other creature types. The same is true for creature spells you control and creature
     cards you own that aren't on the battlefield" — loosen the typeAdd regex.
   - Split cards (Double Jump // Flying Kick, fuse): Scryfall split cards have no top-level oracle_text, so they parse
     empty. Build halves in makeDef (layout 'split'), cast either half or fuse (alt modes 'half2' / 'fuse').
   - Coin of Mastery: needs tracking of artifact mana spent (currently a static marker only → still manual).
2. Unit tests in tests/tokens.mjs for the new mechanics; re-run `node tools/deckcov.mjs "CMM - Sliver Swarm" "TMC - Turtle Power!"`
   (script in this file's history: makeDef each card from /tmp/realdata/cards.json and list unhandled text; get the data
   with tools/get-realdata.sh) and `node tools/realsim.mjs` games with both decks for runtime errors.
3. Dev tools upgrade: Dev → "Decks" tab: pick a saved deck or precon, list each card ✓ / ⚠ (untouched text), tap to open
   the fix editor or card lab, "Test this deck" (practice table / quick AI game) and "Send all to Claude".
4. Release as v35: bump VERSION (sw.js) + APP_VERSION (js/devfixes.js), README/DEV.md notes, merge to main, push.
