import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const base = 'http://localhost:3987';
let server;
before(async () => {
  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: '3987' }, cwd: import.meta.dirname });
  await new Promise(r => server.stdout.once('data', r));
});
after(() => server.kill());
const post = async (path, data) => (await fetch(`${base}/${path}`, { method: 'POST', body: JSON.stringify(data) })).json();
async function watch(token) {
  const w = { ctl: new AbortController() };
  const res = await fetch(`${base}/events?token=${token}`, { signal: w.ctl.signal });
  (async () => { let buf = ''; try { for await (const c of res.body) { buf += Buffer.from(c); const all = buf.split('\n\n'); buf = all.pop(); for (const m of all) if (m.startsWith('data:')) w.s = JSON.parse(m.slice(5)); } } catch {} })();
  return w;
}
const until = async f => { for (let i = 0; i < 100; i++) { if (f()) return; await new Promise(r => setTimeout(r, 50)); } assert.fail('시간 초과'); };

test('방을 만들고 코드로 들어오고, 방끼리 섞이지 않는다', async () => {
  const a = await post('create', { name: '가' }), other = await post('create', { name: '가' });
  assert.match(a.room, /^[A-Z]{4}$/); assert.notEqual(a.room, other.room);
  assert.match((await post('join', { room: 'ZZZZZ', name: '나' })).error, /그런 방/);
  assert.match((await post('join', { room: a.room, name: '가' })).error, /이미 있는/);
  const b = await post('join', { room: ` ${a.room.toLowerCase()} `, name: '나' });
  const [wa, wb, wo] = await Promise.all([a, b, other].map(x => watch(x.token)));
  await until(() => wa.s?.phase === 'preflop' && wb.s?.phase === 'preflop');
  assert.equal(wa.s.room, a.room); assert.equal(wa.s.players.length, 2);
  assert.equal(wo.s.players.length, 1); assert.equal(wo.s.phase, 'wait');
  assert.equal((await fetch(`${base}/ping`)).status, 200);
  // 새로고침 복귀는 같은 방에서만
  assert.equal((await post('resume', { token: a.token, room: a.room })).ok, true);
  assert.equal((await post('resume', { token: a.token, room: other.room })).ok, false);
  assert.equal((await post('resume', { token: a.token, room: a.room, fresh: true })).ok, false);
  // 한 명이 나가면 남은 사람이 이기고, 모두 나가면 방이 사라진다
  await post('leave', { token: a.token });
  await until(() => wb.s.phase === 'show' && wb.s.results[0].name === '나');
  await post('leave', { token: b.token });
  assert.match((await post('join', { room: a.room, name: '다' })).error, /그런 방/);
  assert.equal(wo.s.players.length, 1);
  for (const w of [wa, wb, wo]) w.ctl.abort();
});
