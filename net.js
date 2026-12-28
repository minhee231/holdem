// 브라우저끼리 직접 연결한다. 방장의 브라우저가 Room을 돌리고, 손님은 거기에 붙는다.
// PeerJS 공개 서버는 서로를 찾아줄 때만 쓰고, 방장만 전체 패를 안다.
import { Room } from './room.js';
import { randomInt } from './poker.js';

const PREFIX = 'hdm7k2-', LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // 헷갈리는 I, L, O 제외
const WAIT = 12_000, BEAT = 5_000, DEAD = 25_000, KEEP = 6 * 3600_000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BLOCKED = '연결이 막혔어요. 회사 방화벽 때문일 수 있어요';

// 화면 쪽에서 채워 넣는 것: 새 화면, 끊김, 다시 붙음, 방이 끝남
export const net = { onview() {}, onlost() {}, onback() {}, onended() {}, create, join, resume, call, leave, get hosting() { return !!room; } };
let peer = null, room = null, link = null, code = '', token = '', detach = null, beat = 0;

function open(id) {
  return new Promise((ok, no) => {
    const p = id ? new Peer(id) : new Peer(), fail = e => { clearTimeout(t); p.destroy(); no(e); };
    const t = setTimeout(() => fail(new Error('연결을 도와주는 서버가 응답하지 않아요')), WAIT);
    p.once('open', () => { clearTimeout(t); p.off('error', fail); ok(p); });
    p.once('error', fail);
  });
}
const taken = e => e.type === 'unavailable-id';
const human = e => e.type ? new Error(e.type === 'peer-unavailable' ? '그런 방이 없거나 방장이 나갔어요' : BLOCKED) : e;

// ---------- 방장 ----------
const slot = c => 'host:' + c;
function saved(c) {
  try { const d = JSON.parse(localStorage[slot(c)]); if (Date.now() - d.at < KEEP) return d; } catch {}
  delete localStorage[slot(c)];
  return null;
}
function host(p, r, c) {
  peer = p; room = r; code = c;
  const save = () => { localStorage[slot(c)] = JSON.stringify({ at: Date.now(), ...r.save() }); };
  r.onchange = save; save(); sessionStorage[slot(c)] = '1';
  p.on('connection', serve);
  p.on('error', () => {});
  // 이미 붙은 손님은 그대로고, 새 손님을 받으려면 다시 등록해야 한다.
  p.on('disconnected', () => setTimeout(() => { if (!p.destroyed && p.disconnected) p.reconnect(); }, 2000));
}
function serve(conn) {
  let stop = null, last = Date.now();
  const send = m => { if (conn.open) conn.send(m); };
  const end = () => { clearInterval(timer); stop?.(); stop = null; };
  const timer = setInterval(() => { send({ beat: 1 }); if (Date.now() - last > DEAD) { end(); conn.close(); } }, BEAT);
  conn.on('close', end); conn.on('error', () => {});
  conn.on('data', m => {
    last = Date.now();
    if (!m || typeof m !== 'object' || !m.n) return;
    let out = {};
    try {
      if (!room) throw new Error('방이 닫혔어요');
      if (m.path === 'join') out.token = room.join(m.data?.name);
      else if (m.path === 'check') { const u = room.users.get(m.token); out.ok = !!u && !(m.data?.fresh && u.sinks.size); }
      else if (m.path === 'watch') { stop?.(); stop = room.attach(m.token, v => send({ view: v })); }
      else room.call(m.token, m.path, m.data);
    } catch (e) { out = { error: e.message }; }
    send({ re: m.n, out });
  });
}

// ---------- 손님 ----------
async function dial(c) {
  const p = await open();
  try {
    return await new Promise((ok, no) => {
      const conn = p.connect(PREFIX + c, { serialization: 'json', reliable: true });
      const l = { peer: p, conn, n: 0, wait: new Map(), last: Date.now() };
      const t = setTimeout(() => no(new Error(BLOCKED)), WAIT);
      p.on('error', e => { clearTimeout(t); no(e); });
      conn.on('open', () => { clearTimeout(t); ok(l); });
      conn.on('data', m => {
        l.last = Date.now();
        if (m.re) { l.wait.get(m.re)?.(m.out); l.wait.delete(m.re); }
        else if (m.view && link === l) net.onview(m.view);
        else if (m.end && link === l) { drop(); net.onended('방장이 방을 닫았어요'); }
      });
      conn.on('close', () => { if (link === l) redial(); });
    });
  } catch (e) { p.destroy(); throw human(e); }
}
function ask(l, path, data) {
  return new Promise((ok, no) => {
    const n = ++l.n, t = setTimeout(() => { l.wait.delete(n); no(new Error('방장이 응답하지 않아요')); }, 8000);
    l.wait.set(n, out => { clearTimeout(t); out.error ? no(new Error(out.error)) : ok(out); });
    if (l.conn.open) l.conn.send({ n, path, data, token });
  });
}
async function follow(l) {
  link = l; peer = l.peer;
  clearInterval(beat);
  beat = setInterval(() => { if (l.conn.open) l.conn.send({ beat: 1 }); if (link === l && Date.now() - l.last > DEAD) redial(); }, BEAT);
  await ask(l, 'watch');
}
function drop() { clearInterval(beat); link = null; peer?.destroy(); peer = null; }
// 방장이 새로고침하는 동안 기다렸다가 같은 자리로 돌아간다.
async function redial() {
  const c = code;
  drop(); net.onlost();
  for (const until = Date.now() + 90_000; Date.now() < until && code === c;) {
    let l;
    try {
      l = await dial(c);
      if (code !== c) return l.peer.destroy();
      if (!(await ask(l, 'check')).ok) { l.peer.destroy(); return net.onended('자리가 사라졌어요. 다시 들어와 주세요'); }
      await follow(l);
      return net.onback();
    } catch { l?.peer.destroy(); if (link === l) link = null; await sleep(2500); }
  }
  if (code === c) net.onended('방장과 연결이 끊겼어요');
}

// ---------- 화면이 부르는 것 ----------
async function create(name) {
  const r = new Room();
  try {
    const t = r.join(name);
    for (let i = 0; ; i++) {
      const c = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
      try { host(await open(PREFIX + c), r, c); break; } catch (e) { if (!taken(e) || i > 5) throw human(e); }
    }
    token = t; detach = r.attach(t, v => net.onview(v));
    return { token, code };
  } catch (e) { r.close(); throw e; }
}
async function join(c, name) {
  c = String(c).trim().toUpperCase();
  const l = await dial(c);
  try { token = ''; token = (await ask(l, 'join', { name })).token; code = c; await follow(l); }
  catch (e) { code = ''; link = null; l.peer.destroy(); throw e; }
  return { token, code };
}
// 새로고침이나 링크로 다시 왔을 때. fresh는 새 탭이라는 뜻이고, 다른 탭에서 하는 중이면 거절된다.
async function resume(c, t, fresh) {
  const data = saved(c);
  if (data?.users.some(u => u.token === t)) {
    // 새로고침 직후에는 예전 이름이 잠깐 남아 있을 수 있다.
    for (let i = sessionStorage[slot(c)] ? 8 : 2; i--;) {
      try {
        host(await open(PREFIX + c), Room.restore(data), c);
        token = t; detach = room.attach(t, v => net.onview(v));
        return true;
      } catch (e) { if (!taken(e)) throw human(e); await sleep(1500); }
    }
  }
  token = t;
  const l = await dial(c);
  try {
    if (!(await ask(l, 'check', { fresh })).ok) { l.peer.destroy(); return false; }
    code = c; await follow(l);
    return true;
  } catch (e) { code = ''; link = null; l.peer.destroy(); throw e; }
}
async function call(path, data) {
  if (room) return room.call(token, path, data);
  if (!link) throw new Error('다시 연결하는 중이에요');
  await ask(link, path, data);
}
async function leave() {
  const c = code;
  code = '';
  if (room) {
    room.close(); room.onchange = () => {};
    for (const list of Object.values(peer.connections)) for (const conn of list) if (conn.open) conn.send({ end: 1 });
    room = null; detach = null;
    delete localStorage[slot(c)]; delete sessionStorage[slot(c)];
    await sleep(300);
  } else if (link) { const l = link; link = null; await ask(l, 'leave').catch(() => {}); }
  drop(); token = '';
}
// 창이 닫힐 때 바로 끊어야 상대가 빨리 알고, 같은 코드로 바로 돌아올 수 있다.
addEventListener('pagehide', () => peer?.destroy());
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
