import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID, randomInt } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { Table } from './poker.js';

const PORT = Number(process.env.PORT) || 3000;
const TURN = 40_000, GONE_TURN = 8_000, STREET = 1_300, SHOW = 7_000, FOLD_SHOW = 3_000, FORGET = 180_000, MAX_ROOMS = 200;
const EMOTES = ['ㅋㅋㅋ', '쫄?', '뻥치네', '나이스', '아...', '빨리 좀'];
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // 헷갈리는 I, L, O 제외

const rooms = new Map(); // 코드 → Room
const users = new Map(); // 비밀 토큰 → { id, room, streams, emote, goneAt }

const lanList = () => Object.entries(networkInterfaces()).flatMap(([nic, list]) => list
  .filter(a => a.family === 'IPv4' && !a.internal && !/vEthernet|WSL|VirtualBox|VMware|Docker/i.test(nic))
  .map(a => ({ nic, url: `http://${a.address}:${PORT}` })));

class Room {
  table = new Table(); users = new Set(); deadline = 0;
  constructor(code) { this.code = code; }

  online(id) { for (const u of this.users) if (u.id === id) return u.streams.size > 0; return false; }
  broadcast() {
    const lan = process.env.RENDER ? undefined : lanList()[0]?.url, { table } = this, who = new Map([...this.users].map(u => [u.id, u]));
    for (const u of this.users) {
      if (!u.streams.size) continue;
      const v = table.view(u.id);
      for (const p of v.players) { p.online = this.online(p.id); p.emote = who.get(p.id)?.emote || ''; p.face = who.get(p.id)?.face ?? 0; }
      Object.assign(v, { room: this.code, lan, emotes: EMOTES, left: table.turn ? Math.max(0, this.deadline - Date.now()) : 0 });
      const line = `data: ${JSON.stringify(v)}\n\n`;
      for (const s of u.streams) s.write(line);
    }
  }
  // 다음에 저절로 일어날 일을 하나만 예약한다. 상황이 그대로면 기존 예약을 유지한다.
  schedule() {
    const { table } = this;
    const key = `${table.seq}/${table.phase}/${table.turn && this.online(table.turn)}/${table.phase === 'wait' && table.ready().length > 1}`;
    if (key === this.key) return;
    this.key = key;
    clearTimeout(this.timer);
    const later = (ms, fn) => { this.deadline = Date.now() + ms; this.timer = setTimeout(() => { fn(); this.changed(); }, ms); };
    if (table.turn) later(this.online(table.turn) ? TURN : GONE_TURN, () => {
      const id = table.turn;
      table.get(id).away = true;
      table.act(id, table.options(id).call ? 'fold' : 'call');
    });
    else if (table.runout) later(STREET, () => table.deal());
    else if (table.phase === 'show') later(table.revealed ? SHOW : FOLD_SHOW, () => table.start());
    else if (table.ready().length > 1) later(1500, () => table.start());
  }
  changed() { this.schedule(); this.broadcast(); }

  enter(name) {
    name = String(name ?? '').trim().slice(0, 10);
    if (!name) throw new Error('이름을 적어주세요');
    if (this.table.players.some(p => p.name === name && !p.leaving)) throw new Error('이 방에 이미 있는 이름이에요');
    const token = randomUUID(), id = randomUUID().slice(0, 8);
    this.table.add(id, name);
    // 방 안에서 겹치지 않는 얼굴
    const taken = new Set([...this.users].map(u => u.face)), free = Array.from({ length: 12 }, (_, i) => i).filter(i => !taken.has(i));
    const u = { id, room: this, face: free[randomInt(free.length)] ?? 0, streams: new Set(), emote: '', goneAt: Date.now() };
    this.users.add(u); users.set(token, u);
    return { token, room: this.code };
  }
  remove(token, u) {
    this.table.leave(u.id); this.users.delete(u); users.delete(token);
    for (const s of u.streams) s.end();
    if (this.users.size) return;
    clearTimeout(this.timer); rooms.delete(this.code);
  }
}

setInterval(() => {
  const dirty = new Set();
  for (const [token, u] of users) {
    if (u.streams.size) { for (const s of u.streams) s.write(': \n\n'); continue; }
    const p = u.room.table.get(u.id), gone = Date.now() - u.goneAt;
    if (gone > FORGET) { u.room.remove(token, u); dirty.add(u.room); }
    else if (p && !p.away && gone > 15_000) { p.away = true; dirty.add(u.room); }
  }
  for (const r of dirty) if (r.users.size) r.changed();
}, 5000);

const actions = {
  create({ name }) {
    if (rooms.size >= MAX_ROOMS) throw new Error('방이 너무 많아요');
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
    const room = new Room(code), out = room.enter(name);
    rooms.set(code, room);
    return out;
  },
  join({ room, name }) {
    const r = rooms.get(String(room ?? '').trim().toUpperCase());
    if (!r) throw new Error('그런 방이 없어요. 코드를 확인하거나 새로 만들어주세요');
    const out = r.enter(name);
    r.changed();
    return out;
  },
  // fresh: 새 탭에서 온 요청. 이미 다른 탭에서 하고 있으면 새 사람으로 들어오게 한다.
  resume({ token, room, fresh }) { const u = users.get(token); return { ok: !!u && u.room.code === room && !(fresh && u.streams.size) }; },
};
const inRoom = {
  act({ type, amount, seq }, u, table) {
    if (seq !== table.seq) throw new Error('상황이 바뀌었어요. 다시 골라주세요');
    table.act(u.id, type, amount);
  },
  away({ away }, u, table) { table.get(u.id).away = !!away; },
  rebuy(_, u, table) { table.rebuy(u.id); },
  leave({ token }, u) { u.room.remove(token, u); },
  emote({ n }, u) {
    if (!EMOTES[n]) return;
    u.emote = EMOTES[n];
    clearTimeout(u.emoteTimer);
    u.emoteTimer = setTimeout(() => { u.emote = ''; u.room.broadcast(); }, 3000);
  },
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(readFileSync(new URL('./index.html', import.meta.url)));
  }
  if (req.method === 'GET' && url.pathname === '/ping') { res.writeHead(200, { 'Cache-Control': 'no-store' }); return res.end('ok'); }
  if (req.method === 'GET' && url.pathname === '/events') {
    const u = users.get(url.searchParams.get('token'));
    if (!u) { res.writeHead(204); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    u.streams.add(res);
    req.on('close', () => { u.streams.delete(res); if (!u.streams.size && u.room.users.has(u)) { u.goneAt = Date.now(); u.room.changed(); } });
    return u.room.changed();
  }
  const name = url.pathname.slice(1), open = Object.hasOwn(actions, name);
  if (req.method !== 'POST' || !open && !Object.hasOwn(inRoom, name)) { res.writeHead(404); return res.end(); }
  let out, status = 200;
  try {
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 2000) throw new Error('요청이 너무 커요'); }
    const data = JSON.parse(body) ?? {};
    if (open) out = actions[name](data);
    else {
      const u = users.get(data.token);
      if (!u) throw new Error('다시 들어와 주세요');
      out = inRoom[name](data, u, u.room.table) ?? {};
      if (u.room.users.size) u.room.changed();
    }
  } catch (e) { status = 400; out = { error: e.message }; }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(out));
}).on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `포트 ${PORT}이 이미 쓰이고 있어요. 서버가 벌써 켜져 있는지 확인하세요.` : e.message);
  process.exit(1);
}).listen(PORT, '0.0.0.0', () => {
  console.log(`\n  내 PC에서:     http://localhost:${PORT}`);
  for (const { nic, url } of lanList()) console.log(`  동기에게 줄 주소: ${url}   (${nic})`);
  console.log('\n  이 창을 닫으면 게임이 끝나요.\n');
});
