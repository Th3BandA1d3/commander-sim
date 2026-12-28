# Big systems — built in small steps (owner's plan, Dec 28, 2026)

The owner's decision: build the big missing systems in **small steps**, one step per scheduled run
(Mon/Wed/Fri card-fix run and the Sunday weekly run), on the long-lived branch **`systems`**.
Nothing from this branch goes to `main` until a whole system is finished and tested; then that
system is released on its own version and the next system starts on the same branch.

## Rules for every run
1. `git fetch`, check out `systems`, and merge `origin/main` into it first (fix conflicts; main always wins on card fixes).
2. Do **the next unchecked step below, and only that step** (stop early rather than run over). Keep the step's
   code switched off on its own (behind the flag the step names) unless the step says otherwise.
3. Run `node tests/tokens.mjs`, `node tests/run.mjs`, `node tests/systems.mjs` (create it in step 1) on the branch. All must pass.
4. Tick the step here (`[x]`, date, run, version of main it's based on, one line on what was done and what's next), commit, and
   `git push origin systems`. Never push this work to `main` until the system's last step.
5. The release step of a system: merge `systems` into `main`, bump the version, rebuild `js/data/progress.js`, remove the
   system's lines from `tools/cluster-skip.txt`, mark it in `docs/keyword-specs.md` / `js/data/keywords.js` if listed, release.
6. Card text and the Comprehensive Rules win. Every step adds tests that play it in a `Game`.
7. Say in that run's report which step was done and what the next one is.

## Order (hardest first)

### 1. Controlling another player's turn (Mindslaver) — 8 cards
Cruel Entertainment (Entropic Uprising precon), Mindslaver, Emrakul the Promised End, Sorin Markov, Worst Fears,
Construct a Cosmic Cube, Secret of Bloodbending, The Dominion Bracelet. Rules: the Comprehensive Rules section "Controlling Another Player"
(the controller makes every choice and decision the controlled player would make; can't make them concede; only that
player's own resources are used; the controlled player still sees their own cards).
Why it's hard: the engine asks `pl.ctrl` for every decision (~880 call sites in js/engine.js).
- [ ] 1a. Design + switch: `Game.turnControl = { player, by, turn }` and a helper `askerOf(pl)` that returns the controller that
      must answer for `pl` (its own `ctrl` unless a turn control is active). Snapshot/restore it in js/save.js. tests/systems.mjs
      with "no control → same answers as before". Flag: nothing calls it yet.
- [ ] 1b. Route the decision calls in js/engine.js, first half of the file (mechanical `pl.ctrl.` → `this.askerOf(pl).`), keep behaviour
      identical when no control is active (full test suites + `node tools/realsim.mjs 8 /tmp/realdata 1` with 0 errors).
- [ ] 1c. Same for the second half of js/engine.js and for the AI's own calls (js/ai.js) that ask on behalf of a player.
- [ ] 1d. The effect: parse "you control target player during that player's next turn" (and Cruel Entertainment's two-way
      version, Sorin's/Emrakul's wording); start at that player's next turn, end at its cleanup; more than one control effect on the same turn (the latest one wins; check the rules section).
- [ ] 1e. AI controlling someone else: a "play against them" policy (attack into bad blocks, poor targets, waste spells,
      never concede) — tests where the AI controls a player and that player loses value.
- [ ] 1f. Human controlling an AI player: the board shows that player's hand and asks you their questions, clearly labelled
      ("You are making Brago's choices this turn"); hidden again after the turn. Undo/save during a controlled turn.
- [ ] 1g. Release: realsim with the 8 cards forced into decks, 0 errors; the full checklist above.

### 2. Voting (will of the council, council's dilemma) — 19 unread cards
- [ ] 2a. Vote engine: `runVote(choices, voters)` in turn order starting with you, extra votes (the Comprehensive Rules entry for "Vote"), votes shown in the log.
- [ ] 2b. AI voting (self-interest, then politics) + the voting screen for a person.
- [ ] 2c. Parse the vote wordings (most votes / tied, "for each … vote", Council's Judgment's "doesn't target") and read the cards.
- [ ] 2d. Release.

### 3. Splitting permanents into piles (Whims of the Fates and similar) — 2 unread cards
- [ ] 3a. Pile engine for permanents (two or three piles, by each player, random pick) + AI + screen.
- [ ] 3b. Parse + release.

### 4. Reversing turn order (Aeon Engine, Temple of Atropos, Time Distortion) — 3 cards
- [ ] 4a. `Game.turnDir` used by turn order and every "next player / player to your left/right" helper; tests.
- [ ] 4b. Parse + release.

### 5. Ixidron (turn all other nontoken creatures face down) — 1 card
- [ ] 5a. Uses the existing face-down creatures; parse, test, release.
