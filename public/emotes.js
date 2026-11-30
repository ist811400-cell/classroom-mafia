// 교실 마피아 전용 이모티콘 (직접 그린 SVG)
window.Emotes = (() => {
  const INK = '#22304A';
  const face = (fill, inner) =>
    `<circle cx="32" cy="32" r="27" fill="${fill}" stroke="${INK}" stroke-width="4"/>${inner}`;
  const badge = (fill, inner) =>
    `<rect x="5" y="5" width="54" height="54" rx="16" fill="${fill}" stroke="${INK}" stroke-width="4"/>${inner}`;
  const eye = (x, y, r = 3.6) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${INK}"/>`;
  const line = (d, w = 3.6) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

  const LIST = [
    { id: 'agree', label: '좋아', svg: badge('#54D18C', line('M19 33 L28 42 L46 22', 6)) },
    { id: 'no', label: '아니야', svg: badge('#FF6B6B', line('M21 21 L43 43 M43 21 L21 43', 6)) },
    { id: 'suspect', label: '수상해', svg: face('#FECA57', line('M17 27 L28 29') + line('M36 29 L47 27') + eye(23, 31, 2.6) + eye(42, 31, 2.6) + line('M24 45 Q34 41 42 44')) },
    { id: 'shock', label: '헉!', svg: face('#FECA57', `<circle cx="23" cy="27" r="6" fill="#fff" stroke="${INK}" stroke-width="3"/><circle cx="41" cy="27" r="6" fill="#fff" stroke="${INK}" stroke-width="3"/>` + eye(23, 28, 2.4) + eye(41, 28, 2.4) + `<ellipse cx="32" cy="45" rx="5.5" ry="7" fill="${INK}"/>`) },
    { id: 'laugh', label: 'ㅋㅋㅋ', svg: face('#FECA57', line('M17 28 Q23 22 28 28') + line('M36 28 Q41 22 47 28') + `<path d="M18 37 Q32 56 46 37 Z" fill="${INK}"/><path d="M25 45 Q32 51 39 45" fill="#FF8FA3"/>`) },
    { id: 'angry', label: '화나!', svg: face('#FF8A65', line('M16 22 L28 28') + line('M48 22 L36 28') + eye(23, 32) + eye(41, 32) + line('M23 46 Q32 40 41 46')) },
    { id: 'shh', label: '쉿', svg: face('#FECA57', line('M18 28 L28 28') + line('M36 28 L46 28') + line('M24 44 H40') + `<rect x="29" y="30" width="7" height="24" rx="3.5" fill="#FFD9B5" stroke="${INK}" stroke-width="3"/>`) },
    { id: 'think', label: '글쎄…', svg: face('#FECA57', eye(23, 29) + eye(41, 29) + line('M25 44 H39')) + `<circle cx="51" cy="12" r="10" fill="#fff" stroke="${INK}" stroke-width="3"/><text x="51" y="17" text-anchor="middle" font-size="15" font-weight="900" fill="${INK}" font-family="sans-serif">?</text>` },
    { id: 'point', label: '너야!', svg: badge('#C77DFF', `<circle cx="32" cy="32" r="15" fill="#fff" stroke="${INK}" stroke-width="3.5"/><circle cx="32" cy="32" r="6" fill="#FF6B6B" stroke="${INK}" stroke-width="3"/>` + line('M32 9 V17 M32 47 V55 M9 32 H17 M47 32 H55', 3.5)) },
    { id: 'cry', label: '억울해', svg: face('#FECA57', line('M17 30 Q23 26 28 30') + line('M36 30 Q41 26 47 30') + line('M24 47 Q32 40 40 47') + `<path d="M19 34 Q15 44 19 48 Q24 44 19 34 Z" fill="#4EA8FF" stroke="${INK}" stroke-width="2"/><path d="M45 34 Q41 44 45 48 Q50 44 45 34 Z" fill="#4EA8FF" stroke="${INK}" stroke-width="2"/>`) },
    { id: 'knife', label: '이 사람', svg: badge('#2B3557', `<path d="M17 47 L39 20 Q46 13 50 15 Q50 20 44 26 L22 52 Z" fill="#DDE3F0" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><rect x="11" y="45" width="14" height="8" rx="3" transform="rotate(-50 18 49)" fill="#FF6B6B" stroke="${INK}" stroke-width="3"/>`) },
    { id: 'wait', label: '잠깐!', svg: badge('#4EA8FF', `<path d="M22 15 H42 M22 49 H42 M24 15 Q24 29 32 32 Q40 29 40 15 M24 49 Q24 35 32 32 Q40 35 40 49" fill="#FFF3C4" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/><path d="M28 45 Q32 40 36 45 Z" fill="#FECA57"/>`) },
  ];
  const byId = Object.fromEntries(LIST.map((e) => [e.id, e]));

  function svg(id) {
    const e = byId[id];
    if (!e) return '';
    return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" class="emote-svg" role="img" aria-label="${e.label}">${e.svg}</svg>`;
  }
  const label = (id) => (byId[id] ? byId[id].label : '');
  return { LIST, svg, label };
})();
