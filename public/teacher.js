(() => {
  const { ROLE, CLAIM, PHASE, el, ic, sysLine, fmtTime, toast, store, resultText, tallyNodes } = window.M;
  document.querySelectorAll('[data-icon]').forEach((node) => {
    node.classList.add('with-icon');
    node.insertAdjacentHTML('afterbegin', Icon.svg(node.dataset.icon));
  });
  const setBtn = (id, icon, text) => $(id).replaceChildren(ic(icon, text));
  const $ = (id) => document.getElementById(id);
  const socket = io();
  const LS = localStorage;

  let hs = null;
  const lastChatKeys = {};
  let hideRoles = store.get('mafia.hideRoles', LS) === '1';

  // ── 선생님 비밀번호 ──
  const hashPin = (location.hash.match(/pin=(\d+)/) || [])[1];
  if (hashPin) {
    store.set('mafia.pin', hashPin, LS);
    history.replaceState(null, '', location.pathname);
  }
  const getPin = () => store.get('mafia.pin', LS) || '';

  function showLogin(msg) {
    $('hostView').classList.add('hidden');
    $('loginView').classList.remove('hidden');
    $('phaseBadge').textContent = '로그인 필요';
    $('loginError').textContent = msg || '';
    $('pinInput').focus();
  }
  $('loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    store.set('mafia.pin', $('pinInput').value.trim(), LS);
    $('pinInput').value = '';
    enter();
  });

  // ── 방 만들기 / 다시 연결 ──
  function onHost(res) {
    store.set('mafia.host', JSON.stringify({ code: res.code, token: res.token }), LS);
    $('loginView').classList.add('hidden');
    $('hostView').classList.remove('hidden');
    $('codeBig').textContent = res.code;
    renderInfo(res.info);
  }

  function renderInfo(info) {
    const nodes = [];
    const t = info.tunnel;
    if (t.status === 'on' && info.internet) {
      nodes.push(el('div', { class: 'join-url big-url' }, info.shortInternet));
      nodes.push(el('div', { class: 'hint' }, t.fixed ? '인터넷 주소예요. 와이파이·유선 상관없이 접속돼요.' : '인터넷 주소예요. 서버를 다시 켜면 주소가 바뀌어요.'));
    } else if (t.status === 'starting' || t.status === 'connecting') {
      nodes.push(el('div', { class: 'warn-box' }, ic('hourglass', '학생용 인터넷 주소를 만드는 중이에요… (10~30초)')));
    } else if (t.status === 'error') {
      nodes.push(el('div', { class: 'warn-box' }, ic('warning', t.error)));
    }
    if (info.lan.length) {
      const lanList = info.lan.map((u) => el('div', { class: 'hint' }, `${u.url}  (${u.name})`));
      if (t.status === 'off') nodes.push(el('div', { class: 'join-url' }, info.lan[0].url), ...lanList.slice(1));
      else nodes.push(el('details', {}, el('summary', { class: 'hint' }, '같은 와이파이일 때 쓰는 주소'), ...lanList));
    }
    if (info.localUrl) nodes.push(el('p', { class: 'hint' }, `혼자 테스트할 때: 이 PC 브라우저 새 탭에서 ${info.localUrl}`));
    $('joinUrls').replaceChildren(...nodes);
    const qr = $('qr');
    if (info.qr) {
      qr.src = info.qr;
      qr.classList.remove('hidden');
    } else qr.classList.add('hidden');
  }
  socket.on('host:info', renderInfo);

  function createRoom() {
    socket.emit('host:create', { pin: getPin() }, (res) => {
      if (!res.ok) {
        if (res.needPin) store.del('mafia.pin', LS);
        return showLogin(res.error);
      }
      onHost(res);
    });
  }

  function enter() {
    if (!getPin()) return showLogin();
    let saved = null;
    try { saved = JSON.parse(store.get('mafia.host', LS) || 'null'); } catch {}
    if (saved && saved.code) {
      socket.emit('host:resume', { ...saved, pin: getPin() }, (res) => {
        if (res.ok) return onHost(res);
        if (res.needPin) {
          store.del('mafia.pin', LS);
          return showLogin(res.error);
        }
        store.del('mafia.host', LS);
        createRoom();
      });
    } else createRoom();
  }
  socket.on('connect', enter);
  socket.on('disconnect', () => {
    $('phaseBadge').textContent = '연결 끊김…';
    toast('서버와 연결이 끊겼어요. 서버가 켜져 있는지 확인하세요.', 5000);
  });

  // Render 무료 서버가 수업 중에 잠들지 않도록 4분마다 깨움
  setInterval(() => fetch('/healthz', { cache: 'no-store' }).catch(() => {}), 4 * 60 * 1000);

  $('newRoomBtn').addEventListener('click', () => {
    if (!confirm('새 방을 만들까요? 지금 방의 학생들은 새 코드로 다시 들어와야 해요.')) return;
    store.del('mafia.host', LS);
    createRoom();
  });

  function applyHide() {
    document.body.classList.toggle('hide-roles', hideRoles);
    setBtn('hideRolesBtn', hideRoles ? 'eye' : 'eye-slash', hideRoles ? '직업 보이기' : '직업 가리기');
  }
  $('hideRolesBtn').addEventListener('click', () => {
    hideRoles = !hideRoles;
    store.set('mafia.hideRoles', hideRoles ? '1' : '0', LS);
    applyHide();
  });
  applyHide();

  // ── 진행 버튼 ──
  $('startBtn').addEventListener('click', () => socket.emit('host:start', {}, (res) => ($('startError').textContent = res && !res.ok ? res.error : '')));
  $('nextBtn').addEventListener('click', () => socket.emit('host:next'));
  $('plusBtn').addEventListener('click', () => socket.emit('host:time', { delta: 30 }));
  $('minusBtn').addEventListener('click', () => socket.emit('host:time', { delta: -30 }));
  $('pauseBtn').addEventListener('click', () => socket.emit('host:pause'));
  $('restartBtn').addEventListener('click', () => {
    if (hs && hs.phase !== 'lobby' && hs.phase !== 'end' && !confirm('진행 중인 게임을 끝내고 대기실로 돌아갈까요?')) return;
    socket.emit('host:restart');
  });
  $('announceForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('announceInput').value.trim();
    if (!text) return;
    socket.emit('host:announce', { text });
    $('announceInput').value = '';
  });

  // ── 설정 ──
  const send = (patch) => socket.emit('host:settings', patch);
  for (const [id, key] of [['setMafia', 'mafia'], ['setDoctor', 'doctor'], ['setPolice', 'police'], ['setIntro', 'intro'], ['setDay', 'day'], ['setVote', 'vote'], ['setNight', 'night'], ['setResult', 'result']]) {
    $(id).addEventListener('change', (e) => send({ [key]: Number(e.target.value) }));
  }
  for (const [id, key] of [['setReveal', 'revealRole'], ['setChat', 'chat'], ['setGhost', 'ghostPowers']]) {
    $(id).addEventListener('change', (e) => send({ [key]: e.target.checked }));
  }
  $('setWords').addEventListener('change', (e) => send({ extraWords: e.target.value.split(',').map((w) => w.trim()).filter(Boolean) }));

  function setIfIdle(id, value, prop = 'value') {
    const input = $(id);
    if (document.activeElement === input) return;
    if (input[prop] !== value) input[prop] = value;
  }

  // ── 상태 받기 ──
  socket.on('hostState', (s) => {
    hs = s;
    render();
  });
  socket.on('timer', (t) => {
    if (!hs) return;
    hs.timer = t;
    renderTimer();
  });

  function renderTimer() {
    const t = hs.timer;
    const box = $('timer');
    const show = t.active && hs.phase !== 'lobby' && hs.phase !== 'end';
    box.classList.toggle('hidden', !show);
    if (show) {
      box.textContent = (t.paused ? '⏸ ' : '') + fmtTime(t.remaining);
      box.classList.toggle('warn', !t.paused && t.remaining <= 10);
    }
    setBtn('pauseBtn', t.paused ? 'play' : 'pause', t.paused ? '다시 시작' : '일시정지');
  }

  const recommendMafia = (n) => (n <= 7 ? 1 : n <= 10 ? 2 : n <= 13 ? 3 : 4);
  const playing = () => hs.phase !== 'lobby' && hs.phase !== 'end';

  function render() {
    const s = hs;
    document.body.className = `teacher phase-${s.phase === 'night' ? 'night' : 'day'}${hideRoles ? ' hide-roles' : ''}`;
    $('phaseBadge').textContent = s.phase === 'lobby' || s.phase === 'end' ? PHASE[s.phase] : `${s.day}일차 ${PHASE[s.phase]}`;
    renderTimer();
    const p = playing();
    $('startBtn').classList.toggle('hidden', p);
    setBtn('startBtn', 'play', s.phase === 'end' ? '같은 인원으로 새 게임' : '게임 시작');
    for (const id of ['nextBtn', 'plusBtn', 'minusBtn', 'pauseBtn']) $(id).classList.toggle('hidden', !p);
    $('restartBtn').classList.toggle('hidden', s.phase === 'lobby');
    if (p) $('startError').textContent = '';
    renderBoard(s);
    renderSettings(s, p);
    renderPlayers(s);
    renderChats(s);
    $('logList').replaceChildren(...s.log.slice().reverse().map((l) => el('li', {}, l.text)));
  }

  // ── 실시간 현황판 ──
  function renderBoard(s) {
    const help = {
      lobby: '학생들이 모두 들어오면 [게임 시작]을 누르세요.',
      intro: '학생들이 자기 직업을 말하는 중이에요. 시간이 끝나면 낮 대화로 넘어가요.',
      day: '대화 중이에요. 시간이 끝나면 투표로 넘어가요.',
      vote: '모두 투표하면 3초 뒤 결과가 나와요.',
      voteResult: '학생 화면에 처형 연출이 나오는 중이에요.',
      night: '마피아가 모두 같은 사람을 고르고 의사·경찰이 고르면 5초 뒤 아침이 돼요.',
      morning: '학생 화면에 아침 연출이 나오는 중이에요.',
      end: `${s.winner === 'mafia' ? '마피아' : '시민'} 팀 승리!`,
    };
    $('boardTitle').textContent = s.phase === 'lobby' || s.phase === 'end' ? PHASE[s.phase] : `${s.day}일차 ${PHASE[s.phase]}`;
    $('boardHelp').textContent = help[s.phase] || '';
    const nodes = [];
    const box = (label, value, sub) => el('div', {}, el('small', {}, Array.isArray(label) ? ic(...label) : label), value || '—', sub ? el('small', {}, sub) : null);
    if (s.phase === 'lobby') {
      const n = s.players.length;
      nodes.push(el('div', { class: 'night-box' },
        box('참가 인원', `${n}명`, `${s.limits.minPlayers}~${s.limits.maxPlayers}명`),
        box('추천 마피아', `${recommendMafia(n)}명`),
        box('현재 구성', `마피아 ${s.settings.mafia}`, `의사 ${s.settings.doctor} · 경찰 ${s.settings.police}`)));
    } else if (s.phase === 'intro') {
      const said = s.players.filter((p) => p.claim).length;
      nodes.push(el('div', { class: 'night-box' },
        box('자기소개 완료', `${said}/${s.players.length}명`),
        box('직업과 다르게 말함', `${s.players.filter((p) => p.claim && p.claim !== 'secret' && p.claim !== p.role).length}명`, '참가자 표에서 빨간색'),
        box('남은 시간', fmtTime(s.timer.remaining))));
    } else if (s.phase === 'vote') {
      const vp = s.voteProgress || { done: 0, total: 0 };
      nodes.push(el('div', { class: 'night-box' }, box('투표 완료', `${vp.done}/${vp.total}명`), box('기권', `${s.voteSkip}표`), box('유령표', `${s.players.filter((p) => p.ghostVote).length}표`)));
      const t = tallyNodes({ kind: 'vote', tally: s.voteTally, skip: 0, notVoted: 0 });
      if (t) nodes.push(el('div', { class: 'board-tally' }, t));
    } else if (s.phase === 'night') {
      const mafiaPicks = s.players.filter((p) => p.role === 'mafia' && p.alive).map((p) => `${p.name}→${p.night || '…'}`).join(', ');
      nodes.push(el('div', { class: 'night-box secret' },
        box(['knife', '마피아 대상'], s.night.decision, s.night.unanimous ? '모두 같은 사람을 골랐어요' : '의견이 달라요'),
        box(['syringe', '의사 보호'], s.night.doctor.join(', ') || (s.settings.doctor ? '고르는 중' : '없음')),
        box(['police-car', '경찰 조사'], s.night.police.join(', ') || (s.settings.police ? '고르는 중' : '없음'))));
      nodes.push(el('p', { class: 'hint secret' }, `마피아 선택: ${mafiaPicks || '없음'}`));
    } else if ((s.phase === 'voteResult' || s.phase === 'morning') && s.lastResult) {
      nodes.push(el('div', { class: 'join-url' }, resultText(s.lastResult)));
      const t = tallyNodes(s.lastResult);
      if (t) nodes.push(el('div', { class: 'board-tally' }, t));
    } else if (s.phase === 'day') {
      const alive = s.players.filter((p) => p.alive);
      nodes.push(el('div', { class: 'night-box' },
        box('생존', `${alive.length}명`),
        box('남은 마피아', el('span', { class: 'secret' }, `${alive.filter((p) => p.role === 'mafia').length}명`)),
        box('유령', `${s.players.length - alive.length}명`)));
    } else if (s.phase === 'end' && s.predictions.length) {
      nodes.push(el('ul', { class: 'pred-list' }, s.predictions.map((r) =>
        el('li', {}, el('b', {}, ic('crosshair', r.name)), el('span', { class: 'pred-picks' },
          ...r.picks.map((x) => ic(x.correct ? 'check' : 'x', x.name, x.correct ? 'hit' : 'miss')), el('small', {}, `${r.correct}명 적중`))))));
    }
    $('board').replaceChildren(...nodes);
  }

  function renderSettings(s, p) {
    const st = s.settings;
    setIfIdle('setMafia', String(st.mafia));
    setIfIdle('setDoctor', String(st.doctor));
    setIfIdle('setPolice', String(st.police));
    setIfIdle('setIntro', String(st.intro));
    setIfIdle('setDay', String(st.day));
    setIfIdle('setVote', String(st.vote));
    setIfIdle('setNight', String(st.night));
    setIfIdle('setResult', String(st.result));
    setIfIdle('setReveal', st.revealRole, 'checked');
    setIfIdle('setChat', st.chat, 'checked');
    setIfIdle('setGhost', st.ghostPowers, 'checked');
    setIfIdle('setWords', st.extraWords.join(', '));
    for (const id of ['setMafia', 'setDoctor', 'setPolice', 'setIntro']) $(id).disabled = p;

    const n = s.players.length;
    const citizens = n - st.mafia - st.doctor - st.police;
    $('roleHint').textContent = p
      ? '직업 구성과 자기소개 시간은 게임 중에 바꿀 수 없어요. (다른 시간은 다음 단계부터 바로 적용돼요)'
      : `현재 ${n}명 → 마피아 ${st.mafia}, 의사 ${st.doctor}, 경찰 ${st.police}, 시민 ${Math.max(0, citizens)}. ${n >= s.limits.minPlayers ? `${n}명이면 마피아 ${recommendMafia(n)}명을 추천해요.` : `최소 ${s.limits.minPlayers}명이 필요해요.`}`;
    let w = '';
    if (!p && n >= s.limits.minPlayers) {
      if (st.mafia >= n - st.mafia) w = '마피아가 너무 많아서 바로 마피아가 이겨요. 수를 줄여 주세요.';
      else if (citizens < 0) w = '직업 수가 인원보다 많아요.';
      else if (st.mafia > recommendMafia(n) + 1) w = '마피아가 많아서 시민 팀이 꽤 불리해요.';
      else if (st.doctor + st.police > st.mafia + 1) w = '의사·경찰이 많아서 마피아 팀이 불리할 수 있어요.';
    }
    $('roleWarn').textContent = w;
    $('roleWarn').classList.toggle('hidden', !w);
  }

  function renderPlayers(s) {
    const started = s.phase !== 'lobby';
    const alive = s.players.filter((p) => p.alive).length;
    $('playerCount').textContent = started ? `생존 ${alive}/${s.players.length}` : `${s.players.length}/${s.limits.maxPlayers}명`;
    $('actionHead').textContent = s.phase === 'vote' ? '투표' : s.phase === 'night' ? '밤 행동' : '경찰 결과';
    $('playerRows').replaceChildren(...(s.players.length ? s.players.map((p) => {
      const role = p.role ? ROLE[p.role] : null;
      let action = '';
      if (s.phase === 'vote') action = p.alive ? p.vote || '…' : p.ghostVote ? ic('ghost', p.ghostVote) : '';
      else if (s.phase === 'night') action = p.alive ? p.night || '…' : '';
      else if (p.policeResults.length) action = el('span', { class: 'pred-picks' }, ...p.policeResults.map((r) => ic(r.isMafia ? 'knife' : 'check', r.name, r.isMafia ? 'miss' : 'hit')));
      const lied = p.claim && p.claim !== 'secret' && p.role && p.claim !== p.role;
      const ghost = !p.alive && started
        ? el('span', { class: 'pred-picks' }, ic('lightning', String(p.energy)), p.ghostPeeks.length ? ic('eye', p.ghostPeeks.map((g) => g.name).join(',')) : null)
        : '';
      const status = started ? (p.alive ? ic(p.connected ? 'wifi-high' : 'wifi-slash', '생존') : ic('ghost', '유령')) : ic(p.connected ? 'wifi-high' : 'wifi-slash', '대기');
      return el('tr', { class: p.alive ? '' : 'dead' },
        el('td', {}, el('span', { class: 'p-name' }, el('span', { html: Avatar.svg(p.avatar, { ghost: !p.alive && started }) }), el('b', {}, p.name))),
        el('td', { class: p.connected ? '' : 'offline' }, status, p.mutedFor ? ic('chat-circle-slash', `${p.mutedFor}초`, 'muted-tag') : null),
        el('td', { class: `secret role-txt ${role ? 'role-' + p.role : ''}` }, role ? ic(role.icon, role.name) : '-'),
        el('td', {}, p.claim ? ic(CLAIM[p.claim].icon, CLAIM[p.claim].name, lied ? 'mismatch secret' : '') : '', p.introLine ? el('small', { class: 'muted' }, ` ${p.introLine}`) : null),
        el('td', { class: s.phase === 'vote' ? '' : 'secret' }, action),
        el('td', { class: 'secret' }, ghost),
        el('td', {}, p.prediction.join(', ')),
        el('td', {}, el('span', { class: 'p-actions' },
          p.mutedFor
            ? el('button', { class: 'btn', type: 'button', onclick: () => socket.emit('host:mute', { id: p.id, sec: 0 }) }, ic('chat-circle', '채팅 풀기'))
            : el('button', { class: 'btn', type: 'button', onclick: () => socket.emit('host:mute', { id: p.id, sec: 60 }) }, ic('chat-circle-slash', '채팅 1분 금지')),
          el('button', { class: 'btn', type: 'button', onclick: () => { if (confirm(`${p.name} 학생을 내보낼까요? 이 기기에서는 같은 방에 다시 들어올 수 없어요.`)) socket.emit('host:kick', { id: p.id }); } }, ic('sign-out', '내보내기')))));
    }) : [el('tr', {}, el('td', { colspan: '8', class: 'muted' }, '아직 들어온 학생이 없어요.'))]));
  }

  function renderChats(s) {
    for (const [ch, id] of [['public', 'chatPublic'], ['mafia', 'chatMafia'], ['dead', 'chatDead']]) {
      const msgs = s.chats[ch];
      const key = `${msgs.length}:${msgs.length ? msgs[msgs.length - 1].id : ''}`;
      if (lastChatKeys[ch] === key) continue;
      lastChatKeys[ch] = key;
      const log = $(id);
      log.replaceChildren(...msgs.slice(-150).map((m) => {
        if (m.system) return el('div', { class: 'msg system' }, sysLine(m.text));
        if (m.host) return el('div', { class: 'msg host' }, el('b', {}, ic('megaphone', '사회자')), m.text);
        if (m.ghost) return el('div', { class: 'msg whisper-msg' }, el('b', {}, ic('ghost', '속삭임')), m.text);
        return el('div', { class: 'msg' }, el('span', {}, el('b', {}, `${m.name} `), m.emote ? `[${Emotes.label(m.emote)}]` : m.text));
      }));
      log.scrollTop = log.scrollHeight;
    }
  }
})();
