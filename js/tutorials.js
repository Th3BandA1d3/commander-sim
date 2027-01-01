// Guided Learn tutorials: data only. The plan for all five starters is docs/learn-tutorials.md.
// All five are built: white (Calling All Angels), blue (Keen Engineering, v1.102), black (Wretched Ranks), red (Reign of Dragons)
// and green (Tramplesaurus Rex).
//
// A tutorial is a real 1v1 game against a scripted "Practice partner". Both libraries are stacked (top card first;
// the first 7 are the opening hand) and you go first. "round" is your turn number (your turnsTaken); the partner's
// turn N comes right after your turn N.
//
// Your steps: { round, ph, act, hint, why, hl, done }
//   ph:   'main1' | 'main2' (your main phases) | 'attack' | 'respond' (an opponent's spell is on the stack)
//   act:  what the step suggests, used for highlights, targets and the test autopilot:
//         { land }, { cast, targets: [name | 'partner'] }, { activate, sac, targets }, { attack: [names] | 'all', not: [names] },
//         { respond: { activate, sac } | { cast } | { pass: true }, to: spellName }, { pass: true };
//         { activate, tap: [names] } picks which artifacts pay a "tap N untapped artifacts" cost (Whirler Rogue)
//   hl:   highlights — 'hand:Name', 'cz:Name', 'bf:Name', 'opp:Name', 'player:partner', 'btn:pass|attack|attackall'
//   done: (s) => true when the step is met (main-phase steps only; checked against the game state, not your clicks)
// Partner script: partner[round] = [{ land | cast, target, say }], plus instants: [{ round, when: 'combat', cast, target, say }]
// keyed by YOUR round (they happen on your turn), blocks: [{ round, blocker, attacker, say }] keyed by YOUR round, and
// attacks: [{ round, attackers: [names], say }] keyed by the PARTNER's round (dropped if they could threaten lethal).
// A 'block' step (ph: 'block', act: { block: [[blocker, attacker]] }) guides your blocks on the partner's turn N (round N).

// v1.109: tokens have two names. Offline the game builds "Thopter Token"; online it uses Scryfall's official token,
// named just "Thopter". The scripts say "Thopter Token", so every name check in the tutorial goes through nameIs.
const bare = (x) => String(x || '').replace(/ token$/i, '');
export const nameIs = (c, name) => { const d = c?.def || c; if (!d?.name) return false; return d.name === name || (!!(d.isTokenDef || c?.isToken) && bare(d.name) === bare(name)); };
const n = (s, name, who = s.me) => who.battlefield.filter((c) => nameIs(c, name)).length;
const lands = (s, who = s.me) => who.battlefield.filter((c) => s.g.isLand(c)).length;
const inHand = (s, name) => s.me.hand.some((c) => nameIs(c, name));

export const TUTORIALS = {
  white: {
    key: 'white', title: 'Angels in the air', winRound: 6,
    player: {
      hand: ['Plains', 'Plains', 'Plains', 'Segovian Angel', 'Youthful Valkyrie', 'Dazzling Angel', 'Swords to Plowshares'],
      top: ['Plains', 'Plains', 'Lyra Dawnbringer', 'Plains', 'Plains', 'Plains'],
    },
    partner: {
      name: 'Practice partner', deckName: 'Grove Guardians', commander: null, basic: 'Forest',
      hand: ['Forest', 'Forest', 'Forest', 'Llanowar Elves', 'Grizzly Bears', 'Giant Spider', 'Centaur Courser'],
      script: {
        1: [{ land: 'Forest' }, { cast: 'Llanowar Elves', say: 'Your partner played a Forest and Llanowar Elves, a creature that makes mana.' }],
        2: [{ land: 'Forest' }, { cast: 'Grizzly Bears', say: 'Your partner cast Grizzly Bears, a 2/2. It can\'t block flyers.' }],
        3: [{ land: 'Forest' }, { cast: 'Giant Spider', pause: true, say: 'Your partner cast Giant Spider, a 2/4 with reach: it can block flyers.' }],
        4: [{ land: 'Forest' }, { cast: 'Centaur Courser', say: 'Your partner cast Centaur Courser, a 3/3.' }],
        5: [{ land: 'Forest' }],
      },
      instants: [],
      // Scripted attacks, keyed by the PARTNER's round.
      attacks: [{ round: 3, attackers: ['Grizzly Bears'], say: 'Your partner is attacking with Grizzly Bears.' }],
    },
    intro: {
      plan: 'Your deck is full of flying Angels. Your commander Giada makes every new Angel enter bigger: one extra +1/+1 counter for each Angel you already have. Play an Angel almost every turn, attack in the air where ground creatures can\'t block, and finish with Lyra Dawnbringer.',
      learn: ['Lands, mana and casting spells', 'Your commander and the command zone', 'Summoning sickness, phases and attacking', 'Flying, vigilance and blocking', 'Triggered abilities and removal'],
    },
    steps: [
      { lesson: 1, round: 1, ph: 'main1', act: { land: 'Plains' }, hint: 'Play a land — tap the Plains in your hand. You can play one land each turn.', why: 'Lands make mana, and mana pays for spells. Most turns you\'ll want to play a land first, so you have as much mana as possible.', hl: ['hand:Plains'], done: (s) => lands(s) >= 1 },
      { lesson: 1, round: 1, ph: 'main1', act: { cast: 'Segovian Angel' }, hint: 'Now cast Segovian Angel. It costs {W}: one white mana from your Plains.', why: 'The symbols in the top corner are the cost. {W} means one white mana. A Plains makes exactly that. The game taps the land for you.', hl: ['hand:Segovian Angel'], done: (s) => n(s, 'Segovian Angel') >= 1 || !inHand(s, 'Segovian Angel'),
        after: 'Segovian Angel is on the battlefield. The 1/1 on a creature is power/toughness: 1 power is the damage it deals in a fight, 1 toughness is the damage it can take before it\'s destroyed. It can attack next turn.', afterWhen: (s) => n(s, 'Segovian Angel') >= 1, afterHl: ['bf:Segovian Angel'] },
      { round: 2, ph: 'main1', act: { land: 'Plains' }, hint: 'Play your Plains.', why: 'One land a turn, every turn you can.', hl: ['hand:Plains'], done: (s) => lands(s) >= 2 },
      { lesson: 2, round: 2, ph: 'main1', act: { cast: 'Giada, Font of Hope' }, hint: 'Your commander, Giada, waits in the Commander slot. Tap her to cast her for {1}{W}.', why: 'Your commander starts in the command zone, not your deck, so you can always cast it. If it ever dies or is exiled, you may put it back there and cast it again for {2} more each time (commander tax).', hl: ['cz:Giada, Font of Hope'], done: (s) => n(s, 'Giada, Font of Hope') >= 1 },
      { lesson: 3, round: 2, ph: 'attack', act: { attack: ['Segovian Angel'] }, hint: 'Tap Segovian Angel to choose it as an attacker. Giada just arrived, so she waits.', why: 'A new creature can\'t attack the turn it arrives (summoning sickness), but it can block. Segovian Angel has been here since your last turn, so it can attack. It has flying: only creatures with flying or reach can block it.', hl: ['bf:Segovian Angel', 'btn:attack'],
        after: 'Nobody could block it, so your partner took 1 damage: 40 life became 39. Everyone starts at 40 life, and you win by bringing your partner to 0.', afterWhen: (s) => s.opp.life < 40 },
      { round: 3, ph: 'main1', act: { land: 'Plains' }, hint: 'Play a Plains.', why: 'Three lands: enough for Youthful Valkyrie with mana to spare.', hl: ['hand:Plains'], done: (s) => lands(s) >= 3 },
      { round: 3, ph: 'main1', act: { cast: 'Youthful Valkyrie' }, hint: 'Cast Youthful Valkyrie. Then look at it: Giada makes it enter bigger.', why: 'Giada gives each new Angel one +1/+1 counter for each Angel you already control. You have two (Segovian Angel and Giada), so Valkyrie enters as a 3/5.', hl: ['hand:Youthful Valkyrie'], done: (s) => n(s, 'Youthful Valkyrie') >= 1 || !inHand(s, 'Youthful Valkyrie'),
        after: 'See Youthful Valkyrie? It\'s printed as a 1/3 but entered as a 3/5. Giada gave it one +1/+1 counter for each Angel you already had: Segovian Angel and Giada herself.', afterWhen: (s) => n(s, 'Youthful Valkyrie') >= 1, afterHl: ['bf:Youthful Valkyrie'] },
      { lesson: 4, round: 3, ph: 'attack', act: { attack: ['Segovian Angel', 'Giada, Font of Hope'] }, hint: 'Attack with Segovian Angel and Giada. Vigilance means they don\'t tap.', why: 'Vigilance: attacking doesn\'t tap this creature, so it can still block on your partner\'s turn. Your partner has no flyers or reach, so nothing can block them.', hl: ['bf:Segovian Angel', 'bf:Giada, Font of Hope', 'btn:attack'] },
      { lesson: 4, round: 3, ph: 'block', act: { block: [['Youthful Valkyrie', 'Grizzly Bears']] }, hint: 'Block! Tap Youthful Valkyrie first: it\'s the creature that will block.', why: 'Valkyrie is a 3/5. It deals 3 damage to the 2/2 Bears (enough to destroy them) and takes only 2. A creature can block even on the turn it arrived.', hl: ['bf:Youthful Valkyrie', 'opp:Grizzly Bears', 'btn:block'],
        after: 'Nice block! Valkyrie dealt 3 damage to Grizzly Bears, more than its 2 toughness, so the Bears were destroyed. The Bears dealt 2 back, less than Valkyrie\'s 5 toughness, so it survived.', afterWhen: (s) => !n(s, 'Grizzly Bears', s.opp) },
      { round: 4, ph: 'main1', act: { land: 'Plains' }, hint: 'Play a Plains.', why: 'Four lands: {W} for Swords and {2}{W} for Dazzling Angel.', hl: ['hand:Plains'], done: (s) => lands(s) >= 4 },
      { lesson: 5, round: 4, ph: 'main1', act: { cast: 'Swords to Plowshares', targets: ['Giant Spider'] }, hint: 'Giant Spider has reach, so it can block your flyers. Cast Swords to Plowshares on it.', why: 'Reach lets a creature block flyers. Swords exiles it for just {W}; your partner gains 2 life (its power). That\'s a small price for clearing the way. This is removal: cards that deal with an opponent\'s creature.', hl: ['hand:Swords to Plowshares', 'opp:Giant Spider'], done: (s) => !n(s, 'Giant Spider', s.opp) || !inHand(s, 'Swords to Plowshares'),
        after: 'Giant Spider is exiled: removed from the game. Your partner gained 2 life (its power), but now nothing on their side can block your flyers.', afterWhen: (s) => !n(s, 'Giant Spider', s.opp) },
      { lesson: 5, round: 4, ph: 'main1', act: { cast: 'Dazzling Angel' }, hint: 'Cast Dazzling Angel. Three Angels already, so it gets three counters, and Valkyrie grows too.', why: 'Dazzling Angel enters as a 5/6 (2/3 + 3 counters). Youthful Valkyrie\'s ability triggers: another Angel entered, so it gets a +1/+1 counter (4/6). A triggered ability starts with "Whenever…".', hl: ['hand:Dazzling Angel'], done: (s) => n(s, 'Dazzling Angel') >= 1 || !inHand(s, 'Dazzling Angel'),
        after: 'Two things happened. Dazzling Angel entered as a 5/6 (three counters from Giada). And Youthful Valkyrie\'s ability triggered because another Angel entered: it got a +1/+1 counter and is now a 4/6.', afterWhen: (s) => n(s, 'Dazzling Angel') >= 1 && !s.g.stack.length, afterHl: ['bf:Dazzling Angel', 'bf:Youthful Valkyrie'] },
      { round: 4, ph: 'attack', act: { attack: ['Segovian Angel', 'Giada, Font of Hope', 'Youthful Valkyrie'] }, hint: 'Attack with your three flyers that have been here since last turn.', why: 'Dazzling Angel is new this turn (summoning sick). 1 + 2 + 4 = 7 damage.', hl: ['bf:Segovian Angel', 'bf:Giada, Font of Hope', 'bf:Youthful Valkyrie', 'btn:attack'] },
      { round: 5, ph: 'main1', act: { land: 'Plains' }, hint: 'Play a Plains, then tap Go to combat: attack first this turn.', why: 'There are two main phases: one before combat and one after. You\'ll cast Lyra in the second one.', hl: ['hand:Plains'], done: (s) => lands(s) >= 5 },
      { round: 5, ph: 'attack', act: { attack: 'all' }, hint: 'Attack with all four Angels (tap All). You\'ll cast Lyra after combat.', why: 'Giada has vigilance, so she stays untapped after attacking. 1 + 2 + 4 + 5 = 12 damage.', hl: ['btn:attackall', 'btn:attack'] },
      { round: 5, ph: 'main2', act: { cast: 'Lyra Dawnbringer' }, hint: 'Now cast Lyra Dawnbringer. She enters with 4 counters and makes every other Angel bigger.', why: 'Lyra enters as a 9/9 (four Angels already). Valkyrie triggers again (+1 counter), and Dazzling Angel gains you 1 life. Lyra gives your other Angels +1/+1 and lifelink: damage they deal also gains you that much life.', hl: ['hand:Lyra Dawnbringer'], done: (s) => n(s, 'Lyra Dawnbringer') >= 1 || !inHand(s, 'Lyra Dawnbringer'),
        after: 'Lyra is a 9/9, and every other Angel just got +1/+1 and lifelink. Next turn, all that damage also gains you life.', afterWhen: (s) => n(s, 'Lyra Dawnbringer') >= 1 && !s.g.stack.length, afterHl: ['bf:Lyra Dawnbringer'] },
      { round: 6, ph: 'main1', act: { land: 'Plains' }, hint: 'Play a Plains.', why: 'One land a turn, every turn you can.', hl: ['hand:Plains'], done: (s) => lands(s) >= 6 },
      { round: 6, ph: 'attack', act: { attack: 'all' }, hint: 'Attack with every Angel. Your partner can\'t block flyers — this is the winning attack.', why: 'Segovian 2 + Giada 3 + Valkyrie 6 + Dazzling 6 + Lyra 9 = 26 damage, and lifelink gains you 26.', hl: ['btn:attackall', 'btn:attack'] },
    ],
    recap: {
      title: 'You won! Angels in the air.',
      points: [
        'You played a land each turn and used it to cast spells. {W} needs white mana, {1} can be any mana.',
        'Your commander lives in the command zone. Recasting it costs {2} more each time.',
        'New creatures can\'t attack right away (summoning sickness), but they can block.',
        'Flyers can only be blocked by flying or reach creatures, so you removed the Spider with Swords to Plowshares.',
        'Giada made each new Angel bigger, and Lyra turned your team into a lifelinking air force.',
      ],
      plan: 'Cast Giada early, add an Angel every turn, attack in the air, and keep removal for blockers that can reach your flyers. Board wipes like Day of Judgment hit your Angels too, so only use them when you\'re behind.',
    },
  },
  blue: {
    key: 'blue', title: 'Thopter swarm', winRound: 7,
    player: {
      hand: ['Island', 'Island', 'Sol Ring', 'Mind Stone', 'Silver Myr', 'Master of Etherium', 'Counterspell'],
      top: ['Island', 'Island', 'Chief of the Foundry', 'Island', 'Whirler Rogue', 'Island', 'Island'],
    },
    partner: {
      name: 'Practice partner', deckName: 'Goblin Gang', commander: null, basic: 'Mountain',
      hand: ['Mountain', 'Mountain', 'Mountain', 'Goblin Piker', 'Volcanic Hammer', 'Flametongue Kavu', 'Hill Giant'],
      script: {
        1: [{ land: 'Mountain', say: 'Your partner played a Mountain.' }],
        2: [{ land: 'Mountain' }, { cast: 'Goblin Piker', say: 'Your partner is casting Goblin Piker, a 2/1 that can\'t block.' }],
        3: [{ land: 'Mountain' }, { cast: 'Volcanic Hammer', target: 'Thopter Token', say: 'Your partner is casting Volcanic Hammer at one of your Thopters.' }],
        4: [{ land: 'Mountain' }, { cast: 'Flametongue Kavu', say: 'Your partner is casting Flametongue Kavu. When it enters, it deals 4 damage to one of your creatures!' }],
        5: [{ land: 'Mountain' }, { cast: 'Hill Giant', say: 'Your partner is casting Hill Giant, a 3/3. It can\'t block flyers.' }],
      },
      instants: [],
    },
    intro: {
      plan: 'Your commander Sai makes a 1/1 flying Thopter every time you cast an artifact. Cheap artifacts build your army, and Master of Etherium grows with every artifact you have. Blue also has counterspells: keep mana open on your partner\'s turn to stop the one spell that would hurt you.',
      learn: ['Mana rocks: artifacts that make mana', 'Triggered abilities and the stack', 'Responding to your partner\'s spells (and when not to)', 'Counterspell and keeping mana open', 'Activated abilities and artifact synergy'],
    },
    steps: [
      { lesson: 1, round: 1, ph: 'main1', act: { land: 'Island' }, hint: 'Play an Island — tap it in your hand. You can play one land each turn.', why: 'Lands make mana, and mana pays for spells. {U} is blue mana, and an Island makes one.', hl: ['hand:Island'], done: (s) => lands(s) >= 1 },
      { lesson: 1, round: 1, ph: 'main1', act: { cast: 'Sol Ring' }, hint: 'Cast Sol Ring. It costs {1}, so your Island pays for it.', why: 'A number in a cost, like {1}, can be paid with any kind of mana. Sol Ring is a "mana rock": an artifact that makes mana. It adds two colourless mana ({C}{C}) every turn.', hl: ['hand:Sol Ring'], done: (s) => n(s, 'Sol Ring') >= 1 || !inHand(s, 'Sol Ring') },
      { round: 1, ph: 'main1', act: { cast: 'Mind Stone' }, hint: 'Now cast Mind Stone. Sol Ring pays for it straight away.', why: 'Creatures have "summoning sickness": they can\'t attack or tap until your next turn. Artifacts that aren\'t creatures don\'t, so a mana rock can make mana the turn it arrives. One land on turn 1, and you already have four mana for next turn.', hl: ['hand:Mind Stone'], done: (s) => n(s, 'Mind Stone') >= 1 || !inHand(s, 'Mind Stone') },
      { round: 2, ph: 'main1', act: { land: 'Island' }, hint: 'Play your Island.', why: 'One land a turn, every turn you can.', hl: ['hand:Island'], done: (s) => lands(s) >= 2 },
      { round: 2, ph: 'main1', act: { cast: 'Sai, Master Thopterist' }, hint: 'Cast your commander, Sai, from the Commander slot. It costs {2}{U}.', why: 'Your commander starts in the command zone, so you can always cast it. Sai makes a 1/1 flying Thopter whenever you cast an artifact, so cast Sai first, then your artifacts.', hl: ['cz:Sai, Master Thopterist'], done: (s) => n(s, 'Sai, Master Thopterist') >= 1 },
      { lesson: 2, round: 2, ph: 'main1', act: { cast: 'Silver Myr' }, hint: 'Cast Silver Myr. Sai\'s trigger happens first: you get a Thopter, then Silver Myr arrives.', why: 'Casting an artifact triggers Sai. The trigger goes on "the stack" on top of Silver Myr. The stack works like a pile of plates: the top one happens first, so you get the Thopter, then Silver Myr arrives.', hl: ['hand:Silver Myr'], done: (s) => n(s, 'Silver Myr') >= 1 || !inHand(s, 'Silver Myr') },
      { round: 3, ph: 'main1', act: { land: 'Island' }, hint: 'Play an Island.', why: 'Three Islands: enough blue to keep Counterspell ready.', hl: ['hand:Island'], done: (s) => lands(s) >= 3 },
      { round: 3, ph: 'main1', act: { cast: 'Master of Etherium' }, hint: 'Cast Master of Etherium. The game pays with Sol Ring first, so two Islands stay free for Counterspell.', why: 'Counterspell costs {U}{U}: you need two untapped Islands on your partner\'s turn. Sol Ring only makes colourless mana, so it pays the {2} and one Island pays the {U}. Master counts your artifacts (it\'s 6/6 now, with another Thopter from Sai) and makes your other artifact creatures +1/+1.', hl: ['hand:Master of Etherium'], done: (s) => n(s, 'Master of Etherium') >= 1 || !inHand(s, 'Master of Etherium') },
      { round: 3, ph: 'attack', act: { attack: ['Thopter Token'] }, hint: 'Attack with the glowing Thopter: it\'s been here since last turn. Master makes it a 2/2.', why: 'Goblins can\'t block flyers. The new Thopter and Master just arrived, so they wait (summoning sickness). Master stays home this turn anyway.', hl: ['bf:Thopter Token', 'btn:attack'] },
      { lesson: 3, round: 3, ph: 'respond', to: 'Volcanic Hammer', act: { respond: { pass: true } }, hint: 'You could counter this — but don\'t. Tap Continue and let it happen.', why: 'When your partner casts a spell, you get a chance to respond. Continue lets it resolve. A Thopter is easy to replace, and you only have one Counterspell. Save it for a spell that really hurts.', hl: ['btn:pass'] },
      { round: 4, ph: 'main1', act: { land: 'Island' }, hint: 'Play an Island.', why: 'Four Islands. You\'ll keep them all untapped this turn.', hl: ['hand:Island'], done: (s) => lands(s) >= 4 },
      { lesson: 4, round: 4, ph: 'main1', act: { cast: 'Chief of the Foundry' }, hint: 'Cast Chief of the Foundry. It costs {3}, so Sol Ring and Mind Stone pay and all four Islands stay open.', why: 'Chief is an artifact, so Sai makes another Thopter. Chief also gives your other artifact creatures +1/+1: your Thopters are 3/3 now.', hl: ['hand:Chief of the Foundry'], done: (s) => n(s, 'Chief of the Foundry') >= 1 || !inHand(s, 'Chief of the Foundry') },
      { round: 4, ph: 'attack', act: { attack: ['Thopter Token'] }, hint: 'Attack with the glowing Thopter: it\'s been here since last turn.', why: 'The new Thopter is summoning sick. Master stays home: it\'s your biggest creature, and next turn your whole team attacks together. 3 damage in the air.', hl: ['bf:Thopter Token', 'btn:attack'] },
      { lesson: 4, round: 4, ph: 'respond', to: 'Flametongue Kavu', act: { respond: { cast: 'Counterspell' } }, hint: 'This one matters! Tap Counterspell to stop Flametongue Kavu.', why: 'Right now Kavu is only a spell on the stack. Counterspell goes on top, happens first, and Kavu goes to the graveyard without ever entering, so its 4 damage never happens. Once it has entered, it\'s too late.', hl: ['hand:Counterspell'] },
      { round: 5, ph: 'main1', act: { land: 'Island' }, hint: 'Play an Island, then go to combat.', why: 'One land a turn, every turn you can.', hl: ['hand:Island'], done: (s) => lands(s) >= 5 },
      { round: 5, ph: 'attack', act: { attack: ['Thopter Token', 'Master of Etherium'] }, hint: 'Attack with your two Thopters and Master of Etherium.', why: 'Thopters 3 + 3, and Master is 8/8 (7 artifacts, plus Chief\'s +1/+1). That\'s 14 damage.', hl: ['bf:Thopter Token', 'bf:Master of Etherium', 'btn:attack'] },
      { round: 6, ph: 'main1', act: { cast: 'Whirler Rogue' }, hint: 'No land this turn — that\'s fine. Cast Whirler Rogue for two more Thopters.', why: 'Whirler Rogue isn\'t an artifact, so Sai doesn\'t trigger, but its own "when it enters" ability makes two Thopters. Two more artifacts: Master is 10/10.', hl: ['hand:Whirler Rogue'], done: (s) => n(s, 'Whirler Rogue') >= 1 || !inHand(s, 'Whirler Rogue') },
      { round: 6, ph: 'attack', act: { attack: ['Thopter Token', 'Master of Etherium'] }, hint: 'Attack with the two older Thopters (the glowing ones) and Master again.', why: 'The two new Thopters just arrived (they show a "z"). 3 + 3 + 10 = 16: your partner is almost out.', hl: ['bf:Thopter Token', 'bf:Master of Etherium', 'btn:attack'] },
      { round: 7, ph: 'main1', act: { land: 'Island' }, hint: 'Play an Island.', why: 'One land a turn, every turn you can.', hl: ['hand:Island'], done: (s) => lands(s) >= 6 },
      { lesson: 5, round: 7, ph: 'main1', act: { activate: 'Whirler Rogue', targets: ['Master of Etherium'], tap: ['Sol Ring', 'Mind Stone'] }, hint: 'Tap Whirler Rogue and use its ability. Choose Master of Etherium as the target, then tap Sol Ring and Mind Stone to pay. Master can\'t be blocked this turn.', why: 'That\'s an activated ability: cost, colon, effect. The cost is tapping two artifacts, not Whirler itself, so summoning sickness doesn\'t matter. Tap the rocks, not your Thopters, so the Thopters can still attack.', hl: ['bf:Whirler Rogue'], done: (s) => { const m = s.me.battlefield.find((c) => nameIs(c, 'Master of Etherium')); return !m || s.g.hasKw(m, 'unblockable') || !s.canActivate('Whirler Rogue'); } },
      { round: 7, ph: 'attack', act: { attack: 'all' }, hint: 'Attack with everything (tap All) — this wins.', why: 'Four 3/3 Thopters, Master of Etherium and the rest of your team against 5 life.', hl: ['btn:attackall', 'btn:attack'] },
    ],
    recap: {
      title: 'You won! Thopter swarm.',
      points: [
        'Mana rocks are artifacts: they make mana the turn they arrive. Creatures, even ones that make mana, must wait a turn.',
        'Sai\'s trigger went on the stack above your artifact and happened first.',
        'When your partner cast a spell, you could respond. Continue lets it happen; an instant like Counterspell answers it.',
        'You let a small spell through and saved Counterspell for the one that mattered.',
        'Paying with your rocks kept your Islands open. Whirler Rogue\'s ability cost two artifacts, not a tap of itself.',
      ],
      plan: 'Cast Sai, then cheap artifacts every turn. Each one makes a flying Thopter. Grow the team with Master of Etherium and Chief of the Foundry, and keep {U}{U} open for the spell that would ruin your plan.',
    },
  },
  black: {
    key: 'black', title: 'The horde rises', winRound: 7,
    player: {
      hand: ['Swamp', 'Swamp', 'Swamp', 'Sol Ring', 'Cemetery Reaper', 'Headless Rider', 'Go for the Throat'],
      top: ['Swamp', 'Swamp', 'Champion of the Perished', 'Swamp', 'Gray Merchant of Asphodel', 'Swamp', 'Swamp'],
    },
    partner: {
      name: 'Practice partner', deckName: 'Sunlit Patrol', commander: 'Isamaru, Hound of Konda', basic: 'Plains',
      hand: ['Plains', 'Plains', 'Plains', 'Plains', 'Savannah Lions', 'Elite Vanguard', 'Divine Verdict'],
      script: {
        1: [{ land: 'Plains' }, { cast: 'Isamaru, Hound of Konda', say: 'Your partner cast its commander, Isamaru, a 2/2, from its command zone.' }],
        2: [{ land: 'Plains' }, { cast: 'Savannah Lions', say: 'Your partner cast Savannah Lions, a 2/1.' }],
        3: [{ land: 'Plains' }, { cast: 'Elite Vanguard', say: 'Your partner cast Elite Vanguard, another 2/1.' }],
        4: [{ land: 'Plains', pause: true, say: 'Your partner played a land and left all four Plains untapped. That often means a trick is coming…' }],
        5: [{ land: 'Plains' }, { cast: 'Isamaru, Hound of Konda', pause: true, say: 'Your partner recast Isamaru, but it cost {2}{W} this time: that\'s commander tax.' }],
      },
      instants: [{ round: 5, when: 'combat', cast: 'Divine Verdict', target: 'Headless Rider', say: 'Your partner cast Divine Verdict on Headless Rider!' }],
    },
    intro: {
      plan: 'You play Zombies and make more Zombies. Cemetery Reaper makes all your other Zombies stronger. Your commander, Ghoulcaller Gisa, can sacrifice one creature to make a pile of 2/2 Zombies, and she can do it at any time, even in response to your partner\'s removal. Gray Merchant of Asphodel finishes the game by draining life.',
      learn: ['Lords: creatures that make others bigger', 'Removal, and commander tax from the other side', 'Abilities with costs: tap, mana and sacrifice', 'Responding to a spell with an ability, and "dies" triggers', 'Devotion and draining life'],
    },
    steps: [
      { round: 1, ph: 'main1', act: { land: 'Swamp' }, hint: 'Play a Swamp — tap it in your hand. You can play one land each turn.', why: 'Lands make mana, and mana pays for spells. Most turns you\'ll want to play a land first.', hl: ['hand:Swamp'], done: (s) => lands(s) >= 1 },
      { round: 1, ph: 'main1', act: { cast: 'Sol Ring' }, hint: 'Cast Sol Ring with your Swamp.', why: 'Sol Ring costs {1}: any one mana. From now on it adds two extra colourless mana every turn. Artifacts can tap for mana the turn they arrive.', hl: ['hand:Sol Ring'], done: (s) => n(s, 'Sol Ring') >= 1 },
      { round: 2, ph: 'main1', act: { land: 'Swamp' }, hint: 'Play your Swamp.', why: 'One land a turn, every turn you can.', hl: ['hand:Swamp'], done: (s) => lands(s) >= 2 },
      { lesson: 1, round: 2, ph: 'main1', act: { cast: 'Cemetery Reaper' }, hint: 'Cast Cemetery Reaper: {B}{B} from your Swamps and {1} from Sol Ring.', why: 'Coloured symbols ({B}) need that colour. The {1} can be any mana, so Sol Ring\'s colourless mana pays it. Reaper is a "lord": your other Zombies get +1/+1.', hl: ['hand:Cemetery Reaper'], done: (s) => n(s, 'Cemetery Reaper') >= 1 },
      { round: 3, ph: 'main1', act: { land: 'Swamp' }, hint: 'Play a Swamp.', why: 'Three lands plus Sol Ring makes five mana: exactly what your commander costs.', hl: ['hand:Swamp'], done: (s) => lands(s) >= 3 },
      { round: 3, ph: 'main1', act: { cast: 'Ghoulcaller Gisa' }, hint: 'Cast Ghoulcaller Gisa from the Commander slot (next to your library).', why: 'Your commander starts in the command zone, so you can always cast it. Gisa is your engine; she needs a turn before she can use her {T} ability.', hl: ['cz:Ghoulcaller Gisa'], done: (s) => n(s, 'Ghoulcaller Gisa') >= 1 },
      { round: 3, ph: 'attack', act: { attack: [] }, hint: 'Don\'t attack this turn — tap No attack.', why: 'Your partner has two 2-power creatures that could block Reaper and trade with it. Reaper is worth more alive: it makes every Zombie bigger.', hl: ['btn:noattack'] },
      { round: 4, ph: 'main1', act: { land: 'Swamp' }, hint: 'Play a Swamp.', why: 'More mana: you want to cast two spells this turn.', hl: ['hand:Swamp'], done: (s) => lands(s) >= 4 },
      { lesson: 2, round: 4, ph: 'main1', act: { cast: 'Go for the Throat', targets: ['Isamaru, Hound of Konda'] }, hint: 'Cast Go for the Throat on Isamaru, your partner\'s commander.', why: 'Removal deals with a threat. When a commander would die, its owner may put it back in the command zone instead, but it then costs {2} more for each time it was cast before. Watch the tax on Isamaru.', hl: ['hand:Go for the Throat', 'opp:Isamaru, Hound of Konda'], done: (s) => !n(s, 'Isamaru, Hound of Konda', s.opp) || !inHand(s, 'Go for the Throat') },
      { round: 4, ph: 'main1', act: { cast: 'Headless Rider' }, hint: 'Cast Headless Rider. With Reaper out it\'s a 4/2.', why: 'Reaper\'s +1/+1 applies to every other Zombie you control. Headless Rider also makes a 2/2 Zombie whenever it or another nontoken Zombie of yours dies.', hl: ['hand:Headless Rider'], done: (s) => n(s, 'Headless Rider') >= 1 || !inHand(s, 'Headless Rider') },
      { round: 4, ph: 'attack', act: { attack: [] }, hint: 'Hold back again — tap No attack.', why: 'Headless Rider just arrived (it can\'t attack yet). Next turn you attack with more.', hl: ['btn:noattack'] },
      { round: 5, ph: 'main1', act: { land: 'Swamp' }, hint: 'Play a Swamp.', why: 'You want mana for Champion and one Swamp left over for Gisa.', hl: ['hand:Swamp'], done: (s) => lands(s) >= 5 },
      { lesson: 3, round: 5, ph: 'main1', act: { cast: 'Champion of the Perished' }, hint: 'Cast Champion of the Perished, but keep at least one Swamp untapped for Gisa.', why: 'Gisa\'s ability costs {B}, tapping her and sacrificing a creature. Mana you spend now doesn\'t come back until your next turn. Champion gets a +1/+1 counter whenever another Zombie of yours enters.', hl: ['hand:Champion of the Perished'], done: (s) => n(s, 'Champion of the Perished') >= 1 || !inHand(s, 'Champion of the Perished') },
      { round: 5, ph: 'attack', act: { attack: ['Headless Rider', 'Cemetery Reaper'] }, hint: 'Attack with Headless Rider and Cemetery Reaper. Leave Gisa at home.', why: 'Gisa needs to stay untapped to use her ability. Four untapped Plains on your partner\'s side means a trick may be coming — Gisa is ready for it.', hl: ['bf:Headless Rider', 'bf:Cemetery Reaper', 'btn:attack'] },
      { lesson: 4, round: 5, ph: 'respond', to: 'Divine Verdict', act: { respond: { activate: 'Ghoulcaller Gisa', sac: 'Headless Rider' } }, hint: 'Divine Verdict will destroy Headless Rider. Respond: tap Gisa, use her ability and sacrifice the Rider first!', why: 'You can respond to a spell with an activated ability. Sacrificing is part of Gisa\'s cost, so it happens right away. The Rider\'s power is 4, so you get four 2/2 Zombies, plus one more from the Rider\'s own death trigger. Divine Verdict\'s target is gone, so it does nothing.', hl: ['bf:Ghoulcaller Gisa'] },
      { round: 6, ph: 'main1', act: { land: 'Swamp' }, hint: 'Play a Swamp.', why: 'Gray Merchant costs five.', hl: ['hand:Swamp'], done: (s) => lands(s) >= 6 },
      { lesson: 5, round: 6, ph: 'main1', act: { cast: 'Gray Merchant of Asphodel' }, hint: 'Cast Gray Merchant of Asphodel. Count the black symbols on your permanents.', why: 'Devotion to black is the number of {B} symbols in the mana costs of your permanents: Gisa 2, Reaper 2, Champion 1, Gray Merchant 2 = 7. Your partner loses 7 and you gain 7. Tokens have no mana cost, so they don\'t count.', hl: ['hand:Gray Merchant of Asphodel'], done: (s) => n(s, 'Gray Merchant of Asphodel') >= 1 || !inHand(s, 'Gray Merchant of Asphodel') },
      { round: 6, ph: 'attack', act: { attack: 'all', not: ['Ghoulcaller Gisa', 'Gray Merchant of Asphodel'] }, hint: 'Attack with your Zombie tokens, Champion and Reaper (tap All).', why: 'The tokens are 3/3 with Reaper, and they arrived last turn, so they can attack. Gisa and Gray Merchant can\'t: Gisa is tapped and Merchant just arrived.', hl: ['btn:attackall', 'btn:attack'] },
      { round: 7, ph: 'attack', act: { attack: 'all' }, hint: 'Attack with everything — this wins.', why: 'Your Zombie army against 6 life.', hl: ['btn:attackall', 'btn:attack'] },
    ],
    recap: {
      title: 'You won! The horde rises.',
      points: [
        'Removal answered your partner\'s commander. It went back to the command zone and cost {2} more to recast.',
        'Gisa\'s ability has three costs: {B}, tapping her, and sacrificing a creature. You can use it any time you could cast an instant, even on your partner\'s turn.',
        'You responded to Divine Verdict. The Rider was gone before it resolved, so the spell did nothing, and you got five Zombies.',
        '"Whenever … dies" and "whenever … enters" triggers turned one creature into an army.',
        'Gray Merchant drains for every {B} on your permanents (devotion).',
      ],
      plan: 'Cast Zombies and a lord or two, use Gisa on creatures that are about to die anyway or on your biggest one, and finish with Gray Merchant or a big attack.',
    },
  },

  red: {
    key: 'red', title: 'Dragon storm', winRound: 5,
    player: {
      hand: ['Mountain', 'Mountain', 'Mountain', 'Sol Ring', 'Dragonspeaker Shaman', 'Rapacious Dragon', 'Lightning Bolt'],
      top: ['Mountain', 'Dragon Tempest', 'Mountain', 'Mountain', 'Mountain', 'Mountain'],
    },
    partner: {
      name: 'Practice partner', deckName: 'Tide Callers', commander: null, basic: 'Island',
      hand: ['Island', 'Island', 'Island', 'Island', 'Wind Drake', 'Unsummon', 'Horned Turtle'],
      script: {
        1: [{ land: 'Island' }],
        2: [{ land: 'Island' }],
        3: [{ land: 'Island' }, { cast: 'Wind Drake', pause: true, say: 'Your partner cast Wind Drake, a 2/2 flyer. Flyers can block your Dragons.' }],
        4: [{ land: 'Island' }, { cast: 'Unsummon', target: 'Rapacious Dragon', pause: true, say: 'Your partner cast Unsummon: Rapacious Dragon goes back to your hand. Good news — you can cast it again!' }, { cast: 'Horned Turtle', say: 'Your partner cast Horned Turtle, a 1/4. It can\'t block flyers.' }],
      },
      instants: [],
    },
    intro: {
      plan: 'Dragons are big but expensive, so you start by making extra mana. Dragonspeaker Shaman makes every Dragon cost {2} less, and your commander Lathliss gives you a free 5/5 Dragon whenever another Dragon of yours enters. With Dragon Tempest out, your Dragons attack right away and burn your partner as they arrive.',
      learn: ['Ramp and cost reduction', 'Removal with Lightning Bolt', 'Several triggers at once, and haste', 'Treasure and a pump ability', 'Commander damage, and bounce'],
    },
    steps: [
      { round: 1, ph: 'main1', act: { land: 'Mountain' }, hint: 'Play a Mountain — tap it in your hand. You can play one land each turn.', why: 'Lands make mana, and mana pays for spells.', hl: ['hand:Mountain'], done: (s) => lands(s) >= 1 },
      { lesson: 1, round: 1, ph: 'main1', act: { cast: 'Sol Ring' }, hint: 'Cast Sol Ring.', why: 'Dragons cost 5–7 mana. Extra mana early ("ramp") is how this deck casts them on time. Sol Ring adds two mana every turn.', hl: ['hand:Sol Ring'], done: (s) => n(s, 'Sol Ring') >= 1 },
      { round: 2, ph: 'main1', act: { land: 'Mountain' }, hint: 'Play your Mountain.', why: 'One land a turn, every turn you can.', hl: ['hand:Mountain'], done: (s) => lands(s) >= 2 },
      { round: 2, ph: 'main1', act: { cast: 'Dragonspeaker Shaman' }, hint: 'Cast Dragonspeaker Shaman: {R}{R} from your Mountains and {1} from Sol Ring.', why: 'From now on your Dragon spells cost {2} less. A reduction only removes generic mana (the number), never the coloured symbols.', hl: ['hand:Dragonspeaker Shaman'], done: (s) => n(s, 'Dragonspeaker Shaman') >= 1 },
      { round: 3, ph: 'main1', act: { land: 'Mountain' }, hint: 'Play a Mountain.', why: 'Three Mountains and Sol Ring: five mana.', hl: ['hand:Mountain'], done: (s) => lands(s) >= 3 },
      { round: 3, ph: 'main1', act: { cast: 'Lathliss, Dragon Queen' }, hint: 'Your commander only costs {2}{R}{R} now. Cast Lathliss from the Commander slot!', why: 'Lathliss costs {4}{R}{R}; the Shaman takes off {2}. Sol Ring pays the {2}, your Mountains the {R}{R}. From now on, every other Dragon you cast brings a free 5/5 flyer.', hl: ['cz:Lathliss, Dragon Queen'], done: (s) => n(s, 'Lathliss, Dragon Queen') >= 1 },
      { round: 3, ph: 'attack', act: { attack: [] }, hint: 'Lathliss just arrived, so nothing worth attacking with yet. Tap No attack.', why: 'A new creature can\'t attack the turn it arrives (summoning sickness). The Shaman is only a 2/2.', hl: ['btn:noattack'] },
      { round: 4, ph: 'main1', act: { land: 'Mountain' }, hint: 'Play a Mountain.', why: 'Four Mountains and Sol Ring: six mana for three spells this turn.', hl: ['hand:Mountain'], done: (s) => lands(s) >= 4 },
      { lesson: 2, round: 4, ph: 'main1', act: { cast: 'Lightning Bolt', targets: ['Wind Drake'] }, hint: 'Wind Drake can block your flyers. Lightning Bolt it.', why: 'Bolt deals 3 damage: enough for a 2/2. With the only flying blocker gone, all your Dragons get through.', hl: ['hand:Lightning Bolt', 'opp:Wind Drake'], done: (s) => !n(s, 'Wind Drake', s.opp) || !inHand(s, 'Lightning Bolt') },
      { lesson: 3, round: 4, ph: 'main1', act: { cast: 'Dragon Tempest' }, hint: 'Cast Dragon Tempest.', why: 'From now on your flyers get haste (they can attack the turn they arrive), and every Dragon that enters deals damage equal to the number of Dragons you have.', hl: ['hand:Dragon Tempest'], done: (s) => n(s, 'Dragon Tempest') >= 1 || !inHand(s, 'Dragon Tempest') },
      { round: 4, ph: 'main1', act: { cast: 'Rapacious Dragon', targets: ['partner', 'partner'] }, hint: 'Cast Rapacious Dragon. Several abilities trigger — send Dragon Tempest\'s damage at your partner.', why: 'Rapacious Dragon entering triggers Lathliss (a free 5/5 Dragon), Dragon Tempest (haste and damage) and its own Treasure ability. The token entering triggers Tempest again. Each Tempest trigger counts your Dragons as it resolves.', hl: ['hand:Rapacious Dragon', 'player:partner'], done: (s) => n(s, 'Rapacious Dragon') >= 1 || !inHand(s, 'Rapacious Dragon') },
      { lesson: 4, round: 4, ph: 'main1', act: { activate: 'Lathliss, Dragon Queen' }, hint: 'Tap Lathliss and use her {1}{R} ability: your Treasures pay for it, and all your Dragons get +1/+0.', why: 'A Treasure is an artifact token: tap and sacrifice it for one mana of any colour. Lathliss\'s pump is an activated ability you can use as often as you can pay.', hl: ['bf:Lathliss, Dragon Queen'], done: (s) => { const L = s.me.battlefield.find((c) => nameIs(c, 'Lathliss, Dragon Queen')); return !L || s.g.power(L) > 6 || !s.canActivate('Lathliss, Dragon Queen'); } },
      { lesson: 5, round: 4, ph: 'attack', act: { attack: 'all', not: ['Dragonspeaker Shaman'] }, hint: 'Attack with your three Dragons — tap them, or All and then untap the Shaman.', why: 'Dragon Tempest gave the new Dragons haste. Lathliss\'s damage also counts as commander damage (the ⚔ number): 21 from one commander knocks a player out, whatever their life.', hl: ['bf:Lathliss, Dragon Queen', 'bf:Rapacious Dragon', 'bf:Dragon', 'btn:attack'] },
      { round: 5, ph: 'main1', act: { land: 'Mountain' }, hint: 'Play a Mountain.', why: 'More mana is never wasted: Lathliss can pump with it.', hl: ['hand:Mountain'], done: (s) => lands(s) >= 5 },
      { round: 5, ph: 'main1', act: { cast: 'Rapacious Dragon', targets: ['partner', 'partner'] }, hint: 'Cast Rapacious Dragon again: another free 5/5, two more Treasures and two more Tempest hits.', why: 'Bounce isn\'t destruction: the card came back to your hand. Recasting it triggers everything again. Four Dragons now, so each Tempest trigger deals 4.', hl: ['hand:Rapacious Dragon', 'player:partner'], done: (s) => n(s, 'Rapacious Dragon') >= 1 || !inHand(s, 'Rapacious Dragon') },
      { round: 5, ph: 'attack', act: { attack: 'all', not: ['Dragonspeaker Shaman'] }, hint: 'Attack with every Dragon — the Turtle can\'t block flyers. This wins!', why: 'Your partner has no flyers left, so nothing can block your Dragons.', hl: ['btn:attackall', 'btn:attack'] },
    ],
    recap: {
      title: 'You won! Dragon storm.',
      points: [
        'Sol Ring and Dragonspeaker Shaman let you cast a 6-mana commander on turn 3.',
        'Cost reductions only lower the generic part of a cost.',
        'One Dragon entering set off several triggers: a free 5/5, haste, damage and Treasure.',
        'Treasures are one-shot mana. You spent them on Lathliss\'s pump.',
        'Commander damage adds up separately: 21 from one commander knocks a player out.',
        'Bounce returns a creature to your hand. For a Dragon with an enters ability, that\'s a second helping.',
      ],
      plan: 'Ramp in turns 1–3, cast Lathliss as soon as you can, then each Dragon brings a friend. Save Blasphemous Act and Chain Reaction for when you\'re behind: they hit your Dragons too.',
    },
  },
  green: {
    key: 'green', title: 'Stomp', winRound: 6,
    player: {
      hand: ['Forest', 'Forest', 'Forest', 'Llanowar Elves', 'Regal Imperiosaur', 'Steel Leaf Champion', 'Garruk\'s Packleader'],
      top: ['Forest', 'Forest', 'Forest', 'Overwhelming Stampede', 'Forest', 'Forest'],
    },
    partner: {
      name: 'Practice partner', deckName: 'Night Crawlers', commander: null, basic: 'Swamp',
      hand: ['Swamp', 'Swamp', 'Swamp', 'Swamp', 'Typhoid Rats', 'Walking Corpse', 'Murder'],
      script: {
        1: [{ land: 'Swamp' }, { cast: 'Typhoid Rats', pause: true, say: 'Your partner cast Typhoid Rats. It has deathtouch: any damage it deals to a creature destroys it.' }],
        2: [{ land: 'Swamp' }, { cast: 'Walking Corpse', say: 'Your partner cast Walking Corpse, a 2/2.' }],
        3: [{ land: 'Swamp' }, { cast: 'Murder', target: 'Llanowar Elves', pause: true, say: 'Your partner used Murder on your Elves. That\'s removal, and it\'s OK: they spent their best spell on your smallest creature.' }],
        4: [{ land: 'Swamp' }],
        5: [{ land: 'Swamp' }],
      },
      instants: [],
      // Scripted blocks, keyed by YOUR round. Only these blocks ever happen, and only if they're legal.
      blocks: [
        { round: 5, blocker: 'Walking Corpse', attacker: 'Ghalta, Primal Hunger', pause: true, say: 'Your partner blocked Ghalta with Walking Corpse. Trample: 2 damage kills it, the rest hits your partner.' },
        { round: 6, blocker: 'Typhoid Rats', attacker: 'Regal Imperiosaur', say: 'Typhoid Rats blocked Regal Imperiosaur. Deathtouch destroys it, but trample still pushes the extra damage through.' },
      ],
    },
    intro: {
      plan: 'Green plays the biggest creatures. Mana creatures like Llanowar Elves get you there faster, and every big creature makes your commander Ghalta cheaper: it costs {X} less, where X is the total power of your creatures. Ghalta is a 12/12 with trample, so even when it\'s blocked, most of the damage gets through.',
      learn: ['Mana creatures and summoning sickness', 'Evasion and deathtouch', 'Cost reduction by power', 'Trample against a chump block', '21 commander damage'],
    },
    steps: [
      { round: 1, ph: 'main1', act: { land: 'Forest' }, hint: 'Play a Forest — tap it in your hand. You can play one land each turn.', why: 'Lands make mana, and mana pays for spells.', hl: ['hand:Forest'], done: (s) => lands(s) >= 1 },
      { lesson: 1, round: 1, ph: 'main1', act: { cast: 'Llanowar Elves' }, hint: 'Cast Llanowar Elves.', why: 'Elves are a mana creature: from next turn they tap for {G}, like an extra land. This turn they\'re summoning sick, so they can\'t tap yet.', hl: ['hand:Llanowar Elves'], done: (s) => n(s, 'Llanowar Elves') >= 1 || !inHand(s, 'Llanowar Elves') },
      { round: 2, ph: 'main1', act: { land: 'Forest' }, hint: 'Play your Forest.', why: 'One land a turn, every turn you can.', hl: ['hand:Forest'], done: (s) => lands(s) >= 2 },
      { round: 2, ph: 'main1', act: { cast: 'Regal Imperiosaur' }, hint: 'Cast Regal Imperiosaur, a 5/4 on turn 2! The game pays with your two Forests and your Elves.', why: 'That\'s ramp: the Elves gave you 3 mana on turn 2. Imperiosaur also makes your other Dinosaurs (like Ghalta) +1/+1.', hl: ['hand:Regal Imperiosaur'], done: (s) => n(s, 'Regal Imperiosaur') >= 1 || !inHand(s, 'Regal Imperiosaur') },
      { round: 2, ph: 'attack', act: { attack: [] }, hint: 'Nothing can attack yet — tap No attack.', why: 'Imperiosaur just arrived (summoning sickness), and the Elves are tapped for mana.', hl: ['btn:noattack'] },
      { round: 3, ph: 'main1', act: { land: 'Forest' }, hint: 'Play a Forest.', why: 'Three Forests and the Elves: four mana.', hl: ['hand:Forest'], done: (s) => lands(s) >= 3 },
      { lesson: 2, round: 3, ph: 'main1', act: { cast: 'Steel Leaf Champion' }, hint: 'Cast Steel Leaf Champion ({G}{G}{G}).', why: 'Another 5-power creature. It can\'t be blocked by creatures with power 2 or less, so your partner\'s creatures can\'t stop it.', hl: ['hand:Steel Leaf Champion'], done: (s) => n(s, 'Steel Leaf Champion') >= 1 || !inHand(s, 'Steel Leaf Champion') },
      { round: 3, ph: 'attack', act: { attack: [] }, hint: 'Don\'t attack this turn — tap No attack.', why: 'Typhoid Rats would block Imperiosaur and destroy it with deathtouch, trading a 1-mana card for your 3-mana one. Next turn Champion can attack safely.', hl: ['btn:noattack'] },
      { round: 4, ph: 'main1', act: { land: 'Forest' }, hint: 'Play a Forest.', why: 'You lost the Elves, but four Forests are plenty for what comes next.', hl: ['hand:Forest'], done: (s) => lands(s) >= 4 },
      { lesson: 3, round: 4, ph: 'main1', act: { cast: 'Ghalta, Primal Hunger' }, hint: 'Look at Ghalta in the Commander slot: it only costs {G}{G} now. Cast it!', why: 'Ghalta costs {X} less, where X is your creatures\' total power: Imperiosaur 5 + Champion 5 = 10, so the {10} is gone. With Imperiosaur\'s bonus it\'s a 13/13 (Ghalta is a Dinosaur).', hl: ['cz:Ghalta, Primal Hunger'], done: (s) => n(s, 'Ghalta, Primal Hunger') >= 1 },
      { round: 4, ph: 'attack', act: { attack: ['Steel Leaf Champion'] }, hint: 'Attack with Steel Leaf Champion only. Your partner\'s creatures are too small to block it.', why: 'Rats and Corpse both have power 2 or less. Imperiosaur stays home (deathtouch Rats), and Ghalta just arrived.', hl: ['bf:Steel Leaf Champion', 'btn:attack'] },
      { round: 5, ph: 'main1', act: { land: 'Forest' }, hint: 'Play a Forest.', why: 'Five Forests: exactly what Garruk\'s Packleader costs.', hl: ['hand:Forest'], done: (s) => lands(s) >= 5 },
      { round: 5, ph: 'main1', act: { cast: 'Garruk\'s Packleader' }, hint: 'Cast Garruk\'s Packleader. From now on, your big creatures draw you cards.', why: 'Packleader draws a card whenever another creature of yours with power 3 or more enters. It doesn\'t count itself.', hl: ['hand:Garruk\'s Packleader'], done: (s) => n(s, 'Garruk\'s Packleader') >= 1 || !inHand(s, 'Garruk\'s Packleader') },
      { lesson: 4, round: 5, ph: 'attack', act: { attack: ['Ghalta, Primal Hunger', 'Steel Leaf Champion'] }, hint: 'Attack with Ghalta and Steel Leaf Champion.', why: 'Trample: if Ghalta is blocked, the damage beyond what kills the blocker goes to the player. Blocking with a creature that\'s sure to die is a "chump block", and trample beats it. Ghalta\'s damage also counts as commander damage (the ⚔ number).', hl: ['bf:Ghalta, Primal Hunger', 'bf:Steel Leaf Champion', 'btn:attack'] },
      { round: 6, ph: 'main1', act: { land: 'Forest' }, hint: 'Play a Forest.', why: 'Six Forests: five for Overwhelming Stampede.', hl: ['hand:Forest'], done: (s) => lands(s) >= 6 },
      { round: 6, ph: 'main1', act: { cast: 'Overwhelming Stampede' }, hint: 'Cast Overwhelming Stampede: every creature gets +13/+13 and trample.', why: 'X is your greatest power: Ghalta\'s 13. Ghalta becomes 26/26 and the others 17–18 power, all with trample.', hl: ['hand:Overwhelming Stampede'], done: (s) => !inHand(s, 'Overwhelming Stampede') },
      { lesson: 5, round: 6, ph: 'attack', act: { attack: 'all' }, hint: 'Attack with everything!', why: 'Even if the Rats block (deathtouch kills that creature), trample pushes the extra damage through. Ghalta alone deals 26: more than your partner\'s 19 life, and past 21 commander damage.', hl: ['btn:attackall', 'btn:attack'] },
    ],
    recap: {
      title: 'You won! Stomp.',
      points: [
        'Mana creatures ramp you, but like any creature they can\'t tap the turn they arrive.',
        'Ghalta got cheaper as your board\'s power grew. A {10}{G}{G} card cost {G}{G}.',
        'Deathtouch means any damage destroys a creature, so you didn\'t attack into the Rats with your important creatures.',
        'Trample pushed damage past chump blocks.',
        '21 combat damage from one commander knocks a player out, whatever their life total.',
      ],
      plan: 'Mana creatures on turns 1–2, big creatures on turns 2–4, then Ghalta for almost nothing. Green has little removal, so save Beast Within and Bite Down for real threats.',
    },
  },
};

export const hasTutorial = (key) => !!TUTORIALS[key];

// Every card name a tutorial needs (bundled for offline play in js/data/tutorial-cards.js).
export function tutorialCardNames(t) {
  const p = t.partner;
  return [...new Set([...t.player.hand, ...t.player.top, ...p.hand, ...(p.commander ? [p.commander] : []), p.basic])];
}

// ---------- progress (completed badge per starter) ----------
const KEY = 'edhsim.learn.v1';
export function learnProgress() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } }
export function markTutorialDone(key, info = {}) {
  try { const p = learnProgress(); p[key] = { done: true, at: Date.now(), ...info }; localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage unavailable */ }
}
