// Oathbreaker mode (Trevor's variant, not the official 60-card format): any planeswalker can lead a normal 100-card Commander deck.
// Life, commander tax, colour identity and 21 commander damage work as usual. Switched on per game with settings.oathbreaker = true.
// Signature Spell option (settings.signature): one instant or sorcery in the walker's colours, counted in the 100, starts in the command zone.
// It can be cast from there only while its owner's planeswalker commander is on the battlefield, pays its own {2} tax per earlier cast, and
// goes back to the command zone after it resolves or is countered, or when it would go to a graveyard, exile, a hand or a library. A copy
// never goes back. It carries card.isSignature (not isCommander), so it deals no commander damage and never counts as a commander.
import { canLeadDeck } from './cards.js';

const firstType = (def) => String(def?.typeLine || '').split('//')[0];
export const isWalker = (def) => /\bplaneswalker\b/i.test(firstType(def));
// A walker that couldn't lead a deck without this mode (most planeswalkers).
export const oathLeader = (def) => isWalker(def) && !canLeadDeck(def);
// A deck led by exactly one planeswalker (the mode doesn't use partner pairs).
export const isOathDeck = (commanders) => commanders?.length === 1 && isWalker(commanders[0]);
export const oathbreakerOn = (g) => !!g.settings?.oathbreaker;
// Can pl cast their Signature Spell from the command zone right now?
export const sigReady = (g, pl) => pl.battlefield.some((p) => p.isCommander && p.owner === pl && g.isType(p, 'planeswalker'));
// Why a card can't be this deck's Signature Spell, or '' when it can.
export function sigProblem(sig, commanders) {
  if (!sig) return '';
  const t = firstType(sig).toLowerCase();
  if (!/\b(instant|sorcery)\b/.test(t)) return `${sig.name} can't be a Signature Spell — pick an instant or sorcery.`;
  const ci = new Set((commanders || []).flatMap((c) => c.ci || []));
  if ((sig.ci || []).some((x) => !ci.has(x))) return `${sig.name} is outside your planeswalker's colours, so it can't be your Signature Spell.`;
  return '';
}
