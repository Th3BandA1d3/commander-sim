# Learn tutorials — build plan

Guided, scripted tutorials, one per starter deck, built into the **Learn** tab.

**Status (v1.102, Dec 6):** all five are built and live. Black and red from v1.47 (with the shared tutorial engine), green from v1.53, white from v1.84, and blue (Keen Engineering) from v1.102. Blue needed engine gaps 1 and 4 fixed first; both are fixed in v1.102. In the game the tokens are named "Thopter Token".

Each tutorial is a real 1v1 game against a scripted **Practice partner**. You go first, the cards are stacked so the lesson happens on the right turn, and a guide box tells you what to do and why. You can always play something else. The guide adjusts, and the partner stays weak.

All five scripts below were played out turn by turn in the current engine (`js/engine.js`, real Oracle data from `/tmp/realdata/allcards.json`), using a scratch harness with stacked libraries and scripted controllers on both sides. The life totals in the tables are what the engine produced. The P/T values are the correct rules values; where the engine shows something different, the section says so (see **Engine gaps found**).

| # | Starter | Commander | Main lessons | Partner plays | Planned win |
|---|---|---|---|---|---|
| 1 | Calling All Angels (W) | Giada, Font of Hope | Basics: lands, mana, casting, command zone, summoning sickness, phases, attacking, blocking, flying, first removal | Green ground creatures + a reach Spider | **Your turn 6** (round 6) |
| 2 | Keen Engineering (U) | Sai, Master Thopterist | Mana rocks, triggers and the stack, responding/Counterspell, keeping mana open, activated abilities | Red burn + Goblins | **Your turn 7** |
| 3 | Wretched Ranks (B) | Ghoulcaller Gisa | Removal, commander tax, activated abilities with costs, responding with an ability, death triggers, lords, drain | White weenies, commander Isamaru | **Your turn 7** |
| 4 | Reign of Dragons (R) | Lathliss, Dragon Queen | Ramp, cost reduction, Treasure, stacked triggers, haste, pump ability, commander damage | Blue flyer + bounce | **Your turn 5** |
| 5 | Tramplesaurus Rex (G) | Ghalta, Primal Hunger | Mana creatures, cost reduction by power, evasion, deathtouch, trample, chump blocks, 21 commander damage | Black deathtouch + Murder | **Your turn 6** |

---

## Shared conventions

- **Format.** 1v1 Commander, **both players start at 40 life** (the real Commander number). No lower life is needed: every script wins by your turn 5–7, which is 9–13 turns in all counting both players. If a later redesign needs a shorter game, set only the partner's starting life (the `oppLife` field below) and tell the player in the intro text ("Your practice partner starts on 20 so the lesson is shorter; real games start at 40").
- **You go first.** In a 2-player game the first player skips their first draw (`runPhase` 'draw' in `engine.js` already does this). There's no mulligan.
- **Notation.** "Turn 3" means your 3rd turn (the engine's `pl.turnsTaken`). "Partner 3" is the partner's 3rd turn, which comes right after yours. The **library** lists are in draw order, top card first. In the engine the top of the library is the **end** of the `library` array (`draw()` uses `pop()`).
- **Filler.** After the scripted draws, the **player's** library is the rest of the starter's built-in list (`STARTERS[i].fallback`), shuffled with a fixed seed, so off-script games still draw real cards. The **partner's** library after its script is only basic lands, so it never draws a threat.
- **Highlight notation** (resolved by name to card ids at render time; ids are random per game):
  - `hand:Name`: a card in your hand
  - `cz:Name`: your commander in the command zone (the Commander slot)
  - `bf:Name`: your permanent on the battlefield
  - `opp:Name`: the partner's permanent
  - `stack:Name`: a stack item
  - `btn:<data-ui>`: a prompt button: `pass` (Go to combat / End turn / Continue), `attack`, `attackall`, `noattack`, `block`, `hint`
  - `player:partner`: the partner's seat or life chip
- **Hint** is 1–2 friendly sentences in the guide box. The first sentence of **why** always shows under it; **More** shows the rest. **after** is the "See what happened" note shown once the step is done (Got it to go on). Partner lines with `pause: true` wait for Got it.

### Lesson map

| Lesson | W | U | B | R | G |
|---|---|---|---|---|---|
| Lands, one per turn; tapping for mana | **teach** | recap | recap | recap | recap |
| Casting a spell, paying costs (coloured vs generic) | **teach** | **rocks, paying with the right mana** | recap | **cost reduction** | **cost reduction** |
| Commander, command zone, commander tax | **teach** (cast from CZ; tax explained) | recap | **teach tax** (partner's commander dies and costs 2 more) | recap | recap |
| Commander damage (21) | mention | — | — | **teach** (counter on screen) | **teach** (wins by it too) |
| Phases: main 1 → combat → main 2 → end; the gold button | **teach** | recap | recap | recap | recap |
| Passing priority, responding, the stack | — | **teach** (Counterspell; when *not* to counter) | **teach** (respond with an ability; a spell with no target does nothing) | triggers stack | — |
| Summoning sickness (and that it doesn't affect artifacts or blocking) | **teach** | **artifacts tap at once; Myr can't** | recap | **haste** | **mana creatures** |
| Attacking, flying, vigilance | **teach** | recap | recap | **haste** | **evasion, trample** |
| Blocking | **teach** (you block) | — | — | — | **teach** (partner chump-blocks; deathtouch) |
| Triggered abilities | **teach** (Valkyrie, Dazzling Angel) | **cast triggers** (Sai) | **death triggers** | **enter triggers** (Lathliss, Tempest) | recap |
| Activated abilities | intro (Giada's mana) | **teach** (Whirler Rogue) | **teach with costs** (Gisa) | **pump + Treasure** | recap |
| Removal | **Swords to Plowshares** | partner removes a token | **Go for the Throat**; partner's Divine Verdict | **Lightning Bolt**; partner's bounce | partner's Murder |
| Deck synergy / how it wins | Angels grow Angels | artifacts → Thopters → Master | Zombies → lords → drain | Dragons bring Dragons | big power → cheap Ghalta → trample |

Every tutorial also has a one-screen **intro card** ("You'll learn: …", the deck's plan, and "You can always play something else") and starts with a short recap of lands and mana, so each one works on its own.

---

## 1. Calling All Angels (white) — Giada, Font of Hope

### Game plan (shown in the intro)
> Your deck is full of flying Angels. Your commander Giada makes every new Angel enter bigger — one extra +1/+1 counter for each Angel you already have. Play an Angel almost every turn, attack in the air where ground creatures can't block, and finish with Lyra Dawnbringer.

### Lessons, in order
1. Lands: one per turn; tap a land for mana.
2. Casting a spell: coloured symbols ({W}) versus generic numbers ({1}).
3. Summoning sickness: a new creature can't attack this turn, but it can block.
4. The command zone: your commander starts there and you can cast it like a spell from your hand (commander tax explained: +{2} for each earlier cast).
5. Phases: main phase → combat → second main phase → end. The gold button moves on.
6. Attacking; flying and vigilance.
7. Triggered and static abilities: Giada's counters, Youthful Valkyrie and Dazzling Angel.
8. Blocking.
9. Removal: Swords to Plowshares on a creature with reach.
10. Synergy: Lyra makes every Angel bigger and gives them lifelink. Attack before casting, so you use Giada's vigilance.

### Cards (from Oracle data)
| Card | Cost | Type | P/T | What it does here |
|---|---|---|---|---|
| Giada, Font of Hope (commander) | {1}{W} | Legendary Creature — Angel | 2/2 | Flying, vigilance. Each other Angel you control enters with an additional +1/+1 counter for each Angel you already control. {T}: Add {W} (only for Angel spells). |
| Segovian Angel | {W} | Creature — Angel | 1/1 | Flying, vigilance |
| Youthful Valkyrie | {1}{W} | Creature — Angel | 1/3 | Flying. Whenever another Angel you control enters, put a +1/+1 counter on it. |
| Dazzling Angel | {2}{W} | Creature — Angel | 2/3 | Flying. Whenever another creature you control enters, you gain 1 life. |
| Swords to Plowshares | {W} | Instant | — | Exile target creature. Its controller gains life equal to its power. |
| Lyra Dawnbringer | {3}{W}{W} | Legendary Creature — Angel | 5/5 | Flying, first strike, lifelink. Other Angels you control get +1/+1 and have lifelink. |

**Partner deck: "Grove Guardians"** (green, no commander). Llanowar Elves {G} 1/1 ({T}: Add {G}); Grizzly Bears {1}{G} 2/2; Giant Spider {3}{G} 2/4 reach; Centaur Courser {2}{G} 3/3. All fully automated by the engine.

### Stacked cards
- **Your opening hand (7):** Plains, Plains, Plains, Segovian Angel, Youthful Valkyrie, Dazzling Angel, Swords to Plowshares
- **Your library, top first:** Plains, Plains, Lyra Dawnbringer, Plains, Plains, Plains, then the rest of the list (seeded shuffle)
- **Command zone:** Giada, Font of Hope
- **Partner's opening hand:** Forest, Forest, Forest, Llanowar Elves, Grizzly Bears, Giant Spider, Centaur Courser
- **Partner's library:** Forest ×6, then Forests only

### Turn by turn
| Turn | Recommended play | Hint (guide box) | Why? | Highlight | Expect (step done when…) |
|---|---|---|---|---|---|
| **You 1** | Play Plains | "Play a land — tap the Plains in your hand. You can play one land each turn." | "Lands make mana, and mana pays for spells. Most turns you'll want to play a land first, so you have as much mana as possible." | `hand:Plains` | lands on battlefield ≥ 1 |
| | Cast Segovian Angel | "Now cast Segovian Angel. It costs {W}: one white mana from your Plains." | "The symbols in the top corner are the cost. {W} means one white mana. A Plains makes exactly that. The game taps the land for you." | `hand:Segovian Angel` | Segovian Angel on battlefield |
| | End turn | "It can't attack yet — creatures need a turn to settle in. Tap End turn." | "That's called summoning sickness: a creature can't attack (or use {T} abilities) until you've controlled it since the start of your turn. It can still block." | `btn:pass` / End turn | turn ends |
| Partner 1 | Forest, Llanowar Elves | (guide narrates) "Your partner played a Forest and Llanowar Elves, a creature that makes mana." | — | `opp:Llanowar Elves` | — |
| **You 2** | Play Plains | "Play your Plains." | — | `hand:Plains` | lands ≥ 2 |
| | Cast Giada from the Commander slot | "Your commander, Giada, waits in the Commander slot. Tap her to cast her for {1}{W}." | "Your commander starts in the command zone, not your deck, so you can always cast it. If it ever dies or is exiled, you may put it back there and cast it again for {2} more each time (commander tax)." | `cz:Giada, Font of Hope` | Giada on battlefield |
| | Go to combat, attack with Segovian Angel | "Tap Go to combat, then choose Segovian Angel to attack. Giada just arrived, so she waits." | "Segovian Angel has been here since your last turn, so it can attack. It has flying: only creatures with flying or reach can block it." | `btn:pass`, then `bf:Segovian Angel`, `btn:attack` | attacked with Segovian Angel |
| Partner 2 | Forest, Grizzly Bears | "Grizzly Bears can't block flyers." | — | — | — |
| **You 3** | Play Plains, cast Youthful Valkyrie | "Play a Plains and cast Youthful Valkyrie. Watch Giada: it enters with 2 extra +1/+1 counters." | "Giada gives each new Angel one +1/+1 counter for each Angel you already control. You have two (Segovian Angel and Giada), so Valkyrie enters as a 3/5." | `hand:Youthful Valkyrie` | Valkyrie on battlefield with 2 counters |
| | Attack with Segovian Angel and Giada | "Attack with both flyers. Vigilance means they don't tap, so they can still block next turn." | "Vigilance: attacking doesn't tap this creature. Your partner has no flyers or reach, so nothing can block them." | `bf:Segovian Angel`, `bf:Giada, Font of Hope`, `btn:attack` | both attacked |
| Partner 3 | Forest, Giant Spider; attacks with Grizzly Bears | "Your partner cast Giant Spider and is attacking with Grizzly Bears. Block with Youthful Valkyrie!" (block prompt) | "Valkyrie is a 3/5. It deals 3 damage to the 2/2 Bears (enough to destroy them) and takes only 2. A creature can block even on the turn it arrived." | `bf:Youthful Valkyrie` then `opp:Grizzly Bears`, `btn:block` | Bears destroyed |
| **You 4** | Play Plains; Swords to Plowshares on Giant Spider | "Giant Spider has reach, so it can block your flyers. Cast Swords to Plowshares on it." | "Reach lets a creature block flyers. Swords exiles it for just {W}; your partner gains 2 life (its power). That's a small price for clearing the way. This is removal: cards that deal with an opponent's creature." | `hand:Swords to Plowshares`, then `opp:Giant Spider` | Spider exiled |
| | Cast Dazzling Angel | "Cast Dazzling Angel. Three Angels already, so it gets three counters, and Valkyrie grows too." | "Dazzling Angel enters as a 5/6 (2/3 + 3 counters). Youthful Valkyrie's ability triggers: another Angel entered, so it gets a +1/+1 counter (4/6). A triggered ability starts with 'Whenever…'." | `hand:Dazzling Angel` | Dazzling on battlefield |
| | Attack with Segovian Angel, Giada, Valkyrie | "Attack with your three flyers that have been here since last turn." | "Dazzling Angel is new this turn (summoning sick). 1 + 2 + 4 = 7 damage." | `btn:attack` | 3 attackers |
| Partner 4 | Forest, Centaur Courser | — | — | — | — |
| **You 5** | Play Plains; attack with all four Angels **first** | "Attack first this turn: all four Angels. You'll cast Lyra after combat." | "There are two main phases: one before combat and one after. Giada has vigilance, so she stays untapped after attacking. In the second main phase you could even tap her for {W}, which only pays for Angels. 1 + 2 + 4 + 5 = 12." | `btn:pass` (to combat), `btn:attackall` | 4 attackers |
| | Main 2: cast Lyra Dawnbringer | "Now cast Lyra Dawnbringer. She enters with 4 counters and makes every other Angel bigger." | "Lyra enters as a 9/9 (four Angels already). Valkyrie triggers again (+1 counter), and Dazzling Angel gains you 1 life. Lyra gives your other Angels +1/+1 and lifelink: damage they deal also gains you that much life." | `hand:Lyra Dawnbringer` | Lyra on battlefield |
| Partner 5 | Forest, no play | — | — | — | — |
| **You 6** | Attack with everything | "Attack with every Angel. Your partner can't block flyers — this is the winning attack." | "Segovian 2 + Giada 3 + Valkyrie 6 + Dazzling 6 + Lyra 9 = 26 damage, and lifelink gains you 26." | `btn:attackall` | partner at 0 or less |

**Life after each turn (You / Partner):**

| Round | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|
| After your turn | 40 / 40 | 40 / 39 | 40 / 36 | 40 / 31 (Swords +2, then −7) | 41 / 19 | **67 / −7, win** |
| After partner's turn | 40 / 40 | 40 / 39 | 40 / 36 | 40 / 31 | 41 / 19 | — |

Commander damage from Giada: 2+2+2+3 = 9 (shown, not needed).

### Win and recap
> **You won! Angels in the air.**
> - You played a land each turn and used it to cast spells. {W} needs white mana, {1} can be any mana.
> - Your commander lives in the command zone. Recasting it costs {2} more each time.
> - New creatures can't attack right away (summoning sickness), but they can block.
> - Flyers can only be blocked by flying or reach creatures, so you removed the Spider with Swords to Plowshares.
> - Giada made each new Angel bigger, and Lyra turned your team into a lifelinking air force.
>
> **How this deck plays:** cast Giada early, add an Angel every turn, attack in the air, and keep removal for blockers that can reach your flyers. Board wipes like Day of Judgment hit your Angels too, so only use them when you're behind.

---

## 2. Keen Engineering (blue) — Sai, Master Thopterist

### Game plan
> Sai makes a 1/1 flying Thopter every time you cast an artifact. Cheap artifacts build your army, and Master of Etherium grows with every artifact you have. Blue also has counterspells: keep mana open on your partner's turn to stop the one spell that would hurt you.

### Lessons, in order
1. Recap: land, mana, casting.
2. Mana rocks: Sol Ring and Mind Stone are artifacts. Artifacts have no summoning sickness, so they tap for mana straight away. A mana creature (Silver Myr) has to wait a turn.
3. Triggered abilities and **the stack**: casting an artifact triggers Sai. The trigger goes on the stack above the spell and resolves first, so the Thopter appears before the artifact.
4. Static abilities: Master of Etherium counts your artifacts; Chief of the Foundry boosts the team.
5. **Priority and responding**: when the partner casts something, you get a chance to respond. "Continue" means you let it happen (passing priority).
6. Not everything needs answering: you let the partner's Volcanic Hammer kill a Thopter.
7. Keeping mana open: pay with your rocks so your Islands stay untapped for Counterspell.
8. **Counterspell**: stop Flametongue Kavu while it's still a spell on the stack.
9. Activated abilities: Whirler Rogue taps two artifacts to make Master unblockable. The cost has no {T} symbol, so it works the turn Whirler arrives.
10. Synergy: the artifact count grows Master; Thopters fly over blockers.

### Cards
| Card | Cost | Type | P/T | Text (short) |
|---|---|---|---|---|
| Sai, Master Thopterist (commander) | {2}{U} | Legendary Creature — Human Artificer | 1/4 | Whenever you cast an artifact spell, create a 1/1 colorless Thopter artifact creature token with flying. {1}{U}, Sacrifice two artifacts: Draw a card. |
| Sol Ring | {1} | Artifact | — | {T}: Add {C}{C}. |
| Mind Stone | {2} | Artifact | — | {T}: Add {C}. {1}, {T}, Sacrifice: Draw a card. |
| Silver Myr | {2} | Artifact Creature — Myr | 1/1 | {T}: Add {U}. |
| Master of Etherium | {2}{U} | Artifact Creature — Vedalken Wizard | \*/\* | P/T = number of artifacts you control. Other artifact creatures you control get +1/+1. |
| Counterspell | {U}{U} | Instant | — | Counter target spell. |
| Chief of the Foundry | {3} | Artifact Creature — Construct | 2/3 | Other artifact creatures you control get +1/+1. |
| Whirler Rogue | {2}{U}{U} | Creature — Human Rogue Artificer | 2/2 | ETB: create two 1/1 flying Thopters. Tap two untapped artifacts you control: Target creature can't be blocked this turn. |

**Partner deck: "Goblin Gang"** (red, no commander). Goblin Piker {1}{R} 2/1; Volcanic Hammer {1}{R} sorcery, 3 damage to any target; Flametongue Kavu {3}{R} 4/2 (when it enters, 4 damage to target creature); Hill Giant {3}{R} 3/3.

### Stacked cards
- **Your hand:** Island, Island, Sol Ring, Mind Stone, Silver Myr, Master of Etherium, Counterspell
- **Your library, top first:** Island, Island, Chief of the Foundry, Island, Whirler Rogue, Island, Island, then the rest
- **Partner's hand:** Mountain ×3, Goblin Piker, Volcanic Hammer, Flametongue Kavu, Hill Giant
- **Partner's library:** Mountain ×6, then Mountains only

### Turn by turn
| Turn | Recommended play | Hint | Why? | Highlight | Expect |
|---|---|---|---|---|---|
| **You 1** | Island; Sol Ring; Mind Stone | "Play an Island, cast Sol Ring with it, then tap Sol Ring for two mana and cast Mind Stone." | "Sol Ring and Mind Stone are mana rocks: artifacts that make mana. Unlike creatures, artifacts can be tapped the turn they arrive. One land on turn 1, and you already have 4 mana for next turn." | `hand:Island`, `hand:Sol Ring`, `hand:Mind Stone` | both rocks on battlefield |
| Partner 1 | Mountain | — | — | — | — |
| **You 2** | Island; cast Sai; cast Silver Myr | "Cast Sai from the Commander slot, then cast Silver Myr. Watch the Thopter appear first." | "Casting an artifact triggers Sai. The trigger goes on the **stack** above Silver Myr. The stack resolves top first, so the Thopter token is made, then Silver Myr resolves." | `cz:Sai, Master Thopterist`, then `hand:Silver Myr` | Sai + Myr + 1 Thopter |
| | End turn | "Nothing can attack yet. End your turn." | "The Thopter and Myr are new. Silver Myr can't tap for mana until next turn either: {T} abilities on creatures need a turn, just like attacking." | `btn:pass` | — |
| Partner 2 | Mountain, Goblin Piker | — | — | — | — |
| **You 3** | Island; tap Sol Ring and Silver Myr; cast Master of Etherium | "Tap Sol Ring and Silver Myr for mana first, then cast Master of Etherium. That keeps your Islands free for Counterspell." | "Counterspell costs {U}{U}, so you need two untapped Islands on your partner's turn. Paying with the rocks first saves them. Master counts your artifacts (6, including the new Thopter), so it's a 6/6, and your other artifact creatures get +1/+1." | `bf:Sol Ring`, `bf:Silver Myr`, then `hand:Master of Etherium` | Master on battlefield, ≥ 2 Islands untapped |
| | Attack with the first Thopter | "Attack with your Thopter: it's a 2/2 flyer now." | "Master gives it +1/+1. Goblins can't block flyers." | `bf:Thopter`, `btn:attack` | 1 attacker |
| Partner 3 | Mountain; **Volcanic Hammer on a Thopter** | (respond prompt) "Your partner is casting Volcanic Hammer at a Thopter. You *could* counter it — but tap **Continue**." | "When an opponent casts a spell, you get priority: a chance to respond. Tapping Continue passes priority and lets it resolve. A 1/1 token isn't worth your only Counterspell; save it for something that hurts. A destroyed token simply disappears." | `btn:pass` (Continue) | Hammer resolved, Counterspell still in hand |
| **You 4** | Island; tap Sol Ring + Mind Stone; cast Chief of the Foundry | "Tap Sol Ring and Mind Stone, then cast Chief of the Foundry (it costs {3}). Keep all four Islands untapped." | "Chief is an artifact, so Sai makes another Thopter. Chief gives other artifact creatures +1/+1 too: Thopters are 3/3 now and Master is 8/8." | `bf:Sol Ring`, `bf:Mind Stone`, `hand:Chief of the Foundry` | Chief on battlefield; ≥ 2 Islands untapped |
| | Attack with the older Thopter | "Attack with the Thopter that's been here since last turn." | "The new Thopter is summoning sick. 3 damage in the air." | `btn:attack` | — |
| Partner 4 | Mountain; **casts Flametongue Kavu** | (respond prompt) "Flametongue Kavu deals 4 damage to a creature when it enters. Counter it now — tap Counterspell." | "Right now Kavu is only a spell on the stack. Counterspell goes on top of it, resolves first, and Kavu goes to the graveyard without ever entering, so its ability never happens. Once it has entered, it's too late." | `hand:Counterspell`, then `stack:Flametongue Kavu` | Kavu countered |
| **You 5** | Island; attack with both older Thopters and Master | "Attack with your two Thopters and Master of Etherium." | "3 + 3 + 8 = 14. Master is your biggest threat, and each new artifact makes it bigger." | `btn:attack` | 3 attackers |
| Partner 5 | Mountain, Hill Giant | — | — | — | — |
| **You 6** | Cast Whirler Rogue (no land this turn) | "No land this turn — that's fine. Cast Whirler Rogue for two more Thopters." | "Whirler isn't an artifact, so Sai doesn't trigger, but its own enters ability makes two Thopters. Two more artifacts: Master is 10/10." | `hand:Whirler Rogue` | 2 new Thopters |
| | Attack with two Thopters + Master | "Attack with the two older Thopters and Master again." | "3 + 3 + 10 = 16. Your partner is almost out." | `btn:attack` | — |
| Partner 6 | Mountain | — | — | — | — |
| **You 7** | Island; Whirler Rogue: tap Sol Ring + Mind Stone → Master can't be blocked | "Use Whirler Rogue's ability: tap Sol Ring and Mind Stone to make Master of Etherium unblockable." | "That's an activated ability: cost, colon, effect. The cost is tapping two artifacts, not Whirler itself, so summoning sickness doesn't matter. Use the rocks, not your Thopters, so the Thopters can still attack." | `bf:Whirler Rogue`, then `bf:Master of Etherium` | Master unblockable |
| | Attack with all Thopters, Master, Chief | "Attack with everything that can — this wins." | "Four 3/3 Thopters + Master 10 + Chief 3 = 25." | `btn:attackall` | partner ≤ 0 |

**Life (You / Partner):**

| Round | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|
| After your turn | 40/40 | 40/40 | 40/38 | 40/35 | 40/21 | 40/5 | **40/−20, win** |
| After partner's turn | 40/40 | 40/40 | 40/38 | 40/35 | 40/21 | 40/5 | — |

The partner never attacks in this script, and Goblin Piker and Hill Giant never block.

### Win and recap
> **You won! Thopter swarm.**
> - Mana rocks are artifacts: they tap for mana right away. Creatures (even mana creatures) must wait a turn.
> - Sai's trigger went on the stack above your artifact and resolved first.
> - When your partner cast a spell, you had priority: Continue lets it happen; an instant like Counterspell answers it.
> - You let a small spell through and saved Counterspell for the one that mattered.
> - Paying with rocks kept your Islands open. Whirler Rogue's ability cost artifacts, not a tap of itself.
>
> **How this deck plays:** cast Sai, then cheap artifacts every turn. Each one is a flyer. Grow the team with Master of Etherium and Chief of the Foundry, and keep {U}{U} open for the spell that would ruin your plan.

---

## 3. Wretched Ranks (black) — Ghoulcaller Gisa

### Game plan
> You play Zombies and make more Zombies. Lords like Cemetery Reaper make all of them stronger. Gisa can sacrifice one creature to make a pile of 2/2 Zombies, and she can do it at any time, even in response to your opponent's removal. Gray Merchant of Asphodel finishes by draining life.

### Lessons, in order
1. Recap: land, mana, Sol Ring.
2. Static abilities / lords: Cemetery Reaper gives other Zombies +1/+1.
3. **Removal**: Go for the Throat on the partner's commander.
4. **Commander tax** from the other side: the partner's commander goes back to the command zone and costs {2} more next time.
5. Reading the table: four untapped lands on the partner's side means a trick.
6. **Activated ability with costs**: Gisa's {B}, {T}, sacrifice another creature. The sacrifice is part of the cost.
7. **Responding with an ability**: when the partner casts Divine Verdict on Headless Rider, you sacrifice the Rider to Gisa first. The spell then has no target and does nothing ("fizzles").
8. Death triggers (Headless Rider) and "whenever another Zombie enters" triggers (Champion of the Perished).
9. Devotion and drain: Gray Merchant of Asphodel.

### Cards
| Card | Cost | Type | P/T | Text (short) |
|---|---|---|---|---|
| Ghoulcaller Gisa (commander) | {3}{B}{B} | Legendary Creature — Human Wizard | 3/4 | {B}, {T}, Sacrifice another creature: Create X 2/2 black Zombie tokens, where X is the sacrificed creature's power. |
| Sol Ring | {1} | Artifact | — | {T}: Add {C}{C}. |
| Cemetery Reaper | {1}{B}{B} | Creature — Zombie | 2/2 | Other Zombie creatures you control get +1/+1. ({2}{B},{T}: exile a creature card from a graveyard, make a Zombie — not used.) |
| Headless Rider | {2}{B} | Creature — Zombie | 3/1 | Whenever Headless Rider or another nontoken Zombie you control dies, create a 2/2 black Zombie token. |
| Go for the Throat | {1}{B} | Instant | — | Destroy target nonartifact creature. |
| Champion of the Perished | {B} | Creature — Zombie | 1/1 | Whenever another Zombie you control enters, put a +1/+1 counter on it. |
| Gray Merchant of Asphodel | {3}{B}{B} | Creature — Zombie | 2/4 | When it enters, each opponent loses X life (X = your devotion to black); you gain that much. |

**Partner deck: "Sunlit Patrol"** (white). **Commander: Isamaru, Hound of Konda** {W}, Legendary Creature — Dog, 2/2. Savannah Lions {W} 2/1; Elite Vanguard {W} 2/1; Divine Verdict {3}{W} instant, destroy target attacking or blocking creature.

### Stacked cards
- **Your hand:** Swamp, Swamp, Swamp, Sol Ring, Cemetery Reaper, Headless Rider, Go for the Throat
- **Your library, top first:** Swamp, Swamp, Champion of the Perished, Swamp, Gray Merchant of Asphodel, Swamp, Swamp, then the rest
- **Partner's hand:** Plains ×4, Savannah Lions, Elite Vanguard, Divine Verdict. Isamaru is in its command zone.
- **Partner's library:** Plains ×6, then Plains only

### Turn by turn
| Turn | Recommended play | Hint | Why? | Highlight | Expect |
|---|---|---|---|---|---|
| **You 1** | Swamp; Sol Ring | "Play a Swamp and cast Sol Ring with it." | "Sol Ring costs {1}: any one mana. It gives you two extra colourless mana every turn from now on." | `hand:Swamp`, `hand:Sol Ring` | Sol Ring out |
| Partner 1 | Plains; casts **Isamaru** from its command zone | "Your partner cast its commander, Isamaru, a 2/2." | — | `opp:Isamaru, Hound of Konda` | — |
| **You 2** | Swamp; Cemetery Reaper | "Cast Cemetery Reaper: {B}{B} from your Swamps and {1} from Sol Ring." | "Coloured symbols need that colour; the {1} can be paid by Sol Ring's colourless mana. Reaper is a lord: your other Zombies get +1/+1." | `hand:Cemetery Reaper` | Reaper out |
| Partner 2 | Plains, Savannah Lions | — | — | — | — |
| **You 3** | Swamp; cast Gisa | "Cast Gisa from the Commander slot. Don't attack with Reaper this turn." | "Your partner has two 2-power creatures that could block and trade with Reaper. Gisa is your engine; she needs a turn before she can use her {T} ability." | `cz:Ghoulcaller Gisa` | Gisa out |
| Partner 3 | Plains, Elite Vanguard | — | — | — | — |
| **You 4** | Swamp; **Go for the Throat on Isamaru** | "Cast Go for the Throat on Isamaru, your partner's commander." | "Removal handles a threat. When a commander would die, its owner may move it back to the command zone instead. Then it costs {2} more for each earlier cast. Watch the '+2 tax' tag on Isamaru." | `hand:Go for the Throat`, then `opp:Isamaru, Hound of Konda` | Isamaru in command zone, tax 2 |
| | Cast Headless Rider | "Cast Headless Rider. With Reaper out it's a 4/2." | "Reaper's +1/+1 applies to every other Zombie you control." | `hand:Headless Rider` | Rider out |
| Partner 4 | Plains; **passes with 4 untapped Plains** | "Your partner left all four Plains untapped. That often means a trick…" | — | `player:partner` | — |
| **You 5** | Swamp; cast Champion of the Perished; keep a Swamp untapped | "Cast Champion of the Perished, but keep at least one Swamp untapped for Gisa." | "Gisa's ability costs {B} plus tapping her plus sacrificing a creature. Mana you've already spent on your turn doesn't come back until your next untap step." | `hand:Champion of the Perished` | Champion out, ≥ 1 Swamp untapped |
| | Attack with Headless Rider and Cemetery Reaper | "Attack with Headless Rider and Cemetery Reaper. Leave Gisa at home." | "Gisa needs to stay untapped to use her ability." | `bf:Headless Rider`, `bf:Cemetery Reaper`, `btn:attack` | 2 attackers |
| (during combat) | Partner casts **Divine Verdict on Headless Rider** → you **respond with Gisa, sacrificing the Rider** | "Divine Verdict will destroy Headless Rider. Respond: use Gisa and sacrifice the Rider first!" | "You can respond to a spell with an activated ability too. Sacrificing is part of Gisa's cost, so it happens immediately. The Rider's power is 4, so you get four 2/2 Zombies, plus one more from the Rider's own death trigger. Divine Verdict's target is gone, so it does nothing. Each new Zombie also triggers Champion of the Perished." | `bf:Ghoulcaller Gisa`, then `bf:Headless Rider` | Rider sacrificed; 5 Zombie tokens; Verdict fizzled |
| Partner 5 | Plains; recasts **Isamaru for {2}{W}** | "Your partner recast Isamaru, but it cost {2}{W} this time: commander tax." | — | `opp:Isamaru, Hound of Konda` | — |
| **You 6** | Swamp; Gray Merchant of Asphodel | "Cast Gray Merchant of Asphodel. Count the black symbols on your permanents." | "Devotion to black = the {B} symbols in the mana costs of your permanents: Gisa 2, Reaper 2, Champion 1, Gray Merchant 2 = 7. Your partner loses 7 and you gain 7. Tokens have no mana cost, so they don't count." | `hand:Gray Merchant of Asphodel` | partner −7 |
| | Attack with all five Zombie tokens, Champion, Reaper | "Attack with your Zombie army, Champion and Reaper." | "The tokens are 3/3 with Reaper. They arrived last turn, so they can attack. Champion is 8/8 after six Zombies entered. 15 + 8 + 2 = 25." | `btn:attackall` (deselect Gisa and Gray Merchant) | — |
| Partner 6 | Plains | — | — | — | — |
| **You 7** | Swamp; attack with everything | "Attack with everything — this wins." | "Zombies 15 + Champion 8 + Reaper 2 + Gray Merchant 3 = 28 against 6 life." | `btn:attackall` | partner ≤ 0 |

**Life (You / Partner):**

| Round | 1–4 | 5 | 6 | 7 |
|---|---|---|---|---|
| After your turn | 40/40 | 40/38 | 47/6 | **47/−22, win** |
| After partner's turn | 40/40 | 40/38 | 47/6 | — |

### Win and recap
> **You won! The horde rises.**
> - Removal answered your partner's commander. It went back to the command zone and cost {2} more to recast.
> - Gisa's ability has three costs: {B}, tapping her, and sacrificing a creature. You can use it any time you have priority, even on your partner's turn.
> - You responded to Divine Verdict. The Rider was gone before it resolved, so the spell did nothing, and you got five Zombies.
> - "Whenever … dies" and "whenever … enters" triggers turned one creature into an army.
> - Gray Merchant drains for every {B} on your permanents (devotion).
>
> **How this deck plays:** cast Zombies and a lord or two, use Gisa on creatures that are about to die anyway or on your biggest one, and finish with Gray Merchant or a big attack. Note: Gisa's ability has no "only as a sorcery" restriction. The current Learn guide text says it does (see **Engine gaps found**).

---

## 4. Reign of Dragons (red) — Lathliss, Dragon Queen

### Game plan
> Dragons are big but expensive, so you start by making extra mana. Dragonspeaker Shaman makes every Dragon cost {2} less, and Lathliss gives you a free 5/5 Dragon whenever another Dragon of yours enters. With Dragon Tempest out, your Dragons attack right away and burn your opponent as they arrive.

### Lessons, in order
1. Ramp: Sol Ring on turn 1.
2. Cost reduction: Dragonspeaker Shaman (generic mana only).
3. Casting your commander early, on turn 3.
4. Removal: Lightning Bolt on a flying blocker.
5. Several triggers at once: Lathliss's token, Dragon Tempest's haste and damage. You choose the order. Each Tempest trigger counts Dragons as it resolves.
6. Haste.
7. Treasure tokens: a sacrifice mana ability. Spend it on Lathliss's {1}{R} pump.
8. Commander damage: the counter on the partner's seat shows Lathliss's damage. 21 from one commander knocks a player out.
9. Bounce: when the partner returns Rapacious Dragon to your hand, recasting it brings another free Dragon.

### Cards
| Card | Cost | Type | P/T | Text (short) |
|---|---|---|---|---|
| Lathliss, Dragon Queen (commander) | {4}{R}{R} | Legendary Creature — Dragon | 6/6 | Flying. Whenever another nontoken Dragon you control enters, create a 5/5 red flying Dragon token. {1}{R}: Dragons you control get +1/+0 until end of turn. |
| Sol Ring | {1} | Artifact | — | {T}: Add {C}{C}. |
| Dragonspeaker Shaman | {1}{R}{R} | Creature — Human Barbarian Shaman | 2/2 | Dragon spells you cast cost {2} less. |
| Rapacious Dragon | {4}{R} | Creature — Dragon | 3/3 | Flying. When it enters, create two Treasure tokens. |
| Lightning Bolt | {R} | Instant | — | 3 damage to any target. |
| Dragon Tempest | {1}{R} | Enchantment | — | Whenever a creature you control with flying enters, it gains haste until end of turn. Whenever a Dragon you control enters, it deals X damage to any target (X = number of Dragons you control). |

**Partner deck: "Tide Callers"** (blue, no commander). Wind Drake {2}{U} 2/2 flying; Unsummon {U} instant, return target creature to its owner's hand; Horned Turtle {2}{U} 1/4.

### Stacked cards
- **Your hand:** Mountain ×3, Sol Ring, Dragonspeaker Shaman, Rapacious Dragon, Lightning Bolt
- **Your library, top first:** Mountain, Dragon Tempest, Mountain, Mountain, Mountain, Mountain, then the rest
- **Partner's hand:** Island ×4, Wind Drake, Unsummon, Horned Turtle
- **Partner's library:** Island ×6, then Islands only

### Turn by turn
| Turn | Recommended play | Hint | Why? | Highlight | Expect |
|---|---|---|---|---|---|
| **You 1** | Mountain; Sol Ring | "Play a Mountain and cast Sol Ring." | "Dragons cost 5–7 mana. Extra mana early (ramp) is how this deck casts them on time." | `hand:Sol Ring` | Sol Ring out |
| Partner 1 | Island | — | — | — | — |
| **You 2** | Mountain; Dragonspeaker Shaman | "Cast Dragonspeaker Shaman: {R}{R} from your Mountains and {1} from Sol Ring." | "From now on your Dragon spells cost {2} less. A reduction only removes generic mana (the number), never the coloured symbols." | `hand:Dragonspeaker Shaman` | Shaman out |
| Partner 2 | Island | — | — | — | — |
| **You 3** | Mountain; cast Lathliss | "Your commander only costs {2}{R}{R} now. Cast Lathliss from the Commander slot!" | "Lathliss costs {4}{R}{R}; Shaman takes off {2}. Sol Ring pays the {2}, your Mountains the {R}{R}. Next turn, every other Dragon you cast brings a free 5/5 flyer." | `cz:Lathliss, Dragon Queen` | Lathliss out |
| Partner 3 | Island, Wind Drake | — | — | — | — |
| **You 4** | Mountain; **Lightning Bolt the Wind Drake** | "Wind Drake can block your flyers. Lightning Bolt it." | "Bolt deals 3 damage: enough for a 2/2. Removing the only flying blocker means all your Dragons get through." | `hand:Lightning Bolt`, `opp:Wind Drake` | Drake dead |
| | Cast Dragon Tempest | "Cast Dragon Tempest. Now your flyers have haste and every Dragon deals damage as it enters." | "Haste lets a creature attack (and use {T}) the turn it arrives." | `hand:Dragon Tempest` | Tempest out |
| | Cast Rapacious Dragon (costs {2}{R}); aim Tempest triggers at your partner | "Cast Rapacious Dragon. Several abilities trigger at once — send Tempest's damage at your partner." | "Rapacious Dragon entering triggers Lathliss (a 5/5 Dragon token), Dragon Tempest (haste + damage) and its own Treasure ability. The token entering triggers Tempest again. Each Tempest trigger counts your Dragons when it resolves: 3 each time here. 6 damage before combat." | `hand:Rapacious Dragon`, then `player:partner` for each target | token + 2 Treasures; partner 34 |
| | Sacrifice both Treasures for Lathliss's {1}{R} | "Sacrifice your two Treasures to use Lathliss's ability: all Dragons get +1/+0." | "A Treasure is an artifact token: tap and sacrifice it for one mana of any colour. Lathliss's pump is an activated ability you can use as often as you can pay." | `bf:Lathliss, Dragon Queen` | pump applied |
| | Attack with Lathliss, Rapacious Dragon, the token | "Attack with all three Dragons." | "7 + 4 + 6 = 17. The commander damage counter now shows 7 from Lathliss. 21 from the same commander knocks a player out, whatever their life." | `btn:attackall` (not the Shaman) | partner 17 |
| Partner 4 | Island; **Unsummon on Rapacious Dragon**; Horned Turtle | "Your partner bounced Rapacious Dragon back to your hand. Good news: you can cast it again!" | — | `hand:Rapacious Dragon` | — |
| **You 5** | Mountain; recast Rapacious Dragon | "Cast Rapacious Dragon again: another free 5/5, two more Treasures, and two more Tempest hits." | "Bounce isn't destruction: the card comes back to your hand. Recasting it triggers everything again. Four Dragons now, so each Tempest trigger deals 4." | `hand:Rapacious Dragon` | partner 9 |
| | Attack with all four Dragons | "Attack with every Dragon — the Turtle can't block flyers." | "6 + 3 + 5 + 5 = 19 against 9 life." | `btn:attackall` | partner ≤ 0 |

**Life (You / Partner):**

| Round | 1–3 | 4 | 5 |
|---|---|---|---|
| After your turn | 40/40 | 40/17 (Tempest 3+3, combat 17) | **40/−10, win** (Tempest 4+4, combat 19) |
| After partner's turn | 40/40 | 40/17 | — |

Commander damage from Lathliss: 7, then 13 (the 21 rule is shown in text only).

### Win and recap
> **You won! Dragon storm.**
> - Sol Ring and Dragonspeaker Shaman let you cast a 6-mana commander on turn 3.
> - Cost reductions only lower the generic part of a cost.
> - One Dragon entering set off several triggers: a free 5/5, haste, damage and Treasure.
> - Treasures are one-shot mana. You spent them on Lathliss's pump.
> - Commander damage adds up separately: 21 from one commander knocks a player out.
> - Bounce returns a creature to your hand. For a Dragon with an enters ability, that's a second helping.
>
> **How this deck plays:** ramp in turns 1–3, cast Lathliss as soon as you can, then each Dragon brings a friend. Save Blasphemous Act and Chain Reaction for when you're behind. They hit your Dragons too.

---

## 5. Tramplesaurus Rex (green) — Ghalta, Primal Hunger

### Game plan
> Green plays the biggest creatures. Mana creatures like Llanowar Elves get you there faster, and every big creature makes Ghalta cheaper: it costs {X} less, where X is the total power of your creatures. Ghalta is a 12/12 with trample, so even when they block, most of the damage gets through.

### Lessons, in order
1. Mana creatures: Llanowar Elves taps for {G}, but not on the turn it arrives.
2. Big creatures early; Regal Imperiosaur is a lord for Dinosaurs.
3. Evasion: Steel Leaf Champion can't be blocked by creatures with power 2 or less.
4. Deathtouch: Typhoid Rats destroys anything it damages, so don't attack your important creature into it.
5. The partner's removal (Murder on Llanowar Elves): losing a small creature is fine.
6. Cost reduction by power: Ghalta for {G}{G}.
7. Trample, and the partner's chump block.
8. Commander damage: Ghalta's 21 knocks a player out by itself.
9. Finisher: Overwhelming Stampede.

### Cards
| Card | Cost | Type | P/T | Text (short) |
|---|---|---|---|---|
| Ghalta, Primal Hunger (commander) | {10}{G}{G} | Legendary Creature — Elder Dinosaur | 12/12 | Costs {X} less, X = total power of creatures you control. Trample. |
| Llanowar Elves | {G} | Creature — Elf Druid | 1/1 | {T}: Add {G}. |
| Regal Imperiosaur | {1}{G}{G} | Creature — Dinosaur | 5/4 | Other Dinosaurs you control get +1/+1. |
| Steel Leaf Champion | {G}{G}{G} | Creature — Elf Knight | 5/4 | Can't be blocked by creatures with power 2 or less. |
| Garruk's Packleader | {4}{G} | Creature — Beast | 4/4 | Whenever another creature you control with power 3 or greater enters, you may draw a card. |
| Overwhelming Stampede | {3}{G}{G} | Sorcery | — | Until end of turn, creatures you control gain trample and get +X/+X, X = the greatest power among creatures you control. |

**Partner deck: "Night Crawlers"** (black, no commander). Typhoid Rats {B} 1/1 deathtouch; Walking Corpse {1}{B} 2/2; Murder {1}{B}{B} instant, destroy target creature.

### Stacked cards
- **Your hand:** Forest ×3, Llanowar Elves, Regal Imperiosaur, Steel Leaf Champion, Garruk's Packleader
- **Your library, top first:** Forest, Forest, Forest, Overwhelming Stampede, Forest, Forest, then the rest
- **Partner's hand:** Swamp ×4, Typhoid Rats, Walking Corpse, Murder
- **Partner's library:** Swamp ×6, then Swamps only

### Turn by turn
| Turn | Recommended play | Hint | Why? | Highlight | Expect |
|---|---|---|---|---|---|
| **You 1** | Forest; Llanowar Elves | "Play a Forest and cast Llanowar Elves." | "Elves are a mana creature: from next turn they tap for {G}, like an extra land. This turn they're summoning sick, so they can't tap yet." | `hand:Llanowar Elves` | Elves out |
| Partner 1 | Swamp, Typhoid Rats | "Typhoid Rats has deathtouch: any damage it deals to a creature destroys it." | — | `opp:Typhoid Rats` | — |
| **You 2** | Forest; Regal Imperiosaur (2 Forests + Elves) | "Tap two Forests and your Elves to cast Regal Imperiosaur, a 5/4 on turn 2!" | "That's ramp: the Elves gave you 3 mana on turn 2. Imperiosaur also makes your other Dinosaurs (like Ghalta) +1/+1." | `hand:Regal Imperiosaur` | Imperiosaur out |
| Partner 2 | Swamp, Walking Corpse | — | — | — | — |
| **You 3** | Forest; Steel Leaf Champion | "Cast Steel Leaf Champion ({G}{G}{G}). Don't attack this turn." | "Rats would block Imperiosaur and destroy it with deathtouch, trading a 1-mana card for your 3-mana one. Next turn Champion can attack safely: creatures with power 2 or less can't block it." | `hand:Steel Leaf Champion`, `btn:pass` | Champion out, no attack |
| Partner 3 | Swamp; **Murder on Llanowar Elves** | "Your partner used Murder on your Elves. That's removal, and it's OK: they spent their best spell on your smallest creature." | — | — | — |
| **You 4** | Forest; cast **Ghalta for {G}{G}** | "Look at Ghalta in the Commander slot: it only costs {G}{G} now. Cast it!" | "Ghalta costs {X} less, where X is your creatures' total power: Imperiosaur 5 + Champion 5 = 10, so the {10} is gone. It's a 13/13 with Imperiosaur's bonus (Ghalta is a Dinosaur)." | `cz:Ghalta, Primal Hunger` | Ghalta out |
| | Attack with Steel Leaf Champion only | "Attack with Steel Leaf Champion. Your partner's creatures are too small to block it." | "Rats and Corpse both have power 2 or less. Imperiosaur stays home (deathtouch Rats); Ghalta is new." | `bf:Steel Leaf Champion`, `btn:attack` | partner 35 |
| Partner 4 | Swamp | — | — | — | — |
| **You 5** | Forest; Garruk's Packleader | "Cast Garruk's Packleader. From now on, your big creatures will draw you cards." | "Packleader draws when another creature with power 3 or more enters. It doesn't count itself." | `hand:Garruk's Packleader` | Packleader out |
| | Attack with Ghalta and Steel Leaf Champion | "Attack with Ghalta and Steel Leaf Champion." | "Trample: if Ghalta is blocked, damage beyond what kills the blocker goes to the player." | `btn:attack` | 2 attackers |
| (partner blocks) | **Walking Corpse chump-blocks Ghalta** | "Your partner blocked Ghalta with Walking Corpse. Trample: 2 damage kills it, the other 11 hit your partner." | "Blocking with a creature that's sure to die is a chump block. Trample beats it. Ghalta's 11 also count as commander damage." | `opp:Walking Corpse` | partner 19, cmdr dmg 11 |
| Partner 5 | Swamp | — | — | — | — |
| **You 6** | Forest; **Overwhelming Stampede** | "Cast Overwhelming Stampede: every creature gets +13/+13 and trample." | "X is your greatest power: Ghalta's 13. Ghalta becomes 26/26; the others 17–18 power, all with trample." | `hand:Overwhelming Stampede` | Stampede resolved |
| | Attack with everything | "Attack with everything!" | "Even if the Rats block (deathtouch kills that creature), trample still pushes the extra damage through. Ghalta alone deals 26: past 21 commander damage, and more than your partner's 19 life." | `btn:attackall` | partner ≤ 0 |

**Life (You / Partner):**

| Round | 1–3 | 4 | 5 | 6 |
|---|---|---|---|---|
| After your turn | 40/40 | 40/35 | 40/19 | **40/−59, win** (Ghalta 26 → 37 commander damage) |
| After partner's turn | 40/40 | 40/35 | 40/19 | — |

The partner blocks Regal Imperiosaur with Typhoid Rats on turn 6. Imperiosaur dies to deathtouch after the damage, which shows why deathtouch matters.

### Win and recap
> **You won! Stomp.**
> - Mana creatures ramp you, but like any creature they can't tap the turn they arrive.
> - Ghalta got cheaper as your board's power grew. A {10}{G}{G} card cost {G}{G}.
> - Deathtouch means any damage destroys a creature, so you didn't attack into the Rats with your important creatures.
> - Trample pushed damage past chump blocks.
> - 21 combat damage from one commander knocks a player out, whatever their life total.
>
> **How this deck plays:** mana creatures on turns 1–2, big creatures on turns 2–4, then Ghalta for almost nothing. Green has little removal, so save Beast Within and Bite Down for real threats.

---

## Deviation handling

The player can always play anything. The guide suggests; it never blocks a legal action. Rules:

1. **State-based steps, not action replay.** Each step has an `expect(g, tut)` predicate checked against the current game state (card on battlefield, land count, attackers this turn, partner life, etc.), not against "the exact action I asked for". If the player casts the scripted cards in a different order, the steps are still met.
2. **Recalculating the hint.** At every decision point (`GameView.setMode`, `js/ui/board.js:209`), the tutorial picks the first unmet step for this turn and phase whose suggested action is **legal now** (it's among `currentActs()` — `board.js:217`, the attack candidates, or the respond options). If none fits:
   - the hint falls back to the existing coach (`coachHint()`, `board.js:1002`, a 'hard' `AIController` with randomness 0), shown as "Off the script — here's a good play: …" using `coachReason()`;
   - steps for earlier turns are dropped silently, never re-asked;
   - when the player does something else, the guide notes it gently: "That works too! The plan was X — here's what to do next."
3. **Card-level substitutions.** If a scripted card is missing (countered, sacrificed, cast early), steps that need it are marked skipped. Later steps that only needed "an Angel/Zombie/Dragon" accept any matching card (`expect` written against types where possible).
4. **The partner stays weak** (scripted partner controller rules):
   - It plays only its scripted actions for its turn number. A scripted action is **skipped if it's illegal** (card not in hand, can't pay, no legal target). After the script, it only plays lands.
   - **Targets:** a scripted target is matched by name. If it's missing, removal picks the player's lowest-value **non-commander** creature that isn't the key card for the next step. If there isn't one, the spell isn't cast. It never targets the player's commander. It never counters.
   - **Attacks:** only scripted attacks. An attack is dropped if it could be lethal (total power ≥ player life − 10) or if the player's life is ≤ 15.
   - **Blocks:** only scripted blocks (white: none; green: the scripted chump and Rats blocks). Otherwise no blocks, so the player's attacks always connect.
   - It never casts board wipes, never gains life, and never casts its commander except where scripted (black only).
   - The partner's library holds only basic lands after the script, so long games stay harmless.
5. **Never stuck.**
   - Every tutorial call (`onMode`, render overlay, partner decisions) is wrapped in try/catch. On any error the guide box shows "The guide hit a snag — keep playing!", the tutorial UI switches off, and the partner falls back to a passive controller (`GoldfishController`-like: lands only, no attacks or blocks). The game itself never stops.
   - **Fail-safe ending:** if the game reaches the planned win turn + 4 and the partner is still alive, the partner concedes at the start of its turn ("Your practice partner concedes — well played!"). The tutorial still counts as complete, with a gentle "Try the suggested plays next time to see the full lesson".
   - If the player is about to lose (life ≤ 5, which only happens through self-damage), the guide offers **Restart**.
   - **Undo** (`canUndo`/`markUndo`) stays available. After an undo, the hint is recalculated from the restored state (no stored step pointer).
6. **Skip tutorial** turns off the guide and lets the game play out vs the passive partner. **Restart** calls the existing `onRematch` path with the same tutorial.

---

## Engine and UI hooks needed

### New files
- `js/tutorials.js`: data only. `TUTORIALS = { white: {...}, ... }` with `player: { hand, top }`, `partner: { name, deckName, commander, hand, top, filler }`, `winRound`, `oppLife` (optional), `intro`, `steps[]`, `recap`. Step shape:
  ```js
  { turn: 4, who: 'you', phase: 'main1' | 'combat' | 'block' | 'respond' | 'main2' | 'end',
    do: { cast: 'Swords to Plowshares', target: 'Giant Spider' } // or land / activate / tapMana / attack:[...] / block:[[b,a]] / respond:{ to, use } / pass
    hint: '…', why: '…', highlight: ['hand:Swords to Plowshares', 'opp:Giant Spider'],
    expect: (g, t) => !t.opp.battlefield.some((c) => c.def.name === 'Giant Spider') }
  // partner steps: { turn: 3, who: 'partner', do: {...}, say: 'Your partner cast Giant Spider…' }
  ```
- `js/tutorial.js` (or `js/ui/tutorial.js`): `class Tutorial` (step engine: `current(mode)`, `onAction`, `onUpdate`, highlight resolution, fail-safe concede) and `class TutorialPartner extends AIController` (`js/ai.js:24`). The partner overrides `keepHand` (true), `mainAction`, `chooseTargets`, `declareAttackers`, `declareBlockers`, `respond` (always pass), `instantAction` (scripted instants only, e.g. Divine Verdict with `when === 'combat'`), `yesNo` (false), and `commanderToCommandZone` (true). Keep `chooseCards` from `AIController`. The scratch harness used to verify this plan used exactly this pattern: match the scripted name against `legalActions()` entries (`type: 'land' | 'cast' | 'activate'`, `a.card` / `a.perm`). Note: a step keyed by turn must use the **acting player's** `turnsTaken`. The partner's Divine Verdict happens on *your* turn 5, while the partner's `turnsTaken` is still 4.
- `js/data/tutorial-cards.js`: bundled trimmed Scryfall objects (`trim()` from `js/scryfall.js:32`) for all five starter fallback lists and the 18 partner cards. It's fed to `preload()` (`js/scryfall.js:150`) before `loadDefs()` so tutorials work offline. Estimated ~330 unique cards; check the size and keep only the fields `trim()` keeps.

### Engine (`js/engine.js`)
1. **Stacked libraries, no shuffle, you go first.** `Game.start()` (`engine.js:732`) always shuffles (`shuffleLibrary`, :509), picks a random first player (:734) and logs who goes first. Add `settings.stacked = { first: 0, players: [{ top: [...names] }, { top: [...] }] }`. When it's set, skip the shuffle for stacked players: seed-shuffle the rest with `this.rng`, put `top` on the end of `library` (the end is the top), and set `this.active = first`. With `settings.mulligan = 'none'`, `mulligan()` (:740–742) already just draws 7 with no prompt, so the hand is `top[0..6]` and the scripted draws follow. Also pass a fixed `seed` to `new Game`.
   - Fallback without engine changes: the existing `settings.testSetup` hook (`engine.js:765`, used by `testCard` in `app.js:592`) runs after `start()`+mulligan and can rebuild hand and library and set `g.active = 0`. But the "X goes first" log is then wrong and the shuffle is wasted, so prefer the new option.
2. **`GameView` settings whitelist.** `board.js:73` passes only `autoCommandZone`, `mulligan` and `testSetup` into `Game`. Add `stacked`, `startingLife` (if `oppLife` is ever used; per-player life needs `makePlayer` (:42) to accept `p.life`) and a `tutorial` flag.
3. **Action hook.** Add `io.acted?.(pl, action)` at the end of `perform()` (`engine.js:1339`) and an `io.stackPushed?.(item)` when a spell or ability is put on the stack. The tutorial uses these for "That works too!" messages and partner narration. `io.update` already fires on every change, which is where `expect` gets re-checked.
4. **Partner concede.** Use the existing `eliminate(pl, 'conceded')` + `checkSBA()` (as in `bindOnline`, `board.js:83`).

### UI (`js/ui/board.js`)
1. **Guide box.** Render a `<div class="tut">` above `promptHtml()` (inserted near `board.js:426`). It shows "Turn 3 · step 2 of 3", the hint, a **Why?** toggle (expands the why text inline; no sheet, so the board stays visible), **Skip tutorial** and **Restart** (via `onRematch`). Partner `say` text replaces the hint while the partner acts (fed from `io.log` / `io.acted`).
2. **Highlights.** Generalise `this.coachCard` (a single id, `cardHtml` class `coach` at `board.js:237`; CSS `.card.coach` at `styles.css:487`) to `this.tutGlow: Set<id>`. Resolve `hand:/bf:/opp:/cz:/stack:` names to ids at render time. Buttons: add `.tut-glow` to `[data-ui="pass"|"attack"|"attackall"|"block"|…]` (buttons come from `btn()` at `board.js:371`). Players: the seat or chip with `data-def`.
3. **Arrow.** After `render()`, position one absolutely-positioned arrow (CSS triangle + bob animation, `prefers-reduced-motion` respected) next to the first highlighted element using `getBoundingClientRect()`. Recompute on scroll and resize. If the target is in the horizontally scrolling hand (`.hand`, see `SCROLL_CLASSES` at `board.js:30`), first call `scrollIntoView({ inline: 'center', block: 'nearest' })`.
4. **💡 Hint button.** In tutorial mode, `coachHint()` (`board.js:1002`) shows the tutorial hint and glows. Off script, it uses the existing AI coach.
5. **Responding with abilities.** `HumanController.respond` (`board.js:1606`) returns `pass` unless there's a castable **spell** (`acts.some(a => a.type === 'cast')`), so the black tutorial's key moment (activating Gisa in response to Divine Verdict) would never be offered. Allow `a.type === 'activate'` too: always, or at least when the tutorial says so. `instantAction` (:1593) already includes activations.
6. **Tapping mana by hand.** The blue tutorial asks the player to tap Sol Ring, Silver Myr and Mind Stone before casting, so the Islands stay open for Counterspell. This already works through the card sheet's mana buttons (`data-mana` → `tapForMana`, `board.js:735`; the pool is spent first). The step's `expect` checks `me.pool.length`. Also consider an autopayer improvement: `planPayment` sorts sources by `pref` (lands 0, rocks 2 — `mana.js:79–82`), so generic costs tap coloured lands before colourless rocks and can tap you out of {U}{U}.
7. **Suppress** `firstGameTips()` (:1092) and the plan sheet (`planShown`, :1082) in tutorial mode (the intro card replaces them). Force `settings.coach = true`, `stopForInstants = true`, `myAssist = 'notice'` (as `startLearnGame` does, `app.js:571`), and a slower `aiSpeed` (~900 ms) so the partner's plays can be read.
8. **No autosave.** Add `|| this.tutorial` to the `autosave()` guard (`board.js:164`, like Gauntlet), and call `clearSave()` at start. Resuming would rebuild the partner as a plain `AIController` (`gameFromSnapshot` `makeCtrl`, `board.js:68`), which isn't safe. Restart is the recovery path.
9. **Game over.** In `gameOver(w)` (`board.js:1423`), when in tutorial mode, show the recap sheet first, then the normal summary. Skip `addHistory` and the usual achievements, or add a new one: "Graduate — finish all five tutorials" in `achievements.js`.

### Learn screen (`js/app.js`)
- `learnView` (`app.js:503`): add a ✓ **Done** badge on each starter button (`.starter`, :508) when completed, and on the detail screen a primary **Guided tutorial** button above "Play a learning game" (:524), labelled **Replay tutorial** once done.
- New `startTutorial(key)` modelled on `startLearnGame` (:547):
  - always use the built-in fallback list (no EDHREC: deterministic and offline) after `preload(tutorial cards)`;
  - build `[{ you, human }, { name: 'Practice partner', isAI: true, ctrl: new TutorialPartner(...) }]`;
  - pass `settings: { ...learnSettings, mulligan: 'none', stacked, tutorial: key }` and `guide: st`;
  - `onRematch: () => startTutorial(key)`.
- Fix two fallback names in `js/starters.js` that aren't real card names (they fail to load, so those decks have 98 cards): `'Emeria, Shepherd'` → `'Emeria Shepherd'` (white) and `'Utvara, Hellkite'` → `'Utvara Hellkite'` (red).
- Fix the black guide text in `starters.js:36`: Gisa's ability is **not** sorcery-speed (Oracle: "{B}, {T}, Sacrifice another creature: Create X 2/2 black Zombie creature tokens…", no timing restriction). The tutorial teaches using it in response.

### Progress saving
- localStorage key **`edhsim.learn.v1`**: `{ [starterKey]: { done: true, at: <ms>, rounds: <n>, onScript: <bool> }, lastStep?: {...} }`. Read and write inside try/catch (same pattern as `storage.js` `read`/`write`). A completed starter shows the badge. Progress within a game isn't saved (see "No autosave").

### Offline (`sw.js`)
- Add the new modules to `SHELL` (`sw.js:4`): `'js/tutorials.js'`, `'js/tutorial.js'` (or `'js/ui/tutorial.js'`) and `'js/data/tutorial-cards.js'`. Bump `VERSION` (currently `'v1.43'`).
- Card **images** aren't bundled. They come from `cards.scryfall.io` and are cached on first view (`IMG` cache). Offline on a first run, `cardHtml` (`board.js:224`) renders an `<img>` that fails. Add an `onerror` fallback to the existing text face (`.txt` branch), or render text faces when `!navigator.onLine`.

### Phone layout (≈390×844)
- The guide box sits between the opponent area and your hand, directly above the prompt bar. Max 3 lines collapsed; Why? expands to ~8 lines with internal scroll. It never covers the hand or prompt buttons, and `.phases` (font tweak at `styles.css:462` for ≤400px) stays visible.
- Buttons are ≥44px tall. Skip and Restart sit in a ⋯ overflow on phones.
- The arrow is hidden when its target is off-screen. The glow alone is enough. The `scrollIntoView` handles the hand.
- Test landscape too (`@media (orientation: landscape) and (max-height: 520px)`, `styles.css:323`): there the guide box becomes a slim top banner.

---

## Test plan

Add `tests/tutorials.mjs` (run like the others: `node tests/tutorials.mjs`). It loads card data from `js/data/tutorial-cards.js` (no network) and builds `Game` directly, as `tests/tokens.mjs` does.

1. **Follow every hint → win on the planned turn** (one test per starter). Seat 0 is an **autopilot** controller that, at each decision, asks `Tutorial.current()` for the step and performs exactly that (`land`/`cast`/`activate` via `legalActions`, `tapMana` via `tapForMana`, targets by name, attacks/blocks/responds by name). Assert:
   - the winner is the player on `turnsTaken === winRound` (W 6, U 7, B 7, R 5, G 6);
   - every step was met (no "MISS");
   - the life table after each turn equals the golden values in this document;
   - no exception was thrown.

   The scratch harness that produced these tables did exactly this and passed for all five, with one workaround: blue needs the manual rock tapping, and black needs the respond-with-ability support from UI item 5. The harness controller doesn't go through `HumanController.respond`.
2. **Deviation runs** (per starter, several seeds). Seat 0 is `AIController('easy')` with randomness, plus three fixed variants:
   - (a) never attacks;
   - (b) plays every card in reverse order / taps out every turn;
   - (c) passes everything (casts nothing after turn 2).

   Assert:
   - the game ends (win, or the partner's fail-safe concede at `winRound + 4`) with no exception;
   - `Tutorial.current()` returns a hint or the AI-coach fallback at every decision and never throws;
   - the partner never performs an action that isn't in `legalActions()`;
   - the partner never targets the player's commander.
3. **The partner never deals lethal.** Run each partner script against a seat that does nothing (`GoldfishController`, `ai.js:536`, but with a 1/1 to target) and against a seat with no creatures. Assert:
   - the player's life never drops below 25;
   - no partner attack is declared when total partner power ≥ player life − 10.
4. **Unit checks:**
   - stacked start: the hand equals the script, the first player is 0, no shuffle;
   - `HumanController.respond` offers Gisa's ability while Divine Verdict is on the stack;
   - `edhsim.learn.v1` is written on a win;
   - each starter's fallback list loads 99 cards (catches the two bad names).
5. **Manual UI check** at 390×844 and 844×390:
   - the guide box doesn't cover the hand or buttons;
   - the arrow points at the right card;
   - Why? expands;
   - Skip and Restart work;
   - with offline mode on (DevTools), a first-run tutorial starts and shows text-only cards.

---

## Engine gaps found while verifying

1. **(Fixed v1.102: `parseGroup` sets `allTypes` for "artifact creatures"; `matchesFilter` then needs every type.)** **Artifact-creature "lords" also pump non-artifact creatures.** Master of Etherium's and Chief of the Foundry's "Other artifact creatures you control get +1/+1" parse to `filter.types: ['artifact','creature']`, which matches **any** creature. In the blue tutorial Sai shows 3/6 instead of 1/4. Combat totals in the script are unaffected because Sai never attacks, but the shown P/T is wrong. Fix it before shipping the blue tutorial (the type list must be AND, not OR).
2. **Steel Overseer does nothing.** Its effect is `{ type: 'counters', who: 'allYours', subtype: 'artifact' }`, and `hasSubtype(p, 'artifact')` (`engine.js:1885`) checks creature subtypes, so no artifact creature gets a counter. The blue script avoids Steel Overseer for this reason.
3. **Can't respond with an activated ability.** `HumanController.respond` (`board.js:1606`) only stops for castable spells, so Gisa's response in the black tutorial is impossible today.
4. **(Fixed v1.102: rocks that only make {C} get pref −0.5 in `mana.js`.)** **The autopayer taps coloured lands before rocks** for generic costs (`mana.js` `pref`), which can tap you out of Counterspell. Blue works around it with manual tapping; a smarter payer would help everyone.
5. **Two fallback names are wrong:** `Emeria, Shepherd`, `Utvara, Hellkite`.
6. **The black guide text is wrong** about Gisa being sorcery-speed.
7. **Cards in the starter lists the engine doesn't fully automate** (`unhandledOf(makeDef(card))` non-empty; these become manual "assist" steps). None of them are used in the scripts:
   - White (25): e.g. Angelic Destiny, Angelic Field Marshal (lieutenant), Archangel of Tithes, Fateful Absence (Clue), Grasp of Fate, Herald of War (cost reduction), Serra Avenger, Speaker of the Heavens, Metallic Mimic, Sephara's alt cost, Defy Death's counters, Cut a Deal, Secret Rendezvous, Heraldic Banner's anthem.
   - Blue (12): Master Transmuter, Misleading Signpost, Graaz, Mind's Eye, Myr Battlesphere's attack ability, Scrawling Crawler, Fall from Favor, Padeem, Tamiyo's Logbook, Ichor Wellspring, Myr Retriever, Soul-Guide Lantern.
   - Black (1): Army of the Damned.
   - Red (17): Chandra's Ignition, Dragonhawk, Drakuseth, The Elder Dragon War, Goddric, Hit the Mother Lode, Leyline Tyrant, Minion of the Mighty, Nogi, Parapet Thrasher, Sarkhan, Scourge of the Throne, Spinerock Knoll, Anger, Breaching Dragonstorm, Mana Geyser, Dragonstorm Globe.
   - Green (15): Arachnogenesis, Ezuri's Predation, Pugnacious Hammerskull, Rhonas, Surrak the Hunt Caller, Tangleweave Armor, Thickest in the Thicket, Unnatural Growth, Whiptongue Hydra, Mosswort Bridge, Challenger Troll, Kenrith's Transformation, Monstrous Onslaught, Ram Through, Yeva.

   All 18 partner cards and every card the five scripts use are fully automated.
