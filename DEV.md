# Rule fixes from the Dev menu

The Dev menu (Settings → tap the version number 7 times → passcode) lets the owner fix card text the
engine doesn't automate, test the fix immediately, and send it back to be shipped to every install.

## How a fix works
A fix rewrites a piece of Oracle text into plain rules text the parser already understands
(`js/cards.js`). Fixes are keyed by the normalised text (lower case, no reminder text, card name as `~`),
so one fix covers every card with that wording.

- `level: 'sentence'` — replaces one sentence inside an ability (checked in `parseEffectText`).
- `level: 'paragraph'` — replaces a whole ability, e.g. a trigger (checked in `parseAbilities`).
- `replace: ""` — ignore the text.
- `{n1}`, `{n2}` … in `match` are number wildcards (digits, x, or number words); the same placeholders in `replace` are filled with the matched numbers.
- Replacement text can use conditions ("If you control three or more artifacts, …") and multipliers ("… for each creature you control"); see `CONDITIONS` and `COUNTS` in `js/devfixes.js`.

Local fixes live in `localStorage` (`edhsim.dev.fixes.v1`). Shipped fixes live in `js/rulefixes.js`.

## Shipping a bundle
The Dev menu exports `{ kind: 'commander-sim-rule-fixes', fixes: [...], unfixed: [...] }`.
For each fix, either:
1. write a proper `rule(...)` in `js/cards.js` that handles the general wording (preferred), or
2. add the entry to `SHIPPED_FIXES` in `js/rulefixes.js`.

`unfixed` lists text that was seen but not fixed yet — candidates for new parser rules.
Add a test to `tests/tokens.mjs`, bump `VERSION` in `sw.js` and `APP_VERSION` in `js/devfixes.js`, push.
