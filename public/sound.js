// 효과음
// - 실제 소리 파일: Kenney (www.kenney.nl) "Music Jingles", "Interface Sounds", "Impact Sounds" (CC0) → public/sfx
// - 파일을 아직 못 불러왔거나 실패하면, 브라우저가 직접 만드는 소리(Web Audio)로 대신 냄
window.Sfx = (() => {
  let ctx = null;
  let master = null;
  let enabled = true;
  try { enabled = localStorage.getItem('mafia.sound') !== '0'; } catch {}

  // 장면별로 쓸 파일 (여러 개면 시간차를 두고 겹쳐 재생)
  const FILES = ['day', 'night', 'vote', 'saved', 'calm', 'win', 'lose', 'gavel', 'bell', 'punch', 'slash', 'step', 'pop', 'click', 'select', 'tick', 'warn', 'bad', 'coin', 'ghost', 'energy'];
  const SCENES = {
    day: [['day', 0, 0.7]],
    night: [['night', 0, 0.9]],
    vote: [['vote', 0, 0.7]],
    execute: [['gavel', 0, 1], ['gavel', 0.22, 0.8], ['bell', 0.5, 0.9]], // 의사봉 두 번 + 종소리
    kill: [['punch', 0, 1], ['slash', 0.18, 0.9], ['bell', 0.55, 0.8]], // 습격 + 칼 + 종소리
    saved: [['saved', 0, 0.8]],
    calm: [['calm', 0, 0.7]],
    win: [['win', 0, 0.8]],
    lose: [['lose', 0, 0.8]],
    pop: [['pop', 0, 0.35]],
    click: [['click', 0, 0.5]],
    select: [['select', 0, 0.6]],
    tick: [['tick', 0, 0.5]],
    warn: [['warn', 0, 0.6]],
    bad: [['bad', 0, 0.6]],
    coin: [['coin', 0, 0.55]],
    ghost: [['ghost', 0, 0.7]],
    energy: [['energy', 0, 0.7]],
    step: [['step', 0, 0.45]],
  };
  const buffers = {};
  let loading = false;

  function unlock() {
    try {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.8;
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume();
      loadFiles();
    } catch {}
  }

  function loadFiles() {
    if (loading || !ctx) return;
    loading = true;
    for (const name of FILES) {
      fetch(`/sfx/${name}.ogg`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((ab) => ctx.decodeAudioData(ab))
        .then((buf) => (buffers[name] = buf))
        .catch(() => {}); // 실패하면 만든 소리로 대신함
    }
  }

  function setEnabled(v) {
    enabled = !!v;
    try { localStorage.setItem('mafia.sound', enabled ? '1' : '0'); } catch {}
  }

  // 파일로 재생 (모든 파일이 준비됐을 때만 true)
  function playScene(scene) {
    const parts = SCENES[scene];
    if (!parts || !parts.every(([f]) => buffers[f])) return false;
    const t0 = ctx.currentTime + 0.01;
    for (const [f, at, vol] of parts) {
      const src = ctx.createBufferSource();
      src.buffer = buffers[f];
      const g = ctx.createGain();
      g.gain.value = vol;
      src.connect(g).connect(master);
      src.start(t0 + at);
    }
    return true;
  }

  // ── 파일이 없을 때 쓰는 만든 소리 ──
  function tone(freq, dur, { type = 'sine', vol = 0.2, at = 0, slide = null, attack = 0.01 } = {}) {
    const t0 = ctx.currentTime + at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }
  function noise(dur, { vol = 0.3, at = 0, freq = 900 } = {}) {
    const t0 = ctx.currentTime + at;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(master);
    src.start(t0);
  }
  const notes = (list, step, opt) => list.forEach((f, i) => tone(f, step * 1.6, { ...opt, at: i * step }));
  const death = () => {
    noise(0.35, { vol: 0.5, freq: 1200 });
    tone(90, 0.6, { vol: 0.45, slide: 38 });
    tone(330, 1.1, { type: 'sawtooth', vol: 0.12, slide: 70, at: 0.25, attack: 0.05 });
  };
  const SYNTH = {
    pop: () => tone(620, 0.09, { vol: 0.07, slide: 900 }),
    click: () => tone(420, 0.05, { type: 'square', vol: 0.05 }),
    select: () => { tone(660, 0.08, { type: 'triangle', vol: 0.12 }); tone(990, 0.1, { type: 'triangle', vol: 0.1, at: 0.06 }); },
    day: () => notes([523, 659, 784], 0.12, { type: 'triangle', vol: 0.15 }),
    night: () => { tone(196, 1.4, { vol: 0.16, slide: 110, attack: 0.2 }); tone(247, 1.4, { vol: 0.08, slide: 147, attack: 0.3 }); },
    vote: () => { tone(880, 0.07, { type: 'square', vol: 0.06 }); tone(1175, 0.12, { type: 'square', vol: 0.06, at: 0.14 }); },
    execute: death,
    kill: death,
    saved: () => notes([523, 659, 784, 1047, 1319], 0.09, { vol: 0.14 }),
    calm: () => { tone(440, 0.4, { vol: 0.1 }); tone(392, 0.6, { vol: 0.1, at: 0.3 }); },
    win: () => notes([523, 659, 784, 1047], 0.13, { type: 'triangle', vol: 0.16 }),
    lose: () => notes([392, 349, 311, 262], 0.22, { type: 'triangle', vol: 0.13 }),
    ghost: () => tone(740, 0.9, { vol: 0.08, slide: 520, attack: 0.15 }),
    coin: () => { tone(988, 0.07, { type: 'square', vol: 0.07 }); tone(1319, 0.14, { type: 'square', vol: 0.07, at: 0.06 }); },
    bad: () => tone(200, 0.2, { type: 'sawtooth', vol: 0.1, slide: 120 }),
    warn: () => { tone(220, 0.15, { type: 'square', vol: 0.08 }); tone(220, 0.15, { type: 'square', vol: 0.08, at: 0.2 }); },
    tick: () => tone(1200, 0.03, { type: 'square', vol: 0.04 }),
    energy: () => notes([659, 988], 0.08, { type: 'triangle', vol: 0.12 }),
    step: () => {},
  };

  const play = {};
  for (const name of Object.keys(SCENES)) {
    play[name] = () => {
      if (!enabled || !ctx) return;
      try {
        if (!playScene(name)) SYNTH[name]();
      } catch {}
    };
  }
  play.death = play.execute; // 예전 이름

  return { unlock, setEnabled, isEnabled: () => enabled, play, loaded: () => Object.keys(buffers).length };
})();
