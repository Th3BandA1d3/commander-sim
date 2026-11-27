// Rule fixes shipped to every install. Each entry rewrites a piece of card text the parser
// doesn't understand into plain rules text it does. They come from the Dev menu's exports
// and are reviewed before being added here (or turned into proper parser rules in cards.js).
//
//   match:   the original text, as shown in the Dev menu (card names written as "~")
//   replace: rules text the parser understands; "" means "ignore this text"
//   level:   'sentence' (one sentence inside an ability) or 'paragraph' (a whole ability)
//   card:    an example card with this text (for reference only)
//
// Example:
//   { match: "~ deals 1 damage to each opponent for each Goblin you control.", replace: "~ deals 2 damage to each opponent.", level: 'sentence', card: 'Example Card' },
export const SHIPPED_FIXES = [
];

// Whole-card edits that ship with the app (from the Dev menu's card editor). Each entry:
// { name, oracle_text?, type_line?, power?, toughness?, notes? } — replaces those fields before the card is parsed.
export const SHIPPED_CARDS = [];
