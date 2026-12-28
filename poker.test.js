import test from 'node:test';
import assert from 'node:assert/strict';
import { Table, best, compare, handName, newDeck, STACK } from './poker.js';

const c = s => s.split(' ');
// 받는 순서대로 적은 카드가 나오도록 덱을 만든다.
const stack = s => { const top = c(s); return [...newDeck().filter(x => !top.includes(x)), ...top.reverse()]; };
const table = (...chips) => { const t = new Table(); chips.forEach((n, i) => { t.add('abcdefgh'[i], '선수' + i).chips = n; }); return t; };
const sum = t => t.players.reduce((n, p) => n + p.chips + p.total, 0);
const runAll = t => { while (t.runout) t.deal(); };

test('족보 이름', () => {
  for (const [cards, name] of [
    ['As Ks Qs Js Ts 2d 3c', '로열 플러시'], ['9h 8h 7h 6h 5h Ah Kd', '스트레이트 플러시'], ['9h 9d 9s 9c 5h Ah Kd', '포카드'],
    ['9h 9d 9s 5c 5h Ah Ad', '풀하우스'], ['2h 9h 7h 6h Kh Ad Kd', '플러시'], ['Ah 2d 3s 4c 5h Kh Kd', '스트레이트'],
    ['9h 9d 9s 5c 2h Ah Kd', '트리플'], ['9h 9d 5s 5c 2h 2d Kd', '투페어'], ['9h 9d 5s 4c 2h Ad Kd', '원페어'], ['9h 7d 5s 4c 2h Ad Kd', '하이카드'],
  ]) assert.equal(handName(best(c(cards)).score), name, cards);
});
test('같은 족보끼리 비교', () => {
  const gt = (a, b) => assert.ok(compare(best(c(a)).score, best(c(b)).score) > 0, `${a} > ${b}`);
  gt('2h 3d 4s 5c 6h', 'Ah 2d 3s 4c 5h');
  gt('9h 9d 5s 5c Kh', '9s 9c 5h 5d Qh');
  gt('9h 9d 9s 2c 2h', '8h 8d 8s Ac Ah');
});
test('둘이 할 때 버튼이 스몰이고 먼저 행동, 플랍부터는 상대가 먼저', () => {
  const t = table(2000, 2000); t.start();
  assert.equal(t.button, 'a'); assert.equal(t.get('a').bet, 10); assert.equal(t.turn, 'a');
  t.act('a', 'call'); assert.equal(t.phase, 'preflop'); assert.equal(t.turn, 'b');
  t.act('b', 'call'); assert.equal(t.phase, 'flop'); assert.equal(t.turn, 'b');
});
test('전부 폴드하면 패를 공개하지 않고 이긴다', () => {
  const t = table(2000, 2000, 2000); t.start();
  t.act('a', 'fold'); t.act('b', 'fold');
  assert.equal(t.phase, 'show'); assert.equal(t.get('c').chips, 2010); assert.equal(t.revealed, false);
  assert.deepEqual(t.view('a').players[2].cards, [null, null]);
});
test('남의 카드는 보내지 않는다', () => {
  const t = table(2000, 2000); t.start();
  assert.deepEqual(t.view('a').players[1].cards, [null, null]);
  assert.equal(t.view('a').players[0].cards.length, 2);
  assert.equal(t.view('a').deck, undefined);
});
test('사이드 팟: 적게 건 올인은 건 만큼만 이긴다', () => {
  const t = table(100, 500, 1000);
  t.start(stack('As Ah Ks Kh 2c 7d 3c 8d 9h Jc 4s'));
  t.act('a', 'raise', 100); t.act('b', 'raise', 500); t.act('c', 'call'); runAll(t);
  assert.deepEqual(t.players.map(p => p.chips), [300, 800, 500]);
});
test('비기면 나눠 갖는다', () => {
  const t = table(200, 200);
  t.start(stack('2s 3h 2c 3d As Ks Qs Js Ts'));
  t.act('a', 'raise', 200); t.act('b', 'call'); runAll(t);
  assert.deepEqual(t.players.map(p => p.chips), [200, 200]);
});
test('최소 레이즈와 남의 차례를 막는다', () => {
  const t = table(2000, 2000); t.start();
  assert.throws(() => t.act('b', 'call')); assert.throws(() => t.act('a', 'raise', 30)); assert.throws(() => t.act('a', 'raise', 40.5)); assert.throws(() => t.act('a', 'raise', 9999));
  t.act('a', 'raise', 60); assert.throws(() => t.act('b', 'raise', 80)); t.act('b', 'raise', 100);
});
test('모자란 올인은 이미 행동한 사람의 레이즈를 다시 열지 않는다', () => {
  const t = table(2000, 2000, 130); t.start();
  t.act('a', 'raise', 100); t.act('b', 'call'); t.act('c', 'raise', 130);
  assert.equal(t.turn, 'a'); assert.equal(t.options('a').call, 30); assert.equal(t.options('a').canRaise, false);
});
test('차례가 아닌 사람이 나가도 진행된다', () => {
  const t = table(2000, 2000, 2000); t.start();
  t.leave('c'); assert.equal(t.turn, 'a'); t.act('a', 'fold');
  assert.equal(t.phase, 'show'); assert.equal(t.get('b').chips, 2020);
  t.start(); assert.equal(t.players.length, 2);
});
test('무작위로 3000판을 해도 칩 총합이 그대로고 멈추지 않는다', () => {
  const t = table(...Array(6).fill(STACK));
  const rnd = n => Math.floor(Math.random() * n);
  let total = sum(t);
  for (let h = 0; h < 3000; h++) {
    for (const p of t.players) if (!p.chips) { t.rebuy(p.id); total += STACK; }
    for (const p of t.players) p.away = Math.random() < .1;
    if (!t.start()) continue;
    for (let i = 0; t.playing; i++) {
      assert.ok(i < 300, '판이 안 끝남'); assert.equal(sum(t), total);
      if (t.runout) { t.deal(); continue; }
      const o = t.options(t.turn), r = Math.random();
      assert.ok(o, '차례인 사람이 없음');
      if (r < .15) t.act(t.turn, 'fold');
      else if (r < .4 && o.canRaise) t.act(t.turn, 'raise', Math.random() < .3 ? o.max : o.min + rnd(Math.min(200, o.max - o.min) + 1));
      else t.act(t.turn, 'call');
    }
    assert.equal(sum(t), total); assert.ok(t.players.every(p => p.chips >= 0 && Number.isInteger(p.chips)));
  }
});
