// 캐릭터 그리기 (SVG). 서버가 정한 값만 들어오지만, 한 번 더 확인해서 안전하게 그림
window.Avatar = (() => {
  const INK = '#22304A';
  const COLORS = ['#FF6B6B', '#FF9F43', '#FECA57', '#54D18C', '#2ED3C6', '#4EA8FF', '#7C83FF', '#C77DFF', '#FF7EB6', '#A67C52'];
  const HATS = [
    { id: 'none', label: '없음' },
    { id: 'cap', label: '모자' },
    { id: 'crown', label: '왕관' },
    { id: 'ribbon', label: '리본' },
    { id: 'beanie', label: '털모자' },
    { id: 'tophat', label: '신사 모자' },
    { id: 'flower', label: '꽃' },
    { id: 'horns', label: '뿔' },
    { id: 'headphones', label: '헤드폰' },
  ];
  const FACES = [
    { id: 'smile', label: '방긋' },
    { id: 'cool', label: '선글라스' },
    { id: 'wink', label: '윙크' },
    { id: 'sleepy', label: '졸려' },
    { id: 'surprised', label: '깜짝' },
    { id: 'cat', label: '고양이' },
  ];

  const safeColor = (c) => (/^#[0-9A-Fa-f]{6}$/.test(c || '') ? c : COLORS[0]);

  const faceSvg = {
    smile: `<circle cx="39" cy="47" r="4.2" fill="${INK}"/><circle cx="61" cy="47" r="4.2" fill="${INK}"/>
      <path d="M41 58 Q50 67 59 58" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>`,
    cool: `<rect x="28" y="40" width="19" height="12" rx="5" fill="${INK}"/><rect x="53" y="40" width="19" height="12" rx="5" fill="${INK}"/>
      <path d="M47 45 H53" stroke="${INK}" stroke-width="3"/><path d="M31 43 L37 43" stroke="#fff" stroke-width="2" opacity=".7" stroke-linecap="round"/>
      <path d="M43 62 Q51 66 58 59" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>`,
    wink: `<path d="M34 48 Q39 42 44 48" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/><circle cx="61" cy="47" r="4.2" fill="${INK}"/>
      <path d="M41 57 Q50 68 59 57 Z" fill="${INK}"/><path d="M46 62 Q50 66 54 62" fill="#FF8FA3"/>`,
    sleepy: `<path d="M33 47 Q39 52 45 47" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M55 47 Q61 52 67 47" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>
      <ellipse cx="50" cy="62" rx="3.5" ry="4" fill="${INK}"/>`,
    surprised: `<circle cx="39" cy="46" r="6.5" fill="#fff" stroke="${INK}" stroke-width="3"/><circle cx="39" cy="47" r="2.8" fill="${INK}"/>
      <circle cx="61" cy="46" r="6.5" fill="#fff" stroke="${INK}" stroke-width="3"/><circle cx="61" cy="47" r="2.8" fill="${INK}"/>
      <ellipse cx="50" cy="63" rx="5" ry="6.5" fill="${INK}"/>`,
    cat: `<path d="M34 48 Q39 43 44 48" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M56 48 Q61 43 66 48" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M43 58 Q46.5 63 50 58 Q53.5 63 57 58" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <path d="M22 55 L33 57 M22 61 L33 60 M78 55 L67 57 M78 61 L67 60" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>`,
  };

  const hatSvg = {
    none: '',
    cap: `<path d="M27 24 Q50 0 73 24 Z" fill="#4EA8FF" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
      <path d="M58 23 Q78 21 86 26 Q74 30 60 28 Z" fill="#4EA8FF" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
      <circle cx="50" cy="8" r="3" fill="${INK}"/>`,
    crown: `<path d="M30 24 L32 4 L41 15 L50 1 L59 15 L68 4 L70 24 Z" fill="#FECA57" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
      <circle cx="50" cy="17" r="3" fill="#FF6B6B"/>`,
    ribbon: `<path d="M62 18 L50 9 L52 25 Z M62 18 L74 9 L72 25 Z" fill="#FF7EB6" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
      <circle cx="62" cy="17" r="4.5" fill="#FF7EB6" stroke="${INK}" stroke-width="3"/>`,
    beanie: `<path d="M26 27 Q26 5 50 5 Q74 5 74 27 Z" fill="#54D18C" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
      <rect x="24" y="21" width="52" height="9" rx="4.5" fill="#2E9E62" stroke="${INK}" stroke-width="3"/>
      <circle cx="50" cy="4" r="6" fill="#fff" stroke="${INK}" stroke-width="3"/>`,
    tophat: `<rect x="35" y="-6" width="30" height="26" rx="3" fill="${INK}"/><rect x="35" y="11" width="30" height="5" fill="#FF6B6B"/>
      <rect x="25" y="18" width="50" height="7" rx="3.5" fill="${INK}"/>`,
    flower: `<g transform="translate(70 18)"><circle cx="0" cy="-7" r="5.5" fill="#FF7EB6" stroke="${INK}" stroke-width="2.5"/><circle cx="7" cy="0" r="5.5" fill="#FF7EB6" stroke="${INK}" stroke-width="2.5"/>
      <circle cx="0" cy="7" r="5.5" fill="#FF7EB6" stroke="${INK}" stroke-width="2.5"/><circle cx="-7" cy="0" r="5.5" fill="#FF7EB6" stroke="${INK}" stroke-width="2.5"/>
      <circle cx="0" cy="0" r="4.5" fill="#FECA57" stroke="${INK}" stroke-width="2.5"/></g>`,
    horns: `<path d="M30 22 Q22 8 30 -2 Q32 12 40 17 Z" fill="#FF6B6B" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
      <path d="M70 22 Q78 8 70 -2 Q68 12 60 17 Z" fill="#FF6B6B" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
    headphones: `<path d="M18 46 Q18 8 50 8 Q82 8 82 46" fill="none" stroke="${INK}" stroke-width="5"/>
      <rect x="11" y="38" width="12" height="20" rx="5" fill="#C77DFF" stroke="${INK}" stroke-width="3"/>
      <rect x="77" y="38" width="12" height="20" rx="5" fill="#C77DFF" stroke="${INK}" stroke-width="3"/>`,
  };

  /**
   * @param {{color,hat,face}} a
   * @param {{ghost?:boolean, mood?:string}} opt
   */
  function svg(a, opt = {}) {
    a = a || {};
    const color = safeColor(a.color);
    const face = faceSvg[a.face] ? faceSvg[a.face] : faceSvg.smile;
    const hat = hatSvg[a.hat] !== undefined ? hatSvg[a.hat] : '';
    const ghost = !!opt.ghost;
    const body = ghost
      ? `<path d="M20 50 Q20 14 50 14 Q80 14 80 50 L80 94 L72 86 L63 95 L55 86 L46 95 L37 86 L28 95 L20 88 Z" fill="${color}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`
      : `<rect x="29" y="90" width="15" height="12" rx="6" fill="${INK}"/><rect x="56" y="90" width="15" height="12" rx="6" fill="${INK}"/>
         <path d="M20 50 Q20 14 50 14 Q80 14 80 50 L80 84 Q80 96 68 96 L32 96 Q20 96 20 84 Z" fill="${color}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`;
    const halo = ghost ? `<ellipse cx="50" cy="-1" rx="19" ry="5" fill="none" stroke="#FFE08A" stroke-width="3.5"/>` : '';
    return `<svg viewBox="0 -12 100 116" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="avatar-svg${ghost ? ' is-ghost' : ''}">
      ${body}
      <ellipse cx="35" cy="31" rx="8" ry="5" fill="#fff" opacity=".45" transform="rotate(-25 35 31)"/>
      <circle cx="29" cy="57" r="5" fill="#FF8FA3" opacity=".55"/><circle cx="71" cy="57" r="5" fill="#FF8FA3" opacity=".55"/>
      ${face}${hat}${halo}</svg>`;
  }

  function tomb(name) {
    return `<svg viewBox="0 0 100 104" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="avatar-svg tomb">
      <path d="M22 100 L22 40 Q22 12 50 12 Q78 12 78 40 L78 100 Z" fill="#C9CED8" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
      <path d="M50 30 V62 M38 42 H62" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>
      <rect x="10" y="96" width="80" height="8" rx="4" fill="#7FB069" stroke="${INK}" stroke-width="3"/></svg>`;
  }

  return { svg, tomb, COLORS, HATS, FACES, safeColor };
})();
