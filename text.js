// Tools এর OCR অংশ: Text Extract। ছবি বা PDF এর লেখা (বাংলা ও English) copy করার মতো লেখা হয়ে আসে। Convert to Word ও Excel (convert.js) ও এখানকার readFiles() দিয়ে পড়ে।
// lib/tesseract/: Tesseract এর engine ও ভাষার ফাইল (Bengali.traineddata এ বাংলা ও English দুটোই আছে)। সব এই device এই চলে, ফল জমা থাকে না।
const TextTool = (() => {
  // ---------- ছবি থেকে লেখা ----------
  // read(mode, mats, once): Tesseract দিয়ে পড়া; mode '3' পুরো পাতা, '6' এক টুকরা লেখা, '13' ও '7' একটিমাত্র লাইন (বড় অক্ষরের লাইন '3' ও '6' এ বাদ পড়ে, এতে পড়ে না)। প্রতিটি ছবি দুইভাবে সাদা-কালো করে পড়া হয় (Otsu ও Sauvola): একটিতে ছোট লেখা, অন্যটিতে দাগ ও ছায়ার পাশের লেখা ভালো আসে।
  // ফল: প্রতিটি ছবির [একভাবে পাওয়া লাইন, অন্যভাবে পাওয়া লাইন]; once দিলে শুধু প্রথমটি
  const WORD = /[\u0980-\u09ffA-Za-z]{2}/;
  const linesOf = page => (page.blocks || []).flatMap(b => b.paragraphs.flatMap((p, i) => p.lines.map((l, j) => ({ box: l.bbox, words: l.words, gap: !i && !j }))));
  const sure = (words, least = 40) => words.reduce((t, w) => t + (w.confidence - least) * w.text.length, 0);

  // দুইবারের লাইন মিলিয়ে একটি তালিকা: একই জায়গার লাইনে শব্দ সমান হলে প্রতিটি শব্দে, না হলে পুরো লাইনে, engine যেটিতে বেশি নিশ্চিত (শব্দতালিকায় থাকলে একটু এগিয়ে)
  const trust = w => w.confidence + (known(w.text) ? 10 : 0);
  function join([one, two]) {
    const over = (a, b, lo, hi) => Math.min(a[hi], b[hi]) - Math.max(a[lo], b[lo]);
    const same = ({ box: a }, { box: b }) => over(a, b, 'x0', 'x1') > 0 && over(a, b, 'y0', 'y1') > 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0);
    const spots = one.map(a => ({ a: [a], b: [] }));
    for (const b of two) {
      const [spot, ...more] = spots.filter(s => [...s.a, ...s.b].some(l => same(l, b)));
      if (!spot) {
        if (sure(b.words, 60) <= 0) continue;                     // Sauvola প্রায় ফাঁকা জায়গার দাগকেও লেখা ভাবে
        const at = spots.findIndex(s => (s.a[0] || s.b[0]).box.y0 > b.box.y0);
        spots.splice(at < 0 ? spots.length : at, 0, { a: [], b: [b] });
        continue;
      }
      spot.b.push(b);
      for (const s of more) { spot.a.push(...s.a); spot.b.push(...s.b); spots.splice(spots.indexOf(s), 1); }
    }
    const all = lines => lines.flatMap(l => l.words).reduce((t, w) => t + (trust(w) - 40) * w.text.length, 0);
    return spots.flatMap(({ a, b }) => {
      if (a.length !== 1 || b.length !== 1 || a[0].words.length !== b[0].words.length) return all(b) > all(a) ? b : a;
      return { ...a[0], words: a[0].words.map((w, i) => (trust(b[0].words[i]) > trust(w) ? b[0].words[i] : w)) };
    }).filter(l => sure(l.words) > 0)                             // সই বা দাগ থেকে আসা অর্থহীন লেখা বাদ
      .map(l => ({ ...l, text: textOf(l.words) })).filter(l => l.text);
  }
  const textOf = words => tidy(words.map(w => spell(w.text)).join(' '));

  const merge = looks => looks.map(join).reduce((a, b) => join([a, b]));

  // looks: একই পাতার এক বা একাধিক ছবি (মাপ এক), প্রথমটি পরিষ্কার করা। সবগুলো পড়ে মেলানো হয়
  // ফল: { w, h, lines, tables }, মাপ সোজা করা পাতার px এ। lines: [{ box, words, gap, text, pen, under }]; tables: [{ x, y, width, height, tops, lefts, cells: [{ x, y, width, height, r, c, lines }] }]
  async function readPage(looks, read) {
    const bin = [], own = m => (bin.push(m), m);
    try {
      let pages = looks.map(image => { const page = own(new cv.Mat()); cv.cvtColor(own(cv.matFromImageData(image)), page, cv.COLOR_RGBA2GRAY); return page; });
      const turn = await upright(own, pages[0], read);
      if (turn != null) pages = pages.map(p => turned(own, p, turn));
      const tables = findTables(own, pages[0]), rests = pages.map(page => {
        const rest = own(new cv.Mat());
        page.copyTo(rest);                                        // clone() একই ছবি ভাগ করে, আলাদা কপি বানায় না
        for (const { x, y, width, height } of tables) cv.rectangle(rest, new cv.Point(x, y), new cv.Point(x + width, y + height), new cv.Scalar(255), -1);
        return rest;
      });
      const lines = merge(await read('3', rests));
      for (const l of await missed(own, rests[0], lines, read)) {
        const at = lines.findIndex(o => o.box.y0 > l.box.y0);
        lines.splice(at < 0 ? lines.length : at, 0, l);
      }
      for (const t of tables) await readTable(own, pages, t, read);
      for (const l of [...lines, ...tables.flatMap(t => t.cells.flatMap(c => c.lines))]) Object.assign(l, strokes(pages[0], l.box));
      return { w: pages[0].cols, h: pages[0].rows, lines, tables };
    } finally { bin.forEach(m => m.delete()); }
  }
  // Copy করার মতো লেখা। টেবিলের প্রতি সারি এক লাইনে, ঘরের মাঝে tab, তাই Excel বা Word এ paste করলে ঘরে ঘরে বসে
  function pageText({ lines, tables }) {
    const parts = lines.map(l => ({ y: (l.box.y0 + l.box.y1) / 2, gap: l.gap, text: l.text }));
    for (const { y, tops, lefts, cells } of tables) {
      const rows = tops.map(() => lefts.map(() => '')), at = parts.findIndex(p => p.y > y);
      for (const c of cells) if (c.lines.length) rows[c.r][c.c] = c.lines.map(l => l.text).join(' ');
      const text = rows.filter(r => r.some(Boolean)).map(r => r.join('\t').trimEnd()).join('\n');
      if (text) parts.splice(at < 0 ? parts.length : at, 0, { y, gap: true, text }, { y, gap: true, text: '' });
    }
    return parts.map((p, i) => (p.gap && i ? '\n' : '') + p.text).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // লাইনের কলম কত মোটা (px, মোটা অক্ষর চেনার জন্য) ও নিচে দাগ আছে কি না
  function strokes({ data, cols, rows }, { x0, y0, x1, y1 }) {
    const h = y1 - y0, dark = (x, y) => data[y * cols + x] < 128;
    let area = 0, edge = 1, under = false;
    for (let y = Math.max(1, y0); y < Math.min(rows, y1 + h / 4); y++) {
      for (let x = Math.max(1, x0), run = 0; x < Math.min(cols, x1); x++) {
        const on = dark(x, y);
        run = on ? run + 1 : 0;
        if (run > 0.6 * (x1 - x0) && run > 2 * h && y > y0 + 0.6 * h) under = true;
        if (y >= y1) continue;
        area += on;
        edge += (on !== dark(x, y - 1)) + (on !== dark(x - 1, y));
      }
    }
    return { pen: 2 * area / edge, under };
  }

  // পুরো পাতা পড়ার সময় engine কখনো আস্ত শিরোনাম বা লাইন ছেড়ে যায়। কালি আছে অথচ লেখা আসেনি, এমন জায়গা আলাদা করে আবার পড়া
  async function missed(own, page, lines, read) {
    const unit = Math.max(page.cols, page.rows) / 1000, ink = own(new cv.Mat()), shapes = own(new cv.MatVector()), spots = [];
    cv.threshold(page, ink, 150, 255, cv.THRESH_BINARY_INV);
    for (const { box: b } of lines) cv.rectangle(ink, new cv.Point(b.x0, b.y0 - 2 * unit), new cv.Point(b.x1, b.y1 + 2 * unit), new cv.Scalar(0), -1);
    cv.dilate(ink, ink, own(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(Math.round(14 * unit), Math.round(3 * unit)))));      // অক্ষর জুড়ে লাইন
    cv.findContours(ink, shapes, own(new cv.Mat()), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < shapes.size(); i++) {
      const b = cv.boundingRect(own(shapes.get(i)));
      if (b.width > 24 * unit && b.height > 9 * unit && b.height < 60 * unit) spots.push(b);
    }
    const cuts = spots.map(b => padded(own, page, b)), found = await read('13', cuts);
    return found.flatMap((p, i) => join(p).filter(l => sure(l.words, 60) > 0 && WORD.test(l.text))
      .map(l => ({ ...placed(l, spots[i]), text: l.text.replace(/^[^\u0980-\u09ffA-Za-z0-9(]+ /, ''), gap: false }))).sort((a, b) => a.box.y0 - b.box.y0);
  }
  // padded() এর টুকরায় পাওয়া লাইনকে পাতার জায়গায় বসানো
  function placed(line, { x, y }) {
    const on = b => ({ x0: b.x0 + x - 16, y0: b.y0 + y - 16, x1: b.x1 + x - 16, y1: b.y1 + y - 16 });
    return { ...line, box: on(line.box), words: line.words.map(w => ({ ...w, bbox: on(w.bbox) })) };
  }
  function padded(own, page, box) {                              // এক টুকরা, চারপাশে ১৬ px সাদা: কিনারায় লাগা অক্ষর engine ভালো পড়ে না
    const pic = own(new cv.Mat());
    cv.copyMakeBorder(own(page.roi(box)), pic, 16, 16, 16, 16, cv.BORDER_CONSTANT, new cv.Scalar(255));
    return pic;
  }

  // পাতা আড়াআড়ি বা উল্টো হলে ঘুরিয়ে সোজা করা: পড়ে দেখা হয় কোন দিকে সবচেয়ে বেশি শব্দ চেনা যায়। আগে শুধু ঘন লেখার এক টুকরা; তাতে বোঝা না গেলে পুরো পাতার ছোট কপি। ফল: কতটা ঘোরাতে হবে, সোজা থাকলে কিছু না
  const turned = (own, m, turn) => { const out = own(new cv.Mat()); cv.rotate(m, out, turn); return out; };
  async function upright(own, page, read) {
    const small = own(new cv.Mat()), k = Math.min(1, 1600 / Math.max(page.cols, page.rows));
    cv.resize(page, small, new cv.Size(Math.round(page.cols * k), Math.round(page.rows * k)), 0, 0, cv.INTER_AREA);
    const score = p => {
      const words = p.filter(({ box: b }) => b.x1 - b.x0 > b.y1 - b.y0).flatMap(l => l.words).filter(w => WORD.test(w.text));
      const good = words.filter(w => w.confidence > 75);
      return { good: good.reduce((t, w) => t + w.text.length, 0), part: good.length / (words.length || 1) };
    };
    const turns = [cv.ROTATE_90_CLOCKWISE, cv.ROTATE_180, cv.ROTATE_90_COUNTERCLOCKWISE], bit = dense(own, page);
    const look = async (mode, mats) => (await read(mode, mats, true)).map(([p]) => score(p));
    const clear = least => s => s.good >= least && s.part > 0.3;         // ভুল দিকে পাঁচ ভাগের এক ভাগ শব্দও চেনা যায় না
    if ((await look('6', [bit])).some(clear(20))) return;
    const way = (await look('6', turns.map(t => turned(own, bit, t)))).findIndex(clear(40));
    if (way >= 0) return turns[way];
    const [now] = await look('3', [small]);
    if (now.part > 0.6 && now.good > 60) return;
    const tries = (await look('3', turns.map(t => turned(own, small, t)))).map(s => s.good), best = Math.max(...tries);
    if (best > now.good * 1.5 + 20) return turns[tries.indexOf(best)];
  }
  // পাতার যে টুকরায় (লম্বা দিকের পাঁচ ভাগের এক ভাগ) লেখা সবচেয়ে ঘন। অক্ষরের ধার গোনা হয়, তাই ছবি বা কালো জায়গা ঘন মনে হয় না
  function dense(own, page) {
    const { cols: w, rows: h } = page, k = 8, side = Math.min(w, h, Math.round(Math.max(w, h) / 5)), map = own(new cv.Mat()), bit = own(new cv.Mat());
    cv.threshold(page, map, 150, 255, cv.THRESH_BINARY_INV);
    cv.morphologyEx(map, map, cv.MORPH_GRADIENT, own(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3))));
    cv.resize(map, map, new cv.Size(Math.floor(w / k), Math.floor(h / k)), 0, 0, cv.INTER_AREA);
    map.convertTo(map, cv.CV_32F);
    cv.blur(map, map, new cv.Size(Math.floor(side / k), Math.floor(side / k)), new cv.Point(0, 0), cv.BORDER_CONSTANT);
    const { x, y } = cv.minMaxLoc(map).maxLoc;
    own(page.roi(new cv.Rect(Math.min(x * k, w - side), Math.min(y * k, h - side), side, side))).copyTo(bit);
    return bit;
  }

  // দাগ টানা টেবিল খোঁজা, আর page থেকে তার দাগ মোছা। ফল: [{ x, y, width, height, cells: [Rect] }]
  function findTables(own, page) {
    const { cols: w, rows: h } = page, unit = Math.max(w, h) / 1000, px = n => Math.max(1, Math.round(n * unit));
    const box = (a, b) => own(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(a, b)));
    const ink = own(new cv.Mat()), flat = own(new cv.Mat()), tall = own(new cv.Mat()), grid = own(new cv.Mat());
    cv.threshold(page, ink, 170, 255, cv.THRESH_BINARY_INV);
    Scan.sweep(ink, flat, px(45), 1);     // বাংলা শব্দের মাত্রাও লম্বা দাগ, তবে খাড়া দাগের সাথে জোড়া থাকে না বলে নিচে বাদ যায়
    Scan.sweep(ink, tall, 1, px(20));
    cv.bitwise_or(flat, tall, grid);
    cv.dilate(grid, grid, box(px(1.5) | 1, px(1.5) | 1));           // দাগের ছোট ফাঁক জোড়া
    const shapes = own(new cv.MatVector()), tree = own(new cv.Mat()), lines = own(cv.Mat.zeros(h, w, cv.CV_8U)), tables = [];
    cv.findContours(grid, shapes, tree, cv.RETR_CCOMP, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < shapes.size(); i++) {
      if (tree.data32S[4 * i + 3] >= 0) continue;                 // ভেতরের ফাঁক, এগুলো নিচে ঘর হিসেবে আসে
      const cells = [];
      for (let c = tree.data32S[4 * i + 2]; c >= 0; c = tree.data32S[4 * c]) {
        const r = cv.boundingRect(own(shapes.get(c)));
        if (r.width > 12 * unit && r.height > 8 * unit) cells.push(r);
      }
      if (cells.length < 3) continue;
      tables.push({ ...cv.boundingRect(own(shapes.get(i))), cells });
      cv.drawContours(lines, shapes, i, new cv.Scalar(255), cv.FILLED, cv.LINE_8, tree, 1);
    }
    cv.dilate(lines, lines, box(px(1) | 1, px(1) | 1));
    page.setTo(new cv.Scalar(255), lines);                        // টেবিলের দাগ মোছা, নইলে অক্ষর ভেবে পড়ে
    return tables.sort((a, b) => a.y - b.y);
  }

  // টেবিলের ঘর সাজানো ও পড়া। table এ বসে tops ও lefts (সারি ও কলামের শুরু), আর প্রতিটি ঘরে r, c, rs, cs (কয় সারি ও কলাম জুড়ে), lines
  async function readTable(own, pages, table, read) {
    const { cells } = table, near = Math.max(pages[0].cols, pages[0].rows) / 130;
    const steps = key => [...new Set(cells.map(c => c[key]))].sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1] > near);
    const at = (list, v) => list.findLastIndex(s => s <= v + 1), tops = steps('y'), lefts = steps('x'), owner = tops.map(() => lefts.map(() => null));
    const free = (r, c, r1, c1) => owner.slice(r, r1 + 1).every(row => row.slice(c, c1 + 1).every(o => !o));
    const put = (cell, r, c, r1 = r, c1 = c) => { Object.assign(cell, { r, c, rs: r1 - r + 1, cs: c1 - c + 1, lines: [] }); for (let i = r; i <= r1; i++) owner[i].fill(cell, c, c1 + 1); };
    Object.assign(table, { tops, lefts });
    for (const cell of [...cells].sort((a, b) => a.y - b.y || a.x - b.x)) {
      const { x, y, width, height } = cell, r = at(tops, y), c = at(lefts, x), last = (list, end) => list.findLastIndex(s => s < end - near);
      let r1 = Math.max(r, last(tops, y + height)), c1 = Math.max(c, last(lefts, x + width));
      if (owner[r][c]) { cells.splice(cells.indexOf(cell), 1); continue; }
      while (!free(r, c, r, c1)) c1--;
      while (!free(r, c, r1, c1)) r1--;
      put(cell, r, c, r1, c1);
    }
    // দাগ ভাঙা বা clip এ ঢাকা থাকলে ঘর ধরা পড়ে না; সারি ও কলামের হিসাবে বসানো, নইলে তার লেখা হারায়
    tops.forEach((y, r) => lefts.forEach((x, c) => {
      if (owner[r][c]) return;
      const cell = { x, y, width: Math.round((lefts[c + 1] ?? table.x + table.width) - x - near / 4), height: Math.round((tops[r + 1] ?? table.y + table.height) - y - near / 4) };
      put(cell, r, c);
      cells.push(cell);
    }));
    const full = cells.map(cell => ({ cell, spot: tight(pages[0], cell) })).filter(({ spot }) => spot);
    const seen = [], share = l => sure(l.words, 0) / l.words.reduce((t, w) => t + w.text.length, 0);
    const add = async (mode, spots, least) => {                    // spots: [{ cell, spot }], ঘর বা তার একটি লাইন
      const found = await read(mode, spots.flatMap(({ spot }) => pages.map(page => padded(own, page, spot)))), n = pages.length;
      spots.forEach(({ cell, spot }, i) => {
        const looks = found.slice(i * n, i * n + n);
        cell.lines.push(...merge(looks).filter(l => sure(l.words, least) > 0).map(l => placed(l, spot)));
        seen.push(...looks.flat(2).map(l => [cell, placed(l, spot)]));
      });
    };
    await add('6', full, 40);
    for (const mode of ['13', '7']) await add(mode, full.flatMap(({ cell }) => unread(pages[0], cell, near)), 60);      // '7' এ একা অঙ্ক বা ছোট শব্দ আসে, যা '13' এও বাদ পড়ে
    for (const { cell, spot } of full.flatMap(({ cell }) => unread(pages[0], cell, near))) {       // তবু কালি থেকে গেলে অনিশ্চিত লেখার সেরাটি: চুপচাপ হারানোর চেয়ে ভুল সহ থাকা ভালো। ছোট টুকরা দাগের হয়, তাই অন্তত চার অক্ষরের শব্দ
      const inside = ([from, { box: b }]) => from === cell && Math.abs((b.y0 + b.y1) / 2 - spot.y - spot.height / 2) < spot.height / 2;
      const best = seen.filter(inside).map(([, l]) => ({ ...l, text: textOf(l.words) })).filter(l => /[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}.,/-]{2,}[\p{L}\p{M}\p{N}]/u.test(l.text)).sort((a, b) => share(b) - share(a))[0];
      if (best) cell.lines.push(best);
    }
    await loneDigits(own, pages, full, read);
    for (const { cell } of full) cell.lines.sort((a, b) => a.box.y0 - b.box.y0);
    for (const { cell } of full) if (cell.lines.length === 1 && cell.lines[0].text === 'l') cell.lines[0].text = '1';       // একা 1 কে engine l পড়ে
    if (full.filter(({ cell }) => cell.lines.some(l => /[\u0980-\u09ff]/.test(l.text))).length < full.length / 2) return;
    for (const { cell } of full) {                                    // বাংলা টেবিলে দাগের টুকরা থেকে আসা English অক্ষর বাদ (|, f, TO)
      cell.lines = cell.lines.map(l => ({ ...l, words: l.words.filter(({ text, confidence }) => /[\u0980-\u09ff]/.test(text) || /[A-Za-z0-9-]/.test(text) && confidence > (/[A-Za-z]{2}|\d/.test(text) ? 70 : 90)) }))
        .map(l => (l.words.length ? { ...l, text: textOf(l.words) } : l)).filter(l => l.words.length && l.text);
      if (cell.lines.length === 1) cell.lines[0].text = { '>': '১', 8: '৪', 0: '০' }[cell.lines[0].text] || cell.lines[0].text;     // ঘরে একটিমাত্র অঙ্ক থাকলে এমন ভুল হয়
    }
  }
  // এক থেকে তিন অঙ্কের ঘর (ক্রমিক ২।, সন্তানের সংখ্যা): একা পড়লে engine চিহ্ন ভাবে (১ কে >, ৯ কে », ০ কে [9)), কিন্তু একই কলামের ঘরগুলো পাশাপাশি জুড়ে এক লাইনে দিলে সংখ্যা চেনে।
  // কোন অঙ্ক কোন ঘরের তা গুনে মেলানো: যত টুকরা কালি তত অঙ্ক না এলে ফল বাদ, আর দলটি দুই ভাগ করে আবার। একা ঘর তিনবার পাশাপাশি
  async function loneDigits(own, pages, full, read) {
    const few = full.map(({ cell, spot }) => ({ cell, spot, n: pieces(pages[0], spot) })).filter(({ cell, n }) => n < 4 && !cell.lines.some(l => /[\u0964\u0985-\u09b9\u09ce\u09dc-\u09df]/.test(l.text)));      // অক্ষর বা দাঁড়ি (৪।) থাকলে নয়
    const tall = few.map(f => f.spot.height).sort((a, b) => a - b)[few.length >> 1], fit = few.filter(({ spot }) => spot.height > 0.45 * tall && spot.height < 1.8 * tall);      // ড্যাশ ও দাগের টুকরা, আর একাধিক লাইন বাদ
    let groups = [...new Set(fit.map(f => f.cell.c))].flatMap(c => halves(fit.filter(f => f.cell.c === c).sort((a, b) => a.cell.r - b.cell.r), 8));
    while (groups.length) {
      const sets = groups.map(g => (g.length > 2 ? g : [...g, ...g, ...g])), found = await read('7', sets.flatMap(g => pages.map(page => strip(own, page, g)))), next = [];
      groups.forEach((g, i) => {
        const want = sets[i].reduce((t, f) => t + f.n, 0), size = g.reduce((t, f) => t + f.n, 0);
        const texts = found.slice(i * pages.length, (i + 1) * pages.length).flat().map(lines => tidy(lines.flatMap(l => l.words.map(w => w.text)).join(''))).filter(t => t.length === want && /^([০-৯।]+|\d+)$/.test(t));
        let from = 0;
        const values = g.map(f => {
          const votes = {};
          for (const t of texts) for (let k = from; k < want; k += size) { const v = t.slice(k, k + f.n); votes[v] = (votes[v] || 0) + 1; }
          from += f.n;
          const [best, second] = Object.entries(votes).sort((a, b) => b[1] - a[1]);
          if (!best || best[1] <= (second?.[1] || 0)) return null;
          const had = f.cell.lines.map(l => l.text).join(''), bangla = /^[০-৯]+$/.test(had), english = /^\d+$/.test(best[0]);
          return bangla && english || (bangla || english && /^\d+$/.test(had)) && best[1] < 2 ? null : best[0];      // আগে পড়া বাংলা সংখ্যা English এ বদলায় না, একই ভাষায় বদলাতে দুটি উত্তর লাগে
        });
        if (!texts.length) { if (g.length > 1) next.push(...halves(g, Math.ceil(g.length / 2))); return; }
        g.forEach(({ cell, spot: { x, y, width, height } }, j) => {
          const box = { x0: x, y0: y, x1: x + width, y1: y + height }, text = values[j];
          if (text) cell.lines = [{ box, words: [{ text, confidence: 95, bbox: box }], gap: false, text }];
        });
      });
      groups = next;
    }
  }
  const halves = (list, most) => (list.length > most ? [...halves(list.slice(0, Math.ceil(list.length / 2)), most), ...halves(list.slice(Math.ceil(list.length / 2)), most)] : list.length ? [list] : []);
  function pieces({ data, cols }, { x, y, width, height }) {     // পাশাপাশি কয়টি আলাদা কালির টুকরা
    let n = 0, wide = 0;
    for (let i = x; i <= x + width; i++) {
      let dark = 0;
      if (i < x + width) for (let j = y; j < y + height; j++) if (data[j * cols + i] < 150) dark++;
      if (dark) wide++; else { if (wide > 2) n++; wide = 0; }
    }
    return n;
  }
  function strip(own, page, list) {                              // ঘরের লেখাগুলো এক লাইনে, নিচ মিলিয়ে
    const high = Math.max(...list.map(f => f.spot.height)), pic = own(new cv.Mat(high + 32, 32 + list.reduce((t, f) => t + f.spot.width + high, 0), cv.CV_8U, new cv.Scalar(255)));
    let x = 16;
    for (const { spot } of list) { own(page.roi(spot)).copyTo(own(pic.roi(new cv.Rect(x, 16 + high - spot.height, spot.width, spot.height)))); x += spot.width + high; }
    return pic;
  }
  // জায়গাটির যেটুকুতে লেখা আছে, কিছু না থাকলে null। চারপাশের ফাঁকা সহ পড়লে engine ফাঁকাতেও অক্ষর দেখে
  function tight({ data, cols, rows }, { x, y, width, height }) {
    const across = new Uint16Array(width), down = new Uint16Array(height);
    let dark = 0;
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) if (data[(y + j) * cols + x + i] < 150) { across[i]++; down[j]++; dark++; }
    const ends = list => [Math.max(0, list.findIndex(n => n > 1) - 2), Math.min(list.length, list.findLastIndex(n => n > 1) + 3)], [x0, x1] = ends(across), [y0, y1] = ends(down);
    return dark > Math.max(cols, rows) / 130 ? new cv.Rect(x + x0, y + y0, x1 - x0, y1 - y0) : null;
  }
  // ঘরের যে লাইনে কালি আছে অথচ লেখা আসেনি
  function unread(page, cell, near) {
    const { data, cols } = page, { x, y, width, height } = cell, list = [];
    for (let j = y, from = y; j <= y + height; j++) {
      let dark = 0;
      if (j < y + height && !cell.lines.some(({ box }) => j >= box.y0 && j <= box.y1)) for (let i = x; i < x + width; i++) if (data[j * cols + i] < 150) dark++;
      if (dark > 1) continue;
      const spot = j - from > 0.6 * near && tight(page, { x, y: from, width, height: j - from });
      if (spot) list.push({ cell, spot });
      from = j + 1;
    }
    return list;
  }

  // Engine এর নিয়মিত ভুল শুধরানো
  function tidy(text) {
    return text.replace(/ৰ/g, 'র').replace(/ৱ/g, 'ব')                          // অসমীয়া অক্ষর
      .replace(/৷/g, '।').replace(/[ \t]+(?=[।,;?])/g, '')
      .replace(/[\u200b-\u200d](?![\u0980-\u09ff])/g, '')
      .replace(/(?<![A-Za-z])[০-৯8oO0¢][০-৯8oO0¢.,/:()-]*(?![A-Za-z])/g, n => (/[০-৯]/.test(n) ? n.replace(/8/g, '৪').replace(/[oO0]/g, '০').replace(/¢/g, '৫').replace(/[.,]+(?=[০-৯])/g, /\.[০-৯]+[.,]+[০-৯]+[.,]/.test(n) ? '.' : '$&') : n))     // বাংলা সংখ্যার মাঝে English অঙ্ক
      .replace(/[ \t]{2,}/g, ' ').trim();
  }

  // ---------- বানান ----------
  // Engine রেফ ও যুক্তাক্ষর নিয়মিত ভুল পড়ে (দু্নীতি, বেতনক্কেল, নিয়বর্ণিত)। এর ভাষার ফাইলের ভেতরেই প্রায় ৯৮ হাজার বাংলা শব্দের তালিকা আছে।
  // অচেনা শব্দে MIXED এর চেনা ভুলগুলো বদলে দেখা হয় তালিকার শব্দ হয় কি না; না হলে যেমন আছে তেমনই থাকে। তালিকায় নেই এমন নাম যেন না বদলায়, তাই আন্দাজে জোড়া যোগ করা যাবে না
  const MIXED = [...[...'ািীুূৃেৈোৌ'].flatMap(s => [[s + '্', s + 'র্'], [s, s + 'র্']]),       // রেফ হারিয়ে শুধু হসন্ত, বা কিছুই নেই
    ...`কমক কর্মক, খি খ্রি, ক্ক স্ক, কস্ক স্ক, কক্ক স্ক, ষ্ট ক্ট, স্ত ন্ত, ত্ত ন্ত, য়ব ম্নব, য়স্ব ম্নস্ব, য়নস্ব ম্নস্ব, য্নস্ব ম্নস্ব, মনস্ব ম্নস্ব, য় ম্ন, গ্ল গ্র, প্র প্ল, গ্র প্ল, গ্র গ্ল,
    ন ন্ন, নন ন্ন, র্ন ন্ন, নর্ন ন্ন, হ্র হ্ন, ল্স ন্স, ঞ্জ ঙ্গ, ঞ্গ ঙ্গ, হ্ষ ক্ষ, ষ য, য ষ, য য়, ড ড়, ী াঁ, গা গাঁ, জা জাঁ, ভ ত, র্ভ র্ত, দ্ব ম্ব, ব্ব ম্ব, ন্ব ম্ব, ত্য অ্য`.normalize('NFC').split(/,\s+/).map(p => p.split(' '))];
  const TAILS = new Set('কে র এর ের তে ে ই ও টি টির গণ গণকে গণের দের সমূহ সমূহের ভুক্ত প্রাপ্ত কৃত করণ পূর্বক ক্রমে'.split(' '));          // শব্দের শেষে জুড়ে বসে, তালিকায় আলাদা করে নেই
  let next;                                                       // next(ঘর, অক্ষর) → [পরের ঘর, এখানে শব্দ শেষ হতে পারে কি না]
  async function loadWords() {
    const file = await (await fetch(DIR + 'Bengali.traineddata')).arrayBuffer(), v = new DataView(file), part = i => v.getInt32(4 + 8 * i, true);
    const letters = new TextDecoder().decode(new Uint8Array(file, part(21), part(22) - part(21))).split('\n').slice(1).map(l => l.split(' ')[0]);       // ২১: অক্ষর, ১৯: শব্দের গাছ (DAWG)
    const ids = new Map(letters.map((c, i) => [c, i])), tree = part(19) + 10;
    next = (at, letter) => {
      const id = ids.get(letter);
      for (let i = at; id != null; i++) {
        const edge = v.getUint32(tree + 8 * i, true);             // ০-৭ অক্ষর, ৮ ঘরের শেষ, ৯ উল্টো দিক, ১০ শব্দের শেষ, বাকিটা পরের ঘর
        if ((edge & 255) === id && !(edge >> 9 & 1)) return [edge >>> 11, edge >> 10 & 1];
        if (edge >> 8 & 1) return;
      }
    };
  }
  // তালিকার সবচেয়ে কাছের শব্দ, না পেলে কিছু না। খরচ: একটি ভুল বদলানো ১, দুই শব্দ জোড়া ১.১, শেষের অংশ ০.২৫
  function nearest(word, mixed, most) {
    let best, least = most;
    const go = (at, node, out, cost, from, joins) => {
      const on = (letters, size, cost) => {
        let to = node, end = 0;
        for (const c of letters) { const hop = next(to, c); if (!hop) return; [to, end] = hop; }
        const text = out + letters, rest = word.slice(at + size), done = (t, c) => { if (c < least) { best = t; least = c; } };
        if (end && !rest) done(text, cost);
        if (end && rest && text.length - from > 2) {
          if (TAILS.has(rest)) done(text + rest, cost + 0.25);
          if (joins < 2) go(at + size, 0, text, cost + 1.1, text.length, joins + 1);
        }
        if (to && rest) go(at + size, to, text, cost, from, joins);
      };
      if (cost >= least) return;
      on(word[at], 1, cost);
      for (const [seen, real] of mixed) if (word.startsWith(seen, at)) on(real, seen.length, cost + 1);
    };
    go(0, 0, '', 0, 0, 0);
    return best;
  }
  const known = text => { const words = text.normalize('NFC').replace(/ৰ/g, 'র').match(/[\u0981-\u09ce\u09d7-\u09e1]{2,}|[A-Za-z]{2,}/g); return !!words && words.every(w => nearest(w, [], 1.5)); };
  const spell = text => text.normalize('NFC').replace(/ৰ/g, 'র')
    .replace(/(?<![\u0980-\u09ff])(আ্যা|(আযা|ত্য(্?য)?া)(?=ন্ড))/g, 'অ্যা').replace(/অ্যয(?=া)/g, 'অ্য').replace(/এ[ুূ]ঁ/g, 'এঁ').replace(/নিয়ন?(?=স্বাক্ষর|বর্ণিত)/g, 'নিম্ন')
    .replace(/[\u0981-\u09ce\u09d7-\u09e1]{3,}/g, w => nearest(w, MIXED, 2.7) || w);

  // ---------- Engine ----------
  const DIR = 'lib/tesseract/', { hardwareConcurrency: cores = 2, deviceMemory: gb = 4 } = navigator;
  async function start() {
    await Promise.all([cvReady, loadWords(), window.Tesseract || loadScript(DIR + 'tesseract.min.js')]);
    const team = await Promise.all(Array.from({ length: Math.max(2, Math.min(4, cores - 1, gb / 2)) }, () =>           // একসাথে কয়টি টুকরা পড়বে: কম memory র ফোনে কম
      Tesseract.createWorker('Bengali', 1, { workerPath: DIR + 'worker.min.js', corePath: DIR + 'core.wasm.js', langPath: DIR, workerBlobURL: false, gzip: false, cacheMethod: 'none' })));
    const crew = Tesseract.createScheduler();
    team.forEach(w => crew.addWorker(w));
    const pgm = m => new Blob([`P5\n${m.cols} ${m.rows}\n255\n`, m.data]);       // সবচেয়ে সরল ছবির ধরন: PNG বানানোর সময় বাঁচে
    return {
      read(mode, mats, once) {
        const ask = pic => way => crew.addJob('recognize', pic, { tessedit_pageseg_mode: mode, thresholding_method: way }, { text: false, blocks: true }).then(r => linesOf(r.data));
        return Promise.all(mats.map(pgm).map(async pic => { const [one, two = []] = await Promise.all((once ? ['0'] : ['0', '2']).map(ask(pic))); return [one, two]; }));      // Otsu, Sauvola
      },
      stop: () => crew.terminate(),
    };
  }

  const LOOKS = ['advance', 'basic'];                            // Pro তে ছোট অক্ষরের ফাঁক বুজে যায়, তাই Advance। PDF এ পরিষ্কার করতে গিয়ে কিছু লাইন নষ্ট হয়, তাই না করেও পড়া; ফোনের ছবিতে তাতে অঙ্ক ভুল আসে, তাই শুধু প্রথমটি
  // জমা page: আসল ছবি থেকে আগের মতোই কেটে আবার Advance এ, তার ওপর মোছা অংশ ও বসানো লেখা। Watermark ও সই বাদ, সেগুলো লেখা পড়া নষ্ট করে। PDF থেকে আসা page এর লম্বা দিক ঠিক LOAD_LONG
  async function saved({ card, base, out, parts: [part], marks = [] }) {
    const from = await imageToCanvas(card ? base || out : part.src), image = from.getContext('2d').getImageData(0, 0, from.width, from.height);
    const looks = LOOKS.slice(0, Math.max(from.width, from.height) === LOAD_LONG ? 2 : 1);
    return (card ? [image] : looks.map(look => Scan.process(image, asQuad(part.quad), part.rot, look).image)).map(image => {
      const [c, x] = canvasOf(image.width, image.height);
      x.putImageData(image, 0, 0);
      Edit.draw(c, marks.filter(m => m.t !== 'water' && m.t !== 'sign'));
      return x.getImageData(0, 0, c.width, c.height);
    });
  }

  // files (device এর ফাইল, বা জমা scan { name, pages }) এর প্রতিটি পাতা পড়া (job এর ভেতরে)। ফল: readPage() এর তালিকা, কিছু পড়া না গেলে খালি
  async function readFiles(files, tool) {
    const pages = [];
    say('Getting ready to read…');
    let engine;
    try { engine = await start(); }
    catch (e) { console.error(e); troubles.push(location.protocol === 'file:' ? `${tool} works only in the online app.` : `${tool} could not start. Connect to the internet once and try again.`); return pages; }
    const add = async (canvas, pdf) => {
      const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      await new Promise(r => setTimeout(r, 30));                  // আগে স্ক্রিনে অগ্রগতি দেখানোর সুযোগ
      pages.push(await readPage(LOOKS.slice(0, pdf ? 2 : 1).map(look => Scan.process(image, null, 0, look).image), engine.read));
    };
    try {
      for (const f of files) {
        try {
          if (f.pages) {
            for (const [i, p] of f.pages.entries()) {
              say(f.pages.length > 1 ? `Reading page ${i + 1} of ${f.pages.length}` : 'Reading the text…');
              await new Promise(r => setTimeout(r, 30));
              pages.push(await readPage(await saved(p), engine.read));
            }
          } else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
            for await (const { canvas, i, n } of pdfPages(f)) { say(`Reading page ${i} of ${n}`); await add(canvas, true); }
          } else {
            say(files.length > 1 ? `Reading page ${files.indexOf(f) + 1} of ${files.length}` : 'Reading the text…');
            await add(await imageToCanvas(f));
          }
        } catch (e) { cannotOpen(f, e); }
      }
    } finally { engine.stop(); }
    const found = pages.some(pageText);
    if (pages.length && !found) troubles.push('No text was found. Use a clear, sharp picture of printed text.');
    return found ? pages : [];
  }

  // ---------- পর্দা ----------
  const box = $('#text'), area = $('#text textarea'), copy = $('#text-copy');
  let title = '';
  function extract(files) {
    let texts = [];
    return job(async () => { texts = (await readFiles(files, 'Text Extract')).map(pageText); }).then(() => {
      if (!texts.length) return;
      title = baseOf(files[0]) + ' (Text)';
      area.value = texts.filter(Boolean).join('\n\n');
      copy.textContent = 'Copy';
      $('#text small').textContent = `${files.length > 1 ? count(files.length, 'file') : files[0].name} · ${count(texts.length, 'page')}`;
      box.showModal();
      area.scrollTop = 0;
    });
  }
  area.oninput = () => { copy.textContent = 'Copy'; };
  copy.onclick = () => navigator.clipboard.writeText(area.value).then(() => { copy.textContent = 'Copied'; showOk(copy); }, e => { console.error(e); copy.textContent = 'Copy failed'; });
  $('#text-share').onclick = () => shareFiles([new File([area.value], fileName(title) + '.txt', { type: 'text/plain' })], title);

  return { extract, readFiles, textOf };
})();
