// কালি ছড়ানো Code 128 পড়া (যেমন ID card), যেখানে সরু সাদা ফাঁক প্রায় বুজে যায় বলে lib/zxing.js পারে না।
// দাগের মাপ আলাদা করে মাপা হয় না: কালি ছড়ানো ও ঝাপসা ধরে নিয়ে প্রতিটি অক্ষরের ছাঁচ বানানো হয়, তারপর পুরো লেখাটা একসাথে মেলানো হয়।
const Code128 = (() => {
  const BARS = ('212222,222122,222221,121223,121322,131222,122213,122312,132212,221213,221312,231212,112232,122132,122231,113222,123122,123221,223211,221132,221231,213212,223112,312131,' +
    '311222,321122,321221,312212,322112,322211,212123,212321,232121,111323,131123,131321,112313,132113,132311,211313,231113,231311,112133,112331,132131,113123,113321,133121,313121,211331,' +
    '231131,213113,213311,213131,311123,311321,331121,312113,312311,332111,314111,221411,431111,111224,111422,121124,121421,141122,141221,112214,112412,122114,122411,142112,142211,241211,' +
    '221114,413111,241112,134111,111242,121142,121241,114212,124112,124211,411212,421112,421211,212141,214121,412121,111143,111341,131141,114113,114311,411113,411311,113141,114131,311141,' +
    '411131,211412,211214,211232').split(',').map(s => [...s].map(Number));
  const SUB = 4;                                                 // প্রতি module এ কতটি নমুনা
  const START = 103, MOD = 103;                                  // ১০৩ থেকে ১০৫ শুরুর চিহ্ন; তার আগেরগুলো অক্ষর
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function step(x) {                                             // ঝাপসা ধারের আকার (normal cdf)
    const t = 1 / (1 + 0.33267 * Math.abs(x)), r = 1 - 0.39894 * Math.exp(-x * x / 2) * t * (0.4361836 + t * (-0.1201676 + t * 0.937298));
    return x < 0 ? 1 - r : r;
  }
  // এক একটা অক্ষরের ছাঁচ: ০ = সাদা, ১ = কালো। ink: প্রতি ধারে কালি কতটা ছড়িয়েছে, blur: ঝাপসা (দুটোই module এ)
  const shapes = new Map();
  function shapesOf(ink, blur) {
    const key = ink + '/' + blur;
    if (!shapes.has(key)) shapes.set(key, BARS.map(bars => {
      const o = new Float64Array(11 * SUB);
      for (let i = 0; i < o.length; i++) {
        const at = (i + 0.5) / SUB;
        let x = 0, v = step((at - 11 + ink) / blur);             // পরের অক্ষর সব সময় কালো দাগ দিয়ে শুরু হয়
        bars.forEach((w, k) => { if (k % 2 === 0) v += step((at - x + ink) / blur) - step((at - x - w - ink) / blur); x += w; });
        o[i] = Math.min(1, v);
      }
      let sum = 0, sq = 0;
      for (const v of o) { sum += v; sq += v * v; }
      return { o, sum, sq };
    }));
    return shapes.get(key);
  }

  // ছাঁচ ও ছবির তফাত; সাদা ও কালোর মান জায়গায় জায়গায় একটু বদলাতে পারে (আলো, চকচকে card)
  function miss({ o, sum, sq }, line, from) {
    const n = o.length, r = 0.15 * n;
    let sy = 0, yy = 0, xy = 0;
    for (let i = 0; i < n; i++) { const y = line[from + i]; sy += y; yy += y * y; xy += o[i] * y; }
    const A = n + r, D = sq + r, p = sy + r, q = xy - r, det = A * D - sum * sum, w = (p * D - sum * q) / det, k = (A * q - sum * p) / det;
    return (yy - 2 * w * sy - 2 * k * xy + n * w * w + 2 * w * k * sum + k * k * sq + r * ((w - 1) ** 2 + (k + 1) ** 2)) / n;
  }

  // profile: barcode বরাবর উজ্জ্বলতা, দুই পাশে সাদা সহ। size: মোট module, bend: camera কাত থাকলে মাঝখানটা কত module সরে
  function lay(profile, { left, right, size, bend }, ink) {      // প্রতি module এ SUB টি নমুনায় আনা, ০ = কালো, ১ = সাদা
    const pad = 2 * SUB, line = new Float64Array(size * SUB + 2 * pad), px = (right - left) / (size + 2 * ink);
    for (let i = 0; i < line.length; i++) {
      const at = (i - pad + 0.5) / SUB, u = clamp(at / size, 0, 1), x = clamp(left + (ink + at + 4 * bend * u * (1 - u)) * px - 0.5, 0, profile.length - 1.001), a = Math.floor(x);
      line[i] = profile[a] + (profile[a + 1] - profile[a]) * (x - a);
    }
    return { line, pad };
  }

  // মোট কত module: প্রতিটি কালো দাগের বাঁ ধার module এর ঘরে ঘরে পড়ে (কালি ছড়ালে সবগুলো সমান সরে), তাই ঠিক মাপে সবচেয়ে বেশি মেলে
  function sizes(p, left, right) {
    const edge = [], tried = [];
    let sum = 0;
    for (let i = Math.max(1, Math.floor(left) - 3), at = 0, drop = 0; i < Math.min(p.length, right); i++) {      // একটানা যতটা কালো হয়েছে, তার মাঝখানটাই ধার
      const d = p[i - 1] - p[i];
      if (d > 0) { at += d * i; drop += d; continue; }
      if (drop > 0.04) { edge.push([(at / drop - left) / (right - left), Math.min(drop, 0.5)]); sum += Math.min(drop, 0.5); }
      at = drop = 0;
    }
    for (let count = 4; count <= 50; count++) {
      const size = 11 * count + 13;
      if ((right - left) / size < 1.2) break;
      let best = { fits: -1 };
      for (let bend = -5; bend <= 5; bend += 0.5) for (const ink of [0, 0.2, 0.4]) {
        let re = 0;
        for (const [u, d] of edge) re += d * Math.cos(2 * Math.PI * (u * (size + 2 * ink) - 4 * bend * u * (1 - u)));
        if (re / sum > best.fits) best = { count, size, bend, left, right, fits: re / sum };
      }
      tried.push(best);
    }
    return tried.sort((x, y) => y.fits - x.fits).slice(0, 3);
  }

  function fit(profile, where, ink, blur, reach) {
    const { count } = where, { line, pad } = lay(profile, where, ink), set = shapesOf(ink, blur), cost = [];
    let ways = [];                                               // ways[d + reach] = এ পর্যন্ত সবচেয়ে কম তফাত, দাগ d নমুনা সরে থাকলে
    const from = [];
    for (let k = 0; k < count; k++) {
      const all = [], now = [], back = [];
      for (let d = -reach; d <= reach; d++) {
        const at = pad + k * 11 * SUB + d, row = new Float64Array(106).fill(Infinity);
        let least = Infinity;
        for (let c = k ? 0 : START; c < (k ? START : 106); c++) { row[c] = miss(set[c], line, at); if (row[c] < least) least = row[c]; }
        let base = k ? Infinity : 0, prev = d;
        if (k) for (let q = Math.max(-reach, d - 1); q <= Math.min(reach, d + 1); q++) { const v = ways[q + reach] + (q === d ? 0 : 0.002); if (v < base) { base = v; prev = q; } }
        all.push(row); now.push(base + least); back.push(prev);
      }
      cost.push(all); from.push(back); ways = now;
    }
    let d = ways.indexOf(Math.min(...ways)) - reach;
    const score = ways[d + reach] / count, rows = [];
    for (let k = count - 1; k >= 0; k--) { rows.unshift(cost[k][d + reach]); d = from[k][d + reach]; }
    return { score, rows };
  }

  // Checksum মেলে এমন সব লেখার মধ্যে সবচেয়ে মানানসইটা, আর gap: দ্বিতীয় সেরাটা তার চেয়ে কত খারাপ
  function solve(rows) {
    const n = rows.length - 1, INF = Infinity;                   // শেষেরটা checksum
    const table = Array.from({ length: n + 1 }, () => new Float64Array(MOD).fill(INF)), after = Array.from({ length: n + 1 }, () => new Float64Array(MOD).fill(INF));
    for (let c = START; c < 106; c++) table[1][c % MOD] = rows[0][c];
    for (let k = 1; k < n; k++) for (let s = 0; s < MOD; s++) if (table[k][s] < INF) for (let c = 0; c < MOD; c++) {
      const t = (s + c * k) % MOD, v = table[k][s] + rows[k][c];
      if (v < table[k + 1][t]) table[k + 1][t] = v;
    }
    for (let s = 0; s < MOD; s++) after[n][s] = rows[n][s];
    for (let k = n - 1; k >= 1; k--) for (let s = 0; s < MOD; s++) for (let c = 0; c < MOD; c++) {
      const v = rows[k][c] + after[k + 1][(s + c * k) % MOD];
      if (v < after[k][s]) after[k][s] = v;
    }
    let best = INF, first = START;
    for (let c = START; c < 106; c++) if (rows[0][c] + after[1][c % MOD] < best) { best = rows[0][c] + after[1][c % MOD]; first = c; }
    const codes = [first];
    let s = first % MOD, second = INF;
    for (let c = START; c < 106; c++) if (c !== first) second = Math.min(second, rows[0][c] + after[1][c % MOD]);
    for (let k = 1; k < n; k++) {
      let pick = 0, low = INF;
      for (let c = 0; c < MOD; c++) { const v = rows[k][c] + after[k + 1][(s + c * k) % MOD]; if (v < low) { low = v; pick = c; } }
      for (let t = 0; t < MOD; t++) if (table[k][t] < INF) for (let c = 0; c < MOD; c++) if (c !== pick) second = Math.min(second, table[k][t] + rows[k][c] + after[k + 1][(t + c * k) % MOD]);
      codes.push(pick);
      s = (s + pick * k) % MOD;
    }
    return { codes, gap: second - best };
  }

  function toText(codes) {
    let set = 'ABC'[codes[0] - START], shift = '', out = '';
    for (const c of codes.slice(1)) {
      const now = shift || set;
      shift = '';
      if (now === 'C' ? c < 100 : c < 96) out += now === 'C' ? String(c).padStart(2, '0') : String.fromCharCode(now === 'A' && c > 63 ? c - 64 : c + 32);
      else if (c === 98 && now !== 'C') shift = now === 'A' ? 'B' : 'A';
      else if (c === 99 && now !== 'C') set = 'C';
      else if (c === 100 && now !== 'B') set = 'B';
      else if (c === 101 && now !== 'A') set = 'A';              // বাকিগুলো FNC, লেখায় কিছু যোগ করে না
    }
    return out;
  }

  // Barcode এর শুরু কোথায় হতে পারে: প্রথম কালো দাগ, আর তার কাছে চওড়া সাদা থাকলে তার পরেরটা (তখন প্রথমটা card এর কিনারা)
  function ends(p) {
    const n = p.length, list = [];
    let i = 0, white = 0;
    while (i < n && p[i] < 0.5) i++;                             // card এর বাইরের কালো অংশ
    for (white = i; i < n * 0.3; i++) if (p[i] < 0.5) {
      if (!list.length || i - white > n * 0.015) list[Math.min(list.length, 1)] = i + 0.5 - (0.5 - p[i]) / (p[i - 1] - p[i]);
      while (i < n && p[i] < 0.5) i++;
      white = i;
    }
    return list;
  }

  // ফল: { text, score, gap } বা null
  function read(profile) {
    const sorted = Float64Array.from(profile).sort(), dark = sorted[Math.floor(sorted.length * 0.05)], light = sorted[Math.floor(sorted.length * 0.9)];
    if (light - dark < 40) return null;
    const p = Float64Array.from(profile, v => (v - dark) / (light - dark));
    const flip = p.slice().reverse(), n = p.length, all = [];
    for (const left of ends(p)) for (const right of ends(flip)) if (n - right - left > n * 0.4) all.push(...sizes(p, left, n - right));
    let best = null;
    for (const w of all.sort((x, y) => y.fits - x.fits).slice(0, 3)) for (const [q, where] of [[p, w], [flip, { ...w, left: n - w.right, right: n - w.left }]]) {      // উল্টো ধরা card ও
      for (const ink of [0.1, 0.4]) { const f = fit(q, where, ink, 0.55, 4); if (!best || f.score < best.score) best = { ...f, q, where, ink, blur: 0.55 }; }
    }
    if (!best) return null;
    for (const ink of [0.1, 0.2, 0.3, 0.4, 0.5]) for (const blur of [0.35, 0.55, 0.75]) {
      const f = fit(best.q, best.where, ink, blur, 6);
      if (f.score < best.score) best = { ...best, ...f, ink, blur };
    }
    const { codes, gap } = solve(best.rows);
    return { text: toText(codes), codes, gap, score: best.score, ink: best.ink, blur: best.blur, ...best.where };
  }

  // ছবির কোথায় barcode: যেখানে সব ধার একই দিকে। ফল: মাঝখান, দাগের আড়াআড়ি দিক, আর দুই দিকে বিস্তার
  function locate(g, w, h) {
    const B = Math.max(8, Math.round(Math.max(w, h) / 90)), W = Math.floor(w / B), H = Math.floor(h / B), xx = new Float64Array(W * H), yy = new Float64Array(W * H), xy = new Float64Array(W * H);
    for (let y = 1; y < H * B - 1; y += 2) for (let x = 1 + (y >> 1) % 2; x < W * B - 1; x += 2) {
      const i = y * w + x, dx = g[i + 1] - g[i - 1], dy = g[i + w] - g[i - w], b = Math.floor(y / B) * W + Math.floor(x / B);
      xx[b] += dx * dx; yy[b] += dy * dy; xy[b] += dx * dy;
    }
    const strong = new Uint8Array(W * H), sorted = xx.map((v, i) => v + yy[i]).sort(), floor = Math.max(40 * B * B / 4, sorted[Math.floor(W * H * 0.995)] * 0.04);
    for (let i = 0; i < W * H; i++) strong[i] = xx[i] + yy[i] > floor && Math.hypot(xx[i] - yy[i], 2 * xy[i]) > 0.75 * (xx[i] + yy[i]) ? 1 : 0;
    let best = null;
    for (let i = 0; i < W * H; i++) if (strong[i] === 1) {
      const all = [i];
      let a = 0, b = 0;
      strong[i] = 2;
      for (let k = 0; k < all.length; k++) {
        const c = all[k], cx = c % W;
        a += xx[c] - yy[c]; b += 2 * xy[c];
        const t = Math.atan2(b, a) / 2, tc = Math.cos(t), ts = Math.sin(t);
        for (let ny = -5; ny <= 5; ny++) for (let nx = -5; nx <= 5; nx++) {
          const d = c + ny * W + nx;
          if (cx + nx < 0 || cx + nx >= W || d < 0 || d >= W * H || strong[d] !== 1) continue;
          if (Math.abs(ny * tc - nx * ts) > 1.5) continue;       // কালি জমে দাগ মিশে গেলে মাঝে ফাঁকা থাকে, তাই আড়াআড়ি দূর পর্যন্ত, লম্বালম্বি শুধু পাশেরটা
          if ((xx[d] - yy[d]) * a + 2 * xy[d] * b < 0.8 * Math.hypot(xx[d] - yy[d], 2 * xy[d]) * Math.hypot(a, b)) continue;    // দিক আলাদা
          strong[d] = 2; all.push(d);
        }
      }
      if (all.length >= 12 && (!best || all.length > best.all.length)) best = { all, a, b };
    }
    if (!best) return null;
    const t = Math.atan2(best.b, best.a) / 2, c = Math.cos(t), s = Math.sin(t), rows = new Map();
    for (const i of best.all) {                                  // card এর লম্বা কিনারাও একই দিকে থাকে, তাই যেসব সারিতে অনেক দাগ শুধু সেগুলো
      const x = (i % W + 0.5) * B, y = (Math.floor(i / W) + 0.5) * B, r = Math.round((y * c - x * s) / B);
      rows.set(r, [...rows.get(r) || [], x * c + y * s]);
    }
    const most = Math.max(...[...rows.values()].map(r => r.length)), kept = [...rows].filter(([, r]) => r.length > most / 2), along = kept.flatMap(([, r]) => r), across = kept.map(([r]) => r * B);
    const top = Math.min(...across), bottom = Math.max(...across);
    return { c, s, B, from: Math.min(...along) - 1.6 * B, to: Math.max(...along) + 1.6 * B, top: top + (bottom - top) * 0.1, bottom: bottom - (bottom - top) * 0.1 };
  }

  // Barcode এর গায়ে আড়াআড়ি অনেকগুলো রেখা নিয়ে গড়, যাতে দানা দানা ভাব কমে। কাত থাকলে প্রতিটি রেখা একটু সরে ও ছোট বড় হয়, তাই আগে মিলিয়ে নেওয়া
  function profileOf(g, w, h, { c, s, from, to, top, bottom }) {
    const n = Math.round(to - from), LINES = 31;
    const line = k => {
      const v = (top + bottom) / 2 + (bottom - top) / LINES * k, o = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const u = from + i, x = clamp(u * c - v * s, 0, w - 1.001), y = clamp(u * s + v * c, 0, h - 1.001), a = Math.floor(x), b = Math.floor(y), p = b * w + a, fx = x - a, fy = y - b;
        o[i] = (g[p] * (1 - fx) + g[p + 1] * fx) * (1 - fy) + (g[p + w] * (1 - fx) + g[p + w + 1] * fx) * fy;
      }
      return o;
    };
    const get = (l, x) => { const v = clamp(x, 0, n - 1.001), a = Math.floor(v); return l[a] + (l[a + 1] - l[a]) * (v - a); };
    const sum = line(0), ref = sum.slice();
    let lines = 1, odd = 0;                                      // odd: রেখাগুলো একে অন্যের থেকে কত আলাদা
    for (const side of [1, -1]) {
      let L = 0, R = 0;                                          // দুই মাথায় কত px সরেছে
      for (let k = 1; k <= LINES / 2; k++) {
        const l = line(side * k);
        const off = (l0, r0) => { let e = 0; for (let i = 0; i < n; i += 2) { const d = get(l, i + l0 + (r0 - l0) * i / n) - ref[i]; e += d * d; } return e; };
        for (const d of [1, 0.5, 0.25]) {
          let e = off(L, R);
          for (let turn = 0; turn < 6; turn++) {
            const next = [[d, 0], [-d, 0], [0, d], [0, -d], [d, d], [-d, -d]].map(([p, q]) => [off(L + p, R + q), L + p, R + q]).sort((p, q) => p[0] - q[0])[0];
            if (next[0] >= e) break;
            [e, L, R] = next;
          }
        }
        for (let i = 0; i < n; i++) { const v = get(l, i + L + (R - L) * i / n); sum[i] += v; odd += (v - ref[i]) ** 2; }
        lines++;
        for (let i = 0; i < n; i++) ref[i] = sum[i] / lines;
      }
    }
    const mean = ref.reduce((a, b) => a + b) / n;
    return { ref, odd: odd / (lines - 1) / ref.reduce((a, b) => a + (b - mean) ** 2, 0) };
  }

  // ছবি (ImageData) থেকে লেখা, নিশ্চিত না হলে null
  function find({ data, width: w, height: h }) {
    const g = new Uint8Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = (data[4 * i] * 77 + data[4 * i + 1] * 150 + data[4 * i + 2] * 29) >> 8;
    const at = locate(g, w, h), { ref, odd } = at ? profileOf(g, w, h, at) : {};
    if (!(odd < ODD)) return null;
    const r = read(ref);
    return r && r.count > 6 && r.fits > FITS && r.score < SCORE && r.gap > GAP ? r.text : null;
  }
  const ODD = 0.1, FITS = 0.3, SCORE = 0.02, GAP = 0.004;
  return { find };
})();
