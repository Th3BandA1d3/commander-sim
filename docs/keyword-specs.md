> **DO THESE FIRST (found Dec 24, 2026, v1.155).** These keywords are recognised by name (COST_KW in js/cards.js), so their cards count as
> "automated", but nothing in the engine carries them out. Number = cards affected. Build them before the list below, or make them a Manual step:
> 
> (none left: Impending and Mutate were built in v1.162.)
> Built in v1.156: Morph, Madness, Bestow, Foretell, Ninjutsu. Built in v1.157: Disguise, Megamorph, Warp, Plot, Backup. Built in v1.159: Squad, Dredge, Miracle. Built in v1.160: Reconfigure, Fading, Casualty. Built in v1.161: Emerge, Amplify, Outlast, Blitz, and Splice (mana costs). Built in v1.165: Voting (two-choice votes).
> Evoke with a non-mana cost (Solitude and the other "Evoke—Exile a … card") is also missing.

# Keyword specs (from Gemini, checked against the real card data)

Owner's plan (Dec 23, 2026): Gemini writes a spec for each unautomated keyword; the nightly run builds one as its
"bigger system" (Part B). Gemini can't see the code or the card data, so **its card text and some rules are wrong in
places**: always use the card's real Oracle text in /tmp/realdata/allcards.json and the Comprehensive Rules. The
corrections found so far are listed per keyword.

"Left" = cards whose text the game still can't read because of this keyword (checked Dec 23, 2026, v1.150).
Build in this order (most cards left first, Commander staples first), unless `node tools/priority.mjs` says otherwise.

## Batch 1 (Gemini's first reply, 20 keywords)

| Keyword | Left | Notes / corrections to Gemini |
|---|---|---|
| Phasing (702.26) | 123 of 290 | Phased-out permanents are treated as though they don't exist (no combat, targets, statics, triggers); they phase in during their controller's untap step before untapping. Phasing out is NOT leaving the battlefield (no dies/leaves triggers). Attached Auras/Equipment phase out with it ("indirectly") and phase in with it. Phased-out tokens do NOT cease to exist (Gemini muddled this). Teferi's Protection (in the owner's Zordon deck) real text: "Until your next turn, your life total can't change and you gain protection from everything. All permanents you control phase out. … Exile Teferi's Protection." |
| Vote / Will of the council / Council's dilemma (701.38) | 29 of 41 — **Built in v1.165** (two-choice votes) | Built in v1.165: two-choice votes (Will of the council, Council's dilemma, Secret council), "If X gets more votes (or the vote is tied)", "… for each X vote", extra votes (Brago's Representative, Ballot Broker); the AI votes for its own side. Left: votes for a card, permanent, player or colour (Council's Judgment, Custodi Squire, Mob Verdict, Council Guardian), "whenever players finish voting" (Grudge Keeper, Erestor, Model of Unity), Planechase votes (Path of …), and cards whose other sentences aren't read yet. Starting with the caster, each player votes in turn order. Each card says what each vote does and how ties work: use the card's text. Gemini's Expropriate text is wrong: "For each money vote, choose a permanent owned by the voter and gain control of it." AI: vote for the option that helps itself or hurts the current leader. |
| Cumulative upkeep (702.24) | 30 of 87 | Already built for mana costs ({1}, {G} or {W}). Left: non-mana costs (pay life, sacrifice, discard, "put a -1/-1 counter", "an opponent gains 1 life" …). Each age counter adds one more payment of the cost. |
| Soulbond (702.95) | 27 of 28 | Triggers when this creature enters (pair with another unpaired creature you control) or when another creature enters under your control while this one is unpaired (pair them). Pairing isn't targeting. They stay paired while you control both and both are creatures on the battlefield. Then "As long as ~ is paired with another creature, both creatures have …". Gemini's Silverblade Paladin and Deadeye Navigator texts are right in substance. |
| Suspect (701.60) | 25 of 26 | A designation: suspected creature has menace and can't block. Lasts until it leaves the battlefield or an effect says it's no longer suspected; suspecting again does nothing. Gemini's example card texts (Teysa, Krenko) look invented: use the real cards (Agency Coroner, Absolving Lammasu …). |
| Prototype (702.160, not 702.154) | 21 of 27 | Alternative way to cast: the prototype mana cost, its color (from that cost) and P/T; keeps abilities and types. Mana value on the stack and battlefield comes from the prototype cost. It only stays a prototype while on the stack/battlefield; anywhere else (or flickered) it's the full card. |
| Collect evidence (701.59) | 19 of 25 | Exile cards with total mana value N or more from your graveyard. As a cost (or "you may … If you do") it can only be done if the graveyard has enough. AI: exile the least useful cards first (lands, then low MV, keep reanimation targets). |
| Conspire (702.78) | 14 of 14 | As you cast the spell you may tap two untapped creatures you control that share a color with it; when you do, copy it (new targets allowed). Gemini's Wort text is wrong; real: "When Wort, the Raidmother enters, create two 1/1 red and green Goblin Warrior creature tokens. Each red or green instant or sorcery spell you cast has conspire." Its "Cultivate" test is invalid (no conspire). |
| Day/night (Daybound/Nightbound, 702.145, 726) | 14 of 49 | Mostly built. Left: cards that check or set day/night in other ways (e.g. "if it's night", "it becomes night"). Rule: day → night if the active player cast no spells during their previous turn; night → day if a player cast two or more spells during their previous turn. |
| Start your engines! / speed (702.179) | 12 of 52 | Speed is per player, 0–4, never goes down. "Start your engines!": if you have no speed, it becomes 1. Once each turn, when an opponent loses life during your turn, your speed goes up by 1 (max 4). Mostly built; left are cards that read speed in other ways. |
| Max speed | 6 of 43 | "Max speed — X": you have X as long as your speed is 4. Mostly built. Gemini's example cards (Endrider Spikes, Valor's Flagship) look invented: use the real ones (Hazoret, Godseeker; Highway Reaver …). |
| Cleave (702.148) | 12 of 17 | Alternative cost; if paid, the words in [square brackets] are removed. The card data keeps the brackets (e.g. Path of Peril "Destroy all creatures [with mana value 2 or less]."), so: parse once with the bracketed words, once without. Gemini's March of Otherworldly Light example is wrong (no cleave). |
| Meld (701.42, 712) | 7 of 9 | Each meld pair has its OWN condition printed on one card (Bruna/Gisela: your end step, if you own and control both; Graf Rats: beginning of combat; Urza: an activated ability): use the card's text, not Gemini's single pattern. The melded permanent is one object; if it leaves the battlefield both cards go to that zone. Needs the back-face data for the melded card. |
| Enlist (702.154) | 4 of 16 | Mostly built (approximated). Exact rule: as it attacks, you may tap a nonattacking creature you control that has haste or has been under your control since the turn began; when you do, add its power to this creature's until end of turn. Gemini's Baird text is invented. |
| Awaken (702.113) | 2 of 30 | Built; 2 odd wordings left. |
| Read ahead (702.155) | 1 of 11 | Built. Note Gemini is wrong: only the chosen chapter (and later ones) trigger; chapters below the chosen number don't. |
| Escalate, Aftermath, Assist | 0 left | Cards are read fully. Assist is approximated (no other player helps pay): low priority. |
| Living metal (702.161) | – | During your turn this Vehicle is also an artifact creature. Gemini's example cards (Kotori, Shorikai) are wrong: living metal is on the Transformers cards. |

## Batch 2 (Gemini's second reply, 35 keywords)

Gemini's second reply is weaker: it paraphrased card text instead of quoting it, many example cards are wrong or just "reference" cards, and 11 newer keywords came back as "TBD". The real reminder text from the card data is given below instead. Low-left rows (Forecast 0, Infinity 0) are already handled.

| Keyword | Left | Notes / corrections to Gemini |
|---|---|---|
| Exchange (control) (701.12) | 57 of 58 | "Exchange control of …" in many forms (two target creatures, ~ and target creature, …). Both swap at once; if either is gone or illegal, nothing swaps. Lasts indefinitely. Gemini's Cultural Exchange example is wrong. |
| Splice onto Arcane (702.47) | 30 of 30 | Already in cluster-skip as "needs a bigger change". Real: "As you cast an Arcane spell, you may reveal this card from your hand and pay its splice cost. If you do, add this card's effects to that spell." The card stays in hand; its targets are chosen too. Gemini's example texts are paraphrased: use the real ones. |
| Sneak (702.190) | 26 of 36 | Real: "You may cast this spell for {cost} if you also return an unblocked attacker you control to hand during the declare blockers step. He enters tapped and attacking." (like ninjutsu, also not built). Gemini had nothing. |
| Prepare | 26 of 76 | Real: "While it's prepared, you may cast a copy of its spell. Doing so unprepares it." Needs the prepared-spell face in the card data (see cluster-skip.txt note). Gemini had nothing. |
| Behold | 25 of 30 | Real: "To behold a Dragon, choose a Dragon you control or reveal a Dragon card from your hand." Usually an additional cost ("As an additional cost, you may behold a Dragon"), then "if a Dragon was beheld". Gemini had nothing. |
| Convert (701.50) | 17 of 19 | Turns a Transformers double-faced card to its other face (like transform, but for convertible cards). Gemini's examples (Invasion battles, Archangel of Tithes) are wrong. |
| More Than Meets the Eye (702.162) | 15 of 15 | "You may cast this card converted for {cost}." It enters on its back face. Needs Convert first. |
| Solved / Case cards (702.169) | 15 of 15 | "To solve — condition": at the beginning of your end step, if unsolved and the condition is true, it becomes solved; "Solved — ability" works only once solved. Stays solved while on the battlefield. |
| Teamwork | 13 of 19 | Real: "As an additional cost to cast this spell, you may tap any number of creatures you control with total power 4 or more." (N varies), then "if this spell was cast using teamwork". Gemini had nothing. |
| Villainous choice (701.55) | 13 of 14 | An opponent (or each opponent) chooses one of the two listed options; "They can make the same or different choices." AI: pick the option that costs it least. |
| Airbend | 13 of 13 | Real: "Exile it. While it's exiled, its owner may cast it for {2} rather than its mana cost." Gemini had nothing. |
| Waterbend | 12 of 28 | Real: "While paying a waterbend cost, you can tap your artifacts and creatures to help. Each one pays for {1}." Gemini had nothing. |
| Haunt (702.55) | 10 of 33 | Creatures: "When this creature dies, exile it haunting target creature." Spells: after resolving, exile it haunting target creature. When the haunted creature dies, the card's haunt trigger happens again. Gemini's Crypt Ghast example is irrelevant. |
| Web-slinging | 10 of 10 | Real: "You may cast this spell for {cost} if you also return a tapped creature you control to its owner's hand." Gemini had nothing. |
| Time travel (701.56) | 9 of 9 | "For each suspended card you own and each permanent you control with a time counter on it, you may add or remove a time counter." Gemini is right. |
| Recover (702.59) | 7 of 9 | Gemini is WRONG: it triggers while the Recover card is in your graveyard, whenever ANY creature is put into your graveyard from the battlefield: "you may pay {cost}. If you do, return this card from your graveyard to your hand. Otherwise, exile this card." Krovikan Mist has no recover. |
| Compleated (702.150) | 7 of 9 | Only the Phyrexian hybrid pips ({G/W/P} etc.) can be paid with 2 life, not any colored pip as Gemini says. It enters with two fewer loyalty counters for each pip paid with life. |
| Tiered | 7 of 7 | Real: "Choose one additional cost." (a mode is picked by paying its extra cost). Gemini's examples are wrong. |
| Offering (702.48) | 6 of 10 | Cast as though it had flash by sacrificing a permanent of that type, and pay only the difference in mana costs. "Mana cost includes color": colored pips are reduced too (Gemini is wrong). |
| Paradigm | 6 of 6 | Real: "Then exile this spell. After you first resolve a spell with this name, you may cast a copy of it from exile without paying its mana cost at the beginning of each of your first main phases." Gemini had nothing. |
| Epic (702.50) | 5 of 8 | "For the rest of the game, you can't cast spells. At the beginning of each of your upkeeps, copy this spell except for its epic ability." (new targets allowed). Gemini is right. |
| Power-up | 5 of 40 | Real: "Activate each power-up ability only once. Reduce the cost by his mana cost if he entered this turn." Mostly built. |
| Gravestorm (702.69) | 3 of 3 | Copy it for each permanent put into a graveyard this turn (any player's, tokens too). Gemini is right. |
| Rampage (702.23) | 3 of 22 | Approximated now. Exact: +N/+N for each creature blocking it beyond the first. |
| Banding (702.22) | 3 of 41 | Very complex legacy combat rule; rare in Commander. Leave last. |
| Fortify (702.67) | 2 of 3 | Like Equip, but attaches to a land you control; sorcery speed. |
| Provoke (702.39) | 2 of 11 | "you may have target creature defending player controls untap and block it if able." Approximated now. |
| Harness | 2 of 5 | Real: "Once harnessed, its ∞ ability is active." Infinity Stones. |
| Absorb, Aura swap, Transfigure, Frenzy, Ripple | 1 each | Single cards (Lymph Sliver, Arcanum Wings, Fleshwrither, Frenzy Sliver, Thrumming Stone). Use the real text. Absorb prevents N of the damage each time a source deals damage to it, not "each turn". |
| Forecast, Infinity | 0 left | Already handled. |
| Hidden agenda, Space sculptor | skip | Conspiracy draft / Un-set: not legal in Commander (Gemini agrees). |

## Batch 3 (Gemini's last reply: Storied, Heal)

Gemini didn't know either one. From the card data:

| Keyword | Left | Notes |
|---|---|---|
| Storied | 9 of 10 | Real reminder: "If you control three or more artifacts, legendaries, and/or Sagas, you have an enduring story for the rest of the game." A per-player designation that never goes away; cards then check "If you have an enduring story, …" (Balin, Loremaster; Bifur; Bombur …). Small build: a player flag set by a state check, plus the condition. |
| Heal | 0 | No card in the current card data uses it (Gemini calls it non-standard). Recheck when the card data updates. |
