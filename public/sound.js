// 효과음: 파일 없이 브라우저에서 직접 소리를 만들어 냄 (Web Audio)
window.Sfx = (() => {
  let ctx = null;
  let master = null;
  let enabled = true;
  try { enabled = localStorage.getItem('mafia.sound') !== '0'; } catch {}

  function unlock() {
    try {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.6;
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume();
    } catch {}
  }

  function setEnabled(v) {
    enabled = !!v;
    try { localStorage.setItem('mafia.sound', enabled ? '1' : '0'); } catch {}
  }

  function tone(freq, dur, { type = 'sine', vol = 0.2, at = 0, slide = null, attack = 0.01 } = {}) {
    if (!enabled || !ctx) return;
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
    if (!enabled || !ctx) return;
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

  const play = {
    pop: () => tone(620, 0.09, { vol: 0.07, slide: 900 }),
    click: () => tone(420, 0.05, { type: 'square', vol: 0.05 }),
    select: () => { tone(660, 0.08, { type: 'triangle', vol: 0.12 }); tone(990, 0.1, { type: 'triangle', vol: 0.1, at: 0.06 }); },
    day: () => notes([523, 659, 784], 0.12, { type: 'triangle', vol: 0.15 }),
    night: () => { tone(196, 1.4, { vol: 0.16, slide: 110, attack: 0.2 }); tone(247, 1.4, { vol: 0.08, slide: 147, attack: 0.3 }); },
    vote: () => { tone(880, 0.07, { type: 'square', vol: 0.06 }); tone(880, 0.07, { type: 'square', vol: 0.06, at: 0.14 }); tone(1175, 0.12, { type: 'square', vol: 0.06, at: 0.28 }); },
    death: () => {
      noise(0.35, { vol: 0.5, freq: 1200 });
      tone(90, 0.6, { vol: 0.45, slide: 38 });
      tone(330, 1.1, { type: 'sawtooth', vol: 0.12, slide: 70, at: 0.25, attack: 0.05 });
      tone(311, 1.1, { type: 'sawtooth', vol: 0.08, slide: 66, at: 0.3, attack: 0.05 });
    },
    heal: () => notes([523, 659, 784, 1047, 1319], 0.09, { vol: 0.14 }),
    calm: () => { tone(440, 0.4, { vol: 0.1 }); tone(392, 0.6, { vol: 0.1, at: 0.3 }); },
    win: () => { notes([523, 659, 784], 0.13, { type: 'triangle', vol: 0.16 }); [523, 659, 784, 1047].forEach((f) => tone(f, 1.0, { type: 'triangle', vol: 0.09, at: 0.45 })); },
    lose: () => notes([392, 349, 311, 262], 0.22, { type: 'triangle', vol: 0.13 }),
    ghost: () => { tone(740, 0.9, { vol: 0.08, slide: 520, attack: 0.15 }); tone(988, 0.9, { vol: 0.05, slide: 700, attack: 0.2, at: 0.1 }); },
    coin: () => { tone(988, 0.07, { type: 'square', vol: 0.07 }); tone(1319, 0.14, { type: 'square', vol: 0.07, at: 0.06 }); },
    bad: () => tone(200, 0.2, { type: 'sawtooth', vol: 0.1, slide: 120 }),
    warn: () => { tone(220, 0.15, { type: 'square', vol: 0.08 }); tone(220, 0.15, { type: 'square', vol: 0.08, at: 0.2 }); },
    tick: () => tone(1200, 0.03, { type: 'square', vol: 0.04 }),
  };

  return { unlock, setEnabled, isEnabled: () => enabled, play };
})();
