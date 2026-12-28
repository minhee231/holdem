import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from './room.js';

const until = async f => { for (let i = 0; i < 80; i++) { if (f()) return; await new Promise(r => setTimeout(r, 50)); } assert.fail('시간 초과'); };

test('앉으면 시작하고, 새로고침해도 이어지고, 나가면 정리된다', async () => {
  let r = new Room();
  const a = r.join('가'), b = r.join(' 나 ');
  assert.throws(() => r.join('나'), /이미 있는/); assert.throws(() => r.join('  '), /이름/);
  let va, vb;
  r.attach(a, v => va = v); const stop = r.attach(b, v => vb = v);
  // 방장이 누르기 전에는 시작하지 않는다
  await new Promise(r => setTimeout(r, 1800));
  assert.equal(va.phase, 'wait'); assert.equal(va.started, false); assert.equal(va.host, va.me); assert.equal(vb.host, va.me);
  assert.throws(() => r.call(b, 'start'), /방장만/);
  const copy = Room.restore(JSON.parse(JSON.stringify(r.save())));
  assert.equal(copy.started, false); assert.throws(() => copy.call(a, 'start'), /두 명/); copy.close();
  r.call(a, 'start');
  await until(() => va?.phase === 'preflop');
  assert.deepEqual(va.players[1].cards, [null, null]); assert.ok(vb.players[1].cards.every(Boolean));
  assert.notEqual(va.players[0].face, va.players[1].face);
  assert.ok(!JSON.stringify(va).includes(b), '남의 열쇠가 새면 안 된다');
  assert.throws(() => r.call(a, 'act', { type: 'call', seq: -1 }), /상황/);
  assert.throws(() => r.call('가짜', 'away', {}), /다시/);
  r.call(a, 'act', { type: 'call', seq: va.seq });
  r.call(b, 'chat', { text: ` <b>안녕</b> ${'가'.repeat(200)}` }); r.call(b, 'chat', { text: '   ' });
  assert.equal(va.chat.length, 1); assert.equal(va.chat[0].name, '나'); assert.equal(va.chat[0].text.length, 80);
  for (let i = 0; i < 4; i++) r.call(b, 'chat', { text: `${i}` });
  assert.throws(() => r.call(b, 'chat', { text: '도배' }), /천천히/);
  stop(); assert.equal(va.players[1].online, false);
  // 방장 새로고침
  const mine = va.players[0].cards, seq = va.seq, text = JSON.stringify(r.save());
  r.close(); r = Room.restore(JSON.parse(text));
  r.attach(a, v => va = v); r.attach(b, v => vb = v);
  assert.equal(va.chat.length, 5);
  assert.deepEqual(va.players[0].cards, mine); assert.equal(va.seq, seq); assert.equal(va.turn, vb.me);
  r.call(b, 'act', { type: 'call', seq: vb.seq });
  assert.equal(va.board.length, 3);
  r.call(b, 'leave');
  assert.equal(va.phase, 'show'); assert.equal(va.results[0].name, '가');
  r.close();
});
