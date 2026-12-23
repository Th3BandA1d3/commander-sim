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
| Vote / Will of the council / Council's dilemma (701.38) | 41 of 46 | Starting with the caster, each player votes in turn order. Each card says what each vote does and how ties work: use the card's text. Gemini's Expropriate text is wrong: "For each money vote, choose a permanent owned by the voter and gain control of it." AI: vote for the option that helps itself or hurts the current leader. |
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

## Batch 2+
(Paste the next Gemini replies here with the same checks.)
