(() => {
  const { ROLE, CLAIM, PHASE, el, ic, sysLine, fmtTime, toast, store, resultText, tallyNodes } = window.M;
  const claimChip = (c, cls = 'claim-chip') => ic(CLAIM[c].icon, CLAIM[c].name, `${cls} claim-${c}`);
  // Icons8 Ouch! 일러스트 (public/illustrations, 출처는 입장 화면과 끝 화면에 표시)
  const ART = {
    day: '망원경으로 누군가를 찾는 사람',
    night: '촛불 아래 무서운 이야기',
    saved: '의사가 할머니를 돌보는 모습',
    calm: '강아지와 편히 쉬는 모습',
    'win-citizen': '기뻐하는 사람',
    'win-mafia': '돈 자루를 들고 달아나는 도둑',
  };
  const art = (name, cls = '') => el('div', { class: `art ${cls}`.trim() }, el('img', { src: `/illustrations/${name}.svg`, alt: ART[name] || '', decoding: 'async' }));
  // 미리 받아 두기 (전환 장면이 늦게 뜨지 않도록)
  Object.keys(ART).forEach((n) => { const i = new Image(); i.src = `/illustrations/${n}.svg`; });
  const $ = (id) => document.getElementById(id);
  const socket = io();

  let state = null;
  let firstState = true;
  let lastPhaseKey = '';
  let lastResultSeq = 0;
  let endShown = false;
  let chatTab = 'public';
  let lastChatKey = '';
  let ghostView = 'play'; // play | plaza
  let muteUntil = 0;
  let lastPoliceCount = 0;
  const seenCount = { public: 0, mafia: 0, dead: 0 };
  const seenMsg = { public: null, mafia: null, dead: null };
  const actors = new Map(); // id -> { el, key }
  const mafiaBubbles = new Map(); // mafiaId -> { emote, until }

  // HTML에 data-icon이 붙은 곳 앞에 아이콘 넣기
  document.querySelectorAll('[data-icon]').forEach((node) => {
    node.classList.add('with-icon');
    node.insertAdjacentHTML('afterbegin', Icon.svg(node.dataset.icon));
  });

  // 소리는 사용자가 한 번 화면을 눌러야 켜짐 (브라우저 규칙)
  window.addEventListener('pointerdown', () => Sfx.unlock(), { capture: true });
  const soundBtn = $('soundBtn');
  const paintSound = () => (soundBtn.innerHTML = Icon.svg(Sfx.isEnabled() ? 'speaker-high' : 'speaker-slash'));
  soundBtn.addEventListener('click', () => {
    Sfx.setEnabled(!Sfx.isEnabled());
    paintSound();
  });
  paintSound();

  // ───────────── 캐릭터 꾸미기 ─────────────
  let draft = (() => {
    try {
      const a = JSON.parse(localStorage.getItem('mafia.avatar') || 'null');
      if (a && a.color) return a;
    } catch {}
    return { color: Avatar.COLORS[Math.floor(Math.random() * Avatar.COLORS.length)], hat: 'none', face: 'smile' };
  })();

  function buildMaker(root, avatar, onChange) {
    const preview = root.querySelector('.maker-preview');
    const colors = root.querySelector('.swatches');
    const hats = root.querySelector('[data-k="hat"]');
    const faces = root.querySelector('[data-k="face"]');
    const paint = () => {
      preview.innerHTML = Avatar.svg(avatar);
      colors.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === avatar.color));
      hats.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === avatar.hat));
      faces.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === avatar.face));
    };
    const set = (k, v) => {
      avatar[k] = v;
      Sfx.play.click();
      paint();
      onChange(avatar);
    };
    colors.replaceChildren(...Avatar.COLORS.map((c) => el('button', { type: 'button', class: 'swatch', style: `--c:${c}`, 'data-v': c, 'aria-label': '색깔', onclick: () => set('color', c) })));
    hats.replaceChildren(...Avatar.HATS.map((h) => el('button', { type: 'button', class: 'pill', 'data-v': h.id, onclick: () => set('hat', h.id) }, h.label)));
    faces.replaceChildren(...Avatar.FACES.map((f) => el('button', { type: 'button', class: 'pill', 'data-v': f.id, onclick: () => set('face', f.id) }, f.label)));
    paint();
  }

  function makerMarkup() {
    return el('div', { class: 'maker' },
      el('div', { class: 'maker-preview' }),
      el('div', { class: 'maker-options' },
        el('div', { class: 'opt-label' }, '몸 색깔'), el('div', { class: 'swatches' }),
        el('div', { class: 'opt-label' }, '꾸미기'), el('div', { class: 'pills', 'data-k': 'hat' }),
        el('div', { class: 'opt-label' }, '표정'), el('div', { class: 'pills', 'data-k': 'face' })));
  }

  // 입장 화면의 꾸미기
  $('hatOpts').dataset.k = 'hat';
  $('faceOpts').dataset.k = 'face';
  $('colorOpts').classList.add('swatches');
  buildMaker($('joinView'), draft, (a) => {
    try { localStorage.setItem('mafia.avatar', JSON.stringify(a)); } catch {}
  });

  // ───────────── 입장 ─────────────
  const params = new URLSearchParams(location.search);
  if (params.get('code')) $('codeInput').value = params.get('code').replace(/\D/g, '').slice(0, 4);
  const savedName = store.get('mafia.name');
  if (savedName) $('nameInput').value = savedName;

  function showJoin(msg) {
    $('joinView').classList.remove('hidden');
    $('gameView').classList.add('hidden');
    $('phaseChip').classList.add('hidden');
    $('timer').classList.add('hidden');
    $('roleBtn').classList.add('hidden');
    document.body.className = 'student phase-lobby';
    $('joinError').textContent = msg || '';
    state = null;
    firstState = true;
    actors.clear();
    $('actors').replaceChildren();
  }
  function showGame() {
    $('joinView').classList.add('hidden');
    $('gameView').classList.remove('hidden');
  }
  const forget = () => {
    store.del('mafia.token');
    store.del('mafia.code');
  };

  socket.on('connect', () => {
    const token = store.get('mafia.token');
    const code = store.get('mafia.code');
    if (!token || !code) return;
    socket.emit('join', { code, token }, (res) => {
      if (res && res.ok) showGame();
      else {
        forget();
        showJoin(res && res.error ? res.error : '');
      }
    });
  });
  socket.on('disconnect', () => toast('연결이 끊겼어요. 다시 연결하는 중…', 4000));

  $('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    Sfx.unlock();
    const code = $('codeInput').value.trim();
    const name = $('nameInput').value.trim();
    if (!/^\d{4}$/.test(code)) return ($('joinError').textContent = '방 코드는 숫자 4자리예요.');
    if (!name) return ($('joinError').textContent = '닉네임을 입력하세요.');
    socket.emit('join', { code, name, avatar: draft }, (res) => {
      if (!res || !res.ok) return ($('joinError').textContent = (res && res.error) || '입장하지 못했어요.');
      store.set('mafia.token', res.token);
      store.set('mafia.code', res.code);
      store.set('mafia.name', res.name);
      $('joinError').textContent = '';
      Sfx.play.select();
      showGame();
    });
  });

  socket.on('kicked', () => {
    forget();
    showJoin('선생님이 방에서 내보냈어요.');
  });
  socket.on('replaced', () => showJoin('다른 탭에서 같은 참가자로 접속해서 이 화면은 연결이 끊겼어요.'));

  // ───────────── 상태 받기 ─────────────
  socket.on('state', (s) => {
    state = s;
    showGame();
    render();
    firstState = false;
  });
  socket.on('timer', (t) => {
    if (!state) return;
    const before = state.timer.remaining;
    state.timer = t;
    renderTimer();
    if ((state.phase === 'vote' || state.phase === 'night') && t.remaining <= 5 && t.remaining > 0 && t.remaining !== before && !t.paused) Sfx.play.tick();
  });
  socket.on('pos', ({ id, x, y }) => {
    if (!state) return;
    const p = state.players.find((q) => q.id === id);
    if (!p) return;
    p.pos = { x, y };
    if (id !== state.me.id || !localMoveAt || Date.now() - localMoveAt > 400) placeActor(p);
  });

  const started = () => state.phase !== 'lobby';
  const isGhost = () => started() && !state.me.alive && state.phase !== 'end';
  const playerById = (id) => state.players.find((p) => p.id === id);
  const nameOf = (id) => playerById(id)?.name || '?';

  function renderTimer() {
    const t = state.timer;
    const box = $('timer');
    if (!t.active || state.phase === 'lobby' || state.phase === 'end') return box.classList.add('hidden');
    box.classList.remove('hidden');
    box.textContent = (t.paused ? '⏸ ' : '') + fmtTime(t.remaining);
    box.classList.toggle('warn', !t.paused && t.remaining <= 10);
  }

  // ───────────── 전체 그리기 ─────────────
  function render() {
    const s = state;
    document.body.className = `student phase-${s.phase}${isGhost() ? ' is-dead' : ''}${s.me.role === 'mafia' ? ' i-mafia' : ''}`;
    $('phaseChip').classList.toggle('hidden', !started());
    $('phaseChip').textContent = s.phase === 'end' ? '게임 끝' : `${s.day}일차 ${PHASE[s.phase]}`;
    $('roleBtn').classList.toggle('hidden', !started() || !s.me.role);
    renderTimer();

    const phaseKey = `${s.phase}-${s.day}`;
    if (phaseKey !== lastPhaseKey) {
      onPhaseChange(s, !lastPhaseKey);
      lastPhaseKey = phaseKey;
    }
    if (s.mutedFor > 0) muteUntil = Date.now() + s.mutedFor * 1000;

    const screen = pickScreen(s);
    for (const id of ['scrPlaza', 'scrVote', 'scrNight', 'scrGhost', 'scrEnd']) $(id).classList.toggle('hidden', id !== screen);
    // 채팅 칸을 광장/유령 화면 중 보이는 곳으로 옮김
    const chatCol = $('chatLog').parentElement;
    const target = screen === 'scrGhost' ? document.querySelector('.ghost-chat-slot') : $('scrPlaza');
    if (chatCol.parentElement !== target) target.append(chatCol);

    renderBanner(s);
    if (screen === 'scrPlaza') renderPlaza(s);
    if (screen === 'scrVote') renderVote(s);
    if (screen === 'scrNight') renderNight(s);
    if (screen === 'scrGhost') renderGhost(s);
    if (screen === 'scrEnd') renderEnd(s);
    if (screen === 'scrPlaza' || screen === 'scrGhost') renderChat(s);
    handleNewMessages(s);
    handleResult(s);
    if (!$('sheet').classList.contains('hidden') && sheetKind === 'role') openRole();
  }

  function pickScreen(s) {
    if (s.phase === 'end') return 'scrEnd';
    if (isGhost()) return ghostView === 'plaza' ? 'scrPlaza' : 'scrGhost';
    if (s.phase === 'vote') return 'scrVote';
    if (s.phase === 'night') return 'scrNight';
    return 'scrPlaza';
  }

  function onPhaseChange(s, initial) {
    closeSheet();
    if (!initial) {
      if (navigator.vibrate) navigator.vibrate(120);
      if (s.phase === 'intro' || s.phase === 'day') Sfx.play.day();
      else if (s.phase === 'night') Sfx.play.night();
      else if (s.phase === 'vote') Sfx.play.vote();
      if (s.phase === 'intro') showSplash('day', '자기소개 시간', '내 직업을 말해 볼까요? 거짓말해도 돼요!');
      else if (s.phase === 'day') showSplash('day', `${s.day}일차 낮`, '누가 마피아일까요? 이야기해 보세요.');
      else if (s.phase === 'night') showSplash('night', `${s.day}일차 밤`, '모두 화면을 가리고 조용히…');
    }
    if (isGhost()) chatTab = 'dead';
    else if (chatTab !== 'public') chatTab = 'public';
    if (s.phase === 'lobby') {
      endShown = false;
      ghostView = 'play';
    }
  }

  // ───────────── 상단 안내 ─────────────
  function renderBanner(s) {
    let title = '';
    let icon = '';
    let desc = '';
    const actions = [];
    const n = s.players.length;
    if (isGhost()) {
      icon = 'ghost';
      title = '유령이 되었어요';
      desc = ghostView === 'plaza'
        ? '광장을 구경하는 중이에요. 살아 있는 친구들에게는 내 말이 들리지 않아요.'
        : '놀이터에서 영혼 에너지를 모아 능력을 써 보세요. 유령 채팅은 유령끼리만 보여요.';
      actions.push(el('button', { class: 'btn small', type: 'button', onclick: () => { ghostView = ghostView === 'plaza' ? 'play' : 'plaza'; render(); } },
        ghostView === 'plaza' ? '놀이터로 돌아가기' : '광장 구경하기'));
    } else {
      switch (s.phase) {
        case 'lobby':
          icon = 'person-simple-walk';
          title = '광장에서 기다리는 중';
          desc = `빈 곳을 누르면 내 캐릭터가 걸어가요. 지금 ${n}명 (${s.settings.minPlayers}~${s.settings.maxPlayers}명)`;
          actions.push(el('button', { class: 'btn small', type: 'button', onclick: openAvatarEditor }, '캐릭터 바꾸기'));
          break;
        case 'intro':
          icon = 'hand-waving';
          title = '자기소개 시간';
          desc = '아래 버튼으로 내 직업을 말해 주세요. 거짓말해도 괜찮아요!';
          break;
        case 'day':
          icon = 'sun';
          title = `${s.day}일차 낮 · 대화의 시간`;
          desc = '누가 마피아일까요? 이야기하고 이모티콘으로 반응해 보세요.';
          break;
        case 'vote':
          icon = 'gavel';
          title = '누구를 처형할까요?';
          desc = '한 명을 누르세요. 시간이 끝나기 전까지 바꿀 수 있어요.';
          break;
        case 'voteResult':
          icon = 'scales';
          title = '투표 결과';
          desc = resultText(s.lastResult);
          break;
        case 'night':
          icon = 'moon';
          title = '밤 · 한 명을 고르세요';
          desc = '화면을 가리고 조용히 골라요.';
          break;
        case 'morning':
          icon = 'sun-horizon';
          title = `${s.day}일차 아침`;
          desc = resultText(s.lastResult);
          break;
        case 'end':
          icon = s.winner === 'mafia' ? 'knife' : 'trophy';
          title = s.winner === 'mafia' ? '마피아 팀 승리' : '시민 팀 승리';
          desc = '선생님이 새 게임을 시작하면 자동으로 이어져요.';
          break;
      }
    }
    $('bannerTitle').replaceChildren(icon ? ic(icon, title) : document.createTextNode(title));
    $('bannerDesc').textContent = desc;
    $('bannerActions').replaceChildren(...actions);
  }

  // ───────────── 광장 ─────────────
  let localMoveAt = 0;
  const canMove = () =>
    state && !isGhost() && ['lobby', 'day', 'voteResult', 'morning', 'end'].includes(state.phase) && (state.phase === 'lobby' || state.me.alive);

  $('plaza').addEventListener('pointerdown', (e) => {
    if (!canMove() || e.target.closest('.actor.me .bubble')) return;
    const r = $('plaza').getBoundingClientRect();
    const x = Math.min(0.96, Math.max(0.04, (e.clientX - r.left) / r.width));
    const y = Math.min(0.94, Math.max(0.3, (e.clientY - r.top) / r.height));
    const me = playerById(state.me.id);
    if (!me) return;
    me.pos = { x, y };
    localMoveAt = Date.now();
    placeActor(me);
    Sfx.play.step();
    socket.emit('move', { x, y });
  });

  function introLayout(s) {
    const list = s.players.filter((p) => p.alive);
    const n = list.length;
    const perRow = n <= 6 ? n : Math.ceil(n / 2);
    const map = new Map();
    list.forEach((p, i) => {
      const row = Math.floor(i / perRow);
      const inRow = row === 0 ? Math.min(perRow, n) : n - perRow;
      const col = i % perRow;
      map.set(p.id, { x: (col + 1) / (inRow + 1), y: n <= 6 ? 0.78 : row === 0 ? 0.6 : 0.9 });
    });
    return map;
  }

  function actorKey(p) {
    return `${p.avatar?.color}|${p.avatar?.hat}|${p.avatar?.face}|${p.alive}|${p.claim}|${p.connected}|${p.name}`;
  }

  function renderPlaza(s) {
    const layout = s.phase === 'intro' ? introLayout(s) : null;
    const ids = new Set();
    for (const p of s.players) {
      ids.add(p.id);
      let a = actors.get(p.id);
      if (!a) {
        const node = el('div', { class: 'actor' },
          el('div', { class: 'bubble' }),
          el('div', { class: 'claim-tag' }),
          el('div', { class: 'body' }),
          el('div', { class: 'nametag' }));
        $('actors').append(node);
        a = { el: node, key: '' };
        actors.set(p.id, a);
      }
      const key = actorKey(p);
      if (a.key !== key) {
        a.key = key;
        a.el.classList.toggle('me', p.id === s.me.id);
        a.el.classList.toggle('dead', !p.alive && started());
        a.el.classList.toggle('offline', !p.connected);
        a.el.querySelector('.body').innerHTML = !p.alive && started() ? Avatar.tomb() : Avatar.svg(p.avatar);
        a.el.querySelector('.nametag').textContent = p.name;
        const tag = a.el.querySelector('.claim-tag');
        if (p.claim && started()) {
          tag.replaceChildren(ic(CLAIM[p.claim].icon, CLAIM[p.claim].name));
          tag.className = `claim-tag on claim-${p.claim}`;
        } else tag.className = 'claim-tag';
      }
      a.layoutPos = layout ? layout.get(p.id) : null;
      placeActor(p);
    }
    for (const [id, a] of actors) {
      if (!ids.has(id)) {
        a.el.remove();
        actors.delete(id);
      }
    }
    $('plaza').classList.toggle('can-move', canMove());
    renderClaimBar(s);
  }

  function placeActor(p) {
    const a = actors.get(p.id);
    if (!a) return;
    const pos = a.layoutPos || p.pos || { x: 0.5, y: 0.7 };
    a.el.style.left = `${pos.x * 100}%`;
    a.el.style.top = `${pos.y * 100}%`;
    a.el.style.zIndex = String(Math.round(pos.y * 1000));
  }

  function showBubble(id, msg) {
    const a = actors.get(id);
    if (!a) return;
    const b = a.el.querySelector('.bubble');
    b.className = 'bubble show';
    if (msg.emote) {
      b.classList.add('emote');
      b.innerHTML = Emotes.svg(msg.emote);
    } else {
      b.textContent = msg.text;
      if (msg.claim) b.classList.add('claim', `claim-${msg.claim}`);
    }
    clearTimeout(a.bubbleTimer);
    a.bubbleTimer = setTimeout(() => b.classList.remove('show'), msg.claim ? 7000 : 4500);
  }

  function showWhisper(text) {
    const w = el('div', { class: 'whisper', style: `left:${15 + Math.random() * 60}%;top:${12 + Math.random() * 25}%` }, ic('ghost', text));
    $('whispers').append(w);
    Sfx.play.ghost();
    setTimeout(() => w.remove(), 6500);
  }

  // 자기소개 버튼
  let pendingClaim = null;
  function renderClaimBar(s) {
    const show = s.phase === 'intro' && s.me.alive;
    $('claimBar').classList.toggle('hidden', !show);
    if (!show) return;
    const current = pendingClaim || s.me.claim;
    $('claimBtns').replaceChildren(...Object.entries(CLAIM).map(([k, c]) =>
      el('button', {
        type: 'button',
        class: `claim-btn claim-${k}${current === k ? ' on' : ''}`,
        onclick: () => {
          pendingClaim = k;
          Sfx.play.click();
          renderClaimBar(state);
        },
      }, el('span', { class: 'ce', html: Icon.svg(c.icon) }), c.name)));
  }
  $('claimForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const role = pendingClaim || state?.me.claim;
    if (!role) return toast('먼저 직업 버튼을 하나 골라 주세요.');
    socket.emit('claim', { role, line: $('claimLine').value.trim() }, (res) => {
      if (!res || !res.ok) return res && res.error && toast(res.error, 3500);
      $('claimLine').value = '';
      pendingClaim = null;
      Sfx.play.select();
    });
  });

  // ───────────── 채팅 ─────────────
  const TAB_NAMES = { public: ['chat-circle', '광장'], mafia: ['knife', '마피아'], dead: ['ghost', '유령'] };

  function msgNode(m, s) {
    if (m.system) return el('div', { class: 'msg system' }, sysLine(m.text));
    if (m.host) return el('div', { class: 'msg host' }, el('b', {}, ic('megaphone', '사회자')), el('span', {}, m.text));
    if (m.ghost) return el('div', { class: 'msg whisper-msg' }, el('b', {}, ic('ghost', '어디선가 속삭임')), el('span', {}, m.text));
    const p = playerById(m.from);
    const head = el('span', { class: 'msg-head', html: p ? Avatar.svg(p.avatar) : '' });
    const body = m.emote
      ? el('span', { class: 'msg-emote', html: Emotes.svg(m.emote) })
      : el('span', { class: 'msg-text' }, m.claim ? claimChip(m.claim) : null, m.text);
    return el('div', { class: `msg${m.from === s.me.id ? ' mine' : ''}` }, head, el('div', { class: 'msg-main' }, el('b', {}, m.name), body));
  }

  function renderChat(s) {
    const tabs = Object.keys(s.chats).filter((t) => !(t === 'mafia' && s.phase !== 'end'));
    if (!tabs.includes(chatTab)) chatTab = tabs.includes('dead') && isGhost() ? 'dead' : 'public';
    seenCount[chatTab] = s.chats[chatTab].length;
    $('chatTabs').replaceChildren(...(tabs.length > 1
      ? tabs.map((t) => el('button', {
          class: `tab${t === chatTab ? ' active' : ''}${s.chats[t].length > (seenCount[t] || 0) ? ' unread' : ''}`,
          type: 'button',
          role: 'tab',
          onclick: () => { chatTab = t; lastChatKey = ''; renderChat(state); },
        }, ic(...TAB_NAMES[t])))
      : []));
    const msgs = s.chats[chatTab];
    const key = `${chatTab}:${msgs.length}:${msgs.length ? msgs[msgs.length - 1].id : ''}`;
    if (key !== lastChatKey) {
      const log = $('chatLog');
      const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80 || !lastChatKey.startsWith(chatTab);
      log.replaceChildren(...(msgs.length ? msgs.slice(-120).map((m) => msgNode(m, s)) : [el('div', { class: 'msg system' }, '아직 메시지가 없어요.')]));
      if (stick) log.scrollTop = log.scrollHeight;
      lastChatKey = key;
    }
    paintChatInput();
  }

  function paintChatInput() {
    if (!state) return;
    const s = state;
    const mutedLeft = Math.ceil((muteUntil - Date.now()) / 1000);
    const can = s.canChat[chatTab] && mutedLeft <= 0;
    $('chatInput').disabled = !can;
    $('chatForm').querySelector('button[type=submit]').disabled = !can;
    $('emoteBtn').disabled = !can;
    let hint = '';
    if (mutedLeft > 0) hint = `도배 방지: ${mutedLeft}초 뒤에 다시 쓸 수 있어요.`;
    else if (!s.canChat[chatTab]) {
      if (chatTab === 'public' && isGhost()) hint = '유령은 광장 채팅을 볼 수만 있어요. 유령 탭에서 이야기하세요.';
      else if (chatTab === 'public' && s.phase === 'night') hint = '밤에는 광장 채팅을 할 수 없어요.';
      else hint = '지금은 채팅을 할 수 없어요.';
    }
    $('chatHint').textContent = hint;
    $('chatInput').placeholder = can ? (chatTab === 'dead' ? '유령끼리만 보여요' : '메시지 입력') : '채팅 불가';
    if (!can) $('emoteTray').classList.add('hidden');
  }
  setInterval(() => {
    if (muteUntil && state) {
      paintChatInput();
      if (Date.now() > muteUntil) muteUntil = 0;
    }
  }, 1000);

  function sendChat(payload) {
    socket.emit('chat', { channel: chatTab, ...payload }, (res) => {
      if (res && !res.ok && res.error) {
        toast(res.error, 3500);
        if (res.muted) Sfx.play.warn();
      }
    });
  }
  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('chatInput').value.trim();
    if (!text || !state) return;
    sendChat({ text });
    $('chatInput').value = '';
  });

  // 이모티콘
  $('emoteTray').replaceChildren(...Emotes.LIST.map((em) =>
    el('button', {
      type: 'button',
      class: 'emote-pick',
      onclick: () => {
        sendChat({ emote: em.id });
        $('emoteTray').classList.add('hidden');
      },
    }, el('span', { html: Emotes.svg(em.id) }), el('small', {}, em.label))));
  $('emoteBtn').addEventListener('click', () => $('emoteTray').classList.toggle('hidden'));

  // 새 메시지 → 말풍선 / 마피아 신호
  function handleNewMessages(s) {
    let mafiaSignal = false;
    for (const ch of ['public', 'mafia', 'dead']) {
      const list = s.chats[ch];
      if (!list) continue;
      const lastId = seenMsg[ch];
      let start = 0;
      if (lastId) {
        const idx = list.findIndex((m) => m.id === lastId);
        start = idx === -1 ? Math.max(0, list.length - 3) : idx + 1;
      } else start = list.length; // 처음 받은 메시지는 말풍선으로 띄우지 않음
      if (firstState) start = list.length;
      for (const m of list.slice(start)) {
        if (ch === 'public') {
          if (m.ghost && !isGhost()) showWhisper(m.text);
          else if (m.from) {
            showBubble(m.from, m);
            if (m.from !== s.me.id) Sfx.play.pop();
          }
        }
        if (ch === 'mafia' && m.from && m.emote) {
          mafiaBubbles.set(m.from, { emote: m.emote, until: Date.now() + 4500 });
          if (m.from !== s.me.id) Sfx.play.pop();
          mafiaSignal = true;
          setTimeout(() => state && state.phase === 'night' && renderNight(state), 4600);
        }
      }
      seenMsg[ch] = list.length ? list[list.length - 1].id : null;
    }
    if (mafiaSignal && s.phase === 'night' && s.me.alive) renderNight(s);
  }

  // ───────────── 카드 (투표·밤·유령) ─────────────
  function charCard(p, { selected, disabled, onclick, extra, sub } = {}) {
    return el('button', {
      type: 'button',
      class: `char-card${selected ? ' selected' : ''}${disabled ? ' disabled' : ''}${p.alive ? '' : ' dead'}`,
      disabled: disabled ? true : null,
      onclick,
      'data-id': p.id,
    },
    el('span', { class: 'cc-avatar', html: p.alive ? Avatar.svg(p.avatar) : Avatar.svg(p.avatar, { ghost: true }) }),
    el('span', { class: 'cc-name' }, p.name),
    p.claim ? claimChip(p.claim) : el('span', { class: 'claim-chip empty' }, '말 안 함'),
    sub ? el('span', { class: 'cc-sub' }, sub) : null,
    extra || null);
  }

  // ───────────── 투표 ─────────────
  function renderVote(s) {
    const vp = s.voteProgress || { done: 0, total: 1 };
    $('voteProgress').firstElementChild.style.width = `${(vp.done / Math.max(1, vp.total)) * 100}%`;
    $('voteStatus').textContent = `${s.myAction ? `내 선택: ${s.myAction === 'skip' ? '기권' : nameOf(s.myAction)}` : '아직 고르지 않았어요'} · ${vp.done}/${vp.total}명 투표`;
    const others = s.players.filter((p) => p.alive && p.id !== s.me.id);
    $('voteGrid').replaceChildren(...others.map((p) =>
      charCard(p, {
        selected: s.myAction === p.id,
        onclick: () => {
          Sfx.play.select();
          socket.emit('vote', { target: p.id });
        },
        extra: s.myAction === p.id ? el('span', { class: 'stamp' }, '투표') : null,
      })));
    $('skipBtn').classList.toggle('on', s.myAction === 'skip');
  }
  $('skipBtn').addEventListener('click', () => {
    Sfx.play.click();
    socket.emit('vote', { target: 'skip' });
  });

  // ───────────── 밤 ─────────────
  function renderNight(s) {
    const role = s.me.role;
    const alive = s.players.filter((p) => p.alive);
    let targets = alive.filter((p) => p.id !== s.me.id);
    let help = '';
    if (role === 'mafia') {
      targets = alive;
      help = '캐릭터를 눌러 제거할 사람을 가리키세요. 동료와 같은 사람을 고르면 결정돼요.';
    } else if (role === 'doctor') {
      targets = alive;
      help = '오늘 밤 지켜 줄 사람을 골라요. 나 자신도 고를 수 있어요.';
    } else if (role === 'police') help = '조사할 사람을 골라요. 결과는 아침에 [내 직업]에 나와요.';
    else help = '의심 가는 사람을 골라 보세요. 결과에는 영향이 없지만, 모두 똑같이 화면을 눌러야 정체가 숨겨져요.';

    const now = Date.now();
    $('nightGrid').replaceChildren(...targets.map((p) => {
      const mate = role === 'mafia' && p.role === 'mafia';
      let extra = null;
      if (role === 'mafia') {
        const pickers = (s.mafiaPicks || []).filter((k) => k.target === p.id);
        const bubble = mafiaBubbles.get(p.id);
        extra = el('span', { class: 'cc-extras' },
          pickers.length ? el('span', { class: 'pickers' }, ...pickers.map((k) => el('i', { title: k.byName, html: Avatar.svg(playerById(k.by)?.avatar) }))) : null,
          bubble && bubble.until > now ? el('span', { class: 'cc-bubble', html: Emotes.svg(bubble.emote) }) : null,
          mate ? el('span', { class: 'mate-tag' }, p.id === s.me.id ? '나' : '동료') : null);
      }
      return charCard(p, {
        selected: s.myAction === p.id,
        disabled: mate,
        extra,
        onclick: mate ? null : () => {
          Sfx.play.select();
          socket.emit('nightAction', { target: p.id });
        },
      });
    }));

    let status = help;
    if (role === 'mafia') {
      const picks = (s.mafiaPicks || []);
      const mates = s.players.filter((p) => p.role === 'mafia' && p.alive).length;
      const allSame = picks.length === mates && picks.every((k) => k.target === picks[0]?.target);
      status = allSame && picks.length
        ? `모두 ${nameOf(picks[0].target)}님을 골랐어요. 곧 아침이 와요.`
        : s.mafiaTarget
          ? `지금 대상: ${nameOf(s.mafiaTarget)} (의견이 다르면 더 많이 고른 사람, 같으면 마지막에 고른 사람)`
          : help;
    } else if (s.myAction) status = `${help} · 고른 사람: ${nameOf(s.myAction)}`;
    $('nightStatus').textContent = status;
    $('mafiaTalk').classList.toggle('hidden', role !== 'mafia');
  }
  $('mafiaEmotes').replaceChildren(...['point', 'agree', 'no', 'wait', 'think', 'knife'].map((id) =>
    el('button', {
      type: 'button',
      class: 'emote-pick',
      onclick: () => socket.emit('chat', { channel: 'mafia', emote: id }, (res) => res && !res.ok && res.error && toast(res.error)),
    }, el('span', { html: Emotes.svg(id) }), el('small', {}, Emotes.label(id)))));

  // ───────────── 유령 ─────────────
  function renderGhost(s) {
    const g = s.ghost;
    if (!g) return;
    $('energy').replaceChildren(...Array.from({ length: g.maxEnergy }, (_, i) => el('i', { class: i < g.energy ? 'full' : '' })));
    $('rewardText').textContent = g.enabled
      ? `${g.rewards.map((r) => `${r.min}점 이상이면 에너지 ${r.energy}개`).join(', ')} · 내 최고 ${g.best}점`
      : '선생님이 유령 능력을 꺼 두었어요. 구슬 모으기는 연습으로만 할 수 있어요.';

    const reasons = {
      peek: !g.enabled ? '꺼짐' : !g.canPeek ? '오늘은 이미 씀' : g.energy < g.cost.peek ? `${g.cost.peek}개 필요` : '',
      vote: !g.enabled ? '꺼짐' : s.phase !== 'vote' ? '투표 시간에만' : !g.ghostVote && g.energy < g.cost.vote ? `${g.cost.vote}개 필요` : '',
      whisper: !g.enabled ? '꺼짐' : !g.canWhisper ? (s.phase === 'day' || s.phase === 'intro' ? '오늘은 이미 씀' : '낮에만') : g.energy < g.cost.whisper ? `${g.cost.whisper}개 필요` : '',
    };
    const power = (key, icon, name, desc, onclick) =>
      el('button', { type: 'button', class: 'power', disabled: reasons[key] ? true : null, onclick },
        el('span', { class: 'pw-icon', html: Icon.svg(icon) }),
        el('span', { class: 'pw-text' }, el('b', {}, name), el('small', {}, desc)),
        el('span', { class: 'pw-cost' }, reasons[key] ? reasons[key] : ic('lightning', String(g.cost[key]))));
    $('powers').replaceChildren(
      power('peek', 'eye', '투시', '한 명이 마피아인지 나만 알 수 있어요. (하루 1번)', () => pickPlayer('누구를 투시할까요?', s.players.filter((p) => p.id !== s.me.id), (p) =>
        socket.emit('ghost:peek', { target: p.id }, (res) => {
          if (!res.ok) return toast(res.error);
          Sfx.play.ghost();
          toast(`투시 결과: ${res.result.name}님은 ${res.result.isMafia ? '마피아예요!' : '마피아가 아니에요.'}`, 4500);
        }))),
      power('vote', 'envelope-simple', g.ghostVote ? `유령표: ${nameOf(g.ghostVote)}` : '유령표', '투표 시간에 1표를 보태요. 바꾸는 건 공짜예요.', () =>
        pickPlayer('누구에게 유령표를 줄까요?', s.players.filter((p) => p.alive), (p) =>
          socket.emit('ghost:vote', { target: p.id }, (res) => {
            if (!res.ok) return toast(res.error);
            Sfx.play.ghost();
            toast(`${p.name}님에게 유령표를 넣었어요.`);
          }))),
      power('whisper', 'chat-teardrop-dots', '속삭임', '광장에 이름 없이 한마디를 띄워요. (낮, 하루 1번)', openWhisper));
    $('peekList').replaceChildren(...g.peeks.map((r) => el('li', { class: r.isMafia ? 'bad' : 'good' }, ic('eye', `${r.day}일차 · ${r.name} → ${r.isMafia ? '마피아' : '마피아 아님'}`))));

    const max = s.settings.mafia;
    const picks = s.prediction || [];
    $('predictDesc').textContent = `마피아라고 생각하는 사람을 최대 ${max}명 골라요. 게임이 끝나면 몇 명 맞혔는지 알려 줘요. (${picks.length}/${max})`;
    $('predictGrid').replaceChildren(...s.players.filter((p) => p.id !== s.me.id).map((p) =>
      el('button', {
        type: 'button',
        class: `mini${picks.includes(p.id) ? ' on' : ''}${p.alive ? '' : ' dead'}`,
        onclick: () => {
          const next = picks.includes(p.id) ? picks.filter((id) => id !== p.id) : [...picks, p.id];
          if (next.length > max) return toast(`최대 ${max}명까지 고를 수 있어요.`);
          Sfx.play.click();
          socket.emit('predict', { ids: next });
        },
      }, el('span', { html: Avatar.svg(p.avatar, { ghost: !p.alive }) }), el('small', {}, p.name))));
  }

  // 영혼 구슬 모으기
  let game = null;
  $('gameStart').addEventListener('click', () => {
    if (game) return;
    socket.emit('ghost:start', {}, (res) => {
      if (!res || !res.ok) {
        // 능력이 꺼져 있으면 연습 모드로
        if (res && /꺼/.test(res.error || '')) return runGame(null, 20);
        return toast(res ? res.error : '시작하지 못했어요.');
      }
      runGame(res.id, res.sec);
    });
  });

  function runGame(id, sec) {
    const field = $('orbField');
    const intro = $('orbIntro');
    intro.classList.add('hidden');
    let score = 0;
    const end = Date.now() + sec * 1000;
    const paint = () => ($('gameScore').textContent = `${score}점 · ${Math.max(0, Math.ceil((end - Date.now()) / 1000))}초`);
    const spawn = () => {
      const r = Math.random();
      const kind = r < 0.1 ? 'gold' : r < 0.27 ? 'bad' : 'norm';
      const orb = el('button', { type: 'button', class: `orb ${kind}`, style: `left:${6 + Math.random() * 82}%;top:${8 + Math.random() * 74}%`, 'aria-label': '구슬' });
      orb.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (orb.dataset.hit) return;
        orb.dataset.hit = '1';
        score = Math.max(0, score + (kind === 'gold' ? 3 : kind === 'bad' ? -2 : 1));
        if (kind === 'bad') Sfx.play.bad();
        else Sfx.play.coin();
        orb.classList.add('pop');
        setTimeout(() => orb.remove(), 200);
        paint();
      });
      field.append(orb);
      setTimeout(() => orb.remove(), kind === 'gold' ? 850 : 1250);
    };
    game = { spawner: setInterval(spawn, 430), ticker: setInterval(paint, 250) };
    paint();
    setTimeout(() => {
      clearInterval(game.spawner);
      clearInterval(game.ticker);
      field.querySelectorAll('.orb').forEach((o) => o.remove());
      game = null;
      intro.classList.remove('hidden');
      $('gameScore').textContent = `${score}점!`;
      if (!id) return toast(`연습 끝! ${score}점`);
      socket.emit('ghost:finish', { id, score }, (res) => {
        if (!res || !res.ok) return toast(res ? res.error : '점수를 보내지 못했어요.');
        if (res.gained > 0) {
          Sfx.play.energy();
          toast(`${res.score}점! 영혼 에너지 +${res.gained}`, 3500);
        } else toast(res.energy >= 3 ? `${res.score}점! 에너지가 이미 가득해요.` : `${res.score}점… 12점 넘으면 에너지를 받아요.`, 3500);
      });
    }, sec * 1000);
  }

  // ───────────── 끝 ─────────────
  function renderEnd(s) {
    const myTeam = s.me.role ? ROLE[s.me.role].team : null;
    const won = myTeam === s.winner;
    const nodes = [
      el('div', { class: `win-banner ${s.winner}` },
        art(s.winner === 'mafia' ? 'win-mafia' : 'win-citizen', 'wb-art'),
        el('div', { class: 'wb-title' }, s.winner === 'mafia' ? '마피아 팀 승리' : '시민 팀 승리'),
        el('div', { class: 'wb-sub' }, myTeam ? (won ? '우리 팀이 이겼어요!' : '아쉽지만 다음 판에 다시 도전해요!') : '')),
      el('div', { class: 'card-grid end-grid' }, s.players.map((p) =>
        el('div', { class: `char-card static${p.alive ? '' : ' dead'}${p.id === s.me.id ? ' selected' : ''}` },
          el('span', { class: 'cc-avatar', html: Avatar.svg(p.avatar, { ghost: !p.alive }) }),
          el('span', { class: 'cc-name' }, p.name),
          p.role ? ic(ROLE[p.role].icon, ROLE[p.role].name, `role-chip role-${p.role}`) : null,
          p.claim ? el('span', { class: 'cc-sub' }, `주장: ${CLAIM[p.claim].name}`) : null))),
    ];
    if (s.predictions && s.predictions.length) {
      nodes.push(el('div', { class: 'end-box' }, el('h3', {}, ic('sparkle', '관전 예측 결과')),
        el('ul', { class: 'pred-list' }, s.predictions.map((r) =>
          el('li', {}, el('b', {}, r.name), el('span', { class: 'pred-picks' },
            ...r.picks.map((x) => ic(x.correct ? 'check' : 'x', x.name, x.correct ? 'hit' : 'miss')),
            el('small', {}, `${r.correct}명 적중`)))))));
    }
    nodes.push(el('p', { class: 'credit' }, '일러스트: ', el('a', { href: 'https://icons8.com/illustrations', target: '_blank', rel: 'noopener' }, 'Icons8 Ouch!'), ' · 아이콘: Phosphor · 효과음: Kenney'));
    $('scrEnd').replaceChildren(...nodes);
  }

  // ───────────── 결과 연출 ─────────────
  function handleResult(s) {
    const r = s.lastResult;
    if (r && r.seq !== lastResultSeq) {
      const fresh = !firstState && (s.phase === 'voteResult' || s.phase === 'morning');
      lastResultSeq = r.seq;
      if (fresh) showFx(r);
    }
    if (s.phase === 'end' && !endShown) {
      endShown = true;
      if (!firstState) showEndFx(s);
    }
  }

  let splashTimer = null;
  function showSplash(kind, title, sub) {
    const sp = $('splash');
    hideFx();
    sp.className = `splash splash-${kind}`;
    sp.replaceChildren(el('div', { class: 'splash-card' }, art(kind), el('div', { class: 'splash-title' }, title), el('div', { class: 'splash-sub' }, sub)));
    clearTimeout(splashTimer);
    splashTimer = setTimeout(() => sp.classList.add('hidden'), 2600);
  }
  $('splash').addEventListener('click', () => $('splash').classList.add('hidden'));

  let fxTimer = null;
  function showFx(r) {
    const fx = $('fx');
    let kind = 'calm';
    let who = null;
    if (r.kind === 'vote' && r.executed) { kind = 'execute'; who = r.executed; }
    else if (r.kind === 'morning' && r.killed) { kind = 'kill'; who = r.killed; }
    else if (r.kind === 'morning' && r.saved) kind = 'saved';
    const title = { execute: '처형', kill: '습격', saved: '구조 성공', calm: r.kind === 'vote' ? '무사 통과' : '조용한 밤' }[kind];
    fx.className = `fx fx-${kind}`;
    fx.replaceChildren(
      el('div', { class: 'fx-flash' }),
      el('div', { class: 'fx-stage' },
        who
          ? el('div', { class: 'fx-actor', html: Avatar.svg(who.avatar) })
          : kind === 'saved'
            ? art('saved', 'fx-art')
            : r.kind === 'morning'
              ? art('calm', 'fx-art')
              : el('div', { class: 'fx-icon', html: Icon.svg('scales') }),
        kind === 'kill' ? el('div', { class: 'fx-slash' }, el('i'), el('i')) : null,
        el('div', { class: 'fx-stamp' }, title),
        el('div', { class: 'fx-text' }, resultText(r)),
        r.kind === 'vote' ? tallyNodes(r) : null,
        el('div', { class: 'fx-close' }, '화면을 누르면 닫혀요')));
    if (kind === 'execute') Sfx.play.execute();
    else if (kind === 'kill') Sfx.play.kill();
    else if (kind === 'saved') Sfx.play.saved();
    else Sfx.play.calm();
    if (navigator.vibrate && (kind === 'execute' || kind === 'kill')) navigator.vibrate([80, 60, 200]);
    clearTimeout(fxTimer);
    fxTimer = setTimeout(hideFx, 6500);
  }
  function showEndFx(s) {
    const fx = $('fx');
    const myTeam = s.me.role ? ROLE[s.me.role].team : null;
    const won = myTeam === s.winner;
    fx.className = `fx fx-end ${s.winner}`;
    fx.replaceChildren(
      el('div', { class: 'fx-flash' }),
      el('div', { class: 'confetti' }, Array.from({ length: 36 }, (_, i) => el('i', { style: `--i:${i};--x:${Math.random() * 100}%;--d:${0.8 + Math.random() * 1.6}s;--c:${Avatar.COLORS[i % Avatar.COLORS.length]}` }))),
      el('div', { class: 'fx-stage' },
        art(s.winner === 'mafia' ? 'win-mafia' : 'win-citizen', 'fx-art'),
        el('div', { class: 'fx-stamp' }, s.winner === 'mafia' ? '마피아 승리' : '시민 승리'),
        el('div', { class: 'fx-text' }, myTeam ? (won ? '우리 팀이 이겼어요!' : '아쉽게 졌어요.') : ''),
        el('div', { class: 'fx-close' }, '화면을 누르면 닫혀요')));
    (won ? Sfx.play.win : Sfx.play.lose)();
    clearTimeout(fxTimer);
    fxTimer = setTimeout(hideFx, 6000);
  }
  function hideFx() {
    $('fx').classList.add('hidden');
  }
  $('fx').addEventListener('click', hideFx);

  // ───────────── 아래에서 올라오는 창 (내 직업·고르기·꾸미기) ─────────────
  let sheetKind = null;
  function openSheet(kind, ...children) {
    sheetKind = kind;
    $('sheetBody').replaceChildren(...children, el('button', { type: 'button', class: 'btn sheet-close', onclick: closeSheet }, '닫기'));
    $('sheet').classList.remove('hidden');
  }
  function closeSheet() {
    sheetKind = null;
    $('sheet').classList.add('hidden');
  }
  $('sheet').addEventListener('click', (e) => {
    if (e.target === $('sheet')) closeSheet();
  });

  function openRole() {
    const s = state;
    if (!s || !s.me.role) return;
    const r = ROLE[s.me.role];
    const parts = [
      el('div', { class: 'role-hero' },
        el('span', { class: 'rh-avatar', html: Avatar.svg(s.me.avatar, { ghost: !s.me.alive && started() }) }),
        el('div', {}, el('div', { class: `rh-name role-${s.me.role}` }, ic(r.icon, r.name)), el('p', {}, r.desc))),
    ];
    if (s.me.role === 'mafia') {
      const mates = s.players.filter((p) => p.role === 'mafia' && p.id !== s.me.id).map((p) => p.name + (p.alive ? '' : ' (유령)'));
      parts.push(el('p', { class: 'rh-mates' }, mates.length ? `동료 마피아: ${mates.join(', ')}` : '이번 게임에서는 혼자 마피아예요.'));
    }
    if (s.policeResults.length) {
      parts.push(el('ul', { class: 'peek-list' }, s.policeResults.map((x) =>
        el('li', { class: x.isMafia ? 'bad' : 'good' }, ic('police-car', `${x.day}일차 밤 · ${x.name} → ${x.isMafia ? '마피아예요!' : '마피아가 아니에요'}`)))));
    }
    if (s.me.claim) parts.push(el('p', { class: 'gc-hint' }, `내가 말한 직업: ${CLAIM[s.me.claim].name}`));
    openSheet('role', ...parts);
  }
  $('roleBtn').addEventListener('click', () => (sheetKind === 'role' ? closeSheet() : openRole()));

  function pickPlayer(title, list, cb) {
    openSheet('pick', el('h3', {}, title), el('div', { class: 'mini-grid' }, list.map((p) =>
      el('button', { type: 'button', class: `mini${p.alive ? '' : ' dead'}`, onclick: () => { closeSheet(); cb(p); } },
        el('span', { html: Avatar.svg(p.avatar, { ghost: !p.alive }) }), el('small', {}, p.name)))));
  }

  function openWhisper() {
    const input = el('input', { maxlength: '40', placeholder: '예: 오늘 조용한 사람이 수상해…' });
    const form = el('form', {
      class: 'chat-form',
      onsubmit: (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        socket.emit('ghost:whisper', { text }, (res) => {
          if (!res.ok) return toast(res.error);
          closeSheet();
          Sfx.play.ghost();
          toast('광장에 속삭였어요.');
        });
      },
    }, input, el('button', { class: 'btn primary', type: 'submit' }, '속삭이기'));
    openSheet('whisper', el('h3', {}, ic('chat-teardrop-dots', '유령의 속삭임')), el('p', { class: 'gc-hint' }, '살아 있는 친구들 화면에 이름 없이 떠올라요. 하루에 한 번만 쓸 수 있어요.'), form);
    setTimeout(() => input.focus(), 50);
  }

  function openAvatarEditor() {
    const a = { ...state.me.avatar };
    const box = makerMarkup();
    openSheet('avatar', el('h3', {}, '캐릭터 꾸미기'), box);
    buildMaker(box, a, (next) => {
      try { localStorage.setItem('mafia.avatar', JSON.stringify(next)); } catch {}
      socket.emit('avatar', next);
    });
  }

  // 경찰 결과 알림
  setInterval(() => {
    if (!state || state.me.role !== 'police') return;
    if (state.policeResults.length > lastPoliceCount && lastPoliceCount !== -1 && state.phase === 'morning') {
      toast('조사 결과가 도착했어요. [내 직업]을 눌러 확인하세요.', 4500);
    }
    lastPoliceCount = state.policeResults.length;
  }, 1500);
})();
