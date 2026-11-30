'use strict';
/*
 * 교실 마피아 게임 서버
 * - 모든 게임 규칙과 직업 정보는 서버에만 있습니다.
 * - 학생에게는 "그 학생이 알아도 되는 정보"만 골라서 보냅니다.
 */
const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const { spawn, exec } = require('child_process');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { cleanText, hasBadWord } = require('./filter');

// ───────────────────────── 설정 ─────────────────────────
const PORT = Number(process.env.PORT) || 3000;
// Render 같은 인터넷 서버에서 실행 중인지 (Render는 RENDER, RENDER_EXTERNAL_URL을 자동으로 넣어 줌)
const ON_CLOUD = !!process.env.RENDER || !!process.env.PUBLIC_URL;
const PUBLIC_URL = String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
// 선생님 비밀번호 (숫자 4~12자리). 정하지 않으면 서버를 켤 때마다 새로 만들어 검은 창에 보여 줌
const PIN_FROM_ENV = /^\d{4,12}$/.test(process.env.TEACHER_PIN || '');
const TEACHER_PIN = PIN_FROM_ENV ? process.env.TEACHER_PIN : String(crypto.randomInt(0, 1000000)).padStart(6, '0');
// 인터넷 주소(Cloudflare 터널). 인터넷 서버에서는 필요 없음. 같은 와이파이에서만 쓰려면 TUNNEL=0
const USE_TUNNEL = !PUBLIC_URL && !ON_CLOUD && process.env.TUNNEL !== '0';
const OPEN_BROWSER = !ON_CLOUD && process.env.OPEN_BROWSER !== '0';

const MIN_PLAYERS = Number(process.env.MIN_PLAYERS) || 6;
const MAX_PLAYERS = 16;
const NAME_MAX = 8;
const CHAT_MAX = 100;
const CHAT_KEEP = 200;

// 도배 방지: 5초 안에 5번 넘게 보내거나, 같은 말을 3번 연속 보내면 채팅 제한 (점점 길어짐)
const SPAM = { windowMs: 5000, maxInWindow: 5, repeatMax: 3, muteSecs: [15, 30, 60] };

// 유령 능력 (미니게임으로 영혼 에너지를 모아서 사용)
const GHOST = {
  gameSec: 20,
  maxEnergy: 3,
  rewards: [
    { min: 24, energy: 2 },
    { min: 12, energy: 1 },
  ],
  cost: { peek: 2, vote: 1, whisper: 1 },
};

const ROLE_NAMES = { mafia: '마피아', doctor: '의사', police: '경찰', citizen: '시민' };
const CLAIMS = ['citizen', 'doctor', 'police', 'mafia', 'secret'];
const CLAIM_NAMES = { citizen: '시민', doctor: '의사', police: '경찰', mafia: '마피아', secret: '비밀' };
const AVATAR = {
  colors: ['#FF6B6B', '#FF9F43', '#FECA57', '#54D18C', '#2ED3C6', '#4EA8FF', '#7C83FF', '#C77DFF', '#FF7EB6', '#A67C52'],
  hats: ['none', 'cap', 'crown', 'ribbon', 'beanie', 'tophat', 'flower', 'horns', 'headphones'],
  faces: ['smile', 'cool', 'wink', 'sleepy', 'surprised', 'cat'],
};
const EMOTES = ['agree', 'no', 'suspect', 'shock', 'laugh', 'angry', 'shh', 'think', 'point', 'cry', 'knife', 'wait'];

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// 선생님 화면 자체는 누구나 열 수 있지만, 비밀번호 없이는 아무것도 보거나 조작할 수 없음
app.get('/teacher', (_req, res) => res.sendFile(path.join(__dirname, 'views', 'teacher.html')));
// 상태 확인용 (Render 무료 서버가 수업 중에 잠들지 않도록 선생님 화면이 주기적으로 호출)
app.get('/healthz', (_req, res) => res.type('text').send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

// ───────────────────────── 선생님 비밀번호 ─────────────────────────
const pinFails = new Map(); // ip -> { count, until }
function clientIp(socket) {
  const h = socket.handshake.headers;
  return h['cf-connecting-ip'] || String(h['x-forwarded-for'] || '').split(',')[0].trim() || socket.handshake.address;
}
function checkPin(socket, pin) {
  const ip = clientIp(socket);
  const f = pinFails.get(ip) || { count: 0, until: 0 };
  if (Date.now() < f.until) return '비밀번호를 여러 번 틀려서 5분 동안 잠겼어요.';
  const a = Buffer.from(String(pin || ''));
  const b = Buffer.from(TEACHER_PIN);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
    pinFails.delete(ip);
    return null;
  }
  f.count++;
  if (f.count >= 5) {
    f.until = Date.now() + 5 * 60 * 1000;
    f.count = 0;
  }
  pinFails.set(ip, f);
  return '선생님 비밀번호가 맞지 않아요.';
}

// ───────────────────────── 인터넷 주소 (Cloudflare 터널) ─────────────────────────
let tunnel = PUBLIC_URL
  ? { status: 'on', url: PUBLIC_URL, error: null, fixed: true }
  : { status: USE_TUNNEL ? 'starting' : 'off', url: null, error: null };

function findCloudflared() {
  const candidates = [
    process.env.CLOUDFLARED,
    path.join(__dirname, 'cloudflared.exe'),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || 'cloudflared';
}

function setTunnel(next) {
  tunnel = { ...tunnel, ...next };
  broadcastInfo();
}

function startTunnel() {
  let child;
  try {
    child = spawn(findCloudflared(), ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { windowsHide: true });
  } catch (e) {
    return setTunnel({ status: 'error', error: e.message });
  }
  const onData = (buf) => {
    const text = String(buf);
    const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && tunnel.url !== m[0]) setTunnel({ status: 'connecting', url: m[0], error: null });
    if (/Registered tunnel connection/i.test(text) && tunnel.url && tunnel.status !== 'on') {
      setTunnel({ status: 'on' });
      console.log(`\n  ✅ 인터넷 주소가 준비되었어요: ${tunnel.url}\n`);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', (e) => {
    setTunnel({
      status: 'error',
      url: null,
      error: e.code === 'ENOENT' ? 'cloudflared 프로그램을 찾지 못했어요. README의 설치 방법을 확인하세요.' : `터널 오류: ${e.message}`,
    });
  });
  child.on('exit', (code) => {
    if (tunnel.status === 'error') return;
    const neverStarted = !tunnel.url;
    setTunnel({
      status: 'error',
      url: null,
      error: neverStarted
        ? '이 네트워크에서는 인터넷 주소(터널)를 만들 수 없어요. 학교 보안 프로그램이 막고 있을 수 있어요. 같은 와이파이 주소를 쓰거나 정보 담당 선생님께 문의하세요.'
        : `인터넷 연결(터널)이 끊겼어요 (코드 ${code}). 서버를 껐다가 다시 켜 주세요.`,
    });
    if (neverStarted) console.log('\n  [!] 인터넷 주소(터널)를 만들지 못했어요. 학교 네트워크가 막고 있을 수 있어요.\n');
  });
  const stop = () => {
    try { child.kill(); } catch {}
  };
  process.on('exit', stop);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      stop();
      process.exit(0);
    });
  }
}

async function broadcastInfo() {
  for (const room of rooms.values()) {
    if (!room.hostSockets.size) continue;
    const info = await joinInfo(room);
    for (const sid of room.hostSockets) io.to(sid).emit('host:info', info);
  }
}

// ───────────────────────── 유틸 ─────────────────────────
const rooms = new Map();
const randId = (bytes = 8) => crypto.randomBytes(bytes).toString('hex');
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function newCode() {
  let code;
  do code = String(crypto.randomInt(0, 10000)).padStart(4, '0');
  while (rooms.has(code));
  return code;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function lanAddresses() {
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) list.push({ name, address: a.address });
    }
  }
  const score = (n) => (/wi-?fi|wlan|무선|wireless/i.test(n) ? 0 : /ethernet|이더넷/i.test(n) ? 1 : /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker/i.test(n) ? 3 : 2);
  list.sort((a, b) => score(a.name) - score(b.name));
  return list;
}

const safeAck = (ack) => (typeof ack === 'function' ? ack : () => {});

function cleanAvatar(a) {
  a = a || {};
  return {
    color: AVATAR.colors.includes(a.color) ? a.color : AVATAR.colors[crypto.randomInt(0, AVATAR.colors.length)],
    hat: AVATAR.hats.includes(a.hat) ? a.hat : 'none',
    face: AVATAR.faces.includes(a.face) ? a.face : 'smile',
  };
}

function randomPos() {
  return { x: 0.1 + Math.random() * 0.8, y: 0.45 + Math.random() * 0.4 };
}

// ───────────────────────── 방 ─────────────────────────
function createRoom() {
  const room = {
    code: newCode(),
    hostToken: randId(16),
    hostSockets: new Set(),
    settings: {
      mafia: 2,
      doctor: 1,
      police: 1,
      intro: 60,
      day: 180,
      vote: 60,
      night: 60,
      result: 8,
      revealRole: false,
      chat: true,
      ghostPowers: true,
      extraWords: [],
    },
    players: new Map(),
    banned: new Set(),
    phase: 'lobby', // lobby | intro | day | vote | voteResult | night | morning | end
    day: 0,
    timer: { active: false, paused: false, endsAt: 0, remaining: 0 },
    votes: new Map(), // voterId -> targetId | 'skip'
    ghostVotes: new Map(), // ghostId -> targetId
    night: emptyNight(),
    lastResult: null,
    resultSeq: 0,
    log: [],
    chats: { public: [], mafia: [], dead: [] },
    winner: null,
    lastActivity: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}

function emptyNight() {
  return { mafia: new Map(), doctor: new Map(), police: new Map(), suspects: new Map() };
}

function freshGhost() {
  return { energy: 0, peeks: [], peekDay: 0, whisperDay: 0, round: null, best: 0, games: 0 };
}

const inGame = (room) => room.phase !== 'lobby' && room.phase !== 'end';
const alivePlayers = (room) => [...room.players.values()].filter((p) => p.alive);

function addLog(room, text) {
  room.log.push({ t: Date.now(), text });
  if (room.log.length > 120) room.log.shift();
}

function addChat(room, channel, msg) {
  const list = room.chats[channel];
  list.push({ id: randId(4), t: Date.now(), ...msg });
  if (list.length > CHAT_KEEP) list.shift();
}

// ───────────────────────── 타이머 ─────────────────────────
function setTimer(room, sec) {
  room.timer = { active: sec > 0, paused: false, endsAt: Date.now() + sec * 1000, remaining: sec * 1000 };
}
function remainingMs(room) {
  const t = room.timer;
  if (!t.active) return 0;
  return t.paused ? t.remaining : Math.max(0, t.endsAt - Date.now());
}
function adjustTimer(room, deltaSec) {
  const t = room.timer;
  if (!t.active) return;
  if (t.paused) t.remaining = Math.max(1000, t.remaining + deltaSec * 1000);
  else t.endsAt = Math.max(Date.now() + 1000, t.endsAt + deltaSec * 1000);
}
function togglePause(room) {
  const t = room.timer;
  if (!t.active) return;
  if (t.paused) {
    t.endsAt = Date.now() + t.remaining;
    t.paused = false;
  } else {
    t.remaining = remainingMs(room);
    t.paused = true;
  }
}
function shortenTimer(room, sec) {
  const t = room.timer;
  if (t.active && !t.paused && remainingMs(room) > sec * 1000) t.endsAt = Date.now() + sec * 1000;
}
function timerPayload(room) {
  return { remaining: Math.ceil(remainingMs(room) / 1000), paused: room.timer.paused, active: room.timer.active };
}

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.timer.active && !room.timer.paused && now >= room.timer.endsAt) advance(room);
    io.to(room.code).emit('timer', timerPayload(room));
    const someone = room.hostSockets.size > 0 || [...room.players.values()].some((p) => p.connected);
    if (!someone && now - room.lastActivity > 3 * 60 * 60 * 1000) rooms.delete(room.code);
  }
}, 1000);

// ───────────────────────── 게임 진행 ─────────────────────────
function roleCountError(n, s) {
  if (n < MIN_PLAYERS) return `최소 ${MIN_PLAYERS}명이 필요해요. (현재 ${n}명)`;
  if (n > MAX_PLAYERS) return `최대 ${MAX_PLAYERS}명까지 할 수 있어요.`;
  if (s.mafia >= n - s.mafia) return `마피아 ${s.mafia}명은 ${n}명에게 너무 많아요. 마피아 수를 줄여 주세요.`;
  if (s.mafia + s.doctor + s.police > n) return '직업 수가 인원보다 많아요.';
  return null;
}

function startGame(room) {
  const players = [...room.players.values()];
  const s = room.settings;
  const err = roleCountError(players.length, s);
  if (err) return err;
  const roles = [];
  for (let i = 0; i < s.mafia; i++) roles.push('mafia');
  for (let i = 0; i < s.doctor; i++) roles.push('doctor');
  for (let i = 0; i < s.police; i++) roles.push('police');
  while (roles.length < players.length) roles.push('citizen');
  shuffle(roles);
  shuffle(players).forEach((p, i) => resetPlayerForGame(p, roles[i]));
  room.chats = { public: [], mafia: [], dead: [] };
  room.log = [];
  room.winner = null;
  room.lastResult = null;
  room.votes.clear();
  room.ghostVotes.clear();
  room.day = 1;
  addLog(room, `게임 시작! ${players.length}명 (마피아 ${s.mafia}, 의사 ${s.doctor}, 경찰 ${s.police})`);
  addChat(room, 'public', { system: true, text: '게임이 시작되었어요. 오른쪽 위 [내 직업]을 눌러 몰래 확인하세요!' });
  enterPhase(room, s.intro > 0 ? 'intro' : 'day');
  return null;
}

function resetPlayerForGame(p, role) {
  p.role = role;
  p.alive = true;
  p.diedDay = null;
  p.diedBy = null;
  p.policeResults = [];
  p.prediction = [];
  p.claim = null;
  p.introLine = '';
  p.ghost = freshGhost();
  p.muteLevel = 0;
  p.mutedUntil = 0;
}

function resetToLobby(room) {
  for (const p of room.players.values()) resetPlayerForGame(p, null);
  room.phase = 'lobby';
  room.day = 0;
  room.timer = { active: false, paused: false, endsAt: 0, remaining: 0 };
  room.votes.clear();
  room.ghostVotes.clear();
  room.night = emptyNight();
  room.lastResult = null;
  room.winner = null;
  room.log = [];
  room.chats = { public: [], mafia: [], dead: [] };
  addChat(room, 'public', { system: true, text: '대기실로 돌아왔어요. 선생님이 새 게임을 시작할 거예요.' });
  sync(room);
}

function enterPhase(room, phase) {
  const s = room.settings;
  room.phase = phase;
  switch (phase) {
    case 'intro':
      setTimer(room, s.intro);
      addLog(room, '1일차 자기소개 시작');
      addChat(room, 'public', { system: true, text: '🙋 자기소개 시간이에요. 아래 버튼으로 내 직업을 말해 주세요. (거짓말해도 돼요!)' });
      break;
    case 'day':
      setTimer(room, s.day);
      addLog(room, `${room.day}일차 낮 토론 시작`);
      addChat(room, 'public', { system: true, text: `☀️ ${room.day}일차 낮, 대화의 시간입니다. 누가 마피아일까요?` });
      break;
    case 'vote':
      room.votes.clear();
      room.ghostVotes.clear();
      setTimer(room, s.vote);
      addChat(room, 'public', { system: true, text: '🗳️ 투표 시간이에요.' });
      break;
    case 'voteResult':
      resolveVote(room);
      setTimer(room, s.result);
      break;
    case 'night':
      room.night = emptyNight();
      setTimer(room, s.night);
      addChat(room, 'public', { system: true, text: `🌙 ${room.day}일차 밤이 되었어요.` });
      addChat(room, 'mafia', { system: true, text: `🌙 ${room.day}일차 밤: 캐릭터를 눌러 대상을 고르세요. 모두 같은 사람을 고르면 결정돼요.` });
      break;
    case 'morning':
      room.day += 1;
      resolveNight(room);
      setTimer(room, s.result);
      break;
    case 'end':
      room.timer = { active: false, paused: false, endsAt: 0, remaining: 0 };
      break;
  }
  sync(room);
}

function advance(room) {
  switch (room.phase) {
    case 'intro':
      return enterPhase(room, 'day');
    case 'day':
      return enterPhase(room, 'vote');
    case 'vote':
      return enterPhase(room, 'voteResult');
    case 'voteResult':
      return room.winner ? endGame(room) : enterPhase(room, 'night');
    case 'night':
      return enterPhase(room, 'morning');
    case 'morning':
      return room.winner ? endGame(room) : enterPhase(room, 'day');
  }
}

function kill(room, p, by) {
  p.alive = false;
  p.diedDay = room.day;
  p.diedBy = by;
  addChat(room, 'dead', { system: true, text: `👻 ${p.name}님이 유령이 되었어요.` });
}

function publicDead(room, p) {
  return { id: p.id, name: p.name, avatar: p.avatar, role: room.settings.revealRole ? p.role : null };
}

function tallyVotes(room) {
  const counts = new Map();
  const ghostCounts = new Map();
  let skip = 0;
  let voted = 0;
  for (const [voterId, target] of room.votes) {
    const v = room.players.get(voterId);
    if (!v || !v.alive) continue;
    voted++;
    if (target === 'skip') {
      skip++;
      continue;
    }
    if (!room.players.get(target)?.alive) continue;
    counts.set(target, (counts.get(target) || 0) + 1);
  }
  for (const [ghostId, target] of room.ghostVotes) {
    const g = room.players.get(ghostId);
    if (!g || g.alive || !room.players.get(target)?.alive) continue;
    counts.set(target, (counts.get(target) || 0) + 1);
    ghostCounts.set(target, (ghostCounts.get(target) || 0) + 1);
  }
  const tally = [...counts.entries()]
    .map(([id, count]) => ({ id, name: room.players.get(id).name, count, ghost: ghostCounts.get(id) || 0 }))
    .sort((a, b) => b.count - a.count);
  return { tally, skip, voted };
}

function resolveVote(room) {
  const alive = alivePlayers(room);
  const { tally, skip, voted } = tallyVotes(room);
  let executed = null;
  let reason = null;
  if (!tally.length) reason = 'none';
  else {
    const top = tally[0].count;
    const tops = tally.filter((t) => t.count === top);
    if (tops.length > 1) reason = 'tie';
    else if (skip >= top) reason = 'skip';
    else executed = room.players.get(tops[0].id);
  }
  if (executed) {
    kill(room, executed, 'vote');
    addLog(room, `${room.day}일차 투표: ${executed.name} 처형 (${ROLE_NAMES[executed.role]})`);
    addChat(room, 'public', {
      system: true,
      text: `⚖️ 투표 결과 ${executed.name}님이 처형되었어요.` + (room.settings.revealRole ? ` (${ROLE_NAMES[executed.role]})` : ''),
    });
  } else {
    const why = { tie: '동점이라', skip: '기권이 많아서', none: '표가 없어서' }[reason];
    addLog(room, `${room.day}일차 투표: ${why} 아무도 처형되지 않음`);
    addChat(room, 'public', { system: true, text: `⚖️ ${why} 아무도 처형되지 않았어요.` });
  }
  room.resultSeq++;
  room.lastResult = {
    seq: room.resultSeq,
    kind: 'vote',
    day: room.day,
    executed: executed ? publicDead(room, executed) : null,
    reason,
    tally: tally.map(({ name, count, ghost }) => ({ name, count, ghost })),
    skip,
    notVoted: alive.length - voted,
  };
  checkWin(room);
}

// 마피아 대상: 가장 많이 고른 사람, 같으면 가장 최근에 고른 사람
function mafiaDecision(room) {
  const counts = new Map();
  for (const [id, pick] of room.night.mafia) {
    if (!room.players.get(id)?.alive || !room.players.get(pick.target)?.alive) continue;
    const c = counts.get(pick.target) || { n: 0, t: 0 };
    c.n++;
    c.t = Math.max(c.t, pick.t);
    counts.set(pick.target, c);
  }
  let best = null;
  for (const [target, c] of counts) {
    if (!best || c.n > best.n || (c.n === best.n && c.t > best.t)) best = { target, ...c };
  }
  return best ? best.target : null;
}

function mafiaUnanimous(room) {
  const aliveMafia = alivePlayers(room).filter((p) => p.role === 'mafia');
  if (!aliveMafia.length) return true;
  const targets = aliveMafia.map((m) => room.night.mafia.get(m.id)?.target);
  return targets.every((t) => t && t === targets[0]);
}

function nightActionsDone(room) {
  const alive = alivePlayers(room);
  if (!mafiaUnanimous(room)) return false;
  for (const role of ['doctor', 'police']) {
    if (alive.some((p) => p.role === role && !room.night[role].has(p.id))) return false;
  }
  return true;
}

function resolveNight(room) {
  const n = room.night;
  const targetId = mafiaDecision(room);
  const target = targetId ? room.players.get(targetId) : null;
  const protectedIds = new Set([...n.doctor.entries()].filter(([id]) => room.players.has(id)).map(([, t]) => t));
  let killed = null;
  let saved = false;
  if (target && target.alive) {
    if (protectedIds.has(target.id)) saved = true;
    else {
      kill(room, target, 'mafia');
      killed = target;
    }
  }
  const nameOf = (id) => room.players.get(id)?.name || '?';
  for (const [policeId, t] of n.police) {
    const police = room.players.get(policeId);
    const tp = room.players.get(t);
    if (police && tp) police.policeResults.push({ day: room.day - 1, name: tp.name, isMafia: tp.role === 'mafia' });
  }
  addLog(
    room,
    `${room.day - 1}일차 밤: 마피아→${target ? target.name : '없음'}, 의사→${[...n.doctor.values()].map(nameOf).join(',') || '없음'}, 경찰→${[...n.police.values()].map(nameOf).join(',') || '없음'} ⇒ ` +
      (killed ? `${killed.name} 사망` : saved ? '의사가 살림' : '사망자 없음')
  );
  if (killed) {
    addChat(room, 'public', {
      system: true,
      text: `🌅 ${room.day}일차 아침. 지난밤 ${killed.name}님이 마피아에게 당했어요.` + (room.settings.revealRole ? ` (${ROLE_NAMES[killed.role]})` : ''),
    });
  } else {
    addChat(room, 'public', {
      system: true,
      text: saved ? `🌅 ${room.day}일차 아침. 누군가 공격받았지만 의사가 살려냈어요!` : `🌅 ${room.day}일차 아침. 지난밤에는 아무 일도 없었어요.`,
    });
  }
  room.resultSeq++;
  room.lastResult = { seq: room.resultSeq, kind: 'morning', day: room.day, killed: killed ? publicDead(room, killed) : null, saved };
  checkWin(room);
}

function checkWin(room) {
  const alive = alivePlayers(room);
  const mafia = alive.filter((p) => p.role === 'mafia').length;
  const others = alive.length - mafia;
  if (mafia === 0) room.winner = 'citizen';
  else if (mafia >= others) room.winner = 'mafia';
  return room.winner;
}

function endGame(room) {
  addLog(room, room.winner === 'mafia' ? '마피아 승리!' : '시민 승리!');
  addChat(room, 'public', { system: true, text: room.winner === 'mafia' ? '🔪 마피아 팀이 승리했어요!' : '🎉 시민 팀이 승리했어요!' });
  enterPhase(room, 'end');
}

// ───────────────────────── 도배 방지 ─────────────────────────
function mutedFor(p) {
  return Math.max(0, Math.ceil(((p.mutedUntil || 0) - Date.now()) / 1000));
}

function spamCheck(p, key) {
  const now = Date.now();
  if (mutedFor(p) > 0) return `도배 방지로 ${mutedFor(p)}초 동안 채팅을 쓸 수 없어요.`;
  p.chatTimes = (p.chatTimes || []).filter((t) => now - t < SPAM.windowMs);
  p.chatTimes.push(now);
  if (key && key === p.lastKey && now - p.lastKeyAt < 20000) p.repeat = (p.repeat || 1) + 1;
  else p.repeat = 1;
  p.lastKey = key;
  p.lastKeyAt = now;
  if (p.chatTimes.length > SPAM.maxInWindow || p.repeat >= SPAM.repeatMax) {
    const sec = SPAM.muteSecs[Math.min(p.muteLevel || 0, SPAM.muteSecs.length - 1)];
    p.muteLevel = (p.muteLevel || 0) + 1;
    p.mutedUntil = now + sec * 1000;
    p.chatTimes = [];
    p.repeat = 0;
    return `너무 빨리(또는 같은 말을 반복해서) 보냈어요. ${sec}초 동안 채팅을 쉬어요.`;
  }
  return null;
}

// ───────────────────────── 화면에 보낼 정보 ─────────────────────────
function predictionScores(room) {
  return [...room.players.values()]
    .filter((p) => !p.alive && p.prediction && p.prediction.length)
    .map((p) => ({
      name: p.name,
      picks: p.prediction.map((id) => room.players.get(id)).filter(Boolean).map((t) => ({ name: t.name, correct: t.role === 'mafia' })),
    }))
    .map((r) => ({ ...r, correct: r.picks.filter((x) => x.correct).length }))
    .sort((a, b) => b.correct - a.correct);
}

function playerView(room, me) {
  const started = room.phase !== 'lobby';
  const ended = room.phase === 'end';
  const isMafia = started && me.role === 'mafia';
  const s = room.settings;

  const players = [...room.players.values()].map((p) => {
    let role = null;
    if (started) {
      if (ended || p.id === me.id) role = p.role;
      else if (isMafia && p.role === 'mafia') role = 'mafia';
      else if (!p.alive && s.revealRole) role = p.role;
    }
    return {
      id: p.id,
      name: p.name,
      alive: p.alive,
      connected: p.connected,
      role,
      avatar: p.avatar,
      pos: p.pos,
      claim: p.claim,
      introLine: p.introLine,
    };
  });

  let myAction = null;
  if (room.phase === 'vote') myAction = room.votes.get(me.id) || null;
  if (room.phase === 'night' && me.alive) {
    if (me.role === 'mafia') myAction = room.night.mafia.get(me.id)?.target || null;
    else if (me.role === 'doctor') myAction = room.night.doctor.get(me.id) || null;
    else if (me.role === 'police') myAction = room.night.police.get(me.id) || null;
    else myAction = room.night.suspects.get(me.id) || null;
  }

  let mafiaPicks = null;
  if (isMafia && room.phase === 'night') {
    mafiaPicks = [...room.night.mafia.entries()]
      .filter(([id]) => room.players.get(id)?.alive)
      .map(([id, pick]) => ({ by: id, byName: room.players.get(id).name, target: pick.target }));
  }

  const chats = { public: room.chats.public };
  if (isMafia || ended) chats.mafia = room.chats.mafia;
  if ((started && !me.alive) || ended) chats.dead = room.chats.dead;

  const canChat = {
    public: s.chat && (ended || room.phase === 'lobby' || (me.alive && room.phase !== 'night')),
    mafia: s.chat && isMafia && me.alive && room.phase === 'night',
    dead: s.chat && started && !ended && !me.alive,
  };

  const g = me.ghost || freshGhost();
  const ghost =
    started && !me.alive && !ended
      ? {
          enabled: s.ghostPowers,
          energy: g.energy,
          maxEnergy: GHOST.maxEnergy,
          cost: GHOST.cost,
          gameSec: GHOST.gameSec,
          rewards: GHOST.rewards,
          peeks: g.peeks,
          canPeek: g.peekDay !== room.day,
          canWhisper: g.whisperDay !== room.day && (room.phase === 'day' || room.phase === 'intro'),
          ghostVote: room.phase === 'vote' ? room.ghostVotes.get(me.id) || null : null,
          best: g.best,
        }
      : null;

  return {
    code: room.code,
    phase: room.phase,
    day: room.day,
    timer: timerPayload(room),
    settings: {
      mafia: s.mafia,
      doctor: s.doctor,
      police: s.police,
      revealRole: s.revealRole,
      minPlayers: MIN_PLAYERS,
      maxPlayers: MAX_PLAYERS,
    },
    me: { id: me.id, name: me.name, alive: me.alive, role: started ? me.role : null, avatar: me.avatar, claim: me.claim },
    players,
    myAction,
    mafiaPicks,
    mafiaTarget: isMafia && room.phase === 'night' ? mafiaDecision(room) : null,
    voteProgress:
      room.phase === 'vote'
        ? { done: [...room.votes.keys()].filter((id) => room.players.get(id)?.alive).length, total: alivePlayers(room).length }
        : null,
    policeResults: started && me.role === 'police' ? me.policeResults : [],
    prediction: started && !me.alive ? me.prediction : [],
    ghost,
    mutedFor: mutedFor(me),
    lastResult: room.lastResult,
    chats,
    canChat,
    winner: ended ? room.winner : null,
    predictions: ended ? predictionScores(room) : null,
  };
}

function hostView(room) {
  const name = (id) => (id === 'skip' ? '기권' : id ? room.players.get(id)?.name || '?' : null);
  const n = room.night;
  const { tally, skip } = room.phase === 'vote' ? tallyVotes(room) : { tally: [], skip: 0 };
  return {
    code: room.code,
    phase: room.phase,
    day: room.day,
    timer: timerPayload(room),
    settings: room.settings,
    limits: { minPlayers: MIN_PLAYERS, maxPlayers: MAX_PLAYERS },
    players: [...room.players.values()].map((p) => {
      let night = null;
      if (room.phase === 'night') {
        if (p.role === 'mafia') night = name(n.mafia.get(p.id)?.target);
        else if (p.role === 'doctor') night = name(n.doctor.get(p.id));
        else if (p.role === 'police') night = name(n.police.get(p.id));
        else night = name(n.suspects.get(p.id));
      }
      return {
        id: p.id,
        name: p.name,
        alive: p.alive,
        connected: p.connected,
        role: p.role,
        avatar: p.avatar,
        claim: p.claim,
        introLine: p.introLine,
        vote: room.phase === 'vote' ? name(room.votes.get(p.id)) : null,
        ghostVote: room.phase === 'vote' ? name(room.ghostVotes.get(p.id)) : null,
        night,
        prediction: (p.prediction || []).map(name),
        policeResults: p.policeResults || [],
        energy: p.ghost ? p.ghost.energy : 0,
        ghostPeeks: p.ghost ? p.ghost.peeks : [],
        mutedFor: mutedFor(p),
      };
    }),
    night: {
      decision: room.phase === 'night' ? name(mafiaDecision(room)) : null,
      unanimous: room.phase === 'night' ? mafiaUnanimous(room) : false,
      doctor: [...n.doctor.values()].map(name),
      police: [...n.police.values()].map(name),
    },
    voteTally: tally.map(({ name: nm, count, ghost }) => ({ name: nm, count, ghost })),
    voteSkip: skip,
    voteProgress:
      room.phase === 'vote'
        ? { done: [...room.votes.keys()].filter((id) => room.players.get(id)?.alive).length, total: alivePlayers(room).length }
        : null,
    lastResult: room.lastResult,
    log: room.log,
    chats: room.chats,
    winner: room.winner,
    predictions: predictionScores(room),
  };
}

function sync(room) {
  room.lastActivity = Date.now();
  for (const p of room.players.values()) {
    if (p.socketId) io.to(p.socketId).emit('state', playerView(room, p));
  }
  if (room.hostSockets.size) {
    const hv = hostView(room);
    for (const sid of room.hostSockets) io.to(sid).emit('hostState', hv);
  }
}

async function joinInfo(room) {
  const lan = ON_CLOUD ? [] : lanAddresses().map((a) => ({ name: a.name, url: `http://${a.address}:${PORT}/?code=${room.code}` }));
  const internet = tunnel.url ? `${tunnel.url}/?code=${room.code}` : null;
  const qrTarget = tunnel.status === 'on' ? internet : tunnel.status === 'off' ? lan[0]?.url : null;
  let qr = null;
  if (qrTarget) {
    try {
      qr = await QRCode.toDataURL(qrTarget, { margin: 1, width: 260 });
    } catch {
      qr = null;
    }
  }
  return {
    tunnel: { status: tunnel.status, error: tunnel.error, fixed: !!tunnel.fixed },
    internet,
    shortInternet: tunnel.url ? tunnel.url.replace(/^https?:\/\//, '') : null,
    lan,
    qr,
    localUrl: ON_CLOUD ? null : `http://localhost:${PORT}/?code=${room.code}`,
  };
}

// ───────────────────────── 소켓 ─────────────────────────
io.on('connection', (socket) => {
  const ctx = () => {
    const room = rooms.get(socket.data.code);
    if (!room) return {};
    const me = room.players.get(socket.data.pid);
    if (!me || me.socketId !== socket.id) return {};
    return { room, me };
  };
  const hostRoom = () => {
    const room = rooms.get(socket.data.hostCode);
    return room && room.hostSockets.has(socket.id) ? room : null;
  };

  // ── 학생: 입장 ──
  socket.on('join', (data, ack) => {
    ack = safeAck(ack);
    data = data || {};
    const room = rooms.get(String(data.code || '').trim());
    if (!room) return ack({ ok: false, error: '방 코드를 찾을 수 없어요. 선생님께 코드를 다시 확인하세요.' });

    const token = typeof data.token === 'string' ? data.token : '';
    if (token && room.banned.has(token)) return ack({ ok: false, error: '선생님이 이 방에서 내보냈어요.' });
    const existing = token && [...room.players.values()].find((p) => p.token === token);
    if (existing) {
      if (existing.socketId && existing.socketId !== socket.id) io.to(existing.socketId).emit('replaced');
      existing.socketId = socket.id;
      existing.connected = true;
      socket.data.code = room.code;
      socket.data.pid = existing.id;
      socket.join(room.code);
      ack({ ok: true, token: existing.token, code: room.code, name: existing.name });
      return sync(room);
    }

    const name = String(data.name || '').trim().replace(/\s+/g, ' ');
    if (!name) return ack({ ok: false, error: '닉네임을 입력하세요.' });
    if ([...name].length > NAME_MAX) return ack({ ok: false, error: `닉네임은 ${NAME_MAX}글자까지 쓸 수 있어요.` });
    if (hasBadWord(name, room.settings.extraWords)) return ack({ ok: false, error: '사용할 수 없는 닉네임이에요.' });
    if (/사회자|선생님|관리자|유령/.test(name)) return ack({ ok: false, error: '그 닉네임은 쓸 수 없어요.' });
    if (room.phase !== 'lobby') return ack({ ok: false, error: '이미 게임이 시작되었어요. 다음 판을 기다려 주세요.' });
    if (room.players.size >= MAX_PLAYERS) return ack({ ok: false, error: `방이 가득 찼어요. (최대 ${MAX_PLAYERS}명)` });
    if ([...room.players.values()].some((p) => p.name === name)) return ack({ ok: false, error: '이미 같은 닉네임이 있어요.' });

    const player = {
      id: randId(4),
      token: randId(16),
      name,
      socketId: socket.id,
      connected: true,
      avatar: cleanAvatar(data.avatar),
      pos: randomPos(),
      lastMove: 0,
    };
    resetPlayerForGame(player, null);
    room.players.set(player.id, player);
    socket.data.code = room.code;
    socket.data.pid = player.id;
    socket.join(room.code);
    addChat(room, 'public', { system: true, text: `${name}님이 광장에 들어왔어요.` });
    ack({ ok: true, token: player.token, code: room.code, name });
    sync(room);
  });

  socket.on('leave', () => {
    const { room, me } = ctx();
    if (!room) return;
    socket.leave(room.code);
    socket.data.code = null;
    if (room.phase === 'lobby') {
      room.players.delete(me.id);
      addChat(room, 'public', { system: true, text: `${me.name}님이 나갔어요.` });
    } else {
      me.socketId = null;
      me.connected = false;
    }
    sync(room);
  });

  // ── 캐릭터 ──
  socket.on('avatar', (data) => {
    const { room, me } = ctx();
    if (!room || room.phase !== 'lobby') return;
    me.avatar = cleanAvatar({ ...me.avatar, ...(data || {}) });
    sync(room);
  });

  socket.on('move', (data) => {
    const { room, me } = ctx();
    if (!room || !data) return;
    // 자기소개 시간에는 모두 줄을 서 있으므로 이동 불가
    if (!['lobby', 'day', 'voteResult', 'morning', 'end'].includes(room.phase)) return;
    if (inGame(room) && !me.alive) return;
    const now = Date.now();
    if (now - me.lastMove < 120) return;
    me.lastMove = now;
    const x = Number(data.x);
    const y = Number(data.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    me.pos = { x: clamp(x, 0.04, 0.96), y: clamp(y, 0.3, 0.94) };
    io.to(room.code).emit('pos', { id: me.id, x: me.pos.x, y: me.pos.y });
  });

  // ── 채팅 ──
  socket.on('chat', (data, ack) => {
    ack = safeAck(ack);
    const { room, me } = ctx();
    if (!room || !data) return;
    const channel = data.channel;
    const view = playerView(room, me);
    if (!['public', 'mafia', 'dead'].includes(channel) || !view.canChat[channel]) return ack({ ok: false, error: '지금은 이 채팅을 쓸 수 없어요.' });
    const emote = typeof data.emote === 'string' && EMOTES.includes(data.emote) ? data.emote : null;
    const raw = emote ? '' : String(data.text || '').trim().slice(0, CHAT_MAX);
    if (!emote && !raw) return ack({ ok: false });
    const err = spamCheck(me, emote ? `e:${emote}` : raw);
    if (err) {
      sync(room);
      return ack({ ok: false, error: err, muted: true });
    }
    const msg = { from: me.id, name: me.name };
    if (emote) msg.emote = emote;
    else msg.text = cleanText(raw, room.settings.extraWords);
    addChat(room, channel, msg);
    ack({ ok: true });
    sync(room);
  });

  // ── 자기소개: 내가 주장하는 직업 ──
  socket.on('claim', (data, ack) => {
    ack = safeAck(ack);
    const { room, me } = ctx();
    if (!room || !me.alive || !['intro', 'day'].includes(room.phase) || !data) return ack({ ok: false });
    if (!CLAIMS.includes(data.role)) return ack({ ok: false });
    const line = String(data.line || '').trim().slice(0, 40);
    const err = spamCheck(me, `c:${data.role}:${line}`);
    if (err) {
      sync(room);
      return ack({ ok: false, error: err, muted: true });
    }
    me.claim = data.role;
    me.introLine = line ? cleanText(line, room.settings.extraWords) : '';
    addChat(room, 'public', {
      from: me.id,
      name: me.name,
      claim: data.role,
      text: `저는 ${CLAIM_NAMES[data.role] === '비밀' ? '비밀이에요' : CLAIM_NAMES[data.role] + '입니다'}!${me.introLine ? ' ' + me.introLine : ''}`,
    });
    ack({ ok: true });
    sync(room);
  });

  // ── 투표 ──
  socket.on('vote', (data) => {
    const { room, me } = ctx();
    if (!room || room.phase !== 'vote' || !me.alive || !data) return;
    const target = data.target;
    if (target !== 'skip') {
      const t = room.players.get(target);
      if (!t || !t.alive || t.id === me.id) return;
    }
    room.votes.set(me.id, target);
    if (alivePlayers(room).every((p) => room.votes.has(p.id))) shortenTimer(room, 3);
    sync(room);
  });

  // ── 밤 행동 ──
  socket.on('nightAction', (data) => {
    const { room, me } = ctx();
    if (!room || room.phase !== 'night' || !me.alive || !data) return;
    const t = room.players.get(data.target);
    if (!t || !t.alive) return;
    if (me.role === 'mafia') {
      if (t.role === 'mafia') return;
      room.night.mafia.set(me.id, { target: t.id, t: Date.now() });
    } else if (me.role === 'doctor') {
      room.night.doctor.set(me.id, t.id);
    } else if (me.role === 'police') {
      if (t.id === me.id) return;
      room.night.police.set(me.id, t.id);
    } else {
      if (t.id === me.id) return;
      room.night.suspects.set(me.id, t.id);
    }
    if (nightActionsDone(room)) shortenTimer(room, 5);
    sync(room);
  });

  // ── 관전 예측 ──
  socket.on('predict', (data) => {
    const { room, me } = ctx();
    if (!room || !inGame(room) || me.alive || !data || !Array.isArray(data.ids)) return;
    me.prediction = [...new Set(data.ids)].filter((id) => id !== me.id && room.players.has(id)).slice(0, room.settings.mafia);
    sync(room);
  });

  // ── 유령: 미니게임과 능력 ──
  const ghostCtx = (ack) => {
    const c = ctx();
    if (!c.room || !inGame(c.room) || c.me.alive) {
      ack({ ok: false, error: '유령만 쓸 수 있어요.' });
      return {};
    }
    if (!c.room.settings.ghostPowers) {
      ack({ ok: false, error: '선생님이 유령 능력을 꺼 두었어요.' });
      return {};
    }
    return c;
  };

  socket.on('ghost:start', (_d, ack) => {
    ack = safeAck(ack);
    const { me } = ghostCtx(ack);
    if (!me) return;
    me.ghost.round = { id: randId(4), start: Date.now() };
    ack({ ok: true, id: me.ghost.round.id, sec: GHOST.gameSec });
  });

  socket.on('ghost:finish', (data, ack) => {
    ack = safeAck(ack);
    const { room, me } = ghostCtx(ack);
    if (!me) return;
    const round = me.ghost.round;
    if (!round || round.id !== data?.id) return ack({ ok: false, error: '게임 기록을 찾을 수 없어요.' });
    const elapsed = Date.now() - round.start;
    me.ghost.round = null;
    if (elapsed < (GHOST.gameSec - 1) * 1000 || elapsed > (GHOST.gameSec + 30) * 1000) return ack({ ok: false, error: '시간이 맞지 않아서 점수를 받지 못했어요.' });
    const score = clamp(Math.round(Number(data?.score) || 0), 0, 60);
    const reward = GHOST.rewards.find((r) => score >= r.min);
    const before = me.ghost.energy;
    me.ghost.energy = Math.min(GHOST.maxEnergy, before + (reward ? reward.energy : 0));
    me.ghost.best = Math.max(me.ghost.best, score);
    me.ghost.games++;
    ack({ ok: true, score, gained: me.ghost.energy - before, energy: me.ghost.energy });
    sync(room);
  });

  socket.on('ghost:peek', (data, ack) => {
    ack = safeAck(ack);
    const { room, me } = ghostCtx(ack);
    if (!me) return;
    const t = room.players.get(data?.target);
    if (!t || t.id === me.id) return ack({ ok: false, error: '대상을 다시 골라 주세요.' });
    if (me.ghost.peekDay === room.day) return ack({ ok: false, error: '투시는 하루에 한 번만 쓸 수 있어요.' });
    if (me.ghost.energy < GHOST.cost.peek) return ack({ ok: false, error: `영혼 에너지가 ${GHOST.cost.peek}개 필요해요.` });
    me.ghost.energy -= GHOST.cost.peek;
    me.ghost.peekDay = room.day;
    const result = { day: room.day, name: t.name, isMafia: t.role === 'mafia' };
    me.ghost.peeks.push(result);
    addLog(room, `👻 ${me.name} 투시 → ${t.name} (${t.role === 'mafia' ? '마피아' : '마피아 아님'})`);
    ack({ ok: true, result });
    sync(room);
  });

  socket.on('ghost:vote', (data, ack) => {
    ack = safeAck(ack);
    const { room, me } = ghostCtx(ack);
    if (!me) return;
    if (room.phase !== 'vote') return ack({ ok: false, error: '유령표는 투표 시간에만 쓸 수 있어요.' });
    const t = room.players.get(data?.target);
    if (!t || !t.alive) return ack({ ok: false, error: '살아 있는 사람에게만 투표할 수 있어요.' });
    if (!room.ghostVotes.has(me.id)) {
      if (me.ghost.energy < GHOST.cost.vote) return ack({ ok: false, error: `영혼 에너지가 ${GHOST.cost.vote}개 필요해요.` });
      me.ghost.energy -= GHOST.cost.vote;
    }
    room.ghostVotes.set(me.id, t.id);
    ack({ ok: true });
    sync(room);
  });

  socket.on('ghost:whisper', (data, ack) => {
    ack = safeAck(ack);
    const { room, me } = ghostCtx(ack);
    if (!me) return;
    if (!['intro', 'day'].includes(room.phase)) return ack({ ok: false, error: '속삭임은 낮에만 쓸 수 있어요.' });
    if (me.ghost.whisperDay === room.day) return ack({ ok: false, error: '속삭임은 하루에 한 번만 쓸 수 있어요.' });
    if (me.ghost.energy < GHOST.cost.whisper) return ack({ ok: false, error: `영혼 에너지가 ${GHOST.cost.whisper}개 필요해요.` });
    const raw = String(data?.text || '').trim().slice(0, 40);
    if (!raw) return ack({ ok: false, error: '속삭일 말을 적어 주세요.' });
    const err = spamCheck(me, `w:${raw}`);
    if (err) return ack({ ok: false, error: err });
    me.ghost.energy -= GHOST.cost.whisper;
    me.ghost.whisperDay = room.day;
    const text = cleanText(raw, room.settings.extraWords);
    addChat(room, 'public', { ghost: true, text });
    addLog(room, `👻 ${me.name} 속삭임: ${text}`);
    ack({ ok: true });
    sync(room);
  });

  // ── 선생님 ──
  socket.on('host:create', async (data, ack) => {
    ack = safeAck(ack);
    const err = checkPin(socket, data?.pin);
    if (err) return ack({ ok: false, needPin: true, error: err });
    const room = createRoom();
    room.hostSockets.add(socket.id);
    socket.data.hostCode = room.code;
    socket.join(room.code);
    ack({ ok: true, code: room.code, token: room.hostToken, info: await joinInfo(room) });
    sync(room);
  });

  socket.on('host:resume', async (data, ack) => {
    ack = safeAck(ack);
    const err = checkPin(socket, data?.pin);
    if (err) return ack({ ok: false, needPin: true, error: err });
    const room = rooms.get(String(data?.code || ''));
    if (!room || room.hostToken !== data?.token) return ack({ ok: false, error: '방이 없어요.' });
    room.hostSockets.add(socket.id);
    socket.data.hostCode = room.code;
    socket.join(room.code);
    ack({ ok: true, code: room.code, token: room.hostToken, info: await joinInfo(room) });
    sync(room);
  });

  socket.on('host:settings', (data, ack) => {
    ack = safeAck(ack);
    const room = hostRoom();
    if (!room || !data) return;
    const s = room.settings;
    const int = (v, min, max) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? clamp(n, min, max) : null;
    };
    if (room.phase === 'lobby' || room.phase === 'end') {
      if (data.mafia !== undefined) s.mafia = int(data.mafia, 1, 4) ?? s.mafia;
      if (data.doctor !== undefined) s.doctor = int(data.doctor, 0, 2) ?? s.doctor;
      if (data.police !== undefined) s.police = int(data.police, 0, 2) ?? s.police;
      if (data.intro !== undefined) s.intro = int(data.intro, 0, 300) ?? s.intro;
    }
    if (data.day !== undefined) s.day = int(data.day, 10, 900) ?? s.day;
    if (data.vote !== undefined) s.vote = int(data.vote, 10, 300) ?? s.vote;
    if (data.night !== undefined) s.night = int(data.night, 10, 300) ?? s.night;
    if (data.result !== undefined) s.result = int(data.result, 3, 60) ?? s.result;
    if (data.revealRole !== undefined) s.revealRole = !!data.revealRole;
    if (data.chat !== undefined) s.chat = !!data.chat;
    if (data.ghostPowers !== undefined) s.ghostPowers = !!data.ghostPowers;
    if (Array.isArray(data.extraWords)) s.extraWords = data.extraWords.map((w) => String(w).trim().slice(0, 20)).filter(Boolean).slice(0, 100);
    ack({ ok: true });
    sync(room);
  });

  socket.on('host:start', (_d, ack) => {
    ack = safeAck(ack);
    const room = hostRoom();
    if (!room) return;
    if (inGame(room)) return ack({ ok: false, error: '이미 게임 중이에요.' });
    if (room.phase === 'end') resetToLobby(room);
    const err = startGame(room);
    ack(err ? { ok: false, error: err } : { ok: true });
  });

  socket.on('host:next', () => {
    const room = hostRoom();
    if (room && inGame(room)) advance(room);
  });

  socket.on('host:time', (data) => {
    const room = hostRoom();
    if (!room) return;
    adjustTimer(room, clamp(Number(data?.delta) || 0, -600, 600));
    io.to(room.code).emit('timer', timerPayload(room));
    sync(room);
  });

  socket.on('host:pause', () => {
    const room = hostRoom();
    if (!room) return;
    togglePause(room);
    io.to(room.code).emit('timer', timerPayload(room));
    sync(room);
  });

  socket.on('host:mute', (data) => {
    const room = hostRoom();
    const p = room && room.players.get(data?.id);
    if (!p) return;
    const sec = clamp(Math.round(Number(data.sec) || 0), 0, 3600);
    p.mutedUntil = sec ? Date.now() + sec * 1000 : 0;
    if (!sec) p.muteLevel = 0;
    sync(room);
  });

  socket.on('host:kick', (data) => {
    const room = hostRoom();
    const p = room && room.players.get(data?.id);
    if (!p) return;
    room.banned.add(p.token);
    room.players.delete(p.id);
    room.votes.delete(p.id);
    room.ghostVotes.delete(p.id);
    for (const m of Object.values(room.night)) m.delete(p.id);
    if (p.socketId) {
      io.to(p.socketId).emit('kicked');
      const s = io.sockets.sockets.get(p.socketId);
      if (s) {
        s.leave(room.code);
        s.data.code = null;
      }
    }
    addChat(room, 'public', { system: true, text: `${p.name}님이 퇴장했어요.` });
    if (inGame(room)) {
      addLog(room, `${p.name} 퇴장 (${ROLE_NAMES[p.role] || '-'})`);
      if (checkWin(room)) return endGame(room);
    }
    sync(room);
  });

  socket.on('host:restart', () => {
    const room = hostRoom();
    if (room) resetToLobby(room);
  });

  socket.on('host:announce', (data) => {
    const room = hostRoom();
    if (!room) return;
    const text = String(data?.text || '').trim().slice(0, 200);
    if (!text) return;
    addChat(room, 'public', { host: true, name: '사회자', text });
    sync(room);
  });

  socket.on('disconnect', () => {
    const hr = rooms.get(socket.data.hostCode);
    if (hr) hr.hostSockets.delete(socket.id);
    const { room, me } = ctx();
    if (room) {
      me.socketId = null;
      me.connected = false;
      sync(room);
    }
  });
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.log(`\n  [!] ${PORT}번 포트를 이미 쓰고 있어요. 서버 창이 이미 켜져 있는지 확인하세요.\n`);
  else console.log(e);
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  if (ON_CLOUD) {
    console.log(`교실 마피아 서버 시작 (포트 ${PORT})`);
    console.log(`학생 주소: ${PUBLIC_URL || '(Render 주소)'}   선생님 화면: ${PUBLIC_URL}/teacher`);
    if (PIN_FROM_ENV) console.log('선생님 비밀번호: TEACHER_PIN 환경 변수에 설정된 값을 사용합니다.');
    else console.log(`⚠ TEACHER_PIN 환경 변수가 없어 임시 비밀번호를 만들었어요: ${TEACHER_PIN} (Render의 Environment에서 TEACHER_PIN을 설정하세요)`);
    return;
  }
  const addrs = lanAddresses();
  console.log('');
  console.log('==============================================');
  console.log('  교실 마피아 게임 서버가 켜졌습니다!');
  console.log('==============================================');
  console.log(`  선생님 화면:  http://localhost:${PORT}/teacher`);
  console.log(`  🔑 선생님 비밀번호:  ${TEACHER_PIN}   (학생에게 보여 주지 마세요)`);
  console.log('');
  if (USE_TUNNEL) console.log('  🌐 학생용 인터넷 주소를 만드는 중… (10~30초)');
  if (addrs.length) {
    console.log(`  ${USE_TUNNEL ? '(참고) ' : ''}같은 와이파이일 때 주소:`);
    for (const a of addrs) console.log(`     http://${a.address}:${PORT}   (${a.name})`);
  }
  console.log('');
  console.log('  끄려면 이 창을 닫거나 Ctrl + C');
  console.log('==============================================');
  if (USE_TUNNEL) startTunnel();
  if (OPEN_BROWSER && process.platform === 'win32') exec(`start "" "http://localhost:${PORT}/teacher#pin=${TEACHER_PIN}"`);
});
