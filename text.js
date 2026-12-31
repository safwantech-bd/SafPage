// Tools এর OCR অংশ: Text Extract। ছবি বা PDF এর লেখা (বাংলা ও English) copy করার মতো লেখা হয়ে আসে।
// lib/tesseract/: Tesseract এর engine ও ভাষার ফাইল (Bengali.traineddata এ বাংলা ও English দুটোই আছে)। সব এই device এই চলে, ফল জমা থাকে না।
const TextTool = (() => {
  // ---------- ছবি থেকে লেখা ----------
  // read(mode, mats, once): Tesseract দিয়ে পড়া; mode '3' পুরো পাতা, '6' এক টুকরা লেখা, '13' একটিমাত্র লাইন (বড় অক্ষরের লাইন '3' ও '6' এ বাদ পড়ে, এতে পড়ে না)। প্রতিটি ছবি দুইভাবে সাদা-কালো করে পড়া হয় (Otsu ও Sauvola): একটিতে ছোট লেখা, অন্যটিতে দাগ ও ছায়ার পাশের লেখা ভালো আসে।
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
      .map(l => ({ ...l, text: tidy(l.words.map(w => spell(w.text)).join(' ')) })).filter(l => l.text);
  }

  const merge = looks => looks.map(join).reduce((a, b) => join([a, b]));

  // looks: একই পাতার এক বা একাধিক ছবি (মাপ এক), প্রথমটি পরিষ্কার করা। সবগুলো পড়ে মেলানো হয়
  async function pageText(looks, read) {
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
      const parts = lines.map(l => ({ y: (l.box.y0 + l.box.y1) / 2, gap: l.gap, text: l.text }));
      for (const t of tables) {
        const text = await tableText(own, pages, t, read), at = parts.findIndex(p => p.y > t.y);
        if (text) parts.splice(at < 0 ? parts.length : at, 0, { y: t.y, gap: true, text }, { y: t.y, gap: true, text: '' });
      }
      return parts.map((p, i) => (p.gap && i ? '\n' : '') + p.text).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    } finally { bin.forEach(m => m.delete()); }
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
    return found.flatMap((p, i) => join(p).filter(l => sure(l.words, 60) > 0 && WORD.test(l.text)).map(l => {
      const { x, y } = spots[i], { x0, y0, x1, y1 } = l.box;
      return { ...l, text: l.text.replace(/^[^\u0980-\u09ffA-Za-z0-9(]+ /, ''), gap: false, box: { x0: x0 + x - 16, y0: y0 + y - 16, x1: x1 + x - 16, y1: y1 + y - 16 } };
    })).sort((a, b) => a.box.y0 - b.box.y0);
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

  // টেবিলের লেখা: প্রতি সারি এক লাইনে, ঘরের মাঝে tab, তাই Excel বা Word এ paste করলে ঘরে ঘরে বসে
  async function tableText(own, pages, { cells }, read) {
    const near = Math.max(pages[0].cols, pages[0].rows) / 130;
    const steps = key => [...new Set(cells.map(c => c[key]))].sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1] > near);
    const at = (list, v) => list.findLastIndex(s => s <= v + 1), tops = steps('y'), lefts = steps('x');
    const full = cells.map(({ x, y, width, height }) => {
      const pics = pages.map(page => padded(own, page, new cv.Rect(x, y, width, height)));
      let dark = 0;
      for (const v of pics[0].data) if (v < 150) dark++;
      return { r: at(tops, y), c: at(lefts, x), pics, dark };
    }).filter(c => c.dark > near);
    const rows = tops.map(() => lefts.map(() => ''));
    const fill = (cells, found, least) => cells.forEach(({ r, c }, i) => { const n = found.length / cells.length; rows[r][c] = merge(found.slice(i * n, i * n + n)).filter(l => sure(l.words, least) > 0).map(l => l.text).join(' '); });
    fill(full, await read('6', full.flatMap(c => c.pics)), 40);
    const none = full.filter(c => !rows[c.r][c.c]);
    fill(none, await read('13', none.map(c => c.pics[0])), 60);
    if (/[০-৯]/.test(rows.flat().join())) for (const r of rows) r.forEach((t, c) => { r[c] = { '>': '১', 8: '৪', 0: '০' }[t] || t; });     // ঘরে একটিমাত্র অঙ্ক থাকলে এমন ভুল হয়
    return rows.filter(r => r.some(Boolean)).map(r => r.join('\t').trimEnd()).join('\n');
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

  // ---------- পর্দা ----------
  const box = $('#text'), area = $('#text textarea'), copy = $('#text-copy');
  let title = '';
  function extract(files) {
    const texts = [];
    return job(async () => {
      say('Getting ready to read…');
      let engine;
      try { engine = await start(); }
      catch (e) { console.error(e); return troubles.push(location.protocol === 'file:' ? 'Text Extract works only in the online app.' : 'Text Extract could not start. Connect to the internet once and try again.'); }
      const add = async (canvas, pdf) => {
        const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        await new Promise(r => setTimeout(r, 30));                // আগে স্ক্রিনে অগ্রগতি দেখানোর সুযোগ
        const looks = pdf ? ['advance', 'basic'] : ['advance'];    // Pro তে ছোট অক্ষরের ফাঁক বুজে যায়, তাই Advance। PDF এ পরিষ্কার করতে গিয়ে কিছু লাইন নষ্ট হয়, তাই না করেও পড়া; ফোনের ছবিতে তাতে অঙ্ক ভুল আসে
        texts.push(await pageText(looks.map(look => Scan.process(image, null, 0, look).image), engine.read));
      };
      try {
        for (const f of files) {
          try {
            if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
              for await (const { canvas, i, n } of pdfPages(f)) { say(`Reading page ${i} of ${n}`); await add(canvas, true); }
            } else {
              say(files.length > 1 ? `Reading page ${files.indexOf(f) + 1} of ${files.length}` : 'Reading the text…');
              await add(await imageToCanvas(f));
            }
          } catch (e) { cannotOpen(f, e); }
        }
      } finally { engine.stop(); }
      if (texts.length && !texts.some(Boolean)) troubles.push('No text was found. Use a clear, sharp picture of printed text.');
    }).then(() => {
      if (!texts.some(Boolean)) return;
      title = files[0].name.replace(/\.[^.]+$/, '') + ' (Text)';
      area.value = texts.filter(Boolean).join('\n\n');
      copy.textContent = 'Copy';
      $('#text small').textContent = `${files.length > 1 ? count(files.length, 'file') : files[0].name} · ${count(texts.length, 'page')}`;
      box.showModal();
      area.scrollTop = 0;
    });
  }
  area.oninput = () => { copy.textContent = 'Copy'; };
  copy.onclick = () => navigator.clipboard.writeText(area.value).then(() => { copy.textContent = 'Copied'; }, e => { console.error(e); copy.textContent = 'Copy failed'; });
  $('#text-share').onclick = () => shareFiles([new File([area.value], fileName(title) + '.txt', { type: 'text/plain' })], title);

  return { extract };
})();
