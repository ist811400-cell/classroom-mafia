// 학생 화면과 선생님 화면이 같이 쓰는 도구들
window.M = (() => {
  const ROLE = {
    mafia: { name: '마피아', icon: 'knife', team: 'mafia', desc: '밤마다 동료 마피아와 함께 한 명을 골라 제거해요. 낮에는 정체를 숨기세요!' },
    doctor: { name: '의사', icon: 'syringe', team: 'citizen', desc: '밤마다 한 명을 지켜요. 마피아가 그 사람을 노리면 살아남아요. 나 자신도 지킬 수 있어요.' },
    police: { name: '경찰', icon: 'police-car', team: 'citizen', desc: '밤마다 한 명을 조사해서 마피아인지 아닌지 알아내요.' },
    citizen: { name: '시민', icon: 'user', team: 'citizen', desc: '특별한 능력은 없지만, 대화와 투표로 마피아를 찾아내요!' },
  };
  const CLAIM = {
    citizen: { name: '시민', icon: 'user' },
    doctor: { name: '의사', icon: 'syringe' },
    police: { name: '경찰', icon: 'police-car' },
    mafia: { name: '마피아', icon: 'knife' },
    secret: { name: '비밀', icon: 'mask-happy' },
  };
  const PHASE = { lobby: '대기실', intro: '자기소개', day: '낮', vote: '투표', voteResult: '투표 결과', night: '밤', morning: '아침', end: '게임 끝' };

  // 요소 만들기. 텍스트는 textContent로 넣고, html은 우리가 만든 SVG에만 씀
  function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'style') e.setAttribute('style', v);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return e;
  }

  // 아이콘 + 글자 (글자는 textContent로 넣어서 안전)
  function ic(name, text, cls = '') {
    const s = el('span', { class: `with-icon ${cls}`.trim(), html: window.Icon ? Icon.svg(name) : '' });
    if (text !== undefined && text !== null && text !== '') s.append(document.createTextNode(String(text)));
    return s;
  }

  // 서버가 보낸 안내 문장 앞의 이모지를 같은 모양의 아이콘으로 바꿔 줌
  const SYS_ICON = [
    ['☀️', 'sun'], ['🌙', 'moon'], ['🌅', 'sun-horizon'], ['🗳️', 'gavel'], ['⚖️', 'scales'], ['🙋', 'hand-waving'],
    ['👻', 'ghost'], ['🔪', 'knife'], ['🎉', 'trophy'], ['📢', 'megaphone'],
  ];
  function sysLine(text) {
    for (const [emo, name] of SYS_ICON) {
      if (text.startsWith(emo)) return ic(name, text.slice(emo.length).trim());
    }
    return document.createTextNode(text);
  }

  function fmtTime(sec) {
    sec = Math.max(0, sec | 0);
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }

  let toastTimer = null;
  function toast(msg, ms = 2600) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  const store = {
    get(k, s = sessionStorage) { try { return s.getItem(k); } catch { return null; } },
    set(k, v, s = sessionStorage) { try { s.setItem(k, v); } catch {} },
    del(k, s = sessionStorage) { try { s.removeItem(k); } catch {} },
  };

  function resultText(r) {
    if (!r) return '';
    const roleText = (p) => (p && p.role ? ` (${ROLE[p.role].name})` : '');
    if (r.kind === 'vote') {
      if (r.executed) return `${r.executed.name}님이 처형되었어요.${roleText(r.executed)}`;
      return `${{ tie: '동점이라', skip: '기권이 많아서', none: '표가 없어서' }[r.reason] || ''} 아무도 처형되지 않았어요.`;
    }
    if (r.kind === 'morning') {
      if (r.killed) return `지난밤 ${r.killed.name}님이 마피아에게 당했어요.${roleText(r.killed)}`;
      if (r.saved) return '누군가 공격받았지만 의사가 살려냈어요!';
      return '지난밤에는 아무 일도 없었어요.';
    }
    return '';
  }

  function tallyNodes(r) {
    if (!r || r.kind !== 'vote') return null;
    const max = Math.max(1, ...r.tally.map((t) => t.count), r.skip || 0);
    const row = (label, count, extra) =>
      el('li', {},
        el('span', { class: 'tl-name' }, label),
        el('span', { class: 'tl-bar' }, el('i', { style: `width:${(count / max) * 100}%` })),
        el('b', {}, `${count}표`), extra ? el('small', {}, extra) : null);
    const rows = r.tally.map((t) => row(t.name, t.count, t.ghost ? `유령표 ${t.ghost}` : ''));
    if (r.skip) rows.push(row('기권', r.skip));
    if (r.notVoted) rows.push(el('li', { class: 'muted' }, el('span', { class: 'tl-name' }, '투표 안 함'), el('span'), el('b', {}, `${r.notVoted}명`)));
    return rows.length ? el('ul', { class: 'tally' }, rows) : null;
  }

  return { ROLE, CLAIM, PHASE, el, ic, sysLine, fmtTime, toast, store, resultText, tallyNodes };
})();
