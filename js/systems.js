// Big systems built in small steps (owner's plan, Dec 28, 2026 — see docs/systems-plan.md).
// Each system's code can land on main before it's finished; its switch stays OFF until the system's release step,
// so players see no change and its cards stay unread. Tests turn a switch on locally and back off.
export const SYSTEMS = {
  voting: false, // 1. Will of the council, council's dilemma, "each player votes" (js/vote.js)
  piles: false, // 2. Splitting permanents into piles (Whims of the Fates)
  turnOrder: false, // 3. Reversing the turn order (Aeon Engine)
  ixidron: false, // 4. Turning creatures face down (Ixidron)
  mindslaver: false, // 5. Controlling another player's turn (Mindslaver, Cruel Entertainment)
};
