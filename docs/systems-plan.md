# Big systems — built in small steps (owner's plan, Dec 28, 2026)

The owner's decision: build the big missing systems in **small steps**, one step per scheduled run
(the Mon/Wed/Fri card-fix run and the Sunday weekly run). Updated the same day, to save usage:
- **Work on `main`, switched off.** Each system has a switch in `js/systems.js` (`SYSTEMS.<name> = false`).
  Code from an unfinished system lands on main with its switch off, so players see no change and the
  card-fix runs never clash with a long-lived branch. Parser rules for an unfinished system only read
  their cards when the switch is on, so the progress numbers stay honest.
- **Cheapest cards-per-effort first:** voting, piles, turn order, Ixidron, then Mindslaver (hardest, fewest cards).

## Rules for every run
1. Do **the next unchecked step below, and only that step**, BEFORE the run's checks and release, so it ships in the
   same version (no extra version bump). Stop early rather than run over; if a step is bigger than one run,
   split it here into smaller steps, do the first, and say so.
2. Keep the system's switch **off** until its release step. Tests turn it on locally
   (`SYSTEMS.<name> = true` inside the test, then back off). Behaviour with the switch off must not change:
   the run's normal checks (all tests/*.mjs, realsim with 0 errors, `node tools/compare.mjs` with no LOST/CHANGED
   from the step) prove it.
3. Every step adds tests to `tests/systems.mjs` (create it in the first step) that play it in a `Game`.
   Card text and the Comprehensive Rules win.
4. Tick the step here (`[x]`, date, version, one line on what was done and what's next) in the same commit.
5. A system's **release step**: switch it on, read its cards (check each with `unhandledOf`), remove its lines from
   `tools/cluster-skip.txt`, mark it in `docs/keyword-specs.md` / `js/data/keywords.js` if listed, add a Guide/
   explain.js line, and say "released" in the report. The run's normal release then ships it.
6. Say in the run's report which step was done and what's next.

## Order

### 1. Voting (will of the council, council's dilemma, "each player votes") — 19 unread cards
- [x] 1a. `js/systems.js` with all switches off; `tests/systems.mjs`; vote engine `runVote({ choices, voters, extraVotes })`
      in turn order starting with you, results (most votes / ties) in the log. No card uses it yet.
      Done Dec 30, 2026 (v1.206): `js/vote.js` (`runVote`, also `game.runVote(opts)`; a `pick` callback or the player's
      `ctrl.chooseVote`, else the first choice), 5 tests in `tests/systems.mjs`. Next: 1b (AI voting and the voting screen).
- [ ] 1b. AI voting (self-interest first, then against the leading player) and the voting screen for a person.
- [ ] 1c. Parse the vote wordings behind the switch (Council's Judgment's "doesn't target", "for each … vote", tied).
- [ ] 1d. Release: switch on, read the cards, realsim with vote cards in decks (0 errors).

### 2. Splitting permanents into piles (Whims of the Fates and similar) — 2 unread cards
- [ ] 2a. Permanent piles (two or three, by each player, chosen at random or by a player) + AI + screen, behind the switch.
- [ ] 2b. Parse and release.

### 3. Reversing turn order (Aeon Engine, Temple of Atropos, Time Distortion) — 3 cards
- [ ] 3a. `Game.turnDir` used by turn order and every "next player / player to your left or right" helper, behind the switch.
- [ ] 3b. Parse and release.

### 4. Ixidron (turn all other nontoken creatures face down) — 1 card
- [ ] 4a. Uses the existing face-down creatures; parse, test, release in one step.

### 5. Controlling another player's turn (Mindslaver) — 8 cards
Cruel Entertainment (Entropic Uprising precon), Mindslaver, Emrakul the Promised End, Sorin Markov, Worst Fears,
Construct a Cosmic Cube, Secret of Bloodbending, The Dominion Bracelet. Rules: the Comprehensive Rules section
"Controlling Another Player" (the controller makes every choice the controlled player would make; can't make them
concede; only that player's own resources are used). Hard because the engine asks `pl.ctrl` for every decision
(~880 places in js/engine.js).
- [ ] 5a. `Game.turnControl = { player, by, turn }` + `askerOf(pl)` (returns `pl.ctrl` unless a control is active);
      saved/restored in js/save.js. Nothing calls it yet.
- [ ] 5b. Route the decision calls in the first half of js/engine.js (`pl.ctrl.` → `this.askerOf(pl).`). With no control
      active nothing changes; prove it with all tests and realsim.
- [ ] 5c. Same for the second half of js/engine.js and the AI's calls on behalf of a player (js/ai.js).
- [ ] 5d. The effect, behind the switch: "you control target player during that player's next turn" (and Cruel
      Entertainment's two-way version, Sorin's and Emrakul's wording); starts at that player's next turn, ends at cleanup;
      more than one control effect on the same turn (check the rules section).
- [ ] 5e. AI controlling someone else: plays against them (bad attacks, poor targets, wasted spells; never concedes).
- [ ] 5f. A person controlling an AI player: the board shows that player's hand and asks their questions, clearly labelled
      ("You are making Brago's choices this turn"); hidden again afterwards; undo/save during that turn.
- [ ] 5g. Release: switch on, the 8 cards read, realsim with them in decks (0 errors).
