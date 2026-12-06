// v1.100: the Guide tab — an up-to-date, searchable breakdown of every part of the app.
// Each section is { id, icon, title, tags, html }. `tags` are extra search words that aren't in the text.
// Keep this in step with README.md when features change.

export const GUIDE = [
  {
    id: 'start', icon: '🚀', title: 'Quick start', tags: 'begin new first',
    html: `<ol>
      <li><b>Get a deck in:</b> Decks tab → <b>Import list</b>, <b>From scratch</b>, <b>From EDHREC</b> or <b>Search / scan</b>. New to Commander? Try <b>Learn</b> on the home screen instead.</li>
      <li><b>Tap ▶ Play</b>, pick your deck, choose 1–3 AI opponents and a difficulty, then <b>Start</b>.</li>
      <li><b>Play a card</b> by dragging it from your hand onto the table, or tap it for a menu. Mana is paid for you.</li>
      <li><b>Leave any time.</b> Games save themselves; <b>Resume game</b> appears on the home screen.</li>
      <li><b>Back up</b> from Settings → Backup. Deleting the app deletes your decks.</li>
    </ol>`,
  },
  {
    id: 'decks', icon: '📥', title: 'Getting decks in', tags: 'import moxfield manabox archidekt arena mtgo csv camera scan edhrec scratch',
    html: `<ul>
      <li><b>Import list:</b> paste or open a list from ManaBox, Moxfield, Archidekt, MTG Arena, MTGO, or a CSV.</li>
      <li><b>From scratch:</b> pick a commander and build the deck card by card.</li>
      <li><b>From EDHREC:</b> start from EDHREC's "average deck" for any commander.</li>
      <li><b>Search / scan:</b> search any card by name, or tap 📷 to read card names with your camera. Tap ★ on your commander, then <b>Save as deck</b>. Good light and little glare help.</li>
      <li><b>Play a precon:</b> on the New game screen you can play any official precon or starter deck yourself, and save a copy if you like it.</li>
      <li><b>No commander found?</b> Open the deck and tap <b>Set commander</b>. Only legal commanders are allowed.</li>
    </ul>`,
  },
  {
    id: 'edit', icon: '🗂️', title: 'Decks, binders & editing', tags: 'binder flip book art printing 100 cards sort drag delete duplicate',
    html: `<ul>
      <li><b>Edit cards:</b> open a deck → ✎ <b>Edit cards</b>. Add by name, use − / + / ✕, or <b>Edit as text</b> for bulk changes. Removed cards are listed so you can put them back.</li>
      <li><b>100 cards exactly</b>, commander included (unless a card like Yorion changes it). A deck that's off shows its count in red and tells you how many to add or cut.</li>
      <li><b>Binders:</b> Decks tab → <b>＋ New binder</b>. Open a deck and tap 📁 <b>Binder</b> to file it. <b>⋯</b> renames, moves or deletes a binder.</li>
      <li><b>Arrange:</b> drag ⠿ to move decks and binders, use <b>Sort decks</b>, swipe a deck left to delete it.</li>
      <li><b>Flip-book:</b> tap 📖 to page through a binder or deck like a real one. Change cover and page colours from its menu.</li>
      <li><b>Other art:</b> in any card preview tap 🎨 <b>Other art</b> to see every printing, then <b>Use this art in my deck</b>. It only changes the picture.</li>
      <li><b>Duplicate</b> a deck from its page to try changes safely.</li>
    </ul>`,
  },
  {
    id: 'modes', icon: '🎮', title: 'Ways to play', tags: 'ai easy normal hard goldfish sitting duck sparring opponents',
    html: `<ul>
      <li><b>▶ Play (vs AI):</b> 1–3 opponents using precons, EDHREC decks or your own decks, on <b>Easy</b>, <b>Normal</b> or <b>Hard</b>.</li>
      <li><b>Goldfish — Sitting duck:</b> an opponent that does nothing, to see how fast your deck wins.</li>
      <li><b>Goldfish — Sparring partner:</b> fights back with removal, the odd counterspell, a possible board wipe and a growing clock.</li>
      <li><b>Gauntlet:</b> your deck against a ladder of five harder and harder tables. See below.</li>
      <li><b>Watch:</b> two AIs play each other while you watch.</li>
      <li><b>Play with a friend:</b> online, with or without AIs at the table.</li>
      <li><b>Learn:</b> starter decks, strategy guides and guided tutorials.</li>
    </ul>`,
  },
  {
    id: 'styles', icon: '🧠', title: 'AI play styles & difficulty', tags: 'aggro control politician balanced personality chatter table talk',
    html: `<ul>
      <li>🔥 <b>Aggro</b> fills the board and attacks every turn, going after the lowest life total.</li>
      <li>🛡️ <b>Control</b> keeps blockers home and saves removal and counterspells for your threats.</li>
      <li>🤝 <b>Politician</b> gangs up on whoever is winning and never forgets who hit it.</li>
      <li>⚖️ <b>Balanced</b> is the classic AI. 🎲 <b>Random</b> picks one when the game starts.</li>
      <li><b>Easy</b> plays loosely. <b>Normal</b> holds removal for good targets and spots lethal. <b>Hard</b> also keeps counterspell mana up and attacks harder.</li>
      <li><b>Table talk:</b> opponents react to big moments with speech bubbles. Turn off in Settings.</li>
    </ul>`,
  },
  {
    id: 'table', icon: '🃏', title: 'Playing a game', tags: 'drag tap hold menu combat attack block undo zoom stack mana manual step',
    html: `<ul>
      <li><b>Play a card:</b> drag a glowing card from your hand onto your board, or tap it and choose an action.</li>
      <li><b>Look closer:</b> press and hold any card to see it large. ⟲ flips double-faced cards.</li>
      <li><b>Card menu:</b> tap a card for abilities, mana, counters, tokens, attaching, moving zones, control and rulings.</li>
      <li><b>Zoom:</b> tap an empty part of any board to zoom in. Chips at the top switch boards; <b>⊞ Table</b> goes back.</li>
      <li><b>Combat:</b> tap creatures to attack and choose who (or which planeswalker) at the top. To block, tap your creature, then the attacker.</li>
      <li><b>Drag to zones:</b> drag a permanent onto Graveyard, Exile or Library, or onto an opponent to give them control.</li>
      <li><b>↶ Undo:</b> steps back through your main phase.</li>
      <li><b>💡 Hint:</b> the coach suggests a play and explains why.</li>
      <li><b>Manual steps:</b> if a card does something the engine doesn't handle, the game pauses with its text. Tap the quick-action buttons it offers or use the card menus / ☰ → Tools, then <b>Done</b>.</li>
      <li><b>Tokens:</b> made automatically with real art. Make your own from ☰ → Tools → <b>Make tokens…</b></li>
      <li><b>Sideways:</b> turn your phone for a full-table landscape view.</li>
      <li><b>Save &amp; leave:</b> ☰ → Save &amp; leave, or just close the app.</li>
    </ul>`,
  },
  {
    id: 'auto', icon: '⚙️', title: "What's automated", tags: 'rules engine keywords not modelled',
    html: `<p>Turn structure, mana payment (including cost reductions, convoke and affinity), the stack and responses, combat and its keywords (flying, trample, deathtouch, lifelink, first/double strike, menace, infect and more), 40 life, 21 commander damage, commander tax, the monarch, planeswalkers, and hundreds of common card effects and triggers — about 70% of real precon cards fully.</p>
      <p><b>Mulligans:</b> choose Commander (first one free), London or casual.</p>
      <p><b>Not modelled:</b> battles, most replacement effects, copying spells and layer-dependent effects. Use the manual tools for these.</p>`,
  },
  {
    id: 'learn', icon: '🎓', title: 'Learn & tutorials', tags: 'beginner starter foundations guide tutorial',
    html: `<ul>
      <li>Five beginner <b>starter decks</b>, each with a plain-language strategy guide.</li>
      <li><b>Learning game:</b> play a starter against an Easy AI, the Sparring partner or a goldfish, with the coach and tips on.</li>
      <li><b>Guided tutorials:</b> a scripted game where a guide box tells you what to do and why, and glows on the card to tap. Finished ones get a ✓.</li>
    </ul>`,
  },
  {
    id: 'gauntlet', icon: '🏆', title: 'Gauntlet', tags: 'ladder score boss run',
    html: `<p>Take one deck through five games: Warm-up (1 easy AI), The duel, Three's a crowd, Full table, and the Boss table (3 hard AIs). Win to move up. Lose and you get one replay per run; a second loss ends it.</p>
      <p>Each win scores 100 × the round, plus bonuses for winning fast and with life to spare. Your best score per deck is kept. Leaving a Gauntlet game counts as a loss.</p>`,
  },
  {
    id: 'watch', icon: '👀', title: 'Watch', tags: 'spectate auto play step by step summary',
    html: `<p>Pick two decks and watch two AIs play. <b>Auto-play</b> runs at ½×–4× speed and shows every decision; pause to open a match summary. <b>Step by step</b> stops before each decision so you can see what the AI chose and tap <b>Next</b>.</p>`,
  },
  {
    id: 'online', icon: '🌐', title: 'Friends & online play', tags: 'friend invite host join code multiplayer pvp nostr',
    html: `<ul>
      <li><b>Friends:</b> pick a player name and tap <b>Go online</b>. Search players, tap ☆ to add friends, and <b>Invite</b> anyone with a green dot.</li>
      <li><b>Play with a friend:</b> both pick a deck. One taps <b>Host a game</b> and shares the 5-letter code or invite link; the other taps <b>Join a game</b>.</li>
      <li>The host can add <b>1–2 AIs</b> or play just the two of you.</li>
      <li>The game runs on the host's phone, so the host should keep the app open. If someone drops, an AI takes their seat.</li>
      <li>Both phones need the same app version. If not, close the app fully and reopen it.</li>
    </ul>`,
  },
  {
    id: 'lab', icon: '🔬', title: 'Deck Lab', tags: 'analysis curve bracket game changers opening hand test win rate goldfish statistics',
    html: `<p>Open a deck and tap <b>Deck Lab</b>.</p><ul>
      <li><b>Overview:</b> mana curve, ramp / draw / removal / wipe counts against a deckbuilding template, colour sources, and a <b>bracket estimate</b>.</li>
      <li><b>Opening hands:</b> draw sample hands or simulate 10,000 to see keep rates and land drops.</li>
      <li><b>Test:</b> run 10–100 games in the background — goldfish kill turn, or win rate against 3 AI decks with your best and stuck cards.</li>
      <li><b>History:</b> your win/loss record and past test runs.</li>
    </ul>`,
  },
  {
    id: 'after', icon: '📊', title: 'Recaps & achievements', tags: 'mvp summary share chart achievements goals',
    html: `<p>After each game you get a summary with a life chart, your place, the spells you cast and an <b>MVP card</b>. Tap <b>Share recap</b> to send it.</p>
      <p><b>Achievements</b> (home screen) are goals like a first win, a round-5 goldfish kill or 60 tokens in one game, checked after every game.</p>`,
  },
  {
    id: 'look', icon: '🎨', title: 'Make it yours', tags: 'theme dark light custom playmat sleeves animations settings art data',
    html: `<ul>
      <li><b>Theme:</b> Dark, Light, or Custom colours with presets (Settings).</li>
      <li><b>Playmat &amp; sleeves:</b> choose them in Settings; each opponent gets their own sleeve colour.</li>
      <li><b>Animations</b> and the <b>shuffle animation</b> can be turned off.</li>
      <li><b>Show card art</b> off saves mobile data.</li>
      <li><b>Paying mana:</b> choose whether you pick what taps every time, only for creatures, or never.</li>
    </ul>`,
  },
  {
    id: 'backup', icon: '💾', title: 'Backup & installing', tags: 'save restore gist github file install home screen phone',
    html: `<ul>
      <li><b>Install:</b> iPhone: Safari → Share → <b>Add to Home Screen</b>. Android: Chrome ⋮ → <b>Install app</b>.</li>
      <li><b>Deleting the app deletes your decks.</b> Settings → Backup lets you save a backup file, or connect your own GitHub so <b>Back up now</b> keeps a private copy you can restore.</li>
      <li>If the app won't start, tap <b>Repair and reload</b> on the loading screen. Your decks are kept.</li>
    </ul>`,
  },
  {
    id: 'report', icon: '🚩', title: 'Reporting a problem', tags: 'bug issue flag feedback',
    html: `<p>Flag a problem from the home screen, ☰ in a game, a card's details, or <b>🚩 Flag</b> on a Manual step. The card, the text and the last log lines are added for you. Flags stay on your phone until you tap <b>Send to the owner</b>.</p>`,
  },
  {
    id: 'keys', icon: '⌨️', title: 'On a computer', tags: 'keyboard shortcuts right click',
    html: `<p>Right-click a card for its menu. Press <kbd>?</kbd> in a game for all shortcuts.</p>
      <table class="keys"><tr><td><kbd>Space</kbd></td><td>Main button</td><td><kbd>Esc</kbd></td><td>Cancel</td></tr>
      <tr><td><kbd>Z</kbd></td><td>Undo</td><td><kbd>E</kbd></td><td>End turn</td></tr>
      <tr><td><kbd>A</kbd></td><td>Attack all</td><td><kbd>N</kbd></td><td>No attack</td></tr>
      <tr><td><kbd>1–9</kbd></td><td>Hand card</td><td><kbd>T</kbd></td><td>Tools</td></tr>
      <tr><td><kbd>G</kbd> / <kbd>X</kbd></td><td>Graveyard / exile</td><td><kbd>L</kbd></td><td>Log</td></tr></table>`,
  },
  {
    id: 'words', icon: '📖', title: "Words you'll see", tags: 'glossary terms definitions',
    html: `<dl class="gloss">
      <dt>Commander</dt><dd>Your leader card. Cast it from the command zone; it costs 2 more each time it returns there.</dd>
      <dt>Mana</dt><dd>What you spend to play cards. The game pays for you.</dd>
      <dt>Tap / untap</dt><dd>Turning a card sideways to use it. Your cards untap at the start of your turn.</dd>
      <dt>Power / toughness</dt><dd>4/3 deals 4 damage in combat and dies to 3 damage in one turn.</dd>
      <dt>Summoning sick</dt><dd>A new creature can't attack until your next turn (shown with a "z").</dd>
      <dt>Instant</dt><dd>A spell you can cast on anyone's turn.</dd>
      <dt>Token</dt><dd>A creature or object made by an effect, not a real card.</dd>
      <dt>Library / graveyard / exile</dt><dd>Draw pile / discard pile / removed from the game.</dd>
      <dt>Sacrifice</dt><dd>Put your own permanent into the graveyard.</dd>
      <dt>Mulligan</dt><dd>Shuffle your opening hand away and draw a new one.</dd>
      <dt>Goldfish</dt><dd>Practising against an opponent who does nothing.</dd>
      <dt>Precon</dt><dd>A ready-made deck sold by Wizards of the Coast.</dd>
    </dl>`,
  },
];
