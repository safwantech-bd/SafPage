// একটি page ঠিক করার সব ধাপ: auto crop → সোজা করা → কালো কিনারা মোছা → বাঁকা লাইন সোজা করা → Magic Pro (উজ্জ্বল কাগজ, গাঢ় লেখা, আসল রং)।
// global `cv` (lib/opencv.js) লাগে। মূল কাজ Scan.process()।
const Scan = (() => {
  const LEGAL = 14 / 8.5;
  const MAX_LONG = 3000, MIN_LONG = 2200;   // output এর লম্বা দিক (px); A4 এ ৩০০০ px ≈ ২৫৭ DPI
  const FULL = [[0, 0], [1, 0], [1, 1], [0, 1]];

  // OpenCV এর Mat নিজে থেকে memory ছাড়ে না, তাই কাজ শেষে সব একসাথে মুছি
  function scope(fn) {
    const bin = [];
    const own = m => (bin.push(m), m);
    try { return fn(own); } finally { bin.forEach(m => m.delete()); }
  }
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const rect = (own, w, h = w) => own(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(w, h)));

  // ছোট থেকে বড় সাজালে part (0..1) জায়গায় যে মান থাকত, না সাজিয়েই
  function rank(d, part) {
    const seen = new Uint32Array(256);
    for (let i = 0; i < d.length; i++) seen[d[i]]++;
    let left = Math.floor(d.length * part), v = 0;
    while ((left -= seen[v]) >= 0) v++;
    return v;
  }

  function shrink(own, src, long) {
    const k = long / Math.max(src.cols, src.rows), dst = own(new cv.Mat());
    cv.resize(src, dst, new cv.Size(Math.round(src.cols * k), Math.round(src.rows * k)), 0, 0, cv.INTER_AREA);
    return dst;
  }

  // সাদা-কালো ছবিতে w×h চারকোনা দিয়ে MORPH_OPEN (close দিলে MORPH_CLOSE)। ফল হুবহু এক, তবে গড় দিয়ে করা বলে মাপ বড় হলেও সময় বাড়ে না
  function sweep(src, dst, w, h, close) {
    for (const over of close ? [0, 254] : [254, 0]) {
      cv.blur(src, dst, new cv.Size(w, h), new cv.Point(-1, -1), cv.BORDER_REPLICATE);
      cv.threshold(dst, dst, over, 255, cv.THRESH_BINARY);
      src = dst;
    }
  }

  // ---------- ১. Auto crop: কাগজের চার কোনা (0..1 এককে), কাটার কিছু না থাকলে FULL, না পেলে null ----------
  function detectQuad(src) {
    return scope(own => {
      const box = photoBox(own, src);
      if (!box) return isDigital(own, src) ? FULL : findPaper(src);
      const { x, y, width, height } = box, W = src.cols, H = src.rows;
      const inner = findPaper(own(src.roi(new cv.Rect(x, y, width, height))), true) || FULL;
      return inner.map(([u, v]) => [(x + u * width) / W, (y + v * height) / H]);
    });
  }

  // অর্ধেকের বেশি একদম খাঁটি সাদা হলে সেটা camera র ছবি নয়, computer এ বানানো page; কাটার কিছু নেই
  function isDigital(own, src) {
    const { data: d } = shrink(own, src, 400);
    let white = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] === 765) white++;
    return white > d.length / 8;
  }

  // PDF এর page এ ছবি বসানো থাকলে পাশে একদম সাদা ফাঁকা অংশ থাকে। সেই ছবির চারকোনা জায়গা, না থাকলে null।
  // ছবির ধার বরাবর পুরোটাই সাদা নয়, কিন্তু সাধারণ লেখার page এ ধার বলে কিছু নেই, তাই সেটা কাটা পড়ে না।
  function photoBox(own, src) {
    const img = shrink(own, src, 800), { cols: w, rows: h, data: d } = img;
    const inked = (x, y) => { const i = (y * w + x) * 4; return Math.min(d[i], d[i + 1], d[i + 2]) < 252; };
    const side = (n, m, at) => {               // প্রথম যে সারি সাদা নয় সেটা ছবির ধার হলে তার অবস্থান, না হলে 0
      const full = i => { let c = 0; for (let j = 0; j < m; j++) if (at(i, j)) c++; return c / m; };
      let i = 0;
      while (i < n / 2 && full(i) < 0.02) i++;
      return i < n / 2 && Math.max(full(i), full(i + 1), full(i + 2), full(i + 3)) > 0.5 ? i : 0;
    };
    const l = side(w, h, (i, j) => inked(i, j)), r = side(w, h, (i, j) => inked(w - 1 - i, j));
    const t = side(h, w - l - r, (i, j) => inked(l + j, i)), b = side(h, w - l - r, (i, j) => inked(l + j, h - 1 - i));
    if (Math.max(l, r) < 0.01 * w && Math.max(t, b) < 0.01 * h) return null;
    const k = src.cols / w, in1 = v => (v ? Math.ceil((v + 1) * k) : 0);
    return { x: in1(l), y: in1(t), width: src.cols - in1(l) - in1(r), height: src.rows - in1(t) - in1(b) };
  }

  // strict: ছবিটি আগেই একবার কাটা (PDF এ বসানো), তাই চার পাশেই টেবিল স্পষ্ট দেখা গেলে তবেই আবার কাটা
  // long: কত বড় মাপে খোঁজা হবে; নিচের px মাপগুলো ৬০০ এর হিসাবে, অন্য মাপে সেই অনুপাতে। last: live camera য় আগের frame এর কোনা
  function findPaper(src, strict, long = 600, last) {
    return scope(own => {
      const img = shrink(own, src, long), { cols: w, rows: h } = img, odd = v => Math.round((v * long / 600 - 1) / 2) * 2 + 1;
      cv.cvtColor(img, img, cv.COLOR_RGBA2RGB);
      cv.medianBlur(img, img, odd(7));
      const bright = rank(img.data, 0.97);
      if (bright < 240) img.convertTo(img, -1, 240 / Math.max(bright, 40), 0);   // অন্ধকার ছবিতেও কিনারা স্পষ্ট হয়
      // লেখা এবং কাপড়/কাঠের নকশা মুছে নেওয়া কপি: এতে শুধু বড় জিনিসের কিনারা থাকে
      const plain = own(new cv.Mat()), wide = own(new cv.Mat());         // ধারে জায়গা বাড়িয়ে, নইলে কাগজ ও ছবির ধারের মাঝের সরু ফাঁকাও মুছে যায়
      cv.copyMakeBorder(img, wide, 16, 16, 16, 16, cv.BORDER_REPLICATE);
      cv.morphologyEx(wide, wide, cv.MORPH_CLOSE, rect(own, odd(15)));
      own(wide.roi(new cv.Rect(16, 16, w, h))).copyTo(plain);
      const gray = own(new cv.Mat()), plainGray = own(new cv.Mat()), hsv = own(new cv.Mat());
      cv.cvtColor(img, gray, cv.COLOR_RGB2GRAY);
      cv.cvtColor(plain, plainGray, cv.COLOR_RGB2GRAY);
      cv.cvtColor(img, hsv, cv.COLOR_RGB2HSV);
      const planes = own(new cv.MatVector());
      cv.split(hsv, planes);
      const sat = own(planes.get(1));

      const masks = [], thin = [], edges = own(cv.Mat.zeros(h, w, cv.CV_8U));
      for (const [from, lo, hi] of [[gray, 20, 60], [plainGray, 10, 30], [gray, 50, 130]]) {
        const t = own(new cv.Mat()), m = own(new cv.Mat());
        cv.Canny(from, t, lo, hi);
        cv.dilate(t, m, rect(own, odd(5)));
        cv.bitwise_or(edges, m, edges);
        thin.push(t);
        masks.push(m);
      }
      for (const [chan, type] of [[gray, cv.THRESH_BINARY], [sat, cv.THRESH_BINARY_INV]]) {
        const m = own(new cv.Mat());
        cv.threshold(chan, m, 0, 255, type | cv.THRESH_OTSU);
        cv.morphologyEx(m, m, cv.MORPH_OPEN, rect(own, odd(9)));
        masks.push(m);
      }

      const px = plain.data.slice(), solid = edges.data.slice(), quads = [];      // slice: নতুন Mat বানালে .data অকেজো হতে পারে
      for (const m of masks) {
        const contours = own(new cv.MatVector());
        cv.findContours(m, contours, own(new cv.Mat()), cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
        for (let i = 0; i < contours.size(); i++) {
          const hull = own(new cv.Mat());
          cv.convexHull(own(contours.get(i)), hull);
          const area = cv.contourArea(hull);
          if (area < 0.15 * w * h) continue;
          const quad = fourCorners(own, hull, area);
          if (quad) quads.push([quad, 1]);
        }
      }
      let best = null, bestScore = 0, fit = 0;
      const judge = list => {
        for (const [quad, need] of list) {
          const area = areaOf(quad) / (w * h);
          if (area < 0.15) continue;
          const most = area * (last && near(quad, last, w, h) ? 1.5 : 1);     // আগের frame এর কাছেরটা এগিয়ে, তাই দাগ লাফায় না
          const edge = paperEdge(px, w, h, quad, strict || area < 0.4 ? 4 : need, strict, Math.cbrt(bestScore / most));
          if (most * edge ** 3 > bestScore) { bestScore = most * edge ** 3; best = quad; fit = edge; }
        }
      };
      judge(quads);
      if (long === 600 || fit < 0.5) judge(lineQuads(own, thin.slice(0, 2), solid, px, w, h));   // live এ outline স্পষ্ট পেলে এই ধীর ধাপ লাগে না
      if (!best) return null;
      const xs = best.map(p => p[0]), ys = best.map(p => p[1]);
      const nearlyFull = Math.min(...xs) < 0.015 * w && Math.max(...xs) > 0.985 * w &&
                         Math.min(...ys) < 0.015 * h && Math.max(...ys) > 0.985 * h &&
                         cornersNearFrame(best, w, h);
      if (nearlyFull) return FULL;
      // সামান্য ভেতরে কাটি, যাতে কাগজের ধারের রেখা না আসে
      const cx = xs.reduce((a, b) => a + b) / 4, cy = ys.reduce((a, b) => a + b) / 4;
      return best.map(([x, y]) => [(cx + (x - cx) * 0.99) / w, (cy + (y - cy) * 0.99) / h]);
    });
  }

  const cornersNearFrame = (q, w, h) =>
    q.every((p, i) => dist(p, [FULL[i][0] * w, FULL[i][1] * h]) < 0.025 * Math.max(w, h));
  const near = (q, last, w, h) => q.every(([x, y], i) => dist([x, y], [last[i][0] * w, last[i][1] * h]) < 0.05 * Math.max(w, h));
  const areaOf = q => Math.abs(q.reduce((s, p, i) => { const z = q[(i + 1) % 4]; return s + p[0] * z[1] - z[0] * p[1]; }, 0)) / 2;
  const median = a => a.sort((x, y) => x - y)[a.length >> 1];

  // a→b রেখার দুই পাশের রং মেলানো। diff: কত আলাদা, lum: n এর উল্টো পাশ কত বেশি উজ্জ্বল।
  // রেখার একদম কাছে (৬০০ মাপে ৪ px) মাপি: কাগজের কিনারায় রং হঠাৎ বদলায়, ছায়া বা ছোপে ধীরে।
  function acrossLine(d, w, h, a, b, nx, ny, step) {
    const diff = [], lum = [], k = Math.round(Math.max(w, h) / 150);
    for (let t = 0.03; t <= 0.97; t += step) {
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      const ox = Math.round(x + nx * k), oy = Math.round(y + ny * k), ix = Math.round(x - nx * k), iy = Math.round(y - ny * k);
      if (Math.min(ox, oy, ix, iy) < 0 || Math.max(ox, ix) >= w || Math.max(oy, iy) >= h) continue;
      const o = (oy * w + ox) * 3, n = (iy * w + ix) * 3;
      diff.push(Math.max(Math.abs(d[o] - d[n]), Math.abs(d[o + 1] - d[n + 1]), Math.abs(d[o + 2] - d[n + 2])));
      lum.push(d[n] + d[n + 1] + d[n + 2] - d[o] - d[o + 1] - d[o + 2]);
    }
    return { diff, lum };
  }

  // আঙুল, ভাঁজ বা পাশের কাগজে কোনা ঢাকা থাকলে পুরো outline মেলে না। তখন সোজা রেখাগুলো জোড়া দিয়ে চারকোনা বানাই।
  function lineQuads(own, thin, E, px, w, h) {
    const sets = [[], []], k = Math.max(w, h) / 600;
    for (const t of thin) {
      const found = own(new cv.Mat());
      cv.HoughLinesP(t, found, 1, Math.PI / 180, Math.round(40 * k), 0.15 * Math.min(w, h), 12 * k);
      for (let i = 0, d = found.data32S; i < found.rows; i++) {
        const [x1, y1, x2, y2] = d.subarray(i * 4, i * 4 + 4), len = Math.hypot(x2 - x1, y2 - y1);
        const { diff } = acrossLine(px, w, h, [x1, y1], [x2, y2], (y2 - y1) / len, (x1 - x2) / len, 0.1);
        if (diff.filter(v => v >= 11).length < 0.2 * diff.length || !diff.length) continue;   // লেখা বা table এর রেখা, দুই পাশ একই
        const flat = Math.abs(x2 - x1) > Math.abs(y2 - y1);
        // শোয়ানো রেখা y = a + s*x, খাড়া রেখা x = a + s*y
        const s = flat ? (y2 - y1) / (x2 - x1) : (x2 - x1) / (y2 - y1), a = flat ? y1 - s * x1 : x1 - s * y1;
        sets[flat ? 0 : 1].push({ a, s, mid: a + s * (flat ? w : h) / 2, len });
      }
    }
    // একই রেখার টুকরাগুলো থেকে সবচেয়ে লম্বাটা; সাথে ছবির নিজের ধার, কারণ কাগজের এক পাশ বাইরে থাকতে পারে
    const [flat, tall] = sets.map((set, i) => {
      const keep = [];
      for (const l of set.sort((p, q) => q.len - p.len)) {
        if (keep.length < 12 && !keep.some(o => Math.abs(o.mid - l.mid) < 5 * k && Math.abs(o.s - l.s) < 0.03)) keep.push(l);
      }
      const end = (i ? w : h) - 1;
      return [...keep, { a: 0, s: 0, mid: 0 }, { a: end, s: 0, mid: end }].sort((p, q) => p.mid - q.mid);
    });
    const meet = (f, t) => { const y = (f.a + f.s * t.a) / (1 - f.s * t.s); return [t.a + t.s * y, y]; };
    const on = (p, q) => {                     // রেখার কত অংশে সত্যিই কিনারা আছে
      let hit = 0;
      for (let t = 0.02; t < 1; t += 0.04) {
        const x = Math.round(p[0] + (q[0] - p[0]) * t), y = Math.round(p[1] + (q[1] - p[1]) * t);
        if (x < 4 || y < 4 || x > w - 5 || y > h - 5 || E[y * w + x]) hit++;
      }
      return hit / 25;
    };
    const out = [];
    flat.forEach((t, i) => flat.slice(i + 1).forEach(b => tall.forEach((l, j) => tall.slice(j + 1).forEach(r => {
      if (b.mid - t.mid < 0.25 * h || r.mid - l.mid < 0.25 * w) return;
      const q = [meet(t, l), meet(t, r), meet(b, r), meet(b, l)];
      if (q.some(([x, y]) => x < -0.12 * w || y < -0.12 * h || x > (1 + 0.12) * w || y > (1 + 0.12) * h)) return;
      if (q.every((p, n) => on(p, q[(n + 1) % 4]) >= 0.3)) out.push([q, 3]);
    }))));
    return out;
  }

  // hull কে চার কোনায় নামানো; চারকোনা আকৃতি না হলে null
  function fourCorners(own, hull, area) {
    const per = cv.arcLength(hull, true);
    for (let e = 0.01; e <= 0.08; e += 0.01) {
      const ap = own(new cv.Mat());
      cv.approxPolyDP(hull, ap, e * per, true);
      if (ap.rows < 4) return null;
      if (ap.rows > 4) continue;
      if (Math.abs(cv.contourArea(ap) / area - 1) > 0.06) return null;
      const p = [0, 1, 2, 3].map(i => [ap.data32S[i * 2], ap.data32S[i * 2 + 1]]);
      // ক্রম: উপর-বাম, উপর-ডান, নিচ-ডান, নিচ-বাম
      const by = f => p.reduce((a, b) => (f(b) < f(a) ? b : a));
      const q = [by(a => a[0] + a[1]), by(a => a[1] - a[0]), by(a => -a[0] - a[1]), by(a => a[0] - a[1])];
      return new Set(q).size === 4 ? q : null;
    }
    return null;
  }

  // রেখার দুই পাশে রং আলাদা হলে তবেই সেটা কাগজের কিনারা। Page এর ভেতরের table/box এ দুই পাশই সাদা,
  // তাই সেগুলো বাদ পড়ে। need: অন্তত কত পাশ ছবিতে দেখা যেতে হবে। ফল 0 (কাগজ নয়) থেকে 1।
  // floor: এর বেশি না হলে ফল কাজে লাগবে না, তাই বোঝা গেলেই থামি।
  function paperEdge(d, w, h, q, need, strict, floor) {
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    let total = 0, seen = 0, weak = 0, dim = 0;
    const fits = [];
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], len = dist(a, b);
      let nx = (b[1] - a[1]) / len, ny = (a[0] - b[0]) / len;
      if (nx * ((a[0] + b[0]) / 2 - cx) + ny * ((a[1] + b[1]) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
      const { diff, lum } = acrossLine(d, w, h, a, b, nx, ny, 0.03);
      if (diff.length < 8) continue;          // এই পাশ ছবির বাইরে চলে গেছে
      const good = diff.filter(v => v >= 11).length / diff.length, c = median(diff);
      if (c < 14) weak++;                   // দুই পাশ একই
      if (median(lum) < -30) dim++;           // ভেতরটাই বেশি অন্ধকার: ছবি বা রঙিন ঘর
      total += Math.min(c, 60) / 60 * good * good;
      fits.push(good);
      seen++;
      if (weak > 1 || dim > 2 || (total + 3 - i) / (seen + 3 - i) <= floor) return 0;
    }
    if (total / seen * 0.7 ** (4 - seen) <= floor) return 0;
    if (seen < need || weak > (seen === 4 ? 1 : 0) || dim > Math.max(0, seen - 2) || ((seen < 3 || strict) && !otherOutside(d, w, h, q))) return 0;
    // আসল কিনারা প্রায় পুরোটা জুড়েই স্পষ্ট, রঙের ছোপ বা ভাঁজের ধার ভাঙা ভাঙা। তাই সবচেয়ে দুর্বল দুই পাশ দেখি।
    // একটি পাশ ঢাকা থাকতে পারে, তখন বাকিগুলো জোরালো আর বাইরের রং আলাদা হতে হবে।
    const [one, two = one] = fits.sort((x, y) => x - y);
    if (one + two < 1.5 && !(two > 0.83 && otherOutside(d, w, h, q))) return 0;
    return total / seen * 0.7 ** (4 - seen);
  }

  // এক-দুই পাশ দেখে সিদ্ধান্ত নিলে page এর ভাঁজ বা ভেতরের ছবিকেও কিনারা মনে হতে পারে।
  // তাই বাইরের বাকি অংশের রং কাগজ থেকে আলাদা কি না মেলাই।
  function otherOutside(d, w, h, q) {
    const inside = [[], [], []], outside = [[], [], []];
    for (let y = 5; y < h; y += 12) for (let x = 5; x < w; x += 12) {
      const isIn = q.every((p, i) => { const z = q[(i + 1) % 4]; return (z[0] - p[0]) * (y - p[1]) - (z[1] - p[1]) * (x - p[0]) >= 0; });
      for (let c = 0; c < 3; c++) (isIn ? inside : outside)[c].push(d[(y * w + x) * 3 + c]);
    }
    const med = a => a.sort((x, y) => x - y)[a.length >> 1];
    return outside[0].length < 8 || Math.max(...[0, 1, 2].map(c => Math.abs(med(inside[c]) - med(outside[c])))) > 35;
  }

  // কাত করে তোলা ছবিতে কাগজ লম্বায় বা চওড়ায় ছোট দেখায়। চার কোনার perspective থেকে আসল
  // চওড়া/উচ্চতা বের করা (Zhang ও He, whiteboard scanning)। নিশ্চিত না হলে null।
  function trueRatio(p, W, H) {
    const [a, b, d, c] = p.map(([x, y]) => [x - W / 2, y - H / 2, 1]);
    const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const k2 = dot(cross(a, d), c) / dot(cross(b, d), c), k3 = dot(cross(a, d), b) / dot(cross(c, d), b);
    const n2 = b.map((v, i) => k2 * v - a[i]), n3 = c.map((v, i) => k3 * v - a[i]);
    const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]), long = Math.max(W, H);
    if (!(f2 > (0.5 * long) ** 2 && f2 < (3 * long) ** 2)) return null;    // অবাস্তব camera
    const len = n => Math.sqrt((n[0] ** 2 + n[1] ** 2) / f2 + n[2] ** 2);
    return len(n2) / len(n3);
  }

  // ---------- ২. কোনা ধরে সোজা আয়তক্ষেত্র বানানো (rot: ঘড়ির কাঁটার দিকে 90° এর গুণিতক) ----------
  // seen দিলে তাতে লেখা হয় page এর কোন অংশ সত্যিই ছবিতে ছিল (255); কোনা ছবির বাইরে গেলে বাকিটা 0
  function flatten(own, src, quad, rot, seen) {
    let p = quad.map(([x, y]) => [x * src.cols, y * src.rows]);
    p = p.map((_, i) => p[(i + 4 - rot) % 4]);
    let w = Math.max(dist(p[0], p[1]), dist(p[3], p[2])), h = Math.max(dist(p[1], p[2]), dist(p[0], p[3]));
    if (quad !== FULL) {
      let r = trueRatio(p, src.cols, src.rows) || w / h;
      for (const a4 of [Math.SQRT2, Math.SQRT1_2]) if (Math.abs(r / a4 - 1) < 0.06) r = a4;   // A4 এর কাছাকাছি হলে ঠিক A4
      for (const legal of [LEGAL, 1 / LEGAL]) if (Math.abs(r / legal - 1) < 0.02) r = legal;      // 5×8 ইঞ্চির খাতা (1.6) যেন না মেলে
      w / h > r ? (h = w / r) : (w = h * r);
    }
    const k = clamp(Math.max(w, h), MIN_LONG, MAX_LONG) / Math.max(w, h);
    w = Math.round(w * k); h = Math.round(h * k);
    const from = own(cv.matFromArray(4, 1, cv.CV_32FC2, p.flat()));
    const to = own(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]));
    const out = own(new cv.Mat());
    if (quad === FULL && !rot) {              // কাটা বা ঘোরানোর কিছু নেই, দ্রুত পথ
      cv.cvtColor(src, out, cv.COLOR_RGBA2RGB);
      if (w !== src.cols || h !== src.rows) cv.resize(out, out, new cv.Size(w, h), 0, 0, cv.INTER_CUBIC);
      if (seen) seen.create(h, w, cv.CV_8U), seen.setTo(new cv.Scalar(255));
      return out;
    }
    const turn = own(cv.getPerspectiveTransform(from, to)), size = new cv.Size(w, h);
    cv.warpPerspective(src, out, turn, size, cv.INTER_CUBIC, cv.BORDER_REPLICATE);
    if (seen) cv.warpPerspective(own(new cv.Mat(src.rows, src.cols, cv.CV_8U, new cv.Scalar(255))), seen, turn, size, cv.INTER_NEAREST, cv.BORDER_CONSTANT, new cv.Scalar(0));
    cv.cvtColor(out, out, cv.COLOR_RGBA2RGB);
    return out;
  }

  // ---------- ৩. কাগজের রং বের করে ছায়া/হলদে ভাব তোলা, সাথে কালো কিনারা ও ছবির জায়গা চেনা ----------
  // sheet: পুরো পাতা, card নয়; card এ punch এর ছিদ্রের মাপ খাটে না, তাই ময়লা খোঁজা হয় না
  function normalise(own, page, sheet = true) {
    const small = shrink(own, page, 500), { cols: w, rows: h } = small, n = w * h;
    cv.medianBlur(small, small, 3);            // রঙিন কাগজের দানা যেন কাগজের রং বদলে না দেয়
    const near = own(new cv.Mat()), wide = own(new cv.Mat());
    cv.morphologyEx(small, near, cv.MORPH_CLOSE, rect(own, 21));   // লেখা মুছে শুধু কাগজ
    cv.morphologyEx(small, wide, cv.MORPH_CLOSE, rect(own, 91));   // বড় ছবি/রঙিন অংশও মুছে শুধু কাগজ
    cv.blur(wide, wide, new cv.Size(45, 45));

    // কালো কিনারা: পাতার ধার ছোঁয়া মোটা কালো অংশ (চিকন table রেখা বাদ)
    const g = own(new cv.Mat());
    cv.cvtColor(small, g, cv.COLOR_RGB2GRAY);
    const paper = Uint8Array.from(g.data).sort()[Math.floor(n * 0.7)];
    const dark = own(new cv.Mat());
    cv.threshold(g, dark, paper * 0.5, 255, cv.THRESH_BINARY_INV);
    cv.copyMakeBorder(dark, dark, 4, 4, 4, 4, cv.BORDER_REPLICATE);
    cv.morphologyEx(dark, dark, cv.MORPH_OPEN, rect(own, 4));
    const inner = own(dark.roi(new cv.Rect(4, 4, w, h)).clone());
    const labels = own(new cv.Mat());
    cv.connectedComponents(inner, labels);
    const edge = own(cv.Mat.zeros(h, w, cv.CV_8U)), L = labels.data32S, touch = new Set();
    for (let x = 0; x < w; x++) { touch.add(L[x]); touch.add(L[n - w + x]); }
    for (let y = 0; y < h; y++) { touch.add(L[y * w]); touch.add(L[y * w + w - 1]); }
    touch.delete(0);
    const band = 0.15 * Math.min(w, h), E = edge.data;
    for (let i = 0; i < n; i++) {
      const x = i % w, y = (i / w) | 0;
      if (touch.has(L[i]) && Math.min(x, y, w - 1 - x, h - 1 - y) < band) E[i] = 255;
    }
    cv.dilate(edge, edge, rect(own, 7));

    // ছবি, logo, রঙিন ঘর: কাগজের তুলনায় খুব গাঢ় বা আলাদা রঙের বড় জায়গা। এগুলো সাদা করা যাবে না।
    const photo = own(cv.Mat.zeros(h, w, cv.CV_8U)), grey = own(cv.Mat.zeros(h, w, cv.CV_8U));
    for (let i = 0, a = near.data, b = wide.data, e = edge.data, p = photo.data, q = grey.data; i < n; i++) {
      if (e[i]) continue;
      const r = a[i * 3] / b[i * 3], gg = a[i * 3 + 1] / b[i * 3 + 1], bl = a[i * 3 + 2] / b[i * 3 + 2];
      if (Math.max(r, gg, bl) < 0.45 || Math.max(r, gg, bl) - Math.min(r, gg, bl) > 0.13) p[i] = 255;
      if (Math.max(r, gg, bl) < 0.88) q[i] = 255;
    }
    cv.morphologyEx(photo, photo, cv.MORPH_CLOSE, rect(own, 9));
    const blobs = own(new cv.MatVector()), greyBlobs = own(new cv.MatVector());
    cv.findContours(photo, blobs, own(new cv.Mat()), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    cv.findContours(grey, greyBlobs, own(new cv.Mat()), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    photo.setTo(new cv.Scalar(0));
    // ছবি/logo র ধার তীক্ষ্ণ, ভেতরে গাঢ় অংশ থাকে বা জায়গাটা পুরো চারকোনা। ছায়া, চায়ের দাগ ও রঙের ছোপ এমন হয় না।
    const flat = own(new cv.Mat()), slope = own(new cv.Mat());
    cv.cvtColor(near, flat, cv.COLOR_RGB2GRAY);
    cv.morphologyEx(flat, slope, cv.MORPH_GRADIENT, rect(own, 3));
    const isPhoto = (list, i, area, box) => {
      const inside = own(cv.Mat.zeros(h, w, cv.CV_8U)), ring = own(new cv.Mat());
      cv.drawContours(inside, list, i, new cv.Scalar(255), -1);
      cv.morphologyEx(inside, ring, cv.MORPH_GRADIENT, rect(own, 5));
      let all = 0, dark = 0;
      for (let j = 0, m = inside.data, f = flat.data; j < n; j++) if (m[j]) { all++; if (f[j] < paper * 0.55) dark++; }
      return cv.mean(slope, ring)[0] > 0.1 * paper && (dark > 0.08 * all || area > 0.9 * box);
    };
    const keep = (list, minArea, minFill, inside) => {
      for (let i = 0; i < list.size(); i++) {
        const c = own(list.get(i)), area = cv.contourArea(c), { x, y, width, height } = cv.boundingRect(c);
        if (area < minArea * n || area < minFill * width * height) continue;
        if (inside && (x < 3 || y < 3 || x + width > w - 3 || y + height > h - 3)) continue;
        // ধার ছোঁয়া সরু জিনিস ছবি নয়, পাতার ধারের ময়লা (সুতা, ক্লিপ, পাশের কাগজ)
        if ((x < 3 || x + width > w - 3) && width < 0.09 * h || (y < 3 || y + height > h - 3) && height < 0.09 * h && width < 0.5 * w) continue;
        if (!isPhoto(list, i, area, width * height)) continue;
        cv.rectangle(photo, new cv.Point(x - 2, y - 2), new cv.Point(x + width + 1, y + height + 1), new cv.Scalar(255), -1);
      }
    };
    keep(blobs, 0.002, 0.5, false);
    keep(greyBlobs, 0.006, 0.8, true);        // হালকা সাদা-কালো ছবি: চারকোনা ও page এর ভেতরে; ছায়া এমন হয় না

    // যেসব জায়গায় কাগজ দেখা যায় না, সেখানে পাশের কাগজের রং দিয়ে ভরাট
    const hole = own(new cv.Mat()), bg = own(new cv.Mat());
    cv.bitwise_or(edge, photo, hole);
    cv.inpaint(near, hole, bg, 3, cv.INPAINT_TELEA);
    cv.medianBlur(bg, bg, 5);
    cv.GaussianBlur(bg, bg, new cv.Size(0, 0), 1.2);

    const light = lightMap(own, bg), full = page.size();
    cv.resize(light, light, full, 0, 0, cv.INTER_LINEAR);
    cv.resize(bg, bg, full, 0, 0, cv.INTER_LINEAR);
    cv.resize(edge, edge, full, 0, 0, cv.INTER_LINEAR);
    cv.threshold(edge, edge, 127, 255, cv.THRESH_BINARY);   // ধারটা মসৃণ, খাঁজকাটা নয়
    cv.resize(photo, photo, full, 0, 0, cv.INTER_NEAREST);
    // lum: কাগজের তুলনায় কত উজ্জ্বল (কাগজ = 255)। নীল বা গোলাপি কাগজেও কালি চিনতে এটাই নির্ভরযোগ্য,
    // কারণ এক একটা রঙে দানা অনেক বেশি থাকে।
    const lum = own(new cv.Mat()), base = own(new cv.Mat());
    cv.cvtColor(page, lum, cv.COLOR_RGB2GRAY);
    cv.cvtColor(bg, base, cv.COLOR_RGB2GRAY);
    cv.divide(lum, base, lum, 255);
    const rgb = own(new cv.MatVector()), green = own(new cv.Mat());   // রঙিন সিল উজ্জ্বলতায় ফ্যাকাশে, কিন্তু সবুজ অংশে স্পষ্ট; দুটোর গাঢ়টা নিই
    cv.divide(page, bg, green, 255);
    cv.split(green, rgb);
    cv.min(lum, own(rgb.get(1)), lum);
    lum.setTo(new cv.Scalar(255), edge);
    if (sheet) cv.bitwise_or(edge, dirt(own, lum), edge);
    bg.copyTo(page, edge);                    // ময়লার জায়গায় সাদা নয়, পাশের কাগজের রং বসে
    cv.divide(page, light, page, PAPER);
    return { photo, lum };
  }

  // আলোর মান: এটা দিয়ে ভাগ করলে ছায়া হালকা হয় আর কাগজ উজ্জ্বল হয়, কিন্তু রঙিন কাগজ রঙিনই থাকে।
  // তিন রঙে একই ভাগ হয়; শুধু সাদা কাগজের ওপর বাতির হলদে/নীলচে আভা থাকলে সেটুকু তোলা হয়।
  function lightMap(own, bg) {
    const d = bg.data.slice(), n = d.length / 3, tops = new Uint8Array(n);
    for (let i = 0; i < n; i++) tops[i] = Math.max(d[i * 3], d[i * 3 + 1], d[i * 3 + 2]);
    const mid = c => Uint8Array.from({ length: n }, (_, i) => d[i * 3 + c]).sort()[n >> 1];
    const paper = [mid(0), mid(1), mid(2)], top = Math.max(...paper, 1), level = clamp(tops.slice().sort()[Math.floor(n * 0.7)], 60, 240);   // প্রায় কালো ছবি যেন জোর করে সাদা না হয়
    const tint = 1 - Math.min(...paper) / top, warm = paper[0] >= paper[1] && paper[1] >= paper[2];
    const lamp = clamp(((warm ? 0.34 : 0.18) - tint) / 0.1, 0, 1);       // ১ = বাতির আভা, ০ = কাগজটাই রঙিন
    const cast = paper.map(v => 1 - lamp * (1 - v / top));
    const lit = Float32Array.from({ length: 256 }, (_, v) => level * Math.max(v / level, 0.25) ** UNSHADE);
    const out = own(new cv.Mat(bg.rows, bg.cols, cv.CV_8UC3)), o = out.data;   // clone() আলাদা কপি দেয় না, লিখলে bg-ও বদলে যেত
    for (let i = 0; i < n; i++) {
      // জানালা ও বাতির আলো মিশলে কাগজের এক দিক নীলচে, আরেক দিক গোলাপি হয়: পুরো page এর রং থেকে এতটুকু সরে গেলে সেটাও আলো। এর বেশি হলে সত্যিই রঙিন ঘর।
      const tone = [0, 1, 2].map(c => d[i * 3 + c] / Math.max(tops[i], 1)), off = Math.max(...tone.map((v, c) => Math.abs(v - paper[c] / top)));
      const same = lamp * clamp((0.09 - off) / 0.03, 0, 1);
      for (let c = 0; c < 3; c++) o[i * 3 + c] = clamp(Math.round(lit[tops[i]] * (cast[c] + (tone[c] - cast[c]) * same)), 1, 255);
    }
    cv.GaussianBlur(out, out, new cv.Size(0, 0), 3);   // ঘরের ধাপগুলো যেন কাগজে না দেখা যায়
    return out;
  }

  // ---------- ৪. লেখার লাইন দেখে কত ডিগ্রি কাত তা বের করা ----------
  function skewAngle(page) {
    return scope(own => {
      const g = shrink(own, page, 1000), xs = [], ys = [];
      const { cols: w, rows: h, data } = g;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
        if (data[i] < 170) { xs.push(x - w / 2); ys.push(y - h / 2); }
      }
      if (xs.length < 400) return 0;
      // ঠিক কোণে লেখার লাইনগুলো সবচেয়ে স্পষ্ট আলাদা হয় (শোয়ানো page এর জন্য কলামও দেখি)
      const size = Math.ceil(Math.hypot(w, h)) + 4, mid = size / 2;
      const score = deg => {
        const s = Math.sin(deg * Math.PI / 180), c = Math.cos(deg * Math.PI / 180);
        const rows = new Float64Array(size), cols = new Float64Array(size);
        for (let i = 0; i < xs.length; i++) {
          rows[(ys[i] * c - xs[i] * s + mid) | 0]++;
          cols[(xs[i] * c + ys[i] * s + mid) | 0]++;
        }
        const sharp = a => a.reduce((t, v, i) => t + (i ? (v - a[i - 1]) ** 2 : 0), 0);
        return Math.max(sharp(rows), sharp(cols));
      };
      const zero = score(0);
      let best = 0, top = zero;
      const look = (from, to, step) => {
        for (let d = from; d <= to + 1e-9; d += step) { const v = score(d); if (v > top) { top = v; best = d; } }
      };
      look(-12, 12, 0.5);
      look(best - 0.5, best + 0.5, 0.05);
      return top > zero * 1.05 && Math.abs(best) >= 0.1 ? best : 0;
    });
  }

  // ---------- ৪ক. বাঁকা পাতা সোজা করা (Magic Pro এর মতো) ----------
  // কাগজের কোনা ঠিক না মিললে বা পাতা ফুলে থাকলে শুধু ঘোরালে table বাঁকাই থাকে। তাই লেখার লাইন ও table এর রেখা খুঁজে
  // পাতার ওপর জালের মতো ঘর বসাই, আর প্রতি ঘর এতটুকু সরাই যাতে শোয়ানো রেখা শোয়ানো, খাড়া রেখা খাড়া হয়।
  const FIT = 1200, CELL = 75;                 // মাপার কপির লম্বা দিক (A4 এ ১ মিমি ≈ ৪ px); জালের ঘর

  // জালের মান f, (x, y) জায়গায়; জালের বাইরে একই ঢালে এগোয়
  function meshAt(f, nx, ny, x, y) {
    const i = clamp(Math.floor(x / CELL), 0, nx - 2), j = clamp(Math.floor(y / CELL), 0, ny - 2), a = x / CELL - i, b = y / CELL - j, n = j * nx + i;
    return (1 - b) * ((1 - a) * f[n] + a * f[n + 1]) + b * ((1 - a) * f[n + nx] + a * f[n + nx + 1]);
  }

  // জাল ধরে ছবি টানা; layers: একই মাপের [ছবি, INTER, BORDER]। পুরো map বড়, তাই কয়েক সারি করে
  const warp = ({ X, Y, nx, ny, w, h }, ...layers) => scope(own => {
    const { cols: W, rows: H } = layers[0][0], kx = W / w, ky = H / h, ROWS = 256;
    const from = layers.map(([m]) => { const c = own(new cv.Mat()); m.copyTo(c); return c; });
    const none = own(new cv.Mat()), at = Array.from({ length: W }, (_, x) => { const u = ((x + 0.5) / kx - 0.5) / CELL, i = clamp(Math.floor(u), 0, nx - 2); return [i, u - i]; });
    for (let top = 0; top < H; top += ROWS) {
      const n = Math.min(ROWS, H - top), map = new cv.Mat(n, W, cv.CV_32FC2), D = map.data32F;
      for (let y = 0, o = 0; y < n; y++) {
        const v = ((top + y + 0.5) / ky - 0.5) / CELL, j = clamp(Math.floor(v), 0, ny - 2), b = v - j;
        const row = F => Array.from({ length: nx }, (_, i) => (1 - b) * F[j * nx + i] + b * F[(j + 1) * nx + i]), px = row(X), py = row(Y);
        for (let x = 0; x < W; x++) {
          const [i, a] = at[x];
          D[o++] = (px[i] + a * (px[i + 1] - px[i]) + 0.5) * kx - 0.5;
          D[o++] = (py[i] + a * (py[i + 1] - py[i]) + 0.5) * ky - 0.5;
        }
      }
      layers.forEach(([m, how, border], i) => {
        const part = new cv.Mat(), to = m.roi(new cv.Rect(0, top, W, n));
        cv.remap(from[i], part, map, none, how, border, new cv.Scalar(0));
        part.copyTo(to);
        part.delete(); to.delete();
      });
      map.delete();
    }
  });

  // শোয়ানো রেখা ও লেখার লাইন: প্রতিটি [{ x, y }...] বিন্দু, ৮ px পর পর। text: ইংরেজির মতো মাত্রা ছাড়া লেখার লাইনও
  function findLines(own, ink, text) {
    const lines = [];
    const collect = (parts, shortest, thick, trust) => {
      const joined = own(new cv.Mat()), L = own(new cv.Mat()), S = own(new cv.Mat());
      sweep(parts, joined, 61, 1, true);           // একই লাইনের শব্দগুলো জোড়া
      const count = cv.connectedComponentsWithStats(joined, L, S, own(new cv.Mat())), at = L.data32S, on = parts.data, w = parts.cols;
      for (let c = 1; c < count; c++) {
        const [x0, y0, cw, ch] = S.intPtr(c), pts = [];
        if (cw < shortest || ch > cw / 2) continue;
        for (let x = x0; x + 8 <= x0 + cw; x += 8) {
          let sum = 0, n = 0, lo = 1e9, hi = 0;
          for (let y = y0; y < y0 + ch; y++) for (let i = x; i < x + 8; i++) {
            if (on[y * w + i] && at[y * w + i] === c) { sum += y; n++; lo = Math.min(lo, y); hi = Math.max(hi, y); }
          }
          if (n >= 16 && hi - lo < thick) pts.push({ x: x + 3.5, y: sum / n });
        }
        if (pts.length * 8 > shortest * 0.6) lines.push({ pts, trust, from: x0, to: x0 + cw });
      }
    };
    const rules = own(new cv.Mat()), bars = own(new cv.Mat());
    cv.dilate(ink, rules, rect(own, 1, 3));                                       // কাত রেখাও যেন টানা থাকে
    sweep(rules, rules, text ? 25 : 33, 1);    // table এর রেখা ও বাংলার মাত্রা
    collect(rules, 50, 10, 1);
    if (text) {
      sweep(ink, bars, 9, 1, true);
      sweep(bars, bars, 25, 1);
      collect(bars, 120, 26, 0.2);
    }
    return lines;
  }

  // লেখার বাম ও ডান margin: বেশির ভাগ লাইনের মাথা এক রেখায় থাকলে সেটাও খাড়া রেখা (table ছাড়া চিঠিতে এটাই ভরসা)
  function margins(lines, h) {
    const out = [], bars = lines.filter(l => l.trust < 1);
    for (const [end, k] of [['from', 0], ['to', -1]]) {
      const ends = bars.map(l => ({ x: l.pts.at(k).y, y: l[end] }));                // x, y উল্টানো, যেমন level চায়
      let best = [];
      for (const p of ends) for (const q of ends) {
        const s = (q.y - p.y) / (q.x - p.x), off = e => Math.abs(e.y - p.y - s * (e.x - p.x));
        if (q.x - p.x < 0.2 * h || Math.abs(s) > 0.15) continue;
        const on = ends.filter(e => off(e) < 4);
        if (on.length > best.length && on.length > 5 && on.length > 0.6 * ends.filter(e => off(e) < 60).length) best = on;
      }
      if (best.length) out.push({ pts: best, trust: 1, margin: true });
    }
    return out;
  }

  // জালের প্রতি বিন্দুতে কতটা সরালে সব লাইন সমান হয় (least squares)। জাল সহজে মোচড়ায় না, আর যে লাইন বাকিদের সাথে মেলে না তার কথা কমে যায়।
  function level(own, lines, nx, ny, stiff, least) {
    const N = nx * ny, base = new Float64Array(N * N), long = l => (l.margin ? l.pts.at(-1).x - l.pts[0].x : l.pts.length * 8);
    if (lines.length < 3 && !lines.some(l => l.margin) || lines.reduce((s, l) => s + Math.abs(long(l)), 0) < least) return null;
    const bend = (...p) => { for (const [i, a] of p) for (const [j, b] of p) base[i * N + j] += stiff * a * b; };
    for (let j = 0, i = 0; j < ny; j++) for (let k = 0; k < nx; k++, i++) {
      base[i * N + i] += 0.01;
      if (k > 0 && k < nx - 1) bend([i - 1, 1], [i, -2], [i + 1, 1]);
      if (j > 0 && j < ny - 1) bend([i - nx, 1], [i, -2], [i + nx, 1]);
      if (k && j) bend([i, 1.4], [i - 1, -1.4], [i - nx, -1.4], [i - nx - 1, 1.4]);
    }
    const all = lines.map(({ pts, trust }) => {
      const mid = pts.reduce((s, p) => s + p.y, 0) / pts.length, mean = new Map();
      const rows = pts.map(({ x, y }) => {
        const i = clamp(Math.floor(x / CELL), 0, nx - 2), j = clamp(Math.floor(y / CELL), 0, ny - 2), a = x / CELL - i, b = y / CELL - j, n = j * nx + i;
        const r = [[n, (1 - a) * (1 - b)], [n + 1, a * (1 - b)], [n + nx, (1 - a) * b], [n + nx + 1, a * b]];
        for (const [k, v] of r) mean.set(k, (mean.get(k) || 0) + v / pts.length);
        return { r, y: y - mid };
      });
      return { rows, mean: [...mean], trust, off: 0 };
    });
    let f;
    for (const slack of [0, 6, 3, 2, 1.5]) {
      const A = base.slice(), B = new Float64Array(N);
      for (const { rows, mean, trust, off } of all) {
        const t = slack ? trust / (1 + (off / slack) ** 2) ** 2 : trust, m = t * rows.length;
        for (const { r, y } of rows) for (const [i, a] of r) {
          B[i] -= t * a * y;
          for (const [j, b] of r) A[i * N + j] += t * a * b;
        }
        for (const [i, a] of mean) for (const [j, b] of mean) A[i * N + j] -= m * a * b;
      }
      const X = own(new cv.Mat());
      cv.solve(own(cv.matFromArray(N, N, cv.CV_64F, A)), own(cv.matFromArray(N, 1, cv.CV_64F, B)), X, cv.DECOMP_CHOLESKY);
      f = X.data64F.slice();
      for (const l of all) {
        const mid = l.mean.reduce((s, [k, v]) => s + v * f[k], 0);
        l.off = Math.sqrt(l.rows.reduce((s, { r, y }) => s + (y + r.reduce((q, [k, v]) => q + v * f[k], 0) - mid) ** 2, 0) / l.rows.length);
      }
    }
    let good = 0, sum = 0;
    lines.forEach((l, i) => { const n = Math.abs(long(l)) * l.trust; sum += n; if (all[i].off < 2) good += n; });
    return good > 0.6 * sum ? f : null;        // বেশির ভাগ লাইন না মিললে (হাতের লেখা, নকশা) টানাটানি নয়
  }

  // ফল: জাল, যার প্রতি বিন্দুতে মূল ছবির কোন জায়গা আসবে; বদলানোর কিছু না থাকলে null
  function straighten(lum, deg) {
    return scope(own => {
      const g = shrink(own, lum, FIT), { cols: w, rows: h } = g, nx = Math.ceil(w / CELL) + 1, ny = Math.ceil(h / CELL) + 1;
      const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), cx = w / 2, cy = h / 2;
      const node = fn => Float64Array.from({ length: nx * ny }, (_, i) => fn((i % nx) * CELL, Math.floor(i / nx) * CELL, i));
      const mesh = { nx, ny, w, h, X: node((x, y) => cx + c * (x - cx) - s * (y - cy)), Y: node((x, y) => cy + s * (x - cx) + c * (y - cy)) };
      const flat = { ...mesh };
      for (let pass = 0; pass < 2; pass++) {
        const now = own(new cv.Mat()), ink = own(new cv.Mat()), side = own(new cv.Mat());
        cv.bitwise_not(g, now);
        warp(mesh, [now, cv.INTER_LINEAR, cv.BORDER_CONSTANT]);
        cv.morphologyEx(now, ink, cv.MORPH_TOPHAT, rect(own, 15));                // আশপাশের চেয়ে গাঢ় সরু জিনিস; ধূসর ঘর নয়
        cv.threshold(ink, ink, 50, 255, cv.THRESH_BINARY);
        cv.transpose(ink, side);
        const text = findLines(own, ink, true), down = level(own, text, nx, ny, 0.3, 2 * w);
        const across = level(own, [...findLines(own, side, false), ...margins(text, h)], ny, nx, 0.3, 0.2 * h);
        if (!down && !across) break;
        // খাড়া কিছু না থাকলে লেখার লাইন গড়ে যতটা ঘুরল, পাতাও ততটা ঘোরে
        const turn = down && !across ? median(Array.from(down, (v, i) => (i % nx ? (v - down[i - 1]) / CELL : NaN)).filter(v => v === v)) : 0;
        const { X, Y } = mesh, dy = i => (down ? down[i] : 0);
        const dx = i => (across ? across[(i % nx) * ny + Math.floor(i / nx)] : -turn * (Math.floor(i / nx) * CELL - cy));
        mesh.X = node((x, y, i) => meshAt(X, nx, ny, x - dx(i), y - dy(i)));
        mesh.Y = node((x, y, i) => meshAt(Y, nx, ny, x - dx(i), y - dy(i)));
        if (Math.max(...X.map((_, i) => Math.hypot(dx(i), dy(i)))) < 1) break;     // আর তেমন কিছু বাকি নেই
      }
      let most = 0;
      mesh.X.forEach((x, i) => { most = Math.max(most, Math.hypot(x - flat.X[i], mesh.Y[i] - flat.Y[i])); });
      if (most < 0.002 * FIT) return deg ? flat : null;
      return mesh;
    });
  }

  // ---------- ৫. Magic Pro: কাগজ সাদা, কালি গাঢ় ও ধারালো, রং উজ্জ্বল ----------
  // কোনো pixel "কাগজ" ধরে নিয়ে মুছে ফেলা হয় না, সবটাই একটানা curve। তাই হালকা লেখা, ধূসর ঘর, রঙিন কাগজ, সিল আর ছবি থাকে।
  const PAPER = 236, WHITE = 222, UNSHADE = 0.9;   // আলো ঠিক করার পর কাগজের মান; যেখান থেকে একদম সাদা (কাগজের দানা এর ওপরে থাকে); ছায়ার কতটা তোলা হবে

  // লেখার ধার কত তীক্ষ্ণ: পাশাপাশি pixel এ রং যত বদলায় ÷ ওই জায়গার মোট বদল। Focus ছাড়া তোলা ছবিতে ধার ছড়িয়ে যায়।
  function isBlurry(own, lum) {
    const g = own(new cv.Mat()), step = own(new cv.Mat()), all = own(new cv.Mat()), k = rect(own, 15), sharp = [];
    cv.blur(lum, g, new cv.Size(3, 3));
    cv.morphologyEx(g, step, cv.MORPH_GRADIENT, rect(own, 3));
    cv.dilate(step, step, k);
    cv.morphologyEx(g, all, cv.MORPH_GRADIENT, k);
    for (let i = 0, s = step.data, a = all.data; i < a.length; i += 7) if (a[i] > 40) sharp.push(s[i] / a[i]);
    if (sharp.length * 7 < 0.005 * lum.rows * lum.cols) return false;    // লেখা প্রায় নেই, বলার উপায় নেই
    return Float32Array.from(sharp).sort()[sharp.length >> 2] < 0.56;   // নমুনায় ধারালো ছবি ০.৬৩ থেকে ০.৭৯, ঝাপসা ০.৩৫ থেকে ০.৫০
  }

  // Camera র এক টুকরা ছবি ঝাপসা কি না (কাগজের মান ২৫৫ এ এনে, যেমন isBlurry চায়)
  const blurry = image => scope(own => {
    const g = own(new cv.Mat());
    cv.cvtColor(own(cv.matFromImageData(image)), g, cv.COLOR_RGBA2GRAY);
    g.convertTo(g, -1, 255 / Math.max(rank(g.data, 0.9), 1), 0);
    return isBlurry(own, g);
  });

  // জায়গায় জায়গায় কালি কতটা গাঢ়: focus এর বাইরে বা কম আলোয় পড়া লাইনের কালি বাকিদের চেয়ে হালকা ওঠে, একই মাপে সেগুলো ফ্যাকাশে থেকে যায়।
  function localInk(own, sharp, around, photo, w, h, black) {
    const cell = Math.round(Math.max(w, h) / 30), nx = Math.ceil(w / cell), ny = Math.ceil(h / cell), seen = Array.from({ length: nx * ny }, () => new Uint32Array(256));
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (!photo[i] && around[i] - sharp[i] > 40) seen[Math.floor(y / cell) * nx + Math.floor(x / cell)][sharp[i]]++;
    const map = own(new cv.Mat(ny, nx, cv.CV_8U)), out = own(new cv.Mat());
    seen.forEach((bins, c) => {
      const all = bins.reduce((s, v) => s + v, 0);
      let v = 0;
      for (let part = 0; v < 255 && (part += bins[v]) < all * 0.4;) v++;
      map.data[c] = all < 0.004 * cell * cell ? black : clamp(v, black, Math.min(black + 70, 165));     // কালির চেয়ে অনেক হালকা কিছু (উল্টো পিঠের লেখা) কালো হবে না
    });
    cv.resize(map, out, new cv.Size(w, h), 0, 0, cv.INTER_LINEAR);
    return out.data;
  }

  function magic(own, page, photo, blurry) {
    const w = page.cols, h = page.rows, n = w * h, top = own(new cv.Mat(h, w, cv.CV_8U)), soft = own(new cv.Mat()), wide = own(new cv.Mat());
    cv.blur(page, page, new cv.Size(3, 3));   // রঙের দানা কমে; ধার আসে নিচের top থেকে
    let d = page.data, v = top.data;
    for (let i = 0, j = 0; i < n; i++, j += 3) v[i] = Math.max(d[j], d[j + 1], d[j + 2]);
    const near = blurry ? 19 : 7, gain = blurry ? 1.3 : 0.9;             // ধার যত ছড়ানো, তত চওড়া জায়গা ধরে ধারালো করা
    cv.blur(top, soft, new cv.Size(near, near));
    cv.blur(top, wide, new cv.Size(41, 41));

    // এই page এর কালি কতটা গাঢ়: সেটাকেই প্রায় কালো ধরা হয়। আশপাশের চেয়ে গাঢ় হলে তবেই কালি, তাই ধূসর ঘর গোনায় আসে না।
    const seen = new Uint32Array(256), s = soft.data, sharp = new Uint8Array(n);
    let a = wide.data, ph = photo.data;
    d = page.data; v = top.data;
    let sum = 0, black = 0;
    for (let i = 0; i < n; i++) {
      const edge = v[i] - s[i], at = sharp[i] = clamp(Math.round(v[i] + gain * edge * clamp((Math.abs(edge) - 3) / 5, 0, 1)), 0, 255);   // দানা ধারালো হয় না
      if (!ph[i] && a[i] - at > 25) { seen[at]++; sum++; }
    }
    for (let part = 0; black < 150 && (part += seen[black]) < sum * 0.3;) black++;
    black = sum > n * 0.001 ? clamp(black, 5, 150) : 40;
    const curve = (b, bend) => Float32Array.from({ length: 256 }, (_, x) => 255 * clamp((x - b) / (WHITE - b), 0, 1) ** bend);
    const text = curve(black, 1.25), bold = localInk(own, sharp, a, ph, w, h, black), picture = curve(Math.min(black, 80) / 2, 1), colour = curve(black / 4, 0.95);
    d = page.data; v = top.data; a = wide.data; ph = photo.data;             // localInk নতুন Mat বানায়, তাই আবার নেওয়া
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const old = v[i], at = sharp[i], gap = old - Math.min(d[j], d[j + 1], d[j + 2]);
      let to = (ph[i] ? picture : text)[at];
      // আশপাশের চেয়ে গাঢ় হলে তবেই কালি: সেটুকু প্রায় কালো ও একটু মোটা হয়। কাগজ, ধূসর ঘর আর উল্টো পিঠের হালকা লেখা আগের মতোই থাকে।
      const ink = ph[i] ? 0 : clamp((a[i] - at - 25) / 30, 0, 1);
      if (ink) { const b = bold[i]; to += (Math.min(to, 255 * clamp((at - b) / (WHITE - b), 0, 1) ** 1.9) - to) * ink; }
      if (!ph[i] && gap > 20) to += (colour[at] - to) * Math.min(1, (gap - 20) / 30);   // রঙিন কালি ও সিল কালচে না হয়ে উজ্জ্বল থাকে
      // দানার রং কমে, কালি ও সিলের রং বাড়ে; কোনো রং ০ এর নিচে নামলে Uint8 এ ঘুরে সাদা হয়ে যেত, তাই সীমা
      const more = gap ? Math.min((gap < 40 ? 0.6 + gap / 66 : 1.3) * to / old, to / gap) : 0;
      d[j] = to - (old - d[j]) * more;
      d[j + 1] = to - (old - d[j + 1]) * more;
      d[j + 2] = to - (old - d[j + 2]) * more;
    }
  }

  // কাগজের রং: বেশির ভাগ জায়গার রং
  function paperColour({ data: d }) {
    return [0, 1, 2].map(c => {
      const some = new Uint8Array(Math.ceil(d.length / 291));
      for (let i = 0; i < some.length; i++) some[i] = d[i * 291 + c];
      return some.sort()[some.length >> 1];
    });
  }

  // ছবির বাইরের অংশে ধারের pixel টানা দাগ হয়ে থাকে, সেখানে কাগজের রং বসানো
  function fillOutside(own, page, seen) {
    const out = own(new cv.Mat());
    cv.threshold(seen, out, 254, 255, cv.THRESH_BINARY_INV);
    cv.dilate(out, out, rect(own, 7));
    page.setTo(new cv.Scalar(...paperColour(page), 0), out);
  }

  // Punch এর ছিদ্র: ধারের কাছে ৩.৫-৯ মিমি এর নিরেট গোল জায়গা। কাছাকাছি একই রকম কয়েকটি থাকলে ভরাট করা গোল ঘর, তাই থাকবে।
  // চারপাশে পরিষ্কার কাগজ না থাকলে (file clip, ফিতা) ভরাট করলে গোল দাগ দেখা যায়, তাই সেটাও থাকবে।
  function punchHoles(own, ink, lum, mm) {
    const w = ink.cols, h = ink.rows, out = own(cv.Mat.zeros(h, w, cv.CV_8U)), solid = own(new cv.Mat()), S = own(new cv.Mat()), found = [];
    cv.morphologyEx(ink, solid, cv.MORPH_OPEN, rect(own, Math.round(2.2 * mm) | 1));   // অক্ষর আর রেখা মুছে শুধু মোটা জায়গা থাকে
    const count = cv.connectedComponentsWithStats(ink, own(new cv.Mat()), S, own(new cv.Mat()));
    for (let c = 1; c < count; c++) {
      const [x, y, cw, ch, area] = S.intPtr(c), big = Math.max(cw, ch), p = [x + cw / 2, y + ch / 2];
      const side = Math.min(p[0], p[1], w - p[0], h - p[1]);
      if (big > 3.5 * mm && big < 9 * mm && Math.min(cw, ch) > 0.65 * big && area > 0.6 * cw * ch && side < 28 * mm &&
        solid.ucharPtr(p[1] | 0, p[0] | 0)[0]) found.push({ p, big });
    }
    const clean = ({ p, big }) => {
      let all = 0, bad = 0;
      for (let t = 0; t < 6.28; t += 0.05) for (const r of [big / 2 + 1.6 * mm, big / 2 + 2.4 * mm]) {
        const x = Math.round(p[0] + r * Math.cos(t)), y = Math.round(p[1] + r * Math.sin(t));
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        all++;
        if (lum.data[y * w + x] < 215) bad++;
      }
      return bad < 0.15 * all;
    };
    for (const { p, big } of found.filter(clean)) {
      if (found.filter(o => dist(o.p, p) < 40 * mm).length < 3) cv.circle(out, new cv.Point(p[0], p[1]), Math.round(big / 2 + 1.3 * mm), new cv.Scalar(255), -1);
    }
    return out;
  }

  // ---------- ৬. কাগজের জিনিস নয় এমন ময়লা: punch এর ছিদ্র আর কোনার staple pin। ফল: সেখানে 255 ----------
  function dirt(own, lum) {
    const w = lum.cols, h = lum.rows, mm = Math.max(w, h) / 297, ink = own(new cv.Mat()), fat = own(new cv.Mat());
    cv.blur(lum, ink, new cv.Size(3, 3));
    cv.threshold(ink, ink, 205, 255, cv.THRESH_BINARY_INV);
    const out = punchHoles(own, ink, lum, mm), S = own(new cv.Mat()), labels = own(new cv.Mat()), groups = own(new cv.Mat());
    cv.dilate(ink, fat, rect(own, Math.round(2.3 * mm) | 1));
    const count = cv.connectedComponentsWithStats(ink, labels, S, own(new cv.Mat()));
    cv.connectedComponents(fat, groups);
    const L = labels.data32S, G = groups.data32S, near = 28 * mm, lines = [], members = new Map(), strip = new Uint8Array(count);
    for (let c = 1; c < count; c++) {
      const [x, y, cw, ch, area] = S.intPtr(c), cx = x + cw / 2, cy = y + ch / 2;
      // ধার ছোঁয়া সরু ফালি: পাশের টেবিল বা নিচের কাগজ
      if (Math.min(x, y, w - x - cw, h - y - ch) < 0.7 * mm && Math.min(x + cw, y + ch, w - x, h - y) < 5 * mm) strip[c] = 255;
      if (area < 4 || Math.min(cx, w - cx) > near || Math.min(cy, h - cy) > near) continue;
      let xy = 0, xx = 0, yy = 0, at = 0;
      for (let j = y; j < y + ch; j++) for (let i = x; i < x + cw; i++) {
        if (L[j * w + i] === c) { at = j * w + i; xx += (i - cx) ** 2; yy += (j - cy) ** 2; xy += (i - cx) * (j - cy); }
      }
      members.set(G[at], (members.get(G[at]) || 0) + 1);
      // একা, সোজা, কোনাকুনি রেখা: staple pin
      if (Math.min(cw, ch) > 1.5 * mm && Math.max(cw, ch) < 3 * Math.min(cw, ch) && Math.abs(xy) > 0.96 * Math.sqrt(xx * yy)) lines.push([G[at], x, y, cw, ch]);
    }
    for (let i = 0, o = out.data; i < o.length; i++) if (strip[L[i]]) o[i] = 255;
    cv.dilate(out, out, rect(own, 5));
    for (const [g, x, y, cw, ch] of lines) {
      const m = Math.round(0.8 * mm);
      if (members.get(g) < 3) cv.rectangle(out, new cv.Point(x - m, y - m), new cv.Point(x + cw + m, y + ch + m), new cv.Scalar(255), -1);
    }
    return out;
  }

  // ---------- ৬ক. ধারে লাগানো file clip (punch এর ফিতা বা "zip") ----------
  // Clip সাদা হলেও তার ছায়া আর ধারের দাগ ছবিতে ওঠে। lum: সোজা করা পাতার বাম ধারের ফালি; mm: এক মিমি কত px।
  // ফল: wipe = কাগজের রঙে ভরতে হবে (লেখার margin এর বাইরে); even = লেখার ওপর পড়া ছায়া, শুধু হালকা হবে। Clip না থাকলে null।
  function findClip(own, lum, mm) {
    const w = lum.cols, h = lum.rows, px = v => Math.max(1, Math.round(v * mm)), mat = () => own(new cv.Mat());
    const marks = mat(), dark = mat(), thick = mat(), across = mat(), down = mat(), shade = mat(), none = mat();
    cv.blur(lum, marks, new cv.Size(3, 3));
    cv.threshold(marks, marks, 238, 255, cv.THRESH_BINARY_INV);
    cv.morphologyEx(lum, dark, cv.MORPH_BLACKHAT, rect(own, 15));                // কালি: আশপাশের চেয়ে গাঢ় সরু জিনিস, ছায়া বা ধূসর ঘর নয়
    cv.threshold(dark, dark, 50, 255, cv.THRESH_BINARY);
    // table এর রেখা: এগুলো থাকবে
    cv.dilate(dark, thick, rect(own, 1, 3));
    cv.morphologyEx(thick, across, cv.MORPH_OPEN, rect(own, px(12), 1));
    cv.dilate(dark, thick, rect(own, 3, 1));
    cv.morphologyEx(thick, down, cv.MORPH_OPEN, rect(own, 1, px(6)));
    // ছায়া: মোটা জায়গা, লেখা নয়। ৪০ মিমি এর বেশি ভেতরে গেলে সেটা পাতার নিজের ধূসর ঘর।
    marks.copyTo(shade);
    cv.dilate(dark, thick, rect(own, 5));
    shade.setTo(new cv.Scalar(0), thick);
    cv.morphologyEx(shade, shade, cv.MORPH_OPEN, rect(own, px(1.2)));
    const labels = mat(), S = mat(), part = own(cv.Mat.zeros(h, w, cv.CV_8U)), cells = own(cv.Mat.zeros(h, w, cv.CV_8U));
    let count = cv.connectedComponentsWithStats(shade, labels, S, none);
    const kind = Array.from({ length: count }, (_, c) => {
      const [x, , cw, , area] = S.intPtr(c);
      return !c || area < 4 * mm * mm ? 0 : x + cw > 40 * mm ? 2 : 1;
    });
    for (let i = 0, L = labels.data32S, p = part.data, q = cells.data; i < p.length; i++) { const k = kind[L[i]]; if (k === 1) p[i] = 255; else if (k === 2) q[i] = 255; }
    const near = mat(), groups = mat(), G = mat();
    cv.morphologyEx(part, near, cv.MORPH_CLOSE, rect(own, px(8), px(20)));
    count = cv.connectedComponentsWithStats(near, groups, G, none);
    // Clip এর মতো কি না: লম্বা কিন্তু পুরো পাতা জুড়ে নয়, ধারের মাঝ বরাবর (punch সেখানেই হয়), ছায়া প্রায় সবটা এখানেই (ছোপ ছোপ কাগজে ছড়ানো থাকে),
    // মাঝে ফাঁকা (ছাপানো ঘর একটানা), রং ধূসর (ছবি বা barcode কালো)
    const total = cv.countNonZero(part);
    let best = 0, box;
    for (let c = 1; c < count; c++) {
      const [x, y, cw, ch] = G.intPtr(c);
      if (ch < 50 * mm || ch > 150 * mm || cw < 8 * mm || cw > 35 * mm || Math.abs(y + ch / 2 - h / 2) > 30 * mm || best && ch < box[3]) continue;
      let area = 0, grey = 0;
      for (let j = y; j < y + ch; j++) for (let i = x, o = j * w + x; i < x + cw; i++, o++) if (groups.data32S[o] === c && part.data[o]) { area++; if (lum.data[o] > 130) grey++; }
      if (area < 0.05 * cw * ch || area > 0.75 * cw * ch || area < 0.6 * total || grey < 0.7 * area) continue;
      best = c; box = [x, y, cw, ch];
    }
    if (!best) return null;

    // লেখা কোথা থেকে শুরু: clip এর ওপরে ও নিচের সবচেয়ে বামের লাইন, অথবা তারও বামে অন্তত তিনটি লাইন বা রেখার মাথা এক জায়গায় থাকলে সেটা
    const starts = [], top = box[1] - 3 * mm, end = box[1] + box[3] + 3 * mm;
    let margin = w;
    cv.morphologyEx(dark, thick, cv.MORPH_CLOSE, rect(own, px(5), 1));
    for (const m of [thick, across]) {
      const n = cv.connectedComponentsWithStats(m, none, S, own(new cv.Mat()));
      for (let c = 1; c < n; c++) {
        const [x, y, cw, ch] = S.intPtr(c);
        if (cw < 12 * mm || x + cw < 40 * mm) continue;
        starts.push(x);
        if (y + ch < top || y > end) margin = Math.min(margin, x);
      }
    }
    starts.sort((a, b) => a - b);
    margin = Math.min(margin, starts.find((x, i) => starts[i + 2] - x < 1.5 * mm) ?? starts[0] ?? w);
    // সেই margin এর বাইরে স্পষ্ট দাগ (ছিদ্র, ফিতার ধার) না থাকলে clip নয়, শুধু ছায়া
    let line = 0;
    for (let j = box[1]; j < box[1] + box[3]; j++) for (let i = box[0]; i < Math.min(margin, box[0] + box[2]); i++) if (dark.data[j * w + i] && !across.data[j * w + i]) line++;
    if (line < 4 * mm * mm) return null;

    // Clip এর বাকি দাগ (ধার, ফিতার মাথা): clip ছোঁয়া, আর লেখার margin এর বাইরে থেকে শুরু
    const border = mat(), rest = mat(), hull = own(cv.Mat.zeros(h, w, cv.CV_8U)), clip = own(cv.Mat.zeros(h, w, cv.CV_8U));
    down.copyTo(border);
    for (let i = 0, b = border.data; i < b.length; i++) if (Math.abs(i % w - margin) > 1.5 * mm) b[i] = 0;
    cv.dilate(border, border, rect(own, 3));
    cv.dilate(across, across, rect(own, 3));
    marks.copyTo(rest);
    rest.setTo(new cv.Scalar(0), border);
    rest.setTo(new cv.Scalar(0), across);
    rest.setTo(new cv.Scalar(0), cells);
    count = cv.connectedComponentsWithStats(rest, labels, S, none);
    const mine = new Uint8Array(count), n = w * h;
    for (let i = 0, o = clip.data, g = groups.data32S, p = part.data; i < n; i++) if (g[i] === best && p[i]) o[i] = 255;
    const wrap = () => {                                    // clip এর সব দাগ ঘিরে একটি জায়গা
      const lists = own(new cv.MatVector()), one = mat(), joined = mat();
      cv.dilate(clip, joined, rect(own, px(8)));
      cv.erode(joined, joined, rect(own, px(8)));
      cv.findContours(joined, lists, mat(), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      const pts = [];
      for (let i = 0; i < lists.size(); i++) pts.push(...own(lists.get(i)).data32S);
      cv.convexHull(own(cv.matFromArray(pts.length / 2, 1, cv.CV_32SC2, pts)), one);
      const list = own(new cv.MatVector());
      list.push_back(one);
      hull.setTo(new cv.Scalar(0));
      cv.drawContours(hull, list, 0, new cv.Scalar(255), -1);
      cv.dilate(hull, hull, rect(own, px(3)));
    };
    for (let pass = 0; pass < 3; pass++) {
      wrap();
      const touch = new Set(), L = labels.data32S, o = clip.data, H = hull.data;     // নতুন Mat এর পর আবার নিতে হয়
      for (let i = 0; i < n; i++) if (L[i] && H[i] && !mine[L[i]]) touch.add(L[i]);
      let more = false;
      for (const c of touch) { const [x, , cw] = S.intPtr(c); if (x < margin - 0.5 * mm && x + cw < 40 * mm) { mine[c] = 1; more = true; } }
      if (!more) break;
      for (let i = 0; i < n; i++) if (mine[L[i]]) o[i] = 255;
    }

    // ফিতার মাথা margin পেরিয়ে সামান্য ভেতরে গেলে: শুধু কালির দাগ দেখি, ছায়া ধরলে পাশের লেখাও এক হয়ে যেত
    const ends = mat(), wipe = own(cv.Mat.zeros(h, w, cv.CV_8U)), even = own(cv.Mat.zeros(h, w, cv.CV_8U)), soft = mat();
    dark.copyTo(rest);
    rest.setTo(new cv.Scalar(0), border);
    rest.setTo(new cv.Scalar(0), across);
    count = cv.connectedComponentsWithStats(rest, labels, S, none);
    const over = Array.from({ length: count }, (_, c) => { const [x, , cw] = S.intPtr(c); return c && x < margin - 0.5 * mm && x + cw > margin && x + cw < margin + 5 * mm; });
    rest.copyTo(ends);
    for (let i = 0, E = ends.data, N = labels.data32S, H = hull.data; i < n; i++) E[i] = over[N[i]] && H[i] ? 255 : 0;
    cv.dilate(ends, ends, rect(own, 5));
    cv.dilate(cells, cells, rect(own, px(1)));
    cv.dilate(hull, soft, rect(own, px(16)));                // ছায়া আরও ছড়ায়, আর হালকা করলে লেখার ক্ষতি নেই
    for (let i = 0, a = wipe.data, e = even.data, b = border.data, r = across.data, E = ends.data, H = hull.data, s = soft.data, q = cells.data; i < n; i++) {
      const x = i % w;
      if (!b[i] && !r[i] && (E[i] || H[i] && x < margin)) a[i] = 255;
      else if (s[i] && x >= margin - mm && !q[i]) e[i] = 255;
    }
    return { wipe, even };
  }

  // Clip মুছে কাগজের রং বসানো। চার ধারেই খোঁজে (উল্টো পিঠে বা শোয়ানো পাতায় clip অন্য ধারে থাকে)।
  function eraseClip(own, page, photo, lum, mesh) {
    const small = shrink(own, lum, FIT), size = small.size(), wipe = own(cv.Mat.zeros(size, cv.CV_8U)), even = own(cv.Mat.zeros(size, cv.CV_8U));
    if (mesh) {
      cv.bitwise_not(small, small);
      warp(mesh, [small, cv.INTER_LINEAR, cv.BORDER_CONSTANT]);
      cv.bitwise_not(small, small);                           // পাতার বাইরেটা সাদা
    }
    let any = false;
    for (const [to, back] of [[null, null], [cv.ROTATE_180, cv.ROTATE_180], [cv.ROTATE_90_COUNTERCLOCKWISE, cv.ROTATE_90_CLOCKWISE], [cv.ROTATE_90_CLOCKWISE, cv.ROTATE_90_COUNTERCLOCKWISE]]) {
      scope(mine => {
        const turned = mine(new cv.Mat()), strip = mine(new cv.Mat()), mm = FIT / 297;
        if (to === null) small.copyTo(turned); else cv.rotate(small, turned, to);
        const side = new cv.Rect(0, 0, Math.min(turned.cols, Math.round(60 * mm)), turned.rows);
        mine(turned.roi(side)).copyTo(strip);
        const clip = findClip(mine, strip, mm);
        if (!clip) return;
        any = true;
        for (const [from, all] of [[clip.wipe, wipe], [clip.even, even]]) {
          turned.setTo(new cv.Scalar(0));
          from.copyTo(mine(turned.roi(side)));
          const m = mine(new cv.Mat());
          if (back === null) turned.copyTo(m); else cv.rotate(turned, m, back);
          cv.bitwise_or(all, m, all);
        }
      });
    }
    if (!any) return;
    const base = own(new cv.Mat()), full = page.size(), colour = paperColour(page);
    cv.morphologyEx(small, base, cv.MORPH_CLOSE, rect(own, 7));       // লেখা ও রেখা বাদে শুধু ছায়া; অক্ষরের দাগ এখানে ২-৩ px
    cv.GaussianBlur(base, base, new cv.Size(0, 0), 1.5);
    for (const m of [wipe, even, base]) cv.resize(m, m, full, 0, 0, cv.INTER_LINEAR);
    for (let i = 0, d = page.data, p = photo.data, a = wipe.data, e = even.data, b = base.data; i < a.length; i++) {
      if (!a[i] && !e[i]) continue;
      const lift = 1 + (255 / Math.max(b[i], 60) - 1) * e[i] / 255, t = a[i] / 255;
      for (let c = 0, j = i * 3; c < 3; c++, j++) { const v = Math.min(255, d[j] * lift); d[j] = v + (colour[c] - v) * t; }
      p[i] = 0;
    }
  }

  // ---------- ৭. Filter ----------
  // basic: রং ছবির মতোই। advance: ছায়া ও হলদে ভাব তোলা, লেখা স্বাভাবিক। pro: Magic Pro। gray ও bw: Magic Pro র পরিষ্কার পাতা থেকে রং বাদ (mono)
  const isMono = look => look === 'gray' || look === 'bw';
  function tone(own, page, photo, look, blurry) {
    if (look === 'pro') magic(own, page, photo, blurry);
    else page.convertTo(page, -1, 250 / PAPER, 0);
  }

  // চার ধার প্রায় পুরো সাদা: আগে থেকেই কাটা পরিষ্কার scan, কিনারা না পেলেও দেখার কিছু নেই। doc/ এর এমন PDF এ ৯৫% বা বেশি, camera র ছবিতে ০-৩%
  function isTrimmed(own, src) {
    const m = shrink(own, src, 400), { data: d, cols, rows } = m;
    let all = 0, white = 0;
    for (let y = 0, i = 0; y < rows; y++) for (let x = 0; x < cols; x++, i += 4) {
      if (Math.min(x, y, cols - 1 - x, rows - 1 - y) > 5) continue;
      all++;
      if (Math.min(d[i], d[i + 1], d[i + 2]) > 225) white++;
    }
    return white > all * 0.9;
  }

  // bw: প্রতিটি pixel হয় কালি, নয় কাগজ। গাঢ় হলে বা আশপাশের চেয়ে স্পষ্ট গাঢ় হলে কালি; শুধু পরেরটা দেখলে বড় কালো ঘরের ভেতরটা ফাঁপা হয়ে যেত
  function mono(own, page, look) {
    const g = own(new cv.Mat()), around = own(new cv.Mat());
    cv.cvtColor(page, g, cv.COLOR_RGB2GRAY);
    if (look === 'bw') {
      cv.blur(g, around, new cv.Size(41, 41));
      for (let i = 0, v = g.data, a = around.data; i < v.length; i++) v[i] = v[i] < 128 || a[i] - v[i] > 25 ? 0 : 255;
    }
    cv.cvtColor(g, page, cv.COLOR_GRAY2RGB);
  }

  // Smart Erase: mask (ঘষা জায়গা, সাদা) এর ভেতরটা চারপাশের কাগজের রঙে ভরা। image ও mask একই মাপের ImageData; unit: পুরো page এর লম্বা দিক (px)
  // আগে লেখা মুছে শুধু কাগজ রাখা হয়, নইলে ঘষা জায়গার ধারে কাটা পড়া অক্ষরের কালি ভেতরে ছড়িয়ে যেত
  function heal(image, mask, unit) {
    return scope(own => {
      const src = own(cv.matFromImageData(image)), hole = own(new cv.Mat()), { cols: w, rows: h } = src;
      const k = Math.min(1, 1000 / unit, 600 / Math.max(w, h)), size = new cv.Size(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
      const small = own(new cv.Mat()), rub = own(new cv.Mat()), fill = own(new cv.Mat()), soft = own(new cv.Mat());
      cv.cvtColor(own(cv.matFromImageData(mask)), hole, cv.COLOR_RGBA2GRAY);
      cv.cvtColor(src, small, cv.COLOR_RGBA2RGB);
      cv.resize(small, small, size, 0, 0, cv.INTER_AREA);
      cv.resize(hole, rub, size, 0, 0, cv.INTER_AREA);
      cv.threshold(rub, rub, 0, 255, cv.THRESH_BINARY);
      cv.morphologyEx(small, small, cv.MORPH_CLOSE, rect(own, 21));
      cv.inpaint(small, rub, fill, 5, cv.INPAINT_TELEA);
      cv.GaussianBlur(fill, fill, new cv.Size(0, 0), 3);
      cv.resize(fill, fill, new cv.Size(w, h), 0, 0, cv.INTER_LINEAR);
      cv.GaussianBlur(hole, soft, new cv.Size(0, 0), 2);       // ধারটা যেন আলাদা করে চোখে না পড়ে
      const d = image.data, f = fill.data, m = hole.data, a = soft.data;
      for (let i = 0; i < m.length; i++) {
        const part = m[i] > 127 ? 1 : a[i] / 255;
        if (part) for (let c = 0; c < 3; c++) d[i * 4 + c] += (f[i * 3 + c] - d[i * 4 + c]) * part;
      }
      return image;
    });
  }

  // image: ImageData। quad: চার কোনা (না দিলে নিজে খুঁজবে)। look: Filter। ফল: { image, quad, found, blurry }; found = কাগজের কিনারা পাওয়া গেছে কি না, blurry = ছবি ঝাপসা
  function process(image, quad, rot = 0, want = 'pro') {
    const look = isMono(want) ? 'pro' : want;
    return scope(own => {
      const src = own(cv.matFromImageData(image));
      const found = quad || detectQuad(src);
      quad = found || FULL;
      const seen = own(new cv.Mat()), page = flatten(own, src, quad, rot, seen), raw = own(new cv.Mat());
      if (look === 'basic') page.copyTo(raw);
      const { photo, lum } = normalise(own, page);
      if (look === 'basic') raw.copyTo(page);               // মাপজোক একই, তাই Filter বদলালে লেখা এক চুলও সরে না
      const blurry = isBlurry(own, lum), deg = skewAngle(lum);
      const mesh = straighten(lum, deg);
      if (mesh) warp(mesh, [page, cv.INTER_CUBIC, cv.BORDER_REPLICATE], [photo, cv.INTER_NEAREST, cv.BORDER_CONSTANT], [seen, cv.INTER_LINEAR, cv.BORDER_CONSTANT]);
      if (look === 'pro') eraseClip(own, page, photo, lum, mesh);
      if (look !== 'basic') tone(own, page, photo, look, blurry);
      fillOutside(own, page, seen);
      if (isMono(want)) mono(own, page, want);
      const rgba = own(new cv.Mat());
      cv.cvtColor(page, rgba, cv.COLOR_RGB2RGBA);
      return { image: new ImageData(new Uint8ClampedArray(rgba.data), rgba.cols, rgba.rows), quad, found: !!found, unsure: !found && !isTrimmed(own, src), blurry, deg };
    });
  }

  // শুধু কাগজের চার কোনা খোঁজা, camera র frame এ। fast: live দাগের জন্য ছোট মাপে; last: আগের frame এর কোনা।
  // Camera র ছবিতে PDF এর মতো সাদা ধার থাকে না; উজ্জ্বল আলোয় কাগজ খাঁটি সাদা দেখালে photoBox/isDigital ভুল করত, তাই সেগুলো বাদ।
  const LIVE = 320;
  const detect = (image, fast, last) => scope(own => {
    const quad = findPaper(own(cv.matFromImageData(image)), false, fast ? LIVE : 600, last);
    return quad === FULL ? null : quad;
  });

  // জমা ছবিতে কোনা আবার খোঁজা (Crop এর Auto বাটন), process() নিজে যেভাবে খোঁজে। না পেলে বা কাটার কিছু না থাকলে null
  const find = image => scope(own => {
    const quad = detectQuad(own(cv.matFromImageData(image)));
    return quad === FULL ? null : quad;
  });

  // শুধু কাটা ও সোজা করা, Filter না দিলে রং যেমন আছে তেমন (ID Card এর জন্য)
  function crop(image, quad, rot = 0, want = 'basic') {
    const look = isMono(want) ? 'pro' : want;
    return scope(own => {
      const src = own(cv.matFromImageData(image)), rgba = own(new cv.Mat());
      const found = quad || detectQuad(src);
      quad = found || FULL;
      const page = flatten(own, src, quad, rot);
      if (look !== 'basic') tone(own, page, normalise(own, page, false).photo, look, false);
      if (isMono(want)) mono(own, page, want);
      cv.cvtColor(page, rgba, cv.COLOR_RGB2RGBA);
      return { image: new ImageData(new Uint8ClampedArray(rgba.data), rgba.cols, rgba.rows), quad, found: !!found, unsure: !found };
    });
  }

  return { process, detect, find, blurry, crop, heal, sweep, FULL, LEGAL };
})();
