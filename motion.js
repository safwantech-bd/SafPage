// Motion: Home এর তরল পটভূমি, ঘুরন্ত hub ও শুরুর logo। Scan এর কোনো কাজ এখানে নেই, এই ফাইল ছাড়াও সব বাটন চলে।
{
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;      // ফোনে animation বন্ধ রাখা থাকলে
  const hub = $('#hub'), skin = hub.querySelector('path'), orbs = $$('#hub .orb:not(.core)');
  const TURN = 2 * Math.PI, STEP = TURN / orbs.length;
  const FAR = 104, PETAL = 60, NECK = 34;                       // hub এর প্রস্থ ৩৪০ ধরে: পাপড়ির দূরত্ব, ব্যাসার্ধ, মাঝের খাঁজ

  // স্প্রিং: to এর দিকে যায়, একটু পেরিয়ে থিতু হয়
  const spring = (x, stiff, damp) => ({ x, to: x, v: 0, move(t) { this.v += ((this.to - this.x) * stiff - this.v * damp) * t; this.x += this.v * t; } });
  const turn = spring(0, 70, 11), bloom = spring(1, 90, 12), swell = orbs.map(() => spring(0, 260, 16));
  const springs = [turn, bloom, ...swell];

  // ---------- hub: পাপড়িগুলো বৃত্ত, আর পাশাপাশি দুটিকে বাইরে থেকে ছুঁয়ে থাকা বৃত্তের চাপে জোড়া ----------
  function drawHub(now) {
    const neck = NECK + Math.min(1, Math.abs(turn.v) / 8) * 70;             // জোরে ঘুরলে খাঁজ ভরে গলে যায়
    const petals = orbs.map((orb, i) => {
      const a = turn.x + i * STEP - Math.PI / 2, breath = still ? 0 : Math.sin(now / 1100 + i * 1.9);
      const far = 6 + (FAR - 6) * bloom.x + swell[i].x * 4, x = Math.cos(a) * far, y = Math.sin(a) * far;
      orb.style.translate = `${x / 3.4}cqw ${y / 3.4}cqw`;
      orb.style.scale = Math.max(0, .3 + .7 * bloom.x + swell[i].x * .05);
      return { x, y, r: PETAL * (.75 + .25 * bloom.x) + swell[i].x * 6 + breath * 1.4 };
    });
    const joints = petals.map((a, i) => {
      const b = petals[(i + 1) % petals.length], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      const ra = a.r + neck, rb = b.r + neck, along = (d * d + ra * ra - rb * rb) / (2 * d), out = Math.sqrt(Math.max(0, ra * ra - along * along));
      const x = a.x + (dx * along + dy * out) / d, y = a.y + (dy * along - dx * out) / d;
      const touch = p => [p.x + (x - p.x) * p.r / (p.r + neck), p.y + (y - p.y) * p.r / (p.r + neck)];
      return { from: touch(a), to: touch(b) };
    });
    let path = `M${joints.at(-1).to}`;
    petals.forEach((p, i) => {
      const [x0, y0] = joints.at(i - 1).to, { from, to } = joints[i];
      const span = (Math.atan2(from[1] - p.y, from[0] - p.x) - Math.atan2(y0 - p.y, x0 - p.x) + 2 * TURN) % TURN;
      path += `A${p.r} ${p.r} 0 ${+(span > Math.PI)} 1 ${from}A${neck} ${neck} 0 0 0 ${to}`;
    });
    skin.setAttribute('d', path);
  }

  // ---------- পটভূমি: ছোট canvas এ আঁকা কোষ, CSS এ বড় হয়ে নরম দেখায় ----------
  const cloth = $('#liquid'), pen = cloth.getContext('2d');
  let wide, pixels, heart = [0, 0, 1], flow = 40;                     // heart: hub এর মাঝ ও ব্যাসার্ধ, canvas এর মাপে
  const cells = Array.from({ length: 10 }, (_, i) => ({ x: (i * .7549 + .13) % 1, y: (i * .5698 + .31) % 1, a: i * 2.4, s: .5 + (i * .37) % .6 }));
  function fit() {
    const k = 72 / Math.min(cloth.clientWidth, cloth.clientHeight);
    wide = innerWidth;
    cloth.width = Math.round(cloth.clientWidth * k);
    cloth.height = Math.round(cloth.clientHeight * k);
    pixels = pen.createImageData(cloth.width, cloth.height);
    pixels.data.fill(255);
    if (hub.offsetWidth) heart = [(hub.offsetLeft + hub.offsetWidth / 2) * k, (hub.offsetTop + hub.offsetHeight / 2) * k, hub.offsetWidth / 2 * k];
    paint();
  }
  function paint() {
    const { width: w, height: h, data } = pixels, [hx, hy, reach] = heart, size = Math.sqrt(w * h / cells.length);
    const at = cells.map(c => [(c.x * 1.2 - .1) * w + Math.cos(flow * c.s + c.a) * size * .34, (c.y * 1.2 - .1) * h + Math.sin(flow * c.s * .8 + c.a) * size * .34]);
    const wave = Array.from({ length: w }, (_, x) => Math.sin(x * .08 - flow * .4) * 5);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0, bend = Math.sin(y * .07 + flow * .5) * 5; x < w; x++, o += 4) {
      const px = x + bend, py = y + wave[x];
      let one = 1e9, two = 1e9, near;
      for (const c of at) {
        const dx = px - c[0], dy = py - c[1], d = dx * dx + dy * dy;                                // বর্গ, পরে মূল
        if (d < one) { two = one; one = d; near = c; } else if (d < two) two = d;
      }
      const gap = Math.min(1, (Math.sqrt(two) - Math.sqrt(one)) / (size * .5)), body = gap * gap * (3 - 2 * gap);         // ০ = দুই কোষের মাঝের শিরা
      const light = .5 - ((px - near[0]) * .5 + (py - near[1]) * .85) / size * .55;                // আলো উপরের বাম দিক থেকে
      const deep = Math.exp(-((x - hx) ** 2 + (y - hy) ** 2) / (1.4 * reach * reach)) * Math.min(1, Math.max(0, (y - hy + reach) / reach / .55));   // শুধু hub এর পেছনে গাঢ়, উপরের লেখার পেছনে হালকা
      const tone = 250 - (1 - body) * (26 + 150 * deep) - (1 - light) * (18 + 46 * deep) * body;
      data[o] = tone - 3; data[o + 1] = tone - 1; data[o + 2] = tone + 3;
    }
    pen.putImageData(pixels, 0, 0);
  }

  // ---------- চালানো: শুধু Home খোলা থাকলে; থিতু অবস্থায় সেকেন্ডে ২০ বার, নাড়া দিলে প্রতি frame এ ----------
  let raf = 0, last = 0, drawn = 0;
  const run = () => { raf ||= requestAnimationFrame(frame); };
  function frame(now) {
    raf = 0;
    if (at !== 'home') return;
    const t = Math.min(.05, (now - last) / 1000), lively = hold || springs.some(s => Math.abs(s.v) > .01 || Math.abs(s.to - s.x) > .002);
    last = now;
    for (let i = 0; i < 3; i++) springs.forEach(s => { if (s !== turn || !hold?.moved) s.move(t / 3); });
    if (lively || now - drawn > 50) {
      drawHub(now);
      if (!still) { flow += Math.min(.1, (now - drawn) / 1000) * (.22 + Math.abs(turn.v) * .12); paint(); }
      drawn = now;
    }
    if (!still || lively) run();
  }

  // ---------- আঙুল বা mouse দিয়ে ঘোরানো; ছাড়লে কাছের জায়গায় থামে ----------
  let hold = null, dragged = false;
  const angle = e => { const b = hub.getBoundingClientRect(); return Math.atan2(e.clientY - b.top - b.height / 2, e.clientX - b.left - b.width / 2); };
  const petal = (e, on) => { const i = orbs.indexOf(e.target.closest('.orb')); if (i >= 0) { swell[i].to = on; run(); } };
  hub.onpointerover = e => petal(e, 1);
  hub.onpointerout = e => petal(e, 0);
  hub.ondragstart = e => e.preventDefault();                    // link টেনে নেওয়া নয়, hub ঘোরানো
  hub.onpointerdown = e => { hold = { x: e.clientX, y: e.clientY, a: angle(e), time: e.timeStamp, moved: false }; dragged = false; };
  hub.onpointermove = e => {
    if (!hold) return;
    if (!hold.moved) {
      if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) < 8) return;
      hold.moved = dragged = true;
      hub.setPointerCapture(e.pointerId);
      hub.classList.add('spin');
      swell.forEach(s => { s.to = 0; });
    }
    const a = angle(e), by = Math.atan2(Math.sin(a - hold.a), Math.cos(a - hold.a)), t = Math.max(.008, (e.timeStamp - hold.time) / 1000);
    turn.x += by;
    turn.v = Math.max(-12, Math.min(12, turn.v + (by / t - turn.v) * .4));
    Object.assign(hold, { a, time: e.timeStamp });
    run();
  };
  const release = () => {
    if (hold?.moved) turn.to = Math.round((turn.x + turn.v * .25) / STEP) * STEP;
    if (!hold) return;
    hold = null;
    hub.classList.remove('spin');
    setTimeout(() => { dragged = false; });
    run();
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);
  hub.addEventListener('click', e => { if (dragged) { e.preventDefault(); e.stopPropagation(); } }, true);     // ঘোরানো শেষে যেন বাটন না চাপে

  // ---------- শুরু ----------
  const open = (from, angle) => { bloom.x = from; turn.x = turn.to + angle; run(); };
  addEventListener('resize', () => { if (innerWidth !== wide) fit(); });       // ফোনে scroll করলে ঠিকানার ঘর লুকায়, তখন শুধু উচ্চতা বদলায়
  addEventListener('hashchange', () => setTimeout(() => {       // app.js এর route() আগে শেষ হোক
    if (at !== 'home') return;
    fit();
    if (still) drawHub(0); else open(.8, -.5);
  }));
  addEventListener('DOMContentLoaded', () => {
    fit();
    drawHub(0);
    const splash = $('#splash');
    if (!splash || still) { splash?.remove(); if (!still) open(.5, -1.2); return; }
    splash.style.setProperty('--x', hub.offsetLeft + hub.offsetWidth / 2 + 'px');
    splash.style.setProperty('--y', hub.offsetTop + hub.offsetHeight / 2 + 'px');
    splash.style.setProperty('--r', hub.offsetWidth * .16 + 'px');
    splash.onanimationend = e => { if (e.target === splash) splash.remove(); };
    bloom.x = bloom.to = 0;
    drawHub(0);
    setTimeout(() => { bloom.to = 1; open(0, -2.4); }, 1300);   // পর্দা গুটিয়ে আসার মুখে পাপড়ি ফোটে
  });
}
