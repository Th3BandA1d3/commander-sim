// v1.100: the Guide tab — an up-to-date, searchable breakdown of every part of the app.
// Each section is { id, icon, title, tags, html }. Beginner sections (start, card, words) come first (v1.102). `tags` are extra search words that aren't in the text.
// Keep this in step with README.md when features change.

import { sym } from './ui/dom.js';
import { PROGRESS } from './data/progress.js';

// v1.194: the order the Guide shows its sections in. Every section must be in exactly one group (a test checks).
export const GUIDE_GROUPS = [
  { id: 'new', icon: '🚀', title: 'New here?', ids: ['start', 'learn', 'card', 'words'] },
  { id: 'play', icon: '🎮', title: 'Playing', ids: ['modes', 'table', 'menu', 'auto', 'watch', 'online', 'gauntlet', 'styles', 'after'] },
  { id: 'decks', icon: '🃏', title: 'Your decks', ids: ['decks', 'edit', 'lab', 'reportcard'] },
  { id: 'app', icon: '⚙️', title: 'The app', ids: ['install', 'backup', 'look', 'report', 'keys', 'more'] },
];
const pct = Math.floor((100 * PROGRESS.legal[0]) / PROGRESS.legal[1]);

export const GUIDE = [
  {
    id: 'start', icon: '🚀', title: 'Quick start', tags: 'begin new first',
    html: `<p><b>What is this?</b> Commander is a popular way to play <i>Magic: The Gathering</i>, the card game. Each player has a 100-card deck led by one special card, the <b>commander</b>. Everyone starts with 40 life. Bring the other players to 0 and you win.</p><ol>
      <li><b>Never played Magic?</b> Tap 🎓 <b>Learn</b> on the home screen and start with a guided tutorial. Then read <b>How to read a card</b> and <b>Words you'll see</b> below. You can skip step 2.</li>
      <li><b>Already have a deck?</b> Go to the <b>Decks</b> tab and tap <b>Import list</b> to paste it in. See <b>Getting decks in</b> for other ways.</li>
      <li><b>Start a game:</b> tap ▶ <b>Play</b> at the bottom, pick your deck, choose 1–3 computer opponents and how hard they play, then tap <b>Start game</b>. No deck of your own? Pick one of the <b>Starter</b> decks in the list.</li>
      <li><b>Play a card:</b> cards that glow in your hand can be played now. Drag one onto the table, or tap it to see your options.</li>
      <li><b>Pay for it:</b> the app shows which lands it will use. Tap <b>Pay</b> to accept, or tap different lands first. (To skip this step, go to Settings → <b>Choose what taps for mana</b>.)</li>
      <li><b>Stop any time.</b> Games save themselves. Tap <b>Resume game</b> on the home screen to carry on.</li>
      <li><b>Back up your decks:</b> Settings → Back up your decks. Deleting the app deletes your decks.</li>
      <li><b>Want it on your phone like an app?</b> See <b>Add the app to your phone</b> under <b>The app</b> in this Guide.</li>
    </ol>`,
  },
  {
    // v1.108: how to put the app on a phone, tablet or computer.
    id: 'install', icon: '📲', title: 'Add the app to your phone', tags: 'install home screen iphone ipad ios android samsung chrome safari firefox edge computer mac windows desktop app icon pwa offline',
    html: `<p>Commander Realms runs in your web browser, but you can add it to your phone like a normal app. It then opens full screen from its own icon, and works without internet once it has loaded once. (A few things still need internet, like finding new cards and online play.) There's nothing to download from an app store.</p>
      <h4>iPhone or iPad</h4><ol>
      <li>Open the app's web address in <b>Safari</b>. (On newer iPhones, Chrome works too.)</li>
      <li>Tap the <b>Share</b> button: the square with an arrow pointing up. In Safari it's at the bottom of the screen; on an iPad, at the top.</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>. If you don't see it, tap <b>Edit Actions</b> at the bottom of the list to add it.</li>
      <li>Leave <b>Open as Web App</b> on if you see it, then tap <b>Add</b>. The icon appears on your home screen.</li>
      </ol>
      <p class="hint"><b>Important on iPhone and iPad:</b> the home-screen app keeps its own decks, separate from Safari. If you already made decks in Safari, first go to Settings → Back up your decks and save a backup file there. Then open the new icon and restore it in Settings → Back up your decks.</p>
      <h4>Android</h4><ol>
      <li>Open the app's web address in <b>Chrome</b>.</li>
      <li>Tap <b>⋮</b> (top right), then <b>Add to Home screen</b> or <b>Install app</b>. Chrome may also offer it by itself in a banner at the bottom.</li>
      <li>Tap <b>Install</b> (or <b>Add</b>). The icon appears on your home screen and in your app list.</li>
      </ol>
      <p class="hint"><b>Samsung Internet:</b> tap ☰ (bottom right), then <b>Add page to</b> → <b>Home screen</b>. <b>Firefox:</b> tap ⋮, then <b>Add to Home screen</b>.</p>
      <h4>Computer</h4><ul>
      <li><b>Chrome or Edge (Windows, Mac, Chromebook):</b> click the install icon at the right end of the address bar (a small screen with a down arrow), or open the ⋮ / … menu and choose <b>Install</b>. It opens in its own window.</li>
      <li><b>Safari on a Mac:</b> choose <b>File → Add to Dock</b>.</li>
      </ul>
      <h4>Good to know</h4><ul>
      <li><b>Updates are automatic.</b> If a change doesn't show up, close the app completely and open it again.</li>
      <li><b>Removing the icon deletes the decks inside it.</b> Back them up first: Settings → Back up your decks.</li>
      <li><b>Each phone has its own decks.</b> To move decks to another phone or browser, save a backup on one and restore it on the other.</li>
      </ul>`,
  },
  {
    id: 'card', icon: '🔎', title: 'How to read a card', tags: 'card parts name cost type text power toughness legendary color identity example',
    html: `<div class="cardex">
      <svg viewBox="0 0 250 350" class="cardsvg" role="img" aria-label="An example card, Thessa, Realm Warden, with its six parts numbered">
        <defs><linearGradient id="cf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4ecd2"/><stop offset="1" stop-color="#d9cba3"/></linearGradient>
          <linearGradient id="ca" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6d98a"/><stop offset=".55" stop-color="#7fb0d6"/><stop offset="1" stop-color="#3d5f8c"/></linearGradient></defs>
        <rect x="2" y="2" width="246" height="346" rx="14" fill="#151515"/>
        <rect x="12" y="12" width="226" height="326" rx="8" fill="url(#cf)"/>
        <rect x="18" y="18" width="214" height="26" rx="5" fill="#fbf6e6" stroke="#b9a777"/>
        <text x="26" y="36" font-family="Georgia,serif" font-size="13" font-weight="700" fill="#222">Thessa, Realm Warden</text>
        <g font-family="Georgia,serif" font-size="11" font-weight="700" text-anchor="middle">
          <circle cx="184" cy="31" r="8" fill="#cfc8c2"/><text x="184" y="35" fill="#222">2</text>
          <circle cx="203" cy="31" r="8" fill="#f8f2cf" stroke="#c9b97a"/><text x="203" y="35" fill="#8a6d10">☀</text>
          <circle cx="222" cy="31" r="8" fill="#f8f2cf" stroke="#c9b97a"/><text x="222" y="35" fill="#8a6d10">☀</text></g>
        <rect x="20" y="48" width="210" height="140" fill="url(#ca)" stroke="#b9a777"/>
        <path d="M60 188 L125 92 L190 188 Z" fill="#ffffff55"/><circle cx="125" cy="84" r="16" fill="#fff6d0"/>
        <path d="M95 188 q30 -60 60 0" fill="#2c4a6e99"/>
        <rect x="18" y="192" width="214" height="22" rx="5" fill="#fbf6e6" stroke="#b9a777"/>
        <text x="26" y="207" font-family="Georgia,serif" font-size="10.5" font-weight="700" fill="#222">Legendary Creature — Human Knight</text>
        <rect x="22" y="218" width="206" height="96" fill="#fbf6e6" stroke="#cdbf96"/>
        <text font-family="Georgia,serif" font-size="10" fill="#222"><tspan x="30" y="236" font-weight="700">Flying</tspan>
          <tspan x="30" y="254">Whenever another creature you</tspan><tspan x="30" y="267">control enters, put a +1/+1</tspan><tspan x="30" y="280">counter on it.</tspan>
          <tspan x="30" y="301" font-style="italic" fill="#666">"No one enters the realm unseen."</tspan></text>
        <rect x="182" y="304" width="50" height="26" rx="6" fill="#fbf6e6" stroke="#b9a777"/>
        <text x="207" y="322" font-family="Georgia,serif" font-size="14" font-weight="700" text-anchor="middle" fill="#222">3/4</text>
        <g font-family="Inter,sans-serif" font-size="11" font-weight="700" text-anchor="middle">
          ${[[14, 31, 1], [238, 14, 2], [100, 120, 3], [14, 203, 4], [14, 260, 5], [238, 304, 6]].map(([x, y, n]) => `<circle cx="${x}" cy="${y}" r="10" fill="#d8a842" stroke="#151515" stroke-width="2"/><text x="${x}" y="${y + 4}" fill="#151515">${n}</text>`).join('')}</g>
      </svg>
      <ol class="cardkey">
        <li><b>Name.</b> Two cards with the same name are the same card. A Commander deck can only have one of each (except basic lands).</li>
        <li><b>Mana cost.</b> What it costs to cast. This one needs 4 mana: any 2, plus 2 white (☀). The game pays it for you.</li>
        <li><b>Art.</b> Just the picture. Other printings of a card play exactly the same.</li>
        <li><b>Type line.</b> What kind of card it is. <b>Legendary Creature</b> means it can be your commander.</li>
        <li><b>Rules text.</b> What it does. Words in bold, like <b>Flying</b>, are keywords. Italic text at the bottom is just story.</li>
        <li><b>Power / toughness.</b> 3/4 deals 3 damage in combat and is destroyed once it takes 4 damage in one turn.</li>
      </ol>
    </div>
    <p class="hint">This is a made-up card, drawn for this guide. Press and hold any real card in the app to see it up close.</p>`,
  },
  {
    id: 'words', icon: '📖', title: "Words you'll see", tags: 'glossary terms definitions',
    html: `<p>Looking for one word? The <b>📖 Dictionary</b> has every turn step, keyword, counter and creature type. It's on the home screen and in the <b>☰</b> menu of a game. Or press and hold any card and tap one of the words under it. When you tap a card in a game, the underlined words work too.</p><h4>The basics</h4><dl class="gloss">
      <dt>Mana</dt><dd>The energy you spend to cast cards. It mostly comes from lands. Each turn you can play one land.</dd>
      <dt>Colors</dt><dd>White, blue, black, red and green. Each color has its own style, and its own mana symbol in card costs: ${['W', 'U', 'B', 'R', 'G'].map(sym).join(' ')} (W is white, U is blue, B is black, R is red, G is green). A number, like ${sym('2')}, means that much mana of any color. ${sym('T')} means "tap this card".</dd>
      <dt>Spell</dt><dd>Any card you cast. Lands aren't spells: you just play them.</dd>
      <dt>Permanent</dt><dd>A card that stays on the table after it's played: creatures, lands, artifacts, enchantments and planeswalkers.</dd>
      <dt>Creature</dt><dd>A card that can attack and block. Its power / toughness is in the bottom corner, like 3/4.</dd>
      <dt>Artifact</dt><dd>A magical object, such as a weapon or a mana-making rock. Usually colorless.</dd>
      <dt>Enchantment</dt><dd>A lasting magic effect that stays on the table.</dd>
      <dt>Enters</dt><dd>Arrives on the table. "When this enters…" happens once, right as it's played.</dd>
      <dt>Draw</dt><dd>Take the top card of your library into your hand. You draw one at the start of each turn.</dd>
      <dt>Instant</dt><dd>A spell you can cast at almost any time, even on an opponent's turn or in reply to their spell.</dd>
      <dt>Sorcery</dt><dd>A one-time spell you can only cast during your own turn, when nothing else is happening.</dd>
      <dt>Token</dt><dd>A creature or object an effect creates. It isn't a real card, and it disappears if it leaves the table.</dd>
    </dl>
    <h4>Your turn &amp; combat</h4><dl class="gloss">
      <dt>Tap / untap</dt><dd>Turning a card sideways shows it has been used this turn (to attack, or to make mana). All your cards turn back upright at the start of your turn.</dd>
      <dt>Summoning sickness</dt><dd>A creature can't attack or tap on the turn it arrives. The app marks it with a "z".</dd>
      <dt>Attack / block</dt><dd>You send creatures at an opponent. They can put their own creatures in the way to block.</dd>
      <dt>Keywords</dt><dd>Short names for common abilities. <b>Flying</b> can only be blocked by flying or reach creatures. <b>Trample</b> pushes extra damage through a blocker. <b>Haste</b> can attack straight away. Search the guide or hold a card to see more.</dd>
      <dt>Sacrifice</dt><dd>Putting one of your own permanents into your graveyard, usually to pay for something.</dd>
      <dt>Main phase</dt><dd>The part of your turn where you play lands and cast most spells. You get one before combat and one after.</dd>
      <dt>Lethal</dt><dd>Enough damage to knock a player out this turn.</dd>
    </dl>
    <h4>Kinds of cards players talk about</h4><dl class="gloss">
      <dt>Ramp</dt><dd>Cards that give you extra mana, so you can cast big cards sooner. A <b>mana creature</b> (like an Elf) is a creature that taps for mana.</dd>
      <dt>Card draw</dt><dd>Cards that let you draw extra cards.</dd>
      <dt>Removal</dt><dd>Cards that destroy or get rid of an opponent's card.</dd>
      <dt>Board wipe</dt><dd>A card that destroys lots of cards at once, often every creature on the table.</dd>
      <dt>Counterspell</dt><dd>A card that cancels a spell as it's being cast, so it does nothing.</dd>
      <dt>The stack</dt><dd>The waiting line for spells and abilities. The last one added happens first, which is how players respond to each other.</dd>
      <dt>Planeswalker</dt><dd>A powerful ally card with loyalty points. Each turn you can use one of its abilities. Attack it to knock off loyalty.</dd>
    </dl>
    <h4>Where cards go</h4><dl class="gloss">
      <dt>Library</dt><dd>Your face-down draw pile.</dd>
      <dt>Hand</dt><dd>The cards you've drawn and can cast.</dd>
      <dt>Battlefield</dt><dd>The table, where your permanents are.</dd>
      <dt>Graveyard</dt><dd>Your discard pile, face up. Used spells and destroyed cards go here.</dd>
      <dt>Exile</dt><dd>Removed from the game. Cards here usually don't come back.</dd>
      <dt>Command zone</dt><dd>Where your commander waits until you cast it.</dd>
    </dl>
    <h4>Commander rules</h4><dl class="gloss">
      <dt>Commander</dt><dd>The legendary creature your deck is built around. You can cast it from the command zone whenever you can afford it.</dd>
      <dt>Commander tax</dt><dd>Each time your commander goes back to the command zone, it costs 2 more to cast again.</dd>
      <dt>Color identity</dt><dd>Every mana symbol on your commander. Your other 99 cards can only use those colors.</dd>
      <dt>Commander damage</dt><dd>A player who takes 21 combat damage from one commander loses, even with life left.</dd>
      <dt>Singleton</dt><dd>Only one copy of each card in your deck, apart from basic lands.</dd>
      <dt>Life</dt><dd>Everyone starts at 40. Drop to 0 and you're out.</dd>
      <dt>Mulligan</dt><dd>Don't like your starting hand? Shuffle it back and draw a new one. Under Commander rules your first one is free.</dd>
      <dt>Precon</dt><dd>A ready-to-play Commander deck sold by Wizards of the Coast.</dd>
      <dt>Goldfish</dt><dd>Practising against an opponent who does nothing, to see how fast your deck works.</dd>
    </dl>`,
  },
  {
    id: 'decks', icon: '📥', title: 'Getting decks in', tags: 'import moxfield manabox archidekt arena mtgo csv camera scan edhrec scratch precon',
    html: `<p>All of these are on the <b>Decks</b> tab.</p><ul>
      <li><b>Import list:</b> paste a deck list, or open a file from a deck app such as ManaBox, Moxfield, Archidekt, MTG Arena or MTGO (CSV files work too).</li>
      <li><b>From scratch:</b> pick a commander, then add cards one at a time.</li>
      <li><b>From EDHREC:</b> EDHREC is a popular Commander website. This gives you its "average deck" for any commander: the cards most players use with it.</li>
      <li><b>📦 Precon:</b> a precon is a ready-made Commander deck sold in stores. Tap this, search by set, deck or commander, and tap one to save it to My decks. It starts with the art from the precon box; tap 🖼 <b>Deck art</b> on its page for the collector's edition art.</li>
      <li><b>Search / scan:</b> type a card's name, or tap 📷 to read the names of real cards with your camera (good light and little glare help). Tap ★ on the card you want as your commander, then <b>Save as deck</b>.</li>
      <li><b>Play a precon:</b> on the New game screen you can also play any precon without saving it, and save a copy if you like it.</li>
      <li><b>"No commander found"?</b> Open the deck and tap <b>Set commander</b>. You can only pick cards that are allowed to be a commander (usually legendary creatures).</li>
    </ul>`,
  },
  {
    id: 'edit', icon: '🗂️', title: 'Decks, binders & editing', tags: 'binder flip book art printing 100 cards sort drag delete duplicate',
    html: `<ul>
      <li><b>Edit cards:</b> open a deck, then tap ✎ <b>Edit cards</b>. Type a name to add a card; use − / + to change how many, or ✕ to remove it. <b>Edit as text</b> lets you change many cards at once. Cards you remove are listed, so you can put them back.</li>
      <li><b>100 cards exactly</b>, commander included (unless a card like Yorion changes it). A deck that's off shows its count in red and tells you how many to add or cut.</li>
      <li><b>Binders:</b> Decks tab → <b>＋ New binder</b>. Open a deck and tap 📁 <b>Binder</b> to file it. <b>⋯</b> renames, moves or deletes a binder.</li>
      <li><b>Arrange:</b> drag the ⠿ handle to move decks and binders, or tap <b>Sort decks</b>. Swipe a deck to the left to delete it.</li>
      <li><b>Flip-book:</b> tap 📖 to page through a binder or deck like a real card binder. Change its cover and page colors from its ⋯ menu.</li>
      <li><b>Other art:</b> many cards were printed more than once with different pictures. Press and hold a card, tap 🎨 <b>Other art</b>, pick one, then tap <b>Use this art in my deck</b>. Only the picture changes; the card plays the same.</li>
      <li><b>Deck art (precons):</b> precon decks start with the art from the precon box. On the deck's page (or in its flip book) tap 🖼 <b>Deck art</b> to switch every card to the <b>collector's edition</b> art, back to the <b>original precon art</b>, or to the <b>default art</b>. You can still change single cards with Other art.</li>
      <li><b>Duplicate</b> a deck from its page to try changes safely.</li>
    </ul>`,
  },
  {
    id: 'modes', icon: '🎮', title: 'Ways to play', tags: 'ai easy normal hard goldfish sitting duck sparring opponents',
    html: `<ul>
      <li>🎓 <b>Learn:</b> the best place to start. Beginner decks, simple strategy guides and step-by-step lessons.</li>
      <li>▶ <b>Play:</b> you against 1–3 computer opponents (the "AI"), set to <b>Easy</b>, <b>Normal</b> or <b>Hard</b>. They can use store-bought decks, popular decks from EDHREC, or your own.</li>
      <li><b>Goldfish — Sitting duck:</b> "goldfishing" means practising alone. This opponent does nothing, so you can see how fast your deck wins.</li>
      <li><b>Goldfish — Sparring partner:</b> a practice opponent that fights back a little: it destroys some of your cards, sometimes cancels a spell, may clear the whole board once, and deals more damage each turn.</li>
      <li>🏆 <b>Gauntlet:</b> take one deck through five games that get harder each time. See the <b>Gauntlet</b> section.</li>
      <li>👀 <b>Watch:</b> two to four computer players play each other while you watch and learn.</li>
      <li>🌐 <b>Play friends:</b> play online with one to three friends. The host decides whether computer players fill the open seats.</li>
    </ul>`,
  },
  {
    id: 'styles', icon: '🧠', title: 'AI play styles & difficulty', tags: 'aggro control politician balanced personality chatter table talk',
    html: `<p>When you set up a game, each computer opponent gets a <b>style</b> (how it likes to play) and a <b>difficulty</b> (how well it plays).</p><ul>
      <li>🔥 <b>Aggro:</b> plays lots of creatures and attacks every turn, going after whoever has the least life.</li>
      <li>🛡️ <b>Control:</b> keeps creatures back to block, and saves cards that destroy or cancel things for your best cards.</li>
      <li>🤝 <b>Politician:</b> teams up against whoever is winning, and remembers who attacked it.</li>
      <li>⚖️ <b>Balanced:</b> a mix of everything. 🎲 <b>Random</b> picks a style when the game starts.</li>
      <li><b>Easy</b> makes mistakes. <b>Normal</b> saves its removal (cards that destroy yours) for good targets and notices when it can win. <b>Hard</b> also keeps mana ready to cancel your spells, and attacks more.</li>
      <li><b>Table talk:</b> opponents react to big moments with speech bubbles. Turn it off in Settings → <b>AI table talk</b>.</li>
    </ul>`,
  },
  {
    id: 'table', icon: '🃏', title: 'Playing a game', tags: 'drag tap hold menu combat attack block undo zoom stack mana manual step',
    html: `<ul>
      <li><b>Stuck?</b> Tap 💡 <b>Hint</b>. The coach suggests a good move and explains why.</li>
      <li><b>Play a card:</b> cards that glow in your hand can be played now. Drag one onto your side of the table, or tap it and pick what to do.</li>
      <li><b>Read a card:</b> press and hold any card to see it large. If it has two sides, tap ⟲ to flip it.</li>
      <li><b>Card menu:</b> tap a card on the table to use its abilities, add counters or ability tokens (flying, haste, indestructible and more, for this turn or to stay), move it, and more. <b>Rulings</b> there shows official answers to common rules questions about it.</li>
      <li><b>See other players:</b> tap an empty spot on anyone's area to zoom in on it. Use the name buttons at the top to switch players, and <b>⊞ Table</b> to see everyone again.</li>
      <li><b>Attack:</b> tap your creatures to choose attackers, pick who they attack at the top, then confirm. A creature that arrived this turn can't attack yet (it shows a "z").</li>
      <li><b>Block:</b> when you're attacked, tap one of your creatures, then tap the attacker it should stand in front of.</li>
      <li><b>↶ Undo:</b> takes back moves from the main phase you're in now (the part of your turn where you play cards). Once you move on, those moves are locked in.</li>
      <li><b>When the game pauses with a card's text:</b> the app can't do that card's effect by itself yet. Do it with the buttons shown (or the card's menu, or ☰ → Tools), then tap <b>Done</b>.</li>
      <li><b>Tokens</b> (creatures made by other cards) appear by themselves. To make one by hand: ☰ → Tools → <b>Make tokens…</b></li>
      <li><b>Move a card by hand:</b> drag it onto Graveyard, Exile or Library, or onto another player to give it to them. Only needed when the pause above asks you to.</li>
      <li><b>Bigger view:</b> turn your phone sideways to see the whole table.</li>
      <li><b>Leave:</b> ☰ → <b>Save &amp; leave</b>, or just close the app. Your game is saved.</li>
    </ul>`,
  },
  {
    id: 'menu', icon: '☰', title: 'The ☰ menu in a game', tags: 'menu tools dictionary symbols undo log slant view animations speed unstick concede leave',
    html: `<p>Tap <b>☰</b> at the top left of any game.</p><ul>
      <li><b>📖 Dictionary:</b> look up any word: turn steps, color names like Naya and WUBRG, keywords, counters, tokens and creature types. <b>In this game</b> explains the words on the cards you can see. Spelling doesn't have to be perfect.</li>
      <li><b>🔣 Symbols:</b> what the glow, the letters and the small icons on the table mean.</li>
      <li><b>↶ Undo</b> and <b>📜 Game log:</b> take back a move, or read everything that has happened.</li>
      <li><b>🧰 Tools:</b> do something by hand, such as draw a card, make a token or search your library.</li>
      <li><b>View &amp; speed:</b> lean the table back with <b>Table slant</b>, turn <b>Animations</b> on or off, and set the <b>AI speed</b>.</li>
      <li><b>🔧 Unstick game:</b> gets the game moving again if nothing happens for a while. <b>🚩 Report an issue</b> tells us what went wrong.</li>
      <li><b>Save &amp; leave</b> keeps your game for later. <b>Concede</b> gives up.</li></ul>`,
  },
  {
    id: 'auto', icon: '⚙️', title: "What's automated", tags: 'rules engine keywords not modelled',
    html: `<p><b>The app follows the rules for you,</b> so you don't need to know them all to play. It handles:</p><ul>
      <li>The order of each turn, paying mana, life totals and who wins.</li>
      <li>Combat, including keywords like flying and trample.</li>
      <li>Commander rules: commander damage and commander tax (see <b>Words you'll see</b>).</li>
      <li>Card effects: about ${pct}% of all the cards allowed in Commander play completely by themselves (${PROGRESS.legal[0].toLocaleString('en-US')} cards), and so does every card in ${PROGRESS.precons[0]} of the ${PROGRESS.precons[1]} store-bought Commander decks. More are added every week.</li>
    </ul>
      <p><b>When a card isn't handled yet</b>, the game pauses and shows you its text so you can do it by hand (see <b>Playing a game</b>). This mostly happens with rare, complicated cards.</p>
      <p><b>Mulligans</b> (redrawing a starting hand you don't like): pick the rule in the New game screen. <b>Commander</b> rules give you one free redraw.</p>`,
  },
  {
    id: 'learn', icon: '🎓', title: 'Learn & tutorials', tags: 'beginner starter foundations guide tutorial',
    html: `<ul>
      <li><b>Start here if you've never played.</b> Tap 🎓 <b>Learn</b> on the home screen.</li>
      <li><b>Guided tutorials:</b> a practice game where a box tells you what to do and why, and the card to tap glows. Do these first. Finished ones get a ✓.</li>
      <li><b>Starter decks:</b> five simple beginner decks, one per color, each with a short guide to how it wins.</li>
      <li><b>Learning game:</b> play a starter deck against an Easy opponent or a practice opponent, with 💡 hints and tips turned on.</li>
    </ul>`,
  },
  {
    id: 'gauntlet', icon: '🏆', title: 'Gauntlet', tags: 'ladder score boss run',
    html: `<p>A challenge for one deck: five games in a row, each harder than the last. It starts against 1 easy opponent and ends at the Boss table with 3 hard ones.</p><ul>
      <li><b>Win</b> to move up to the next game.</li>
      <li><b>Lose</b> and you can replay that game once. A second loss ends the run.</li>
      <li><b>Score:</b> each win is worth 100 × the game number, plus bonus points for winning quickly and with lots of life left. Your best score for each deck is saved.</li>
      <li>Leaving a Gauntlet game in the middle counts as a loss.</li>
    </ul>`,
  },
  {
    id: 'watch', icon: '👀', title: 'Watch', tags: 'spectate auto play step by step summary',
    html: `<p>Choose two, three or four computer players, pick a deck for each, and watch them play. It's a good way to see how a game flows.</p><ul>
      <li><b>Three or four players:</b> tap a player to zoom in on their board, then <b>⊞ Table</b> to see everyone again.</li>
      <li><b>Auto-play:</b> the game plays itself, from half speed to 4× speed. Pause to see a summary so far.</li>
      <li><b>Step by step:</b> stops before every choice, shows what the computer decided, and waits for you to tap <b>Next</b>.</li>
    </ul>`,
  },
  {
    id: 'online', icon: '🌐', title: 'Friends & online play', tags: 'friend invite host join code multiplayer pvp nostr',
    html: `<ul>
      <li><b>Get online:</b> pick a player name and tap <b>Go online</b>.</li>
      <li><b>Add friends:</b> search for their name and tap ☆. A green dot means they're online now; tap <b>Invite</b> to ask them to play.</li>
      <li><b>Or use a code:</b> everyone picks a deck. One player taps <b>Host a game</b> and sends the 5-letter code or invite link. Up to three others tap <b>Join a game</b> and enter it.</li>
      <li><b>Dropped out, or stopping for today?</b> Open the app again and tap <b>Resume duel</b> (host) or <b>Rejoin duel</b> (guests) on the home screen. You get your own seat back.</li>
      <li><b>Computer players:</b> if fewer than four people join, the host decides whether computer players fill the open seats. Games with 3 or 4 people are in beta.</li>
      <li><b>Host, keep the app open.</b> The game runs on the host's phone. If someone loses connection, their seat waits for them, or the host can let a computer player take over until they're back.</li>
      <li><b>Can't connect?</b> All phones need the same app version. Close the app fully and open it again to update.</li>
    </ul>`,
  },
  {
    id: 'lab', icon: '🔬', title: 'Deck Lab', tags: 'analysis curve bracket game changers opening hand test win rate goldfish statistics',
    html: `<p>Checks how well a deck is built. Open a deck and tap <b>Deck Lab</b>.</p><ul>
      <li><b>Overview:</b> shows how many cheap and expensive cards you have (the "mana curve"). It also counts cards that give extra mana, draw cards, destroy opponents' cards, or clear the board, and compares them with a typical good deck. Then it guesses the deck's <b>bracket</b>: how strong it is, from 1 (casual) to 5 (most powerful).</li>
      <li><b>Opening hands:</b> deal yourself practice starting hands, or let it deal 10,000 to see how often a hand is worth keeping and how often you'll have a land to play each turn.</li>
      <li><b>Test:</b> plays 10–100 quick games by itself. It shows how fast the deck can win alone, or how often it beats 3 computer decks, plus your most useful cards and the ones that often got stuck in your hand.</li>
      <li><b>Report card:</b> see <b>Deck Report Card</b> below.</li>
      <li><b>History:</b> your wins, losses and past tests.</li>
    </ul>`,
  },
  {
    id: 'reportcard', icon: '📝', title: 'Deck Report Card', tags: 'report card grade mana screw flood commander dead cards win rate personality test',
    html: `<p>Grades your deck from A to F. Open a deck, tap <b>Deck Lab</b>, then the <b>Report card</b> tab. Pick 50 or 100 games and tap <b>Make report card</b>. The computer plays your deck against three opponents (the ones picked on the Test tab), and the games run in the background, so you can keep using your phone. Tap <b>Cancel</b> to stop early. Your last report card stays saved on this phone with its date.</p><ul>
      <li><b>Mana:</b> how often you were <b>short on lands</b> (2 or fewer lands when your 4th turn starts, or missing 2 land plays in your first 5 turns) and how often you were <b>flooded</b> (7 or more lands but only 1–2 spells in hand on turn 6).</li>
      <li><b>Commander:</b> the average turn your commander was first cast, and how often it was never cast.</li>
      <li><b>Dead cards:</b> cards you drew in several games but never cast. These are the first cards to think about swapping out.</li>
      <li><b>Win rate:</b> how often the deck won. With 4 players, winning 1 game in 4 (25%) is an even share. You also see your record against each computer personality: Balanced, Aggro, Control and Politician.</li>
      <li><b>Grades:</b> A is great, C is average, F needs work. Each row has one tip, and the overall grade tells you what to fix first. The computer plays your deck, so the grades measure the deck and the computer's play together.</li>
    </ul>`,
  },
  {
    id: 'after', icon: '📊', title: 'Recaps & achievements', tags: 'mvp summary share chart achievements goals',
    html: `<ul>
      <li><b>Recap:</b> after each game you get a summary: a chart of everyone's life, where you finished, the spells you cast, and your <b>MVP card</b> (the card that helped most). Tap <b>Share recap</b> to send it to someone.</li>
      <li><b>Achievements:</b> goals to aim for, like your first win, or making 60 tokens in one game. They're checked after every game. See them on the home screen.</li>
    </ul>`,
  },
  {
    id: 'look', icon: '🎨', title: 'Settings', tags: 'make it yours customise customize theme dark light custom playmat sleeves animations settings art data speed coach hint table talk flip-book instants mana manual pay',
    html: `<p>Everything here is in the ⚙️ <b>Settings</b> tab. Tap a heading to open it, and tap <b>Save</b> when you've changed something.</p>
      <h4>Name &amp; theme</h4><ul>
      <li><b>Theme:</b> Dark, Light, or Custom. Custom lets you pick your own colors, or start from a ready-made preset.</li>
      <li><b>Holiday looks:</b> around big US holidays the home screen gets decorations, a holiday playmat you can choose to use, and a challenge. It all goes away by itself afterwards. Turn it off here if you don't want it.</li>
    </ul>
      <h4>Table &amp; cards</h4><ul>
      <li><b>Table slant:</b> Flat looks straight down. Gentle and Steep lean the table back, so your side is closest. You can also switch it during a game from the ☰ menu.</li>
      <li><b>Playmat:</b> the table your cards sit on. When you play a friend online, each of you keeps your own playmat and sleeves, and you see each other's.</li>
      <li><b>Card sleeves:</b> the color on the back of your cards. Each opponent gets a different color, so you can tell whose cards are whose.</li>
      <li><b>Card art:</b> turn off to show cards without pictures and use less mobile data.</li>
      <li><b>Flip-book view:</b> turn off if you'd rather see decks and binders as a plain list.</li>
    </ul>
      <h4>Speed, animations &amp; hints</h4><ul>
      <li><b>AI speed:</b> how quickly computer players take their turns.</li>
      <li><b>Animations:</b> turn off to make games faster. <b>Shuffle animation</b> is the card-shuffling effect; it's also off when Animations are off.</li>
      <li><b>Coach:</b> shows the 💡 <b>Hint</b> button in games.</li>
      <li><b>AI table talk:</b> speech bubbles from opponents.</li>
      <li><b>Choose what taps for mana:</b> who picks which lands (and other mana cards) to use when you pay.
        <ul><li><i>Every time I pay</i> (the default): the app suggests a choice and you confirm or change it.</li>
        <li><i>Only when a creature would tap</i>: you're only asked when paying would tap a creature, sacrifice a card or cost life.</li>
        <li><i>Never</i>: the app always picks for you.</li></ul></li>
      <li><b>Stop for my instants:</b> the game waits for you when you have an instant (a spell you can cast on other players' turns) in your hand.</li>
      <li><b>Auto command zone:</b> if your commander would die or be removed, it goes back to the command zone without asking.</li>
      <li><b>Manual steps on my cards / on AI cards:</b> what happens when a card's effect isn't handled by the app. Pause and show the text, just show a notice, or (for AI cards) ignore it.</li>
    </ul>`,
  },
  {
    id: 'backup', icon: '💾', title: 'Back up your decks', tags: 'save restore gist github file repair',
    html: `<ul>
      <li><b>Your decks live only on this phone.</b> Deleting the app deletes them, so back them up.</li>
      <li><b>Back up:</b> go to <b>Settings</b> and open <b>💾 Back up your decks</b>. Save a backup file to keep somewhere safe, or, if you have a GitHub account, connect it so <b>Back up now</b> saves a private copy you can restore later.</li>
      <li><b>App won't start?</b> Tap <b>Repair and reload</b> on the loading screen. Your decks are kept.</li>
    </ul>`,
  },
  {
    id: 'report', icon: '🚩', title: 'Reporting a problem', tags: 'bug issue flag feedback',
    html: `<p>Something wrong or confusing? Flag it so it can be fixed.</p><ul>
      <li><b>Where:</b> tap 🚩 on the home screen, ☰ in a game, a card's details, or a paused card's text.</li>
      <li><b>What's added:</b> the card, what happened and the last few moves are filled in for you. Just add a sentence about what went wrong.</li>
      <li><b>Sending:</b> flags stay on your phone until you send them: tap <b>Send to the owner now</b>, or send them later from Settings.</li>
    </ul>`,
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
    id: 'more', icon: '🔗', title: 'Learn more about Magic', tags: 'links rules website wizards edhrec wiki official tutorial',
    html: `<p>These sites explain Magic and Commander in full. They open in your browser.</p>
      <div class="glinks">
        <a href="https://magic.wizards.com/en/how-to-play" target="_blank" rel="noopener"><b>How to Play Magic</b><small>Wizards of the Coast · official beginner guide: reading cards, card types, turns, combat and every keyword</small></a>
        <a href="https://magic.wizards.com/en/formats/commander" target="_blank" rel="noopener"><b>The Commander format</b><small>Wizards of the Coast · official Commander rules and the power-level brackets</small></a>
        <a href="https://edhrec.com/articles/how-to-build-a-commander-deck" target="_blank" rel="noopener"><b>How to build a Commander deck</b><small>EDHREC · lands, ramp, card draw and removal explained for new deckbuilders</small></a>
        <a href="https://mtg.wiki/page/Commander_(format)" target="_blank" rel="noopener"><b>Commander on the MTG Wiki</b><small>MTG Wiki · the format's full rules, history and banned list in detail</small></a>
      </div>`,
  },
];
