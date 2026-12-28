// 방 하나의 진행: 누가 앉아 있는지, 제한 시간, 각자에게 보낼 화면. 통신 방법은 모른다.
import { Table, randomInt } from './poker.js';

const TURN = 40_000, GONE_TURN = 8_000, STREET = 1_300, SHOW = 7_000, FOLD_SHOW = 3_000, FORGET = 180_000;
const CHAT_LEN = 80, CHAT_KEEP = 20; // 한 번에 보내는 양이 연결 한도(16KB)를 넘지 않게
const EMOTES = ['ㅋㅋㅋ', '쫄?', '뻥치네', '나이스', '아...', '빨리 좀'];

export class Room {
  table = new Table(); users = new Map(); deadline = 0; chat = [];
  started = false; host = null; // 방장이 시작을 누르기 전까지는 대기실. host는 방장의 id
  onchange = () => {};
  constructor() { this.sweeper = setInterval(() => this.sweep(), 5000); }

  // 방장이 새로고침해도 이어갈 수 있게 저장하고 되살린다.
  save() { return { started: this.started, host: this.host, table: this.table, chat: this.chat, users: [...this.users].map(([token, u]) => ({ token, id: u.id, face: u.face })) }; }
  static restore(data) {
    const r = new Room();
    Object.assign(r.table, data.table);
    r.chat = data.chat || [];
    r.started = data.started ?? true; r.host = data.host ?? data.users[0]?.id;
    for (const { token, id, face } of data.users) r.users.set(token, { id, face, sinks: new Set(), emote: '', goneAt: Date.now() });
    r.schedule();
    return r;
  }
  close() { clearInterval(this.sweeper); clearTimeout(this.timer); }

  online(id) { for (const u of this.users.values()) if (u.id === id) return u.sinks.size > 0; return false; }
  broadcast() {
    const { table } = this, who = new Map([...this.users.values()].map(u => [u.id, u]));
    for (const u of this.users.values()) {
      if (!u.sinks.size) continue;
      const v = table.view(u.id);
      for (const p of v.players) { p.online = this.online(p.id); p.emote = who.get(p.id)?.emote || ''; p.face = who.get(p.id)?.face ?? 0; }
      Object.assign(v, { emotes: EMOTES, chat: this.chat, started: this.started, host: this.host, left: table.turn ? Math.max(0, this.deadline - Date.now()) : 0 });
      const text = JSON.stringify(v);
      for (const send of u.sinks) send(JSON.parse(text));
    }
  }
  // 다음에 저절로 일어날 일을 하나만 예약한다. 상황이 그대로면 기존 예약을 유지한다.
  schedule() {
    const { table } = this;
    if (!this.started) return;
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
  changed() { this.schedule(); this.onchange(); this.broadcast(); }
  sweep() {
    let dirty = false;
    for (const [token, u] of this.users) {
      if (u.sinks.size) continue;
      const p = this.table.get(u.id), gone = Date.now() - u.goneAt;
      if (gone > FORGET) { this.table.leave(u.id); this.users.delete(token); dirty = true; }
      else if (this.started && p && !p.away && gone > 15_000) { p.away = true; dirty = true; }
    }
    if (dirty) this.changed();
  }

  join(name) {
    name = String(name ?? '').trim().slice(0, 10);
    if (!name) throw new Error('이름을 적어주세요');
    if (this.table.players.some(p => p.name === name && !p.leaving)) throw new Error('이 방에 이미 있는 이름이에요');
    const token = crypto.randomUUID(), id = crypto.randomUUID().slice(0, 8);
    this.table.add(id, name);
    this.host ??= id;
    // 방 안에서 겹치지 않는 얼굴
    const taken = new Set([...this.users.values()].map(u => u.face)), free = Array.from({ length: 12 }, (_, i) => i).filter(i => !taken.has(i));
    this.users.set(token, { id, face: free.length ? free[randomInt(free.length)] : 0, sinks: new Set(), emote: '', goneAt: Date.now() });
    this.changed();
    return token;
  }
  // 얼굴 위에 잠깐 뜨는 말풍선
  bubble(u, text, ms) {
    u.emote = text;
    clearTimeout(u.timer);
    u.timer = setTimeout(() => { u.emote = ''; this.broadcast(); }, ms);
  }
  // 이 사람의 화면을 send로 계속 보낸다. 돌려주는 함수를 부르면 멈춘다.
  attach(token, send) {
    const u = this.users.get(token);
    if (!u) throw new Error('다시 들어와 주세요');
    u.sinks.add(send); this.changed();
    return () => { if (u.sinks.delete(send) && !u.sinks.size) { u.goneAt = Date.now(); this.changed(); } };
  }
  call(token, path, data = {}) {
    const u = this.users.get(token), { table } = this;
    if (!u) throw new Error('다시 들어와 주세요');
    if (path === 'act') {
      if (data.seq !== table.seq) throw new Error('상황이 바뀌었어요. 다시 골라주세요');
      table.act(u.id, data.type, data.amount);
    } else if (path === 'start') {
      if (u.id !== this.host) throw new Error('방장만 시작할 수 있어요');
      if (this.started) return;
      if (table.players.filter(p => this.online(p.id)).length < 2) throw new Error('두 명부터 시작할 수 있어요');
      for (const p of table.players) p.away = !this.online(p.id);
      this.started = true;
    } else if (path === 'away') table.get(u.id).away = !!data.away;
    else if (path === 'rebuy') table.rebuy(u.id);
    else if (path === 'leave') { table.leave(u.id); this.users.delete(token); }
    else if (path === 'emote' && EMOTES[data.n]) {
      this.bubble(u, EMOTES[data.n], 3000);
    } else if (path === 'chat') {
      const text = String(data.text ?? '').trim().slice(0, CHAT_LEN), now = Date.now();
      if (!text) return;
      u.sent = (u.sent || []).filter(t => now - t < 5000);
      if (u.sent.length >= 5) throw new Error('조금만 천천히 보내주세요');
      u.sent.push(now);
      this.chat = [...this.chat, { n: (this.chat.at(-1)?.n || 0) + 1, id: u.id, name: table.get(u.id).name, face: u.face, text }].slice(-CHAT_KEEP);
      this.bubble(u, text, 4500);
    } else throw new Error('모르는 요청이에요');
    this.changed();
  }
}
