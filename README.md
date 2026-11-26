# Commander Sim

A phone-friendly web app for playing your own Magic: The Gathering Commander (EDH) decks against 1–3 AI opponents. It installs to your home screen like an app, needs no server, and stores everything on your device.

- **Your decks:** import a list exported from ManaBox, Moxfield, Archidekt, MTG Arena or MTGO, as text or CSV. You can also scan cards with the phone camera.
- **AI decks:** any official Commander precon from EDHREC's precon list, EDHREC's "average deck" for any commander, or one of your own decks.
- **Card data:** comes live from Scryfall, which carries new sets (including previews) within hours of release. The app caches cards, so a deck only downloads once.

## Put it on your phone (free, about 5 minutes)

GitHub Pages hosts it for free. You can do this from a phone browser.

1. Create a free account at github.com, then tap **+ → New repository**. Name it `commander-sim`, set it to **Public**, and create it.
2. Tap **Add file → Upload files**, upload everything in this folder (keep the `js/` folder structure), and commit.
3. Go to **Settings → Pages**. Set Source to **Deploy from a branch** and Branch to **main / (root)**, then save.
4. After a minute your app is live at `https://<your-username>.github.io/commander-sim/`.
5. Open that link on your phone and add it to your home screen: on iPhone, Share → **Add to Home Screen**; on Android, ⋮ → **Install app**.

Any static host works too (Netlify Drop, Cloudflare Pages). The camera only works over `https://`, and every one of these hosts uses https.

## Getting decks in

**From ManaBox (recommended for scanning):** scan your cards in ManaBox, then open the deck → ⋮ → **Export** → Text, and paste or open the file in **My decks → Import list**. ManaBox CSV collection exports work too.

**Built-in camera scanner:** open **Scan cards → Start camera**, then hold each card so its name sits in the bright strip and tap **Scan**. Auto-scan reads continuously; just change cards. Each name is matched with Scryfall's fuzzy search, so small OCR errors still find the card. When you're done, tap **★** on your commander, then **Save as deck** or **Download .txt**. The .txt uses the same format the importer reads. If live camera access is blocked, use **Take a photo** instead.

Tips: good light, little glare, and the card filling the outline. The text recognizer (Tesseract.js) downloads about 10 MB the first time you scan.

**If no commander is detected**, open the deck and tap **Set commander**.

## Table controls

- **Play by dragging:** drag a glowing card up from your hand onto your board to play or cast it. Drag your permanents onto **Graveyard**, **Exile** or **Library**, or drag one onto an opponent's area to give them control. You can still tap a card to open its menu instead.
- **Preview a card:** press and hold any card to see it large.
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

## How a game works

- 40 life, 21 commander damage, commander tax, the command zone, London mulligan (first one free in multiplayer), and the 2-player first-turn draw skip.
- **Automated:** turn structure, land drops, casting with automatic mana payment (it solves colour fixing), the stack with responses and counterspells, and combat. Combat covers flying, reach, menace, trample, deathtouch, lifelink, first and double strike, vigilance, haste, defender, infect and indestructible. Also automated: state-based actions, the legend rule, equipment and auras, anthems, planeswalker loyalty abilities, and tokens (including Treasure, Food and Clue).
- **Parsed card text:** draw, damage, destroy/exile/bounce (single and "all"), counter, life gain and loss, land ramp, tutors, tokens, +1/+1 counters, pumps, reanimation, scry and surveil, mill, discard, edicts, fight/bite and modal spells. Triggers work for enters, attacks, dies, upkeep, end step, combat damage, landfall, cast and more. "X is the number of …" is also understood.
- **Everything else is assisted:** when a card says something the parser doesn't understand, the game pauses with a **Manual step** showing the text. Apply it with the tools (tap any card or player, or ☰ → Tools), then tap **Done**. Every card also has **Manual adjustments** for tapping, counters, damage, moving between zones and changing control. In Settings you can choose to skip manual steps on AI cards.
- **Not modelled:** attacking planeswalkers and battles, cost reductions, replacement effects, copying, and layer-dependent effects. Use the manual tools for these.

**AI difficulty**
- **Easy** plays loosely.
- **Normal** holds instant-speed removal for good targets, blocks sensibly and spots lethal attacks.
- **Hard** also keeps counterspell mana up, counters more readily and is more aggressive.

All levels track who the biggest threat is and who has been attacking them.

## If EDHREC won't load

EDHREC has no official public API. The app reads the same JSON its website uses, from `json.edhrec.com`. If your browser blocks this, deploy the tiny proxy in `worker/edhrec-proxy.js` to a free Cloudflare Worker (instructions are in the file). Then paste `https://<worker>.workers.dev/?url=` into **Settings → EDHREC proxy**. Your own decks and Scryfall lookups don't need the proxy.

## Development

Plain ES modules with no build step. Serve the folder with any static server (`python3 -m http.server`) and open it in a browser.

```
node tests/run.mjs   # parser and mana tests, 25 full 4-player AI games, and save/resume/undo tests
```

The engine (`js/engine.js`, `js/cards.js`, `js/mana.js`, `js/ai.js`) has no DOM code, so it runs headless in Node. To automate a new kind of card text, add a `rule(...)` to `js/cards.js`.

When you change files, bump `VERSION` in `sw.js` so installed copies update.

## Credits

Card data and images: [Scryfall](https://scryfall.com). Precons, average decks and suggestions: [EDHREC](https://edhrec.com). OCR: [Tesseract.js](https://tesseract.projectnaptha.com).

Commander Sim is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. It is not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC. For personal, non-commercial use.
