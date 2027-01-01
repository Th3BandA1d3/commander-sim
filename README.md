# Commander Realms

A phone-friendly web app for playing your own Magic: The Gathering Commander (EDH) decks against 1–3 AI opponents. It installs to your home screen like an app, needs no server, and stores everything on your device.

- **Your decks:** import a list exported from ManaBox, Moxfield, Archidekt, MTG Arena or MTGO, as text or CSV. You can also scan cards with the phone camera.
- **Backup (Settings → Backup):** deleting the Home Screen app deletes everything saved in it, so back up. Connect your own GitHub (a token with only the *gist* permission) and the app keeps `commander-aide-backup.json` as a secret gist in **your** account whenever you tap **Back up now**. After reinstalling, make a new token, paste it, and tap Restore. You can also save and restore a backup file. Tokens are never put in a backup.
- **Learn:** five beginner starter decks (the mono-coloured Foundations Commander precons: Calling All Angels, Keen Engineering, Wretched Ranks, Reign of Dragons, Tramplesaurus Rex), each with a plain-language strategy guide. Start a learning game against an Easy AI, the Sparring partner or a goldfish; the coach and tips are switched on and the guide is in the game menu. **Guided tutorials** for all five decks (Wretched Ranks and Reign of Dragons from v1.47, Tramplesaurus Rex from v1.53, Calling All Angels from v1.84, Keen Engineering from v1.102: mana rocks, the stack, and when to Counterspell): a scripted game where you play the cards yourself while a guide box says what to do and why, glows on the card to tap, and adapts if you play something else. Your practice partner is scripted to lose. Finished tutorials get a ✓ on the Learn screen.
- **Watch:** pick two to four decks (precons, starter decks, EDHREC decks or your own) and watch the AIs play. **Auto-play** runs at ½×–4× speed and shows each decision as it happens; pause any time and open a **match summary** (life, damage, spells cast, lands, creatures, commander status, life chart, key moments and spells by round). **Step by step** stops before every decision (land, spell, attack, block, response) and shows what the AI chose; tap **Next** to carry it out. Switch modes mid-game; every hand can be shown.
- **Play a precon yourself:** in New game, pick any precon (or a starter deck) as your deck instead of one of your own, and save a copy to My decks if you like it.
- **AI decks:** any official Commander precon from EDHREC's precon list, EDHREC's "average deck" for any commander, or one of your own decks.
- **Deck Lab:** analysis, opening-hand odds and batch testing for each deck (see below).
- **Goldfish mode:** play against a target dummy (**Sitting duck**) to check your deck's speed, or a **Sparring partner** that fights back with removal, the odd counterspell, a possible board wipe and a growing clock.
- **Coach:** tap **💡 Hint** during your turn, attacks or blocks; a strong AI suggests a play and explains why.
- **Achievements:** 19 goals, from a first win to a round-5 goldfish kill or 60 tokens in one game.
- **AI table talk:** opponents react to big moments with short speech bubbles (can be turned off).
- **Card data:** comes live from Scryfall, which carries new sets (including previews) within hours of release. The app caches cards, so a deck only downloads once.

## Put it on your phone (free, about 5 minutes)

GitHub Pages hosts it for free. You can do this from a phone browser.

1. Create a free account at github.com, then tap **+ → New repository**. Name it `commander-sim`, set it to **Public**, and create it.
2. Tap **Add file → Upload files**, upload everything in this folder (keep the `js/` folder structure), and commit.
3. Go to **Settings → Pages**. Set Source to **Deploy from a branch** and Branch to **main / (root)**, then save.
4. After a minute your app is live at `https://<your-username>.github.io/commander-sim/`.
5. Open that link on your phone and add it to your home screen: on iPhone, Share → **Add to Home Screen**; on Android, ⋮ → **Install app**. The in-app Guide has step-by-step help for every phone and computer (Guide → **Add the app to your phone**).

Any static host works too (Netlify Drop, Cloudflare Pages). The camera only works over `https://`, and every one of these hosts uses https.

## Getting decks in

**From ManaBox (recommended for scanning):** scan your cards in ManaBox, then open the deck → ⋮ → **Export** → Text, and paste or open the file in **My decks → Import list**. ManaBox CSV collection exports work too.

**Built-in camera scanner:** open **Scan cards → Start camera**, then hold each card so its name sits in the bright strip and tap **Scan**. Auto-scan reads continuously; just change cards. Each name is matched with Scryfall's fuzzy search, so small OCR errors still find the card. When you're done, tap **★** on your commander, then **Save as deck** or **Download .txt**. The .txt uses the same format the importer reads. If live camera access is blocked, use **Take a photo** instead.

Tips: good light, little glare, and the card filling the outline. The text recognizer (Tesseract.js) downloads about 10 MB the first time you scan.

**If no commander is detected**, open the deck and tap **Set commander**.

## Gauntlet

Home → **Gauntlet**: take one of your decks through five games that get harder each time — Warm-up (1 easy AI), The duel (1 normal), Three's a crowd (2 normal), Full table (3 normal) and the Boss table (3 hard). Opponents are random precons. Win to move up; lose and you can replay the round once (one second chance per run), a second loss ends the run. Each win scores 100 × the round number, plus a bonus for winning in fewer game rounds and with more life left. Your best score per deck and your recent runs are kept on the phone, and there are two new achievements (Gauntlet runner, Gauntlet champion). Leaving a Gauntlet game part-way counts as losing the round, and Gauntlet games aren't auto-saved for Resume.


## AI play styles

Each AI opponent can have a play style, picked on the New game and Watch screens (default: random). 🔥 **Aggro** fills the board and attacks every turn, going after the lowest life total. 🛡️ **Control** keeps blockers home, saves removal and counterspells for your threats and wins late. 🤝 **Politician** gangs up on whoever is winning, never forgets who hit it, and leaves quiet players alone. ⚖️ **Balanced** is the classic AI. The style shows as an icon next to the AI's name, and each style has its own table talk. Gauntlet and online AIs get a random style.

## Game recap

When a game ends you get a recap: your MVP card (the card that dealt the most damage, or your most-cast spell), your biggest turn, and how much damage you dealt to and took from each opponent. Tap **Share recap** to send it as text.

## Quick actions in a Manual step

When the game hands you a step it can't do by itself, it now looks for simple pieces in that text — draw a card, create a Treasure, gain or lose life, damage to each opponent, a +1/+1 counter on the card — and offers each as a button. Tap the ones that apply (tap again to do one twice, **Clear** to start over), then **Done**: they happen in order and show in the log as done by hand. Anything that needs a target or a choice is left to the card menus as before.

## Themes

Settings → **Theme**: **Dark** (the original playmat look), **Light** (bright surfaces with blue highlights) or **Custom**. Custom lets you pick an accent, background, panel and text colour, or start from a preset (Violet, Ocean, Forest, Ember, Sky, Blossom). Text is kept readable automatically. Changes apply straight away, and the whole app follows the theme, game table included.

## Table controls

- **Play by dragging:** drag a glowing card up from your hand onto your board to play or cast it. Drag your permanents onto **Graveyard**, **Exile** or **Library**, or drag one onto an opponent's area to give them control. You can still tap a card to open its menu instead.
- **The table:** every seat is shown at once, like players around a real table: two players face each other; three or four sit at the corners, you bottom-left with play passing clockwise (three players leave one corner as an empty seat). Each board shows creatures and other permanents toward the middle, lands (with an untapped/total count) and the commander toward the table edge, and tapped cards turned sideways.
- **Zoom in:** tap an empty part of any board to zoom into it, with bigger cards. Zoomed into an opponent, you also see how many cards are in their hand and can open their graveyard and exile. Chips across the top (name, life, cards in hand) switch boards, and a chip outlined in gold has something you can pick right now. **⊞ Table** goes back to the whole table.
- **Top of your library:** when a card lets you look at your top card any time (Korlessa, Vizier of the Menagerie, Mystic Forge…), it shows next to the Library button, only for you. If the top card is revealed (Courser of Kruphix, Future Sight), everyone sees it, and an opponent's revealed top card shows as 👁 on their library count. A top card you may play glows gold and says **Cast from library**.
- **Preview a card:** press and hold any card to see it large. A double-faced card (Sephiroth, Fabled SOLDIER, modal lands, meld cards) has a round **⟲ flip** button on the picture: tap it to see the back face, tap again for the front. A transformed card opens on the face it's showing now.
- **Shuffle animation (v1.84):** whenever a library is shuffled (the opening shuffle, mulligans, tutors and fetch lands, "shuffle into its owner's library", or **Shuffle** from the Library menu), a few card backs riffle over that player's library pile for under a second. It never holds up the game, several shuffles in a row play once, and in online games the guest sees the host's shuffles. Turn it off in **Settings → Shuffle animation** (it's also off whenever Animations are off or your phone asks for reduced motion).
- **Card menu:** tap a card (right-click on a computer) to open it. From there you can:
  - add or remove counters of any kind
  - create the tokens the card makes, using Scryfall's token data
  - attach or detach Auras and Equipment
  - tap, untap or deal damage, move it between zones, or change who controls it
  - read the card's official rulings and Commander legality
- **Undo:** during your main phase, **↶ Undo** steps back through what you did that phase, including manual changes.
- **Autosave:** the game saves itself as it goes. **☰ → Save & leave** (or simply closing the app) keeps your place, and **Resume game** on the home screen picks it up later.
- **Landscape:** turn your phone sideways for a full table view. Opponents sit across the top, your board is in the middle, your hand runs along the bottom and prompts sit in a side panel.
- **Themes:** choose a playmat (Felt, Midnight, Ocean, Ember, Arcane or Slate) and a card-sleeve colour in **Settings**. Each opponent gets their own sleeve colour.
- **Keyboard (computer):**

  | Key | Action |
  | --- | --- |
  | Space / Enter | Main button |
  | Esc | Cancel or close |
  | Z | Undo |
  | E | End turn |
  | A | Attack with everything |
  | N | No attack |
  | 1–9 | Open a card in your hand |
  | G / X | Your graveyard / exile |
  | T | Tools |
  | L | Game log |
  | M | Menu |
  | ? | Show all shortcuts |

## Deck Lab

Open a deck and tap **Deck Lab**.

- **Overview:**
  - mana curve
  - role counts (ramp, card draw, targeted removal, board wipes, counterspells, tutors) against a common deckbuilding template of about 37 lands, 10 ramp, 10 draw, 10 removal and 2–4 wipes
  - colour sources compared with your colour requirements
  - a **bracket estimate** using the official Game Changers list from Scryfall, plus checks for mass land denial and extra turns
- **Opening hands:** draw sample hands, mulligan, or simulate 10,000 openings. You'll see how often you keep 7, your land counts, how often you make each land drop, how often your commander lands on curve, and how often you're stuck on lands.
- **Test:** run 10–100 games in the background:
  - **Goldfish:** finds your average kill turn and when you cast your commander.
  - **vs 3 AI decks:** gives win rate, average finish, average winning round, mana screw and flood rates, which cards showed up in wins, and which cards were often stuck in hand. The hard AI pilots your deck.
- **Report card (v1.134):** plays your deck 50 or 100 games against three AI decks in the background (progress bar and Cancel), with the opponents taking turns as each AI personality. It grades A–F, each with a one-line tip:
  - **Mana:** how often you're short on lands (2 or fewer at the start of turn 4, or 2+ missed land drops in turns 1–5) or flooded (7+ lands and 2 or fewer spells in hand on turn 6)
  - **Commander:** average turn it's first cast and how often it never comes down
  - **Dead cards:** cards drawn in several games but never cast (and cards never drawn)
  - **Win rate:** overall and against Balanced, Aggro, Control and Politician AIs
  - an **overall grade**. The last report card for each deck is saved on the phone with its date.
- **History:** your win/loss record and every test run.

## How a game works

- 40 life, 21 commander damage, commander tax, the command zone, the 2-player first-turn draw skip, and your choice of mulligan rule: Commander (first mulligan free), London, or casual unlimited.
- **After each game:** a summary with a life-total chart, your finishing place, the spells you cast, when you first cast your commander, your damage dealt and who knocked out whom. It's also saved to the deck's history.
- **Automated:**
  - turn structure and land drops, including extra land drops
  - casting with automatic mana payment, which solves colour fixing and handles cost reductions, taxes, affinity, convoke and extra costs
  - the stack, with responses and counterspells
  - combat, including attacking planeswalkers, and these keywords: flying, reach, menace, trample, deathtouch, lifelink, first and double strike, vigilance, haste, defender, infect, wither, toxic, indestructible, fear, intimidate, skulk, landwalk, exalted and annihilator
  - state-based actions, the legend rule, equipment and auras, anthems, planeswalker loyalty abilities, regeneration, undying and persist
  - the monarch, cycling and landcycling, flashback, crew and cascade
  - suspend (time counters, a free cast with haste), jump-start, buyback, offspring, extort, mentor, evolve, training, battle cry, melee, dethrone, riot and ascend (the city's blessing), all following their reminder text
  - extra turns, gaining control (until end of turn, for as long as you control a card, or for good), "you win the game", Theros gods' devotion and Rhystic Study-style "unless that player pays"
  - tokens, including official token art from Scryfall
- **Parsed card text:** about 70% of the cards in real Commander precons (weighted by how often they appear) are fully automated. This includes:
  - draw, damage, destroy/exile/bounce (single and "all"), counterspells
  - life gain and loss, land ramp (including Cultivate, fetchable dual types and bounce lands), tutors, digging through the top of your library, and playing cards from exile
  - tokens, including every predefined token (Treasure, Food, Clue, Blood, Map, Powerstone, Junk, Lander, Mutagen, Gold, Shard, Incubator, Walker), Role tokens, tokens with quoted abilities, "for each" tokens, tapped-and-attacking tokens, copies, populate and amass
  - token and counter doublers (Doubling Season, Parallel Lives, Anointed Procession, Mondrak, Ojer Taq, Primal Vigor, Hardened Scales, Academy Manufactor) and token anthems (Intangible Virtue)
  - */* creatures ("power and toughness are each equal to…"), "gets +1/+1 for each…", "choose a creature type" tribal cards, "you may pay {X}. If you do…", explore, monstrosity, adapt, Brainstorm, multi-target removal and multi-creature edicts
  - counters of any kind, pumps, reanimation, flicker, scry and surveil, mill, discard, looting, edicts, fight/bite and modal spells
  - "its controller …" follow-ups such as Swords to Plowshares, Path to Exile and Beast Within
  - triggers for a creature, land or other permanent entering, dying, attacking or dealing combat damage, whether yours, an opponent's or a specific type, plus phase, cast, draw, life-gain and cycling triggers
- **Everything else is assisted:** when a card says something the parser doesn't understand, the game pauses with a **Manual step** showing the text. Apply it with the tools (tap any card or player, or ☰ → Tools), then tap **Done**. Every card also has **Manual adjustments** for tapping, counters, damage, moving between zones and changing control. In Settings you can choose to skip manual steps on AI cards.
- **Tokens by hand:** **☰ → Tools → Make tokens…** lists the tokens your own deck makes (with real art), every predefined token, Roles, common creatures, copies, populate and a custom token builder. Identical tokens stack on the board.
- **Not modelled:** battles, most replacement effects beyond the token and counter doublers, copying spells, and layer-dependent effects. Use the manual tools for these.

**AI difficulty**
- **Easy** plays loosely.
- **Normal** holds instant-speed removal for good targets, blocks sensibly and spots lethal attacks.
- **Hard** also keeps counterspell mana up, counters more readily and is more aggressive.

All levels track who the biggest threat is and who has been attacking them.

## Binders

**My decks → ＋ New binder** makes a named binder. Open a deck and tap **📁 Binder** to put it in one (or take it out): a deck sits in one binder at a time, like a real deck. Binders fold open and closed, and **⋯** on a binder renames it, moves it up or down, or deletes it (its decks move out of the binders; nothing is deleted). **Duplicate** on a deck's page makes a copy that starts outside the binders.

## Editing decks

**My decks → a deck → ✎ Edit cards.** Add cards by name, or use − / + / ✕ to change how many of a card are in the deck. Cards you take out are listed below, and you can tap one to put it back. **Edit as text** shows the whole list so you can make bulk changes. A counter at the top shows how many cards you have out of 100.

**Seeing your cards:** tap or hold any card in a deck's list to see it large, and swipe or tap ‹ › to step through the deck. Your commander is first: tap its picture at the top of the deck page, the **Commander** row at the top of the list, the commander in **✎ Edit cards**, or its picture or name in **Deck Lab**. Cards with a back face show a small ⟲ next to their name; open one and tap the **⟲ flip** button on the card to turn it over.

**Other art (v1.84):** open any card's preview (search results, deck lists, Edit cards, the in-game zoom) and tap **🎨 Other art** for every printing of that card from Scryfall, Secret Lair and Universes Beyond included, as a strip of pictures with the set and year. Tap one to see it. From a deck's page or **✎ Edit cards**, tap **Use this art in my deck** to keep it (in Edit cards it's saved with **Save deck**), or **Default art** to go back. The chosen picture shows everywhere the deck is used: the deck page, games (hand, battlefield, stack, graveyard and zoom), Deck Lab. It's only a picture: the card plays exactly the same. **Export .txt** writes a chosen printing as `1 Card Name (SET) 123`, and importing that line picks the same printing again (an unknown set or number just keeps the default art). Plain `1 Card Name` lines work as before.

A deck can only be played with **exactly 100 cards**, commander(s) included. This applies to your seat, to AIs using your saved decks, and to online games. The only exception is a card in the deck that changes the size, such as Yorion's companion rule (at least 120). In the deck list, a deck that isn't 100 cards shows its count in red. Its page says how many cards to add or take out, and the Play button stays off until it's fixed. The editor also stops you adding a second copy of a card, unless it's a basic land or a card that allows any number of copies.

## Friends

**Home → Friends** lets you find other Commander Realms players, see who's on right now and invite them to a game.

- The first time, pick a **player name** and tap **Go online**. Your name and whether you're online are public so others can find you; no account, email or phone number is needed. Tap **Edit** to change your name or to turn off **Show me as online** (you can still see and invite others).
- **Search** finds players by name. A green dot means active now, amber means in a game, otherwise you see when they were last on. Tap ☆ to add someone to **Your friends**; they're listed first.
- **Invite** (on anyone active) opens a hosted game and sends them an invite. They get a pop-up anywhere in the app: **Pick a deck & join** takes them to the join screen with your code filled in, or **No thanks**. You see their answer in the lobby. From a hosted lobby you can also tap **Invite a friend in the app**. Players in a game are told you invited them and you hear they're busy.
- How it works: there's no Commander Realms server. Players meet through free public relays (Nostr), the same way online games use a free public service to connect phones. Invites are encrypted so only the invited player can read them, and they expire after 15 minutes. Your Friends key and friends list are part of your backup.

## Play with a friend (online)

**Home → Play with a friend.** Both of you pick a deck. One phone taps **Host a game** and gets a 5-letter code (and **Send the invite**, a link that opens the join screen). The other taps **Join a game** and enters the code. The host chooses **None — just us (PvP)**, or **1–2 AIs** to join the free-for-all, then taps **Start game**.

- The game runs on the host's phone; the friend's phone mirrors it and asks for their decisions. The host should keep the app open.
- Phones connect directly (WebRTC). A free public service (PeerJS) only introduces them; no account is needed.
- Wi-Fi works best. If a friend's connection drops, an AI takes over their seat so the game can finish.
- Both phones need the same app version. If one is behind, close the app fully and reopen it.

## Playtesting and reporting issues

Share the app link with your playtester. On Android: open it in Chrome, tap ⋮ → **Add to Home screen** (or **Install app**) so it runs full-screen like an app. On iPhone: Safari → Share → **Add to Home Screen**.

To flag a problem, use **Settings → Report issues → 🚩 Report an issue**. You can also flag from the ☰ menu in a game, the **🚩 Report a problem with this card** button on a card's details, or **🚩 Flag** on a "Manual step" box. Say what happened. The card, the text the game couldn't automate and the last lines of the game log are added for you.

Flags stay on the phone until you tap **Send to the owner** (now, or later from Settings). That opens the phone's share sheet so you can send it by text, WhatsApp, email and so on. The message has a short list and a link. When the owner taps the link, the reports open in their app for review. No accounts are needed.

## If EDHREC won't load

EDHREC has no official public API. The app reads the same JSON its website uses, from `json.edhrec.com`. If your browser blocks this, deploy the tiny proxy in `worker/edhrec-proxy.js` to a free Cloudflare Worker (instructions are in the file). Then paste `https://<worker>.workers.dev/?url=` into **Settings → EDHREC proxy**. Your own decks and Scryfall lookups don't need the proxy.

## Dev menu (owner only)

**v1.210: Oathbreaker mode (Dev only for now).** While the Dev menu is unlocked, the New game screen also has an **Oathbreaker** Off/On switch: any planeswalker can lead a normal 100-card Commander deck (40 life, commander tax, colour identity and 21 commander damage as usual). Pick the planeswalker in My decks → the deck → **Set commander** (it's tagged Oathbreaker), and the switch turns on by itself for that deck. With Oathbreaker on, a **Signature Spell** switch (Off by default) puts each planeswalker deck's Signature Spell in the command zone: choose it on the deck screen (one instant or sorcery in the planeswalker's colours, still one of the 100). It can be cast only while your planeswalker is on the battlefield, costs {2} more each time, and comes back to the command zone afterwards. The AI goes after planeswalker commanders first and blocks to protect its own.

**v1.207: Archenemy mode (Dev only for now).** While the Dev menu is unlocked and you have exactly one opponent, the New game screen also has an **Archenemy** row: Off, **Boss fight** (the AI is the archenemy) or **Be the boss** (you are). The archenemy goes first, and at the start of each of their turns a scheme from a 21-scheme starter deck goes off: its name flashes up, then a scheme bar above the log shows it (tap it for the whole card, the Scryfall picture, the schemes so far and the rules). The archenemy has an ARCHENEMY badge, and the schemes set in motion show in the end-of-game recap. Archenemy works together with Planechase and Bounties. Locking the Dev menu hides the row again.

**v1.205: Planechase mode (Dev only for now).** While the Dev menu is unlocked, the New game screen also has a **Planechase** Off/On switch (with at least one opponent). Turn it on to travel between 22 strange planes (and 2 surprise events) that change the game for everyone. A plane bar above the log shows where you are; tap it for the whole card, the planar die and the rules. On your turn, tap **🎲 Roll** in a main phase: the first roll each turn is free, then {1}, {2} and so on. The planeswalk symbol moves everyone to the next plane, the chaos symbol sets off the plane's chaos ability. The planes visited show in the end-of-game recap. Bounties and Planechase can be on together. Locking the Dev menu hides the switch again.

**v1.204: Bounty mode (Dev only for now).** While the Dev menu is unlocked, the New game screen has a **Bounties** Off/On switch (with at least one opponent). Turn it on to play the Outlaws of Thunder Junction Bounty mini-game: from round 3 a wanted poster above the log shows the current Bounty; do what it says on your turn to capture it for Treasure or a card, and it goes up a level each turn nobody captures it. Tap the poster for the full card, the reward ladder and the rules. Captures show in the end-of-game recap. Locking the Dev menu hides the switch again.

**v1.102: Dev home and a simpler fix editor.** The Dev menu opens on a **Home** page: counts of what needs you (texts to fix, new player reports, fixes not sent yet, fixes waiting for Claude's weekly run) and one button per job. The fix editor starts with the easy path, **1 · Send to Claude** (say in your own words what the card should do; nothing changes on your phone until it's built in), with **2 · Fix it yourself** folded underneath. Claude's weekly run uses the card-fixer method (`.claude/agents/card-fixer.md`) for every card it fixes.

**v1.86: Step by step and Publish.** The fix editor opens on **Step by step**: choose when the ability happens (a spell, a trigger, an activated ability with any mix of cost pieces such as mana, pay life, sacrifice a Swamp, discard, tap creatures, remove counters, or an always-on ability), then add steps one at a time from menus, each with *you may*, *only if*, *for each* and *instead of the step before if…*. Every step shows ✓ or ✗ as you build it, and **Start from the card's text** loads the card's own wording as steps to fix. Everything the weekly runs have taught the game is in the menus. **Save and publish to the app** (or **Publish to the app** on Dev → Fixes) writes a fix the game fully understands into the app itself, so every phone gets it the next time it opens. That needs a GitHub token with *Contents: Read and write* (Dev → Send). The weekly report checks each published fix against the card text and the rules, and marks it *reviewed ✓* or *needs a change*.

Settings → tap the version number seven times → enter the dev passcode. The Dev menu appears on the home screen of that device only.

- **Found:** every piece of card text the game couldn't automate, collected from your games (manual steps) and from **Scan my decks**. Search it, or show only what still needs a fix.
- **Fix:** rewrite the text into rules text the game understands.
  - **Suggestions:** the editor simplifies the original wording (drops an "if" clause, uses a number for X, ignores "for each", keeps the parts that work…) and offers versions the game already understands — one tap to use.
  - **Builders:** *Effect* (60+ effects, with an optional "Only if…" condition and "For each…" multiplier), *Triggered* (29 trigger openings), *Static* (22 static abilities: anthems, cost reductions, evasion, doublers, attack taxes…) and *Activated* (mana, {T}, sacrifice, life, discard costs, sorcery/once-per-turn limits).
  - A live check marks each sentence or ability ✓/✗, and a preview shows whether the whole card becomes fully automated.
  - **Any numbers:** one fix can cover the same wording with different numbers ("deals {n1} damage…").
  - Fixes work on your device straight away, even mid-game (**🛠 Fix rule** on a manual step).
  - **Cards tab (card editor):** look up any card (or tap one from Found, or 🛠 *Edit this card* on a card during a game) to see exactly how the game reads it — keywords, always-on effects, each trigger and ability with a plain-English explanation, and anything not understood. Edit its rules text, type line or power/toughness to debug it, even if it already looks automated; the breakdown updates as you type, offers game wording for lines it can't read, and shows official rulings. **Test it on a practice table:** you start with the card in hand and 8 lands out against a dummy with creatures and an artifact to target. Edits apply on your device (mid-game too); add a note to send the edit to Claude.
  - **Plain words:** type a fix (or the note) in your own words — "when ~ enters, ~ gets +1/+1 tokens for each Zombie in the graveyard", "search for a creature card", "give a temporary fly ability to …" — and the editor offers the game's wording with a ✓ when it parses.
  - **Words the game knows:** tap-to-insert chips for ~, targets, "When ~ enters," / "Whenever ~ attacks," and other triggers, enters-the-battlefield wordings, and search / look at / reveal / add-to-hand sentences.
  - **More builders:** search to hand or battlefield, look at the top N and take one, reveal and take all of a type, reveal until you find a type, enters tapped / with counters / with a counter for each …, and "reveal a card" additional costs.
  - **Secret and locked:** unlock it by tapping "Commander Realms vNN" in Settings 7 times and entering the passcode. While unlocked, a 🛠 Dev button sits on the home screen; it disappears (and the menu locks) when you close the app or tap the version 7 times again. The device stays registered, so text is still collected in Found, and the in-game 🛠 Fix rule button only shows while unlocked.
  - **Script mode:** in the fix editor's *Check it* box you can write rules Python-style — `when this enters:`, `if you control a Zombie:` (with `else:` right after it), `while you control your commander:`, `for each …:`, `activate {2}, tap:` with indented lines like `draw 2`. Each line shows ✓ or ✗ with the line number of any problem.
  - **Grant builder:** give creatures a bonus, keywords, protection, "can't block" and so on — to a target, this creature, equipped/enchanted creature, or any group (other, modified, equipped, tokens, attacking, legendary, with counters, a creature type, a colour, power N+) — until end of turn, until your next turn, or always (static), optionally "only if …".
  - **Plain-English check:** every ✓ line explains what the game will actually do ("modified creatures you control: flying until end of turn"), so you can tell a fix is right, not just understood.
  - **Note for Claude = sent to Claude:** saving a fix with a note sends it as a GitHub issue; Claude checks every morning, builds it in for everyone and closes the issue (the fix shows **built in ✓**). Add a GitHub token under Send to skip the GitHub page.
  - **Find similar cards on Scryfall:** every not-automated text links to a Scryfall search for cards with the same wording (numbers can differ), so you can see how many cards one fix will cover.
- **Decks:** check a whole deck at once — one of your decks, a starter deck or any precon. Each card shows **✓** (everything automated) or **⚠** with the exact text the game leaves to you. Tap a card to open the fix editor (or the card lab for ✓ cards); the list re-checks itself after you save. **Practice table** plays the deck against a goldfish, **Quick game vs AI** against one normal AI on a random precon, and **Send all to Claude** sends every ⚠ card as one GitHub issue (with your note), or **Copy list** for a chat.
- **Fixes:** every fix saved on this device. Each has **Send to Claude**, and **Send all unsent fixes to Claude** sends them in one issue. When one is built in, tap **Turn off** on your copy.
- **Keywords:** all 329 keywords, keyword actions and ability words with a short plain-English summary, the rule number, a "simple version" for a simulator, and a live status — automated, built in (basic game actions), approximated, not automated or label only (recognised but no effect yet). Filter by kind or status, open **Cards with it** on Scryfall, or tap **Fix this keyword** to write a fix starting from a sample line.
- **Syntax:** a cheat sheet of the wording the game understands (triggers, costs, conditions, counting, targets, tokens) plus handy Scryfall searches.
- **Send:** **Copy for Claude**, download a file or open a GitHub issue. Fixes are reviewed, built into `js/rulefixes.js` or the parser, and reach everyone's app on its next update. See `DEV.md`.

## Development

Plain ES modules with no build step. Serve the folder with any static server (`python3 -m http.server`) and open it in a browser.

```
node tests/run.mjs      # parser, mana and mechanics tests, 25 full 4-player AI games, Deck Lab, and save/resume/undo
node tests/tokens.mjs   # tokens, doublers, Roles, Incubators, */* creatures and other rules text
```

The `tools/` folder has developer scripts that measure the engine against real cards. They need a local checkout of the open-source [Forge](https://github.com/Card-Forge/forge) project's card scripts and precon lists, which are used only as test data and are not shipped:

```
node tools/forge_import.mjs <forge>/forge-gui/res /tmp/realdata   # build a test corpus of real precons
node tools/coverage.mjs /tmp/realdata 60                           # % of card text automated + top gaps
node tools/realsim.mjs 60 /tmp/realdata                            # play 60 real-precon AI games, report errors
tools/get-realdata.sh && node tools/daily.mjs 60                   # the daily debug report → reports/daily-DATE.md
```

The engine (`js/engine.js`, `js/cards.js`, `js/mana.js`, `js/ai.js`) has no DOM code, so it runs headless in Node. To automate a new kind of card text, add a `rule(...)` to `js/cards.js`.

When you change files, bump `VERSION` in `sw.js` so installed copies update.

## Credits

Card data and images: [Scryfall](https://scryfall.com). Precons, average decks and suggestions: [EDHREC](https://edhrec.com). OCR: [Tesseract.js](https://tesseract.projectnaptha.com).

Commander Realms is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. It is not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC. For personal, non-commercial use.
