// Edit screen (#edit): Image (Crop, Filter, Smart Erase, Retake), Markup (Sign, Add Text, Brush, Add Watermark), Page (Collage, Page Title), OCR (Text Extract, Convert to Word, Convert to Excel)।
// যা বসানো হয় তা page.marks এ আলাদা জিনিস হয়ে থাকে, তাই পরেও সরানো, বদলানো বা মোছা যায়। শেষ ছবি বানায় app.js এর seal()।
// x, y ও pts: page এর চওড়া ও লম্বার 0..1; size: লম্বা দিকের কত ভাগ; turn: কতবার 90° ঘোরানো
//   { t: 'erase' | 'brush', pts, size, color }
//   { t: 'text', text, x, y, size, color, turn, title }           title: Page Title, এক page এ একটিই
//   { t: 'sign', lines, ratio, pen, x, y, size, color, turn }     lines: সইয়ের নিজের ঘরের 0..1; pen: কলমের দাগ ÷ সইয়ের চওড়া
//   { t: 'water', text }
const Edit = (() => {
  const box = $('#edit'), stage = $('#edit .stage'), paper = $('#edit .paper'), base = $('#base'), over = $('#over'), pick = $('#pick');
  const INKS = ['#14161f', '#1746b0', '#c8281e', '#0a7f4f'], GAP = [12, 36];                  // GAP: page এর পাশে ও উপর-নিচে ফাঁকা (px)
  const THICK = { erase: [0.004, 0.06], brush: [0.0012, 0.02] };                              // দাগ কত সরু থেকে কত মোটা
  const limit = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------- আঁকা ----------
  const FONT = 'system-ui, "Noto Sans Bengali", "Nirmala UI", sans-serif', LINE = 1.4, ruler = canvasOf(1, 1)[1];
  const isPaint = m => m.t === 'erase' || m.t === 'brush', isThing = m => m.t === 'text' || m.t === 'sign';
  const font = (m, px) => `${m.title ? 700 : 500} ${px}px ${FONT}`;

  function trace(x, pts, color, width) {
    Object.assign(x, { strokeStyle: color, lineWidth: width, lineCap: 'round', lineJoin: 'round' });
    x.beginPath();
    x.moveTo(...pts[0]);
    for (let i = 1; i < pts.length - 1; i++) x.quadraticCurveTo(...pts[i], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
    x.lineTo(pts.at(-1)[0] + 0.01, pts.at(-1)[1]);          // এক বিন্দুতেও যেন ফোঁটা পড়ে
    x.stroke();
  }

  // Smart Erase ও Brush: page এর ছবিতেই বসে, যে ক্রমে করা হয়েছে সেই ক্রমে
  function paint(c, list) {
    const x = c.getContext('2d'), W = c.width, H = c.height, L = Math.max(W, H);
    for (const m of list.filter(isPaint)) {
      const pts = m.pts.map(([u, v]) => [u * W, v * H]);
      if (m.t === 'brush') { trace(x, pts, m.color, m.size * L); continue; }
      const far = m.size * L / 2 + 0.03 * L, us = pts.map(p => p[0]), vs = pts.map(p => p[1]);   // চারপাশের কাগজ দেখার মতো বাড়তি জায়গা
      const left = Math.max(0, Math.floor(Math.min(...us) - far)), top = Math.max(0, Math.floor(Math.min(...vs) - far));
      const w = Math.min(W, Math.ceil(Math.max(...us) + far)) - left, h = Math.min(H, Math.ceil(Math.max(...vs) + far)) - top;
      const [, mask] = canvasOf(w, h);
      mask.fillRect(0, 0, w, h);
      trace(mask, pts.map(([u, v]) => [u - left, v - top]), '#fff', m.size * L);
      x.putImageData(Scan.heal(x.getImageData(left, top, w, h), mask.getImageData(0, 0, w, h), L), left, top);
    }
  }

  function sizeOf(m, W, H) {
    const L = Math.max(W, H), lines = m.text?.split('\n');
    if (m.t === 'sign') return [m.size * L, m.size * L * m.ratio];
    ruler.font = font(m, 100);
    return [Math.max(...lines.map(s => ruler.measureText(s).width)) * m.size * L / 100, lines.length * LINE * m.size * L];
  }

  // লেখা, সই ও watermark: page এর ওপরে আলাদা স্তর
  function things(x, list, W, H) {
    const L = Math.max(W, H);
    for (const m of list.filter(m => !isPaint(m))) {
      x.save();
      x.textBaseline = 'middle';
      if (m.t === 'water') {
        x.font = `600 ${0.026 * L}px ${FONT}`;
        x.fillStyle = '#12142b26';
        x.translate(W / 2, H / 2);
        x.rotate(-Math.PI / 6);
        const step = x.measureText(m.text).width + 0.13 * L, far = Math.hypot(W, H) / 2;
        for (let v = -far, odd = 0; v < far; v += 0.15 * L, odd ^= 1) for (let u = -far - odd * step / 2; u < far; u += step) x.fillText(m.text, u, v);
      } else {
        const [w, h] = sizeOf(m, W, H);
        x.translate(m.x * W, m.y * H);
        x.rotate((m.turn || 0) * Math.PI / 2);
        if (m.t === 'sign') m.lines.forEach(l => trace(x, l.map(([u, v]) => [(u - 0.5) * w, (v - 0.5) * h]), m.color, m.pen * w));
        else {
          Object.assign(x, { font: font(m, m.size * L), fillStyle: m.color, textAlign: m.title ? 'center' : 'left' });
          m.text.split('\n').forEach((s, i) => x.fillText(s, m.title ? 0 : -w / 2, (i + 0.5) * LINE * m.size * L - h / 2));
        }
      }
      x.restore();
    }
  }

  function draw(c, list) {
    paint(c, list);
    things(c.getContext('2d'), list, c.width, c.height);
  }

  // Page 90° ঘুরলে ওপরের জিনিসও ঘোরে; শিরোনাম ও watermark পুরো page এর, তাই সোজাই থাকে। tall: ঘোরানোর আগে page এর লম্বা ÷ চওড়া
  const stays = m => m.t === 'water' || !!m.title;
  const turned = (m, tall) => m.title ? { ...m, y: Math.min(1, m.y * tall) } : stays(m) ? m : isPaint(m) ? { ...m, pts: m.pts.map(([x, y]) => [1 - y, x]) } : { ...m, x: 1 - m.y, y: m.x, turn: ((m.turn || 0) + 1) % 4 };

  // ---------- এখনকার page ----------
  let own, page, marks = [], past = [], dirty = false;                // past: Undo এর জন্য আগের marks গুলো
  let shelf = '', whole = false;                                      // shelf: খোলা tab; whole: OCR সব page এ, নাকি শুধু এটায়
  let mode = '', picked = null, side = 0, now = null;                 // mode: '' | filter | erase | brush; now: চলমান দাগ
  let turn = 0, loading = false, view = { x: 0, y: 0, z: 1 };
  const ink = { color: INKS[0], erase: 0.018, brush: 0.004 };

  function open(p) {
    if (!box.open) {
      own = doc;
      $('#edit-name').value = own.name;
      box.append($('#status'));                                        // dialog এর নিচে থাকলে বার্তা দেখা যেত না
      tab('image');
      box.showModal();
    }
    side = 0;
    page = p;
    look({ x: 0, y: 0, z: 1 });
    set('');
    return reload(p);
  }
  function reload(p) {
    if (!box.open || p !== page) return;
    marks = p.marks || [];
    past = [];
    dirty = false;
    select(null);
    return load();
  }
  async function load() {
    const mine = ++turn;
    loading = true;
    if (marks.some(m => m.t === 'erase')) await cvReady;
    const c = await imageToCanvas(page.base || page.out);
    if (mine !== turn) return;
    paint(c, marks);
    Object.assign(base, { width: c.width, height: c.height });
    base.getContext('2d', { willReadFrequently: true }).drawImage(c, 0, 0);
    const k = Math.min(1, 2000 / Math.max(c.width, c.height));         // আঙুলের সাথে সাথে আঁকতে হয়, তাই ওপরের স্তর একটু ছোট
    Object.assign(over, { width: Math.round(c.width * k), height: Math.round(c.height * k) });
    loading = false;
    fit();
  }
  function fit() {
    const k = Math.min((stage.clientWidth - 2 * GAP[0]) / base.width, (stage.clientHeight - 2 * GAP[1]) / base.height);
    Object.assign(paper.style, { width: base.width * k + 'px', height: base.height * k + 'px' });
    show();
  }
  new ResizeObserver(() => box.open && fit()).observe(stage);

  // বদলে গেলে শেষ ছবি বানিয়ে জমা; page ছাড়ার সময়, অন্য app এ গেলে, আর ছবি নতুন করে তৈরির আগে
  function commit() {
    if (!dirty) return queue;
    const d = own, p = page;
    dirty = false;
    p.marks = marks;
    return job(async () => { await seal(p); await renew(d, p); });
  }
  const close = () => { if (box.open) box.close(); };
  box.onclose = () => { commit(); turn++; document.body.append($('#status')); };
  document.addEventListener('visibilitychange', () => { if (document.hidden && box.open) commit(); });

  function change(list) {
    past.push(marks);
    marks = list;
    dirty = true;
    buttons();
  }
  const swapMark = (old, m) => { marks = marks.map(x => (x === old ? m : x)); picked = m; show(); };
  $('#undo').onclick = () => {
    const again = marks.filter(isPaint).length !== past.at(-1).filter(isPaint).length;
    marks = past.pop();
    dirty = true;
    select(null);
    if (again) load();
  };

  // ---------- দেখানো ----------
  function show() {
    const x = over.getContext('2d'), W = over.width, H = over.height, L = Math.max(W, H);
    x.clearRect(0, 0, W, H);
    things(x, marks, W, H);
    if (now) trace(x, now.pts.map(([u, v]) => [u * W, v * H]), now.t === 'erase' ? '#00a88480' : now.color, now.size * L);
    pick.hidden = !picked;
    if (!picked) return;
    const [w, h] = sizeOf(picked, W, H), flat = (picked.turn || 0) % 2;
    Object.assign(pick.style, { left: picked.x * 100 + '%', top: picked.y * 100 + '%', width: (flat ? h : w) / W * 100 + '%', height: (flat ? w : h) / H * 100 + '%' });
    $('#pick [data-do=words]').hidden = picked.t !== 'text';
  }
  let waiting = 0;
  const showSoon = () => { waiting ||= requestAnimationFrame(() => { waiting = 0; show(); }); };

  function select(m) {
    picked = m;
    if (m && mode) set('');
    buttons();
    show();
  }
  function set(m) {
    mode = m;
    if (m) picked = null;
    $('#edit .hint').textContent = m === 'erase' ? `Rub over anything you want to remove. ${isPhone ? 'Pinch' : 'Scroll'} to zoom in.` : m === 'brush' ? `Draw on the page. ${isPhone ? 'Pinch' : 'Scroll'} to zoom in.` : '';
    if (THICK[m]) $('#thick').value = 100 * Math.log(ink[m] / THICK[m][0]) / Math.log(THICK[m][1] / THICK[m][0]);
    buttons();
    show();
  }
  function buttons() {
    $$('#edit [data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === mode));
    $('#undo').disabled = !past.length;
    const i = pages.indexOf(page), inks = mode === 'brush' || !!picked;
    $('#edit .flip').hidden = !!mode || inks;
    $('#edit .flip b').textContent = `${i + 1} / ${pages.length}`;
    $('#prev').disabled = i < 1;
    $('#next').disabled = i > pages.length - 2;
    $('#more-page').hidden = i < pages.length - 1 || !!page?.card || shelf === 'ocr';
    $('#side').hidden = shelf === 'ocr' || page?.parts.length !== 2;
    $('#span').hidden = shelf !== 'ocr' || pages.length < 2;
    $$('#span button').forEach((b, n) => b.setAttribute('aria-pressed', !!n === whole));
    $$('#side button').forEach((b, n) => b.setAttribute('aria-pressed', n === side));
    $('#looks').hidden = mode !== 'filter';
    $('#every').hidden = mode !== 'filter' || pages.every(p => lookOf(p) === lookOf(page));
    $$('#looks button').forEach(b => b.setAttribute('aria-pressed', !!page && b.dataset.look === lookOf(page)));
    $('#inks').hidden = !inks;
    $$('#inks button').forEach((b, n) => b.setAttribute('aria-pressed', INKS[n] === (picked || ink).color));
    $('#thick').hidden = !THICK[mode];
  }
  function tab(name) {
    shelf = name;
    $$('#edit .tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === name));
    $$('#edit .acts').forEach(a => { a.hidden = a.dataset.tab !== name; });
    buttons();
  }
  $$('#edit .tabs button').forEach(b => { b.onclick = () => { set(''); tab(b.dataset.tab); }; });
  $('#prev').onclick = () => { commit(); open(pages[pages.indexOf(page) - 1]); };
  $('#next').onclick = () => { commit(); open(pages[pages.indexOf(page) + 1]); };
  $('#edit-ok').onclick = close;
  $('#more-page').onclick = () => { close(); $('#add-shot').click(); };       // একই scan এ পরের পাতা; বদল close() এ জমা হয়
  $$('#side button').forEach((b, n) => { b.onclick = () => { side = n; buttons(); }; });
  $$('#span button').forEach((b, n) => { b.onclick = () => { whole = !!n; buttons(); }; });
  $$('#looks button').forEach(b => {
    b.onclick = async () => {
      if (b.dataset.look === lookOf(page)) return;
      await commit();
      redo(page, page, { look: b.dataset.look }).then(buttons);
      buttons();
    };
  });
  $('#every').onclick = async () => {                                  // এই page এর Filter বাকি সব page এ
    const look = lookOf(page), d = own, all = pages, rest = all.filter(p => lookOf(p) !== look);
    await commit();
    await job(async () => {
      for (const p of rest) {
        say(`Updating page ${all.indexOf(p) + 1} of ${all.length}`);
        p.look = look;
        await fix(p);
        await renew(d, p);
      }
    });
    if (rest.includes(page) && !dirty) reload(page);
    buttons();
  };
  $$('#inks button').forEach((b, n) => {
    b.style.setProperty('--c', INKS[n]);
    b.onclick = () => {
      ink.color = INKS[n];
      if (picked) { const old = picked; change(marks); swapMark(old, { ...old, color: INKS[n] }); }
      buttons();
    };
  });
  $('#thick').oninput = e => {                                         // দাগটা কত মোটা হবে, page এর মাঝে দেখায়
    ink[mode] = THICK[mode][0] * (THICK[mode][1] / THICK[mode][0]) ** (e.target.value / 100);
    now = { t: mode, pts: [spot(stage.getBoundingClientRect())], size: ink[mode], color: ink.color };
    show();
  };
  $('#thick').onchange = () => { now = null; show(); };

  // ---------- আঙুল ও mouse ----------
  const spot = b => at(b.left + b.width / 2, b.top + b.height / 2);
  function at(cx, cy) { const b = over.getBoundingClientRect(); return [(cx - b.left) / b.width, (cy - b.top) / b.height]; }
  function look(v) {
    const w = paper.offsetWidth, h = paper.offsetHeight, z = limit(v.z, 1, 8);
    view = { z, x: limit(v.x, w * (1 - z), 0), y: limit(v.y, h * (1 - z), 0) };
    paper.style.transform = `translate(${view.x}px, ${view.y}px) scale(${z})`;
    paper.style.setProperty('--z', z);
  }
  // from এ যে জায়গাটা (a) আঙুলের নিচে ছিল, z গুণ বড় হওয়ার পর সেটা b তে
  function zoom(from, a, b, z) {
    const o = stage.getBoundingClientRect(), left = o.left + paper.offsetLeft, top = o.top + paper.offsetTop;
    z = limit(z, 1, 8);
    look({ z, x: b[0] - left - (a[0] - left - from.x) * z / from.z, y: b[1] - top - (a[1] - top - from.y) * z / from.z });
  }

  const fingers = new Map();
  let act = null;                                                      // চলমান কাজ: { move(e), up(e) }
  stage.onpointerdown = e => {
    if (loading || e.button || box.classList.contains('wait')) return;
    stage.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size > 2) return;
    if (fingers.size === 2) { now = null; show(); act = pinch(); } else act = THICK[mode] ? rub(e) : hold(e);
  };
  stage.onpointermove = e => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    act?.move(e);
  };
  stage.onpointerup = stage.onpointercancel = e => {
    if (!fingers.delete(e.pointerId)) return;
    act?.up?.(e);
    act = null;
  };
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    zoom(view, [e.clientX, e.clientY], [e.clientX, e.clientY], view.z * Math.exp(-e.deltaY / 400));
  }, { passive: false });

  function pinch() {
    const two = () => { const [a, b] = [...fingers.values()]; return { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], far: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1 }; };
    const from = view, start = two();
    return { move: () => { const t = two(); zoom(from, start.mid, t.mid, from.z * t.far / start.far); } };
  }
  function rub(e) {
    now = { t: mode, pts: [at(e.clientX, e.clientY)], size: ink[mode], color: ink.color };
    $('#edit .hint').textContent = '';
    showSoon();
    return {
      move: e => { now.pts.push(at(e.clientX, e.clientY)); showSoon(); },
      up: async e => {
        const m = now, mine = turn;
        if (e.type === 'pointerup') {
          if (m.t === 'erase') await cvReady;                          // পুরোনো scan খুললে opencv তখনও load হতে পারে
          if (mine !== turn) return;
          change([...marks, m]);
          paint(base, [m]);
        }
        if (now === m) now = null;
        show();
      },
    };
  }
  // আঙুলের নিচে লেখা বা সই থাকলে সেটা বাছাই ও টানা, না থাকলে বড় করা page সরানো
  function hold(e) {
    const from = at(e.clientX, e.clientY), start = [e.clientX, e.clientY], pane = view, W = over.width, H = over.height;
    const near = 14 * W / over.getBoundingClientRect().width;
    const m = marks.filter(isThing).findLast(m => {
      const s = sizeOf(m, W, H), [w, h] = (m.turn || 0) % 2 ? [s[1], s[0]] : s;
      return Math.abs(from[0] - m.x) * W < w / 2 + near && Math.abs(from[1] - m.y) * H < h / 2 + near;
    }) || null;
    select(m);
    if (!m) return { move: e => look({ z: pane.z, x: pane.x + e.clientX - start[0], y: pane.y + e.clientY - start[1] }) };
    let moved = false;
    return {
      move: e => {
        if (!moved && Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 4) return;            // শুধু ছুঁলে যেন না সরে
        if (!moved) { moved = true; change(marks); }
        const p = at(e.clientX, e.clientY);
        swapMark(picked, { ...m, x: limit(m.x + p[0] - from[0], 0, 1), y: limit(m.y + p[1] - from[1], 0, 1) });
      },
    };
  }

  pick.onpointerdown = e => e.stopPropagation();
  $('#pick [data-do=drop]').onclick = () => { change(marks.filter(m => m !== picked)); select(null); };
  $('#pick [data-do=words]').onclick = () => write(picked);
  const grip = $('#pick [data-do=size]');
  let pull = null;
  grip.onpointerdown = e => { grip.setPointerCapture(e.pointerId); pull = { m: picked, far: reach(e), moved: false }; };
  grip.onpointermove = e => {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    if (!pull.moved) { pull.moved = true; change(marks); }
    swapMark(picked, { ...pull.m, size: limit(pull.m.size * reach(e) / pull.far, 0.006, 1.5) });
  };
  function reach(e) {
    const b = over.getBoundingClientRect();
    return Math.hypot(e.clientX - b.left - picked.x * b.width, e.clientY - b.top - picked.y * b.height) || 1;
  }

  // ---------- লেখা, শিরোনাম, watermark ----------
  // ফল: লেখা, বাতিল করলে null। single: এক লাইনের; scope: এই page নাকি সব page তা বাছা যাবে
  let everywhere = true;
  function words(title, text, single, scope) {
    const form = $('#words'), input = $('#words textarea');
    form.querySelector('h2').textContent = title;
    form.querySelector('p').hidden = !text || !single;
    input.value = text;
    input.rows = single ? 1 : 3;
    input.onkeydown = e => { if (single && e.key === 'Enter') { e.preventDefault(); form.querySelector('.main').click(); } };
    $('#where').hidden = !scope;
    paintWhere();
    form.returnValue = '';
    form.showModal();
    return new Promise(done => { form.onclose = () => done(form.returnValue === 'yes' ? input.value.trim() : null); });
  }
  const paintWhere = () => $$('#where button').forEach((b, n) => b.setAttribute('aria-pressed', !!n === everywhere));
  $$('#where button').forEach((b, n) => { b.onclick = () => { everywhere = !!n; paintWhere(); }; });

  // m: বদলানোর লেখা; না থাকলে নতুন। খালি করে OK দিলে মুছে যায়
  async function write(m, title = !!m?.title) {
    const text = await words(title ? 'Page title' : m ? 'Edit text' : 'Add text', m?.text || '', title, false);
    if (text === null || !text && !m) return;
    const W = base.width, H = base.height, L = Math.max(W, H);
    const next = m ? { ...m, text } : { t: 'text', text, title, color: title ? INKS[0] : ink.color, turn: 0, size: title ? 0.022 : 0.02, x: 0.5, y: 0.45 };
    const wide = sizeOf(next, W, H)[0] / (0.92 * W);
    if (!m && title) next.y = 0.03 * L / H;
    if (wide > 1 && !next.turn) next.size /= wide;                     // লম্বা লেখা যেন page এর বাইরে না যায়
    change(text ? [...marks.filter(x => x !== m), next] : marks.filter(x => x !== m));
    select(text ? next : null);
  }

  async function water() {
    const text = await words('Watermark', marks.find(m => m.t === 'water')?.text || '', true, pages.length > 1);
    if (text === null) return;
    const put = list => [...list.filter(m => m.t !== 'water'), ...text ? [{ t: 'water', text }] : []];
    change(put(marks));
    select(null);
    if (!everywhere || pages.length < 2) return;
    const d = own, rest = pages.filter(p => p !== page);
    commit();
    rest.forEach(p => { p.marks = put(p.marks || []); });
    return job(async () => {
      for (const p of rest) {
        say(`Updating page ${pages.indexOf(p) + 1} of ${pages.length}`);
        await seal(p);
        await renew(d, p);
      }
    });
  }

  // ---------- সই ----------
  const pad = $('#pad canvas'), penAt = pad.getContext('2d');
  let lines = [];                                                      // app খোলা থাকা পর্যন্ত থাকে, তাই পরের page এ আবার আঁকতে হয় না
  function paintPad() {
    penAt.clearRect(0, 0, pad.width, pad.height);
    lines.forEach(l => trace(penAt, l, INKS[0], 7));
    $('#pad-ok').disabled = $('#pad-clear').disabled = !lines.length;
  }
  const padAt = e => { const b = pad.getBoundingClientRect(); return [(e.clientX - b.left) * pad.width / b.width, (e.clientY - b.top) * pad.height / b.height]; };
  pad.onpointerdown = e => { pad.setPointerCapture(e.pointerId); lines.push([padAt(e)]); paintPad(); };
  pad.onpointermove = e => { if (pad.hasPointerCapture(e.pointerId)) { lines.at(-1).push(padAt(e)); paintPad(); } };
  $('#pad-clear').onclick = () => { lines = []; paintPad(); };
  $('#pad-ok').onclick = () => {
    const all = lines.flat(), us = all.map(p => p[0]), vs = all.map(p => p[1]), left = Math.min(...us), top = Math.min(...vs);
    const w = Math.max(20, Math.max(...us) - left), h = Math.max(8, Math.max(...vs) - top);
    const m = { t: 'sign', lines: lines.map(l => l.map(([u, v]) => [(u - left) / w, (v - top) / h])), ratio: h / w, pen: 7 / w,
      x: 0.72, y: 0.8, size: Math.max(0.06, 0.3 * w / pad.width), color: ink.color, turn: 0 };
    $('#pad').close();
    change([...marks, m]);
    select(m);
  };

  // ---------- Collage ----------
  let picks = [], per = 4;                                              // বাছাই করা page, বাছার ক্রমে; এক পাতায় কয়টি
  function paintCollage() {
    $$('#collage li button').forEach((b, i) => {
      const n = picks.indexOf(pages[i]);
      b.setAttribute('aria-checked', n >= 0);
      b.querySelector('b').textContent = n >= 0 ? n + 1 : '';
    });
    $$('#collage .switch button').forEach(b => b.setAttribute('aria-pressed', +b.textContent === per));
    $('#collage-ok').disabled = picks.length < 2;
  }
  function openCollage() {
    if (pages.length < 2) return say('Add another page to this scan first, then make a collage.');
    picks = [...pages];
    $('#collage ul').replaceChildren(...pages.map((p, i) => {
      const li = document.createElement('li');
      li.innerHTML = `<button role="checkbox" aria-label="Page ${i + 1}"><img alt=""><b></b></button>`;
      showImage(li.querySelector('img'), p.out);
      li.firstChild.onclick = () => { picks = picks.includes(p) ? picks.filter(x => x !== p) : [...picks, p]; paintCollage(); };
      return li;
    }));
    paintCollage();
    $('#collage').showModal();
  }
  $('#collage').onclose = () => $$('#collage img').forEach(i => URL.revokeObjectURL(i.src));
  $$('#collage .switch button').forEach(b => { b.onclick = () => { per = +b.textContent; paintCollage(); }; });

  // এক পাতায় per টি ঘর: A4 খাড়া নাকি শোয়ানো, আর কয় সারিতে দিলে page গুলো সবচেয়ে বড় দেখায় (মাপ মিমি এ)
  function plan(list) {
    let best = { fill: 0 };
    for (const [W, H] of [[210, 297], [297, 210]]) for (let cols = 1; cols <= per; cols++) {
      if (per % cols) continue;
      const w = (W - 14 - 6 * (cols - 1)) / cols, h = (H - 14 - 6 * (per / cols - 1)) / (per / cols);
      const fill = list.reduce((t, p) => t + Math.min(w / p.w, h / p.h) ** 2 * p.w * p.h, 0);
      if (fill > best.fill + 1) best = { fill, W, H, w, h, cols };
    }
    return best;
  }
  $('#collage-ok').onclick = () => {
    const list = picks, d = own, first = own.pages.length;
    $('#collage').close();
    commit();
    job(async () => {
      say('Making the collage…');
      for (let i = 0; i < list.length; i += per) {
        const some = list.slice(i, i + per), { W, H, w, h, cols } = plan(some), mm = LOAD_LONG / 297, [c, x] = canvasOf(Math.round(W * mm), Math.round(H * mm));
        x.fillStyle = '#fff';
        x.fillRect(0, 0, c.width, c.height);
        x.imageSmoothingQuality = 'high';
        for (const [n, p] of some.entries()) {
          const k = Math.min(w / p.w, h / p.h), left = 7 + (n % cols) * (w + 6) + (w - p.w * k) / 2, top = 7 + Math.floor(n / cols) * (h + 6) + (h - p.h * k) / 2;
          const at = [left, top, p.w * k, p.h * k].map(v => v * mm);
          x.drawImage(await imageToCanvas(p.out), ...at);
          Object.assign(x, { strokeStyle: '#c9ccd6', lineWidth: 0.25 * mm });          // সাদা page গুলোর সীমা বোঝার জন্য
          x.strokeRect(...at);
        }
        const src = await toJpeg(c, 0.9);
        await keep(d, { id: newId(), card: false, look: 'basic', longPt: A4_LONG, parts: [{ src, quad: Scan.FULL, rot: 0 }], out: src, w: c.width, h: c.height });
      }
    }).then(() => { const p = box.open && own === d && pages.find(p => p.id === d.pages[first]); if (p) open(p); });
  };

  // ---------- বাটন ----------
  const toggle = m => () => set(mode === m ? '' : m);
  const read = kind => () => {
    const list = whole ? [...pages] : [page], part = list.length < pages.length ? ` - ${pages.indexOf(page) + 1}` : '';
    commit();                                                          // এইমাত্র মোছা বা বসানো লেখাও যেন ধরা পড়ে
    OCR[kind]([{ name: own.name + part, pages: list }]);
  };
  const TOOLS = {
    crop: async () => { set(''); await commit(); openCrop(page, page.parts[side] || page.parts[0]); },
    filter: toggle('filter'), erase: toggle('erase'), brush: toggle('brush'),
    retake: () => { set(''); commit(); shootAgain(page, side); },          // অপেক্ষা করলে browser camera খুলতে না-ও দিতে পারে
    sign: () => { set(''); paintPad(); $('#pad').showModal(); },
    text: () => { set(''); write(null); },
    water: () => { set(''); water(); },
    collage: () => { set(''); openCollage(); },
    title: () => { set(''); write(marks.find(m => m.title), true); },
    extract: read('text'), word: read('word'), excel: read('excel'),
  };
  $$('#edit [data-tool]').forEach(b => { b.onclick = TOOLS[b.dataset.tool]; });

  return { open, close, reload, draw, stays, turned, BLACK: INKS[0] };
})();
