// 텍사스 홀덤 규칙. 통신이나 시간은 모르고, 상태와 행동만 다룬다.
// 0 이상 n 미만의 고른 난수. 브라우저와 Node에서 똑같이 돈다.
export function randomInt(n) {
  const limit = Math.floor(2 ** 32 / n) * n, box = new Uint32Array(1);
  do crypto.getRandomValues(box); while (box[0] >= limit);
  return box[0] % n;
}

export const SMALL = 10, BIG = 20, STACK = 2000, SEATS = 8;
const HANDS = ['하이카드', '원페어', '투페어', '트리플', '스트레이트', '플러시', '풀하우스', '포카드', '스트레이트 플러시'];
const RANK = '23456789TJQKA';
const STREETS = { preflop: ['flop', 3], flop: ['turn', 1], turn: ['river', 1] };

function score5(cards) {
  const r = cards.map(c => RANK.indexOf(c[0]) + 2).sort((a, b) => b - a);
  const flush = cards.every(c => c[1] === cards[0][1]);
  const groups = [...new Set(r)].map(v => [r.filter(x => x === v).length, v]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const shape = groups.map(g => g[0]).join('');
  let high = 0;
  if (groups.length === 5) high = r[0] - r[4] === 4 ? r[0] : r.join() === '14,5,4,3,2' ? 5 : 0;
  const cat = high && flush ? 8 : shape === '41' ? 7 : shape === '32' ? 6 : flush ? 5 : high ? 4 : shape === '311' ? 3 : shape === '221' ? 2 : shape === '2111' ? 1 : 0;
  return [cat, ...(high ? [high] : groups.map(g => g[1]))];
}
export function compare(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  return 0;
}
// 5~7장 중 가장 센 5장
export function best(cards) {
  let top = null;
  const choose = (from, hand) => {
    if (hand.length === 5) { const s = score5(hand); if (!top || compare(s, top.score) > 0) top = { score: s, cards: hand }; return; }
    for (let i = from; i <= cards.length - (5 - hand.length); i++) choose(i + 1, [...hand, cards[i]]);
  };
  choose(0, []);
  return top;
}
export const handName = s => s[0] === 8 && s[1] === 14 ? '로열 플러시' : HANDS[s[0]];

export function newDeck() {
  const d = [...RANK].flatMap(r => [...'shdc'].map(s => r + s));
  for (let i = d.length - 1; i > 0; i--) { const j = randomInt(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

export class Table {
  players = []; board = []; phase = 'wait'; turn = null; button = null;
  max = 0; minRaise = BIG; runout = false; revealed = false; results = []; seq = 0; hand = 0;

  add(id, name) {
    if (this.players.length >= SEATS) throw new Error('자리가 꽉 찼어요');
    const p = { id, name, chips: STACK, cards: [], bet: 0, total: 0, inHand: false, folded: false, acted: false, away: false, leaving: false, rebuys: 0, last: '' };
    this.players.push(p);
    return p;
  }
  get(id) { return this.players.find(p => p.id === id); }
  get playing() { return this.phase !== 'wait' && this.phase !== 'show'; }
  live() { return this.players.filter(p => p.inHand && !p.folded); }
  ready() { return this.players.filter(p => !p.away && !p.leaving && p.chips > 0); }
  pot() { return this.players.reduce((n, p) => n + p.total, 0); }
  // from 다음 자리부터 한 바퀴 돌며 조건에 맞는 첫 사람
  after(id, ok) {
    const n = this.players.length, at = this.players.findIndex(p => p.id === id);
    for (let i = 1; i <= n; i++) { const p = this.players[(at + i + n) % n]; if (ok(p)) return p; }
    return null;
  }

  leave(id) {
    const p = this.get(id);
    if (!p) return;
    p.leaving = true;
    if (this.playing && p.inHand) {
      if (!p.folded) this.fold(p);
    } else this.sweep();
  }
  sweep() {
    // 버튼 자리 사람이 나가면 바로 앞사람에게 넘겨 다음 차례가 유지되게 한다.
    for (const p of this.players.filter(p => p.leaving)) {
      if (this.button === p.id) {
        const i = this.players.indexOf(p), prev = this.players[(i - 1 + this.players.length) % this.players.length];
        this.button = prev === p ? null : prev.id;
      }
      this.players.splice(this.players.indexOf(p), 1);
    }
  }
  rebuy(id) {
    const p = this.get(id);
    if (!p || p.chips > 0 || (this.playing && p.inHand)) throw new Error('칩이 다 떨어졌을 때만 받을 수 있어요');
    p.chips = STACK; p.rebuys++;
  }

  start(deck = newDeck()) {
    if (this.playing) return false;
    this.sweep();
    const ready = this.ready();
    for (const p of this.players) Object.assign(p, { cards: [], bet: 0, total: 0, inHand: false, folded: false, acted: false, last: '' });
    Object.assign(this, { board: [], results: [], runout: false, revealed: false, turn: null, seq: this.seq + 1 });
    if (ready.length < 2) { this.phase = 'wait'; return false; }
    this.deck = deck; this.hand++;
    for (const p of ready) { p.inHand = true; p.cards = [deck.pop(), deck.pop()]; }
    const dealt = p => p.inHand;
    this.button = this.after(this.button, dealt).id;
    // 둘이 할 때는 버튼이 스몰 블라인드
    const small = ready.length === 2 ? this.get(this.button) : this.after(this.button, dealt);
    const big = this.after(small.id, dealt);
    this.put(small, SMALL); small.last = '스몰';
    this.put(big, BIG); big.last = '빅';
    Object.assign(this, { phase: 'preflop', max: BIG, minRaise: BIG });
    this.next(big.id);
    return true;
  }
  put(p, n) { n = Math.min(n, p.chips); p.chips -= n; p.bet += n; p.total += n; }

  needs(p) {
    if (!p.inHand || p.folded || p.chips === 0) return false;
    const others = this.live().filter(o => o !== p);
    // 나 빼고 전부 올인이면, 더 맞춰야 할 때만 물어본다.
    if (others.every(o => o.chips === 0)) return p.bet < Math.max(...others.map(o => o.bet));
    return p.bet < this.max || !p.acted;
  }
  options(id) {
    const p = this.get(id);
    if (!p || this.turn !== id) return null;
    const all = p.bet + p.chips, call = Math.min(this.max - p.bet, p.chips);
    const canRaise = !p.acted && all > this.max && this.live().some(o => o !== p && o.chips > 0);
    return { call, canRaise, min: Math.min(this.max + this.minRaise, all), max: all };
  }
  // amount는 레이즈 후 이번 라운드에 내가 건 총액
  act(id, type, amount) {
    const p = this.get(id), o = this.options(id);
    if (!o) throw new Error('지금은 내 차례가 아니에요');
    if (type === 'fold') return this.fold(p);
    if (type === 'call') {
      this.put(p, o.call);
      p.last = p.chips === 0 ? '올인' : o.call ? '콜' : '체크';
    } else if (type === 'raise') {
      if (!o.canRaise || !Number.isInteger(amount) || amount < o.min || amount > o.max) throw new Error('그 금액으로는 레이즈할 수 없어요');
      const up = amount - this.max;
      p.last = amount === o.max ? '올인' : this.max ? '레이즈' : '벳';
      this.put(p, amount - p.bet);
      // 최소 금액에 못 미치는 올인은 이미 행동한 사람에게 레이즈 기회를 다시 주지 않는다.
      if (up >= this.minRaise) { this.minRaise = up; for (const q of this.players) if (q !== p) q.acted = false; }
      this.max = amount;
    } else throw new Error('모르는 행동이에요');
    p.acted = true;
    this.next(p.id);
  }
  fold(p) {
    p.folded = true; p.last = '폴드';
    if (this.live().length === 1) return this.finish();
    if (this.turn === p.id) this.next(p.id);
    else if (!this.runout && !this.players.some(q => this.needs(q))) this.next(p.id);
  }
  next(from) {
    this.seq++;
    const p = this.after(from, q => this.needs(q));
    this.turn = p ? p.id : null;
    if (p) return;
    if (this.phase === 'river') return this.finish();
    // 더 걸 사람이 없으면 패를 공개하고 남은 카드를 깐다. 한 장씩 까는 속도는 서버가 정한다.
    if (this.live().filter(q => q.chips > 0).length <= 1) { this.runout = this.revealed = true; return; }
    this.street();
    this.next(this.button);
  }
  street() {
    const [phase, n] = STREETS[this.phase];
    this.phase = phase;
    for (let i = 0; i < n; i++) this.board.push(this.deck.pop());
    this.max = 0; this.minRaise = BIG;
    for (const p of this.players) { p.bet = 0; p.acted = false; if (!p.folded && p.chips > 0) p.last = ''; }
  }
  deal() {
    if (!this.runout) return;
    this.seq++;
    if (this.phase === 'river') this.finish(); else this.street();
  }

  finish() {
    const live = this.live(), won = new Map();
    const give = (p, n) => { p.chips += n; };
    // 아무도 받아주지 않은 금액은 돌려준다.
    const [a, b] = [...this.players].sort((x, y) => y.total - x.total);
    if (!a.folded && a.total > b.total) { const n = a.total - b.total; a.total -= n; give(a, n); }
    this.revealed = live.length > 1;
    const hands = new Map(live.map(p => [p, this.revealed ? best([...p.cards, ...this.board]) : null]));
    const levels = [...new Set(live.map(p => p.total))].sort((x, y) => x - y);
    let below = 0;
    levels.forEach((level, i) => {
      const cap = i === levels.length - 1 ? Infinity : level;
      const pot = this.players.reduce((n, p) => n + Math.min(p.total, cap) - Math.min(p.total, below), 0);
      let winners = live.filter(p => p.total >= level);
      if (this.revealed) {
        const top = winners.map(p => hands.get(p).score).reduce((x, y) => compare(x, y) >= 0 ? x : y);
        winners = winners.filter(p => compare(hands.get(p).score, top) === 0);
      }
      // 나누어떨어지지 않는 칩은 버튼 다음 사람부터 한 개씩
      const order = [];
      for (let q = this.after(this.button, () => true); order.length < this.players.length; q = this.after(q.id, () => true)) order.push(q);
      winners.sort((x, y) => order.indexOf(x) - order.indexOf(y));
      winners.forEach((p, j) => won.set(p, (won.get(p) || 0) + Math.floor(pot / winners.length) + (j < pot % winners.length ? 1 : 0)));
      below = level;
    });
    for (const [p, n] of won) give(p, n);
    this.results = [...won].filter(([, n]) => n > 0).map(([p, n]) => ({ id: p.id, name: p.name, amount: n, hand: hands.get(p) ? handName(hands.get(p).score) : '', cards: hands.get(p)?.cards || [] }));
    for (const p of this.players) { p.total = 0; p.bet = 0; }
    Object.assign(this, { phase: 'show', turn: null, runout: false, seq: this.seq + 1 });
  }

  // 받는 사람이 볼 수 있는 것만 담는다.
  view(id) {
    const me = this.get(id);
    const known = me?.cards.length ? [...me.cards, ...this.board] : [];
    return {
      me: id, phase: this.phase, board: this.board, pot: this.pot(), turn: this.turn, button: this.button, seq: this.seq, hand: this.hand,
      results: this.results, options: this.options(id),
      myHand: known.length >= 5 ? handName(best(known).score) : known.length && known[0][0] === known[1][0] ? '원페어' : '',
      players: this.players.map(p => ({
        id: p.id, name: p.name, chips: p.chips, bet: p.bet, inHand: p.inHand, folded: p.folded, away: p.away, rebuys: p.rebuys, last: p.last,
        allin: p.inHand && !p.folded && p.chips === 0 && this.playing,
        cards: p.id === id || (this.revealed && p.inHand && !p.folded) ? p.cards : p.cards.map(() => null),
      })),
    };
  }
}
