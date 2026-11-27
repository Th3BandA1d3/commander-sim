// Plain-English descriptions of parsed effects, so a fix can be checked for what it will actually do.
const COLOR = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
const PROT = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', all: 'everything', creatures: 'creatures' };

export function describeFilter(f = {}) {
  const adj = [];
  for (const k of ['other', 'modified', 'equipped', 'enchanted', 'attacking', 'blocking', 'tapped', 'untapped', 'legendary', 'nontoken']) if (f[k]) adj.push(k);
  if (f.color) adj.push(COLOR[f.color]);
  if (f.notColor) adj.push('non' + COLOR[f.notColor]);
  if (f.colorless) adj.push('colorless');
  if (f.multicolored) adj.push('multicolored');
  if (f.subtype) adj.push(f.subtype[0].toUpperCase() + f.subtype.slice(1));
  if (f.subtypeAny) adj.push(f.subtypeAny.map((x) => x[0].toUpperCase() + x.slice(1)).join(' or '));
  const types = (f.types || []).filter((t) => t !== 'permanent');
  let noun = (types.length ? types.join(' or ') : 'permanent') + (f.token ? ' token' : '') + 's';
  const tail = [];
  if (f.controller === 'you') tail.push('you control'); else if (f.controller === 'opponent') tail.push('opponents control');
  if (f.counters === 'p1p1') tail.push('with +1/+1 counters'); else if (f.counters === 'any') tail.push('with counters');
  if (f.minPower != null) tail.push(`with power ${f.minPower}+`);
  if (f.maxPower != null) tail.push(`with power ≤${f.maxPower}`);
  if (f.maxCmc != null) tail.push(`with mana value ≤${f.maxCmc}`);
  if (f.hasKw) tail.push(`with ${f.hasKw}`);
  if (f.noKw) tail.push(`without ${f.noKw}`);
  if (f.commander) noun = 'commanders';
  return [adj.join(' '), noun, tail.join(', ')].filter(Boolean).join(' ');
}

export function describeTarget(t) {
  if (!t) return '?';
  if (t.any) return 'any target';
  if (t.playersOnly) return t.opponentOnly ? 'target opponent' : 'target player';
  const n = t.upTo ? `up to ${t.count} target` : t.count > 1 ? `${t.count} target` : 'target';
  const d = describeFilter({ ...t, types: t.types }).replace(/s( |$)/, (m, sp) => (t.count > 1 ? 's' + sp : sp));
  return `${n} ${d}`;
}

const whoText = (e) => {
  if (e.target) return describeTarget(e.target);
  if (e.onPrev) return 'the creature(s) chosen earlier';
  return {
    self: 'this card', subject: 'the creature that triggered it', allYours: `${e.other ? 'other ' : ''}creatures you control${e.subtype ? ` (${e.subtype})` : ''}`,
    allPerms: 'permanents you control', attacking: 'your attacking creatures', attached: 'the creature it is attached to', group: describeFilter(e.filter),
    you: 'you', eachOpponent: 'each opponent', each: 'each player', target: 'the target', that: 'that player',
  }[e.who] || e.who || '';
};

export function explainEffect(e) {
  const n = e.n ?? e.amount ?? '';
  const pre = e.cond ? 'if the condition holds, ' : '';
  const dur = e.dur === 'next' ? 'until your next turn' : 'until end of turn';
  switch (e.type) {
    case 'pump': {
      const bits = [];
      if (e.p !== '+0' || e.t !== '+0') bits.push(`${e.p}/${e.t}`);
      const kws = (e.keywords || []).map((k) => (k.startsWith('prot:') ? `protection from ${PROT[k.slice(5)]}` : k === 'cantblock' ? "can't block" : k === 'unblockable' ? "can't be blocked" : k === 'noabilities' ? 'loses all abilities' : k));
      if (kws.length) bits.push(kws.join(', '));
      if (e.choice) bits.push(`one of ${e.choice.join(' / ')} (chosen on resolution)`);
      if (e.protChoice) bits.push('protection from a colour chosen on resolution');
      return `${pre}${whoText(e)}: ${bits.join(' + ') || 'nothing'} ${dur}`;
    }
    case 'draw': { const c = n === 'a' || n === 'an' || n === 1 || n === '1' ? 'a card' : n === 'x' ? 'X cards' : `${n} cards`; return `${pre}${e.who === 'you' || !e.who ? 'you draw' : whoText(e) + ' draws'} ${c}`; }
    case 'damage': return `${pre}${n} damage to ${whoText(e) || 'the target'}`;
    case 'destroy': return `${pre}destroy ${whoText(e)}`;
    case 'exile': return `${pre}exile ${whoText(e)}`;
    case 'bounce': return `${pre}return ${whoText(e)} to its owner's hand`;
    case 'counters': return `${pre}put ${n} +1/+1 counter(s) on ${whoText(e)}`;
    case 'token': return `${pre}create ${n} ${e.name || e.kind || 'token'}${e.pt ? ` ${e.pt}` : ''} token(s)`;
    case 'gainLife': return `${pre}${whoText(e) || 'you'} gain ${n} life`;
    case 'loseLife': return `${pre}${whoText(e) || 'you'} lose ${n} life`;
    case 'scry': return `${pre}${e.surveil ? 'surveil' : 'scry'} ${n}`;
    case 'mill': return `${pre}${whoText(e)} mills ${n}`;
    case 'tap': return `${pre}tap ${whoText(e)}`;
    case 'untap': return `${pre}untap ${whoText(e)}`;
    case 'noop': return 'nothing (ignored)';
    default: {
      const extra = Object.entries(e).filter(([k, v]) => !['type', 'cond'].includes(k) && v != null && typeof v !== 'object').map(([k, v]) => `${k}=${v}`).join(', ');
      return `${pre}${e.type}${extra ? ` (${extra})` : ''}${e.target ? ` → ${describeTarget(e.target)}` : ''}`;
    }
  }
}
