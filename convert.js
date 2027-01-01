// Tools এর OCR অংশ: Convert to Word (.docx) ও Convert to Excel (.xlsx)। text.js এর পড়া লেখা ও টেবিল থেকে আসল ফাইল: লেখা লেখাই, টেবিল টেবিলই, কোনো ছবি বসে না, তাই সব edit করা যায়।
// দুই ভাগ: layout() পাতা বুঝে paragraph ও টেবিলে সাজায়, word() ও excel() সেটা ফাইলে লেখে। ফল জমা থাকে না, সরাসরি #share এ যায়।
const Convert = (() => {
  const BN = 'Nikosh', EN = 'Times New Roman', LINE = 1.3, TIGHT = 0.9;      // LINE: Word এ এই দুই font মেশানো এক লাইনের উচ্চতা, অক্ষরের মাপের কত গুণ; TIGHT: টেবিলের ঘরে লাইন এর চেয়ে একটু চাপা
  const sum = list => list.reduce((a, b) => a + b, 0), middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
  const BANGLA = /[\u0980-\u09ff]/, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), half = v => Math.round(v * 2) / 2;

  // ---------- পাতা বোঝা ----------
  // ১ pt মাপে লেখাটি কত pt চওড়া (Nikosh, English এ Times New Roman)। ফোনে Nikosh থাকে না, তাই আসল font এ মেপে বের করা গড়
  const WIDE = [[/\u09cd/, -0.36], [/\u09bc/, -0.06], [/[ঁুূৃ]/, 0.02], [/[ািী]/, 0.23], [/[েৈ]/, 0.29], [/[ংঃৎৌ]/, 0.42], [/[০-৯]/, 0.465], [/[\u0980-\u09ff]/, 0.5], [/[A-Z]/, 0.68], [/[a-z0-9]/, 0.46], [/./, 0.3]];
  const width = text => sum([...text].map(c => WIDE.find(([r]) => r.test(c))?.[1] || 0));
  // অক্ষরের মাপ: শব্দগুলোর প্রস্থ থেকে, আবার পুরো লাইন থেকে। Engine কখনো শব্দের বাক্স বড় দেয়, আর কোনো লাইনে ফাঁক বেশি থাকে, তাই দুটোর ছোটটি
  const emOf = words => {
    const ink = Math.max(0.2, sum(words.map(w => width(w.text)))), spaces = 0.25 * (words.length - 1);
    return Math.min(sum(words.map(w => w.bbox.x1 - w.bbox.x0)) / ink, (words.at(-1).bbox.x1 - words[0].bbox.x0) / (ink + spaces));
  };

  // ফল: { pw, ph, left, right, top, blocks }, সব মাপ pt তে। blocks: paragraph { text, size, align, ... } বা টেবিল { rows, widths, heights, border, size, ... }
  function layout({ w, h, lines, tables }) {
    const ratio = Math.max(w, h) / Math.min(w, h), paper = ratio > 1.53 && ratio < 1.8 ? [612, 1008] : [595.3, 841.9];       // Legal, নইলে A4
    const [pw, ph] = w > h * 1.15 ? [paper[1], paper[0]] : paper, k = ratio < 1.8 ? Math.min(pw / w, ph / h) : pw / w;
    const piece = (line, words = line.words, text = line.text) => {
      const em = emOf(words) * k, x0 = words[0].bbox.x0 * k, x1 = words.at(-1).bbox.x1 * k, { y0, y1 } = line.box;
      const sure = sum(words.map(w => w.confidence * w.text.length)) / sum(words.map(w => w.text.length));
      return { text, em, x0, x1, y: (y0 + y1) / 2 * k, first: (words[0].bbox.x1 - words[0].bbox.x0) * k, pen: line.pen * k / em, under: line.under, bangla: BANGLA.test(text), sure };
    };
    const cut = line => {                                         // এক লাইনে বড় ফাঁক থাকলে আলাদা টুকরা ("সূত্র নং ...      তারিখ: ...")
      const em = emOf(line.words), parts = [[]];
      line.words.forEach((word, i, all) => { if (i && word.bbox.x0 - all[i - 1].bbox.x1 > 2 * em) parts.push([]); parts.at(-1).push(word); });
      return parts.length < 2 ? [piece(line)] : parts.map(words => piece(line, words, TextTool.textOf(words)));
    };
    // দাগ ও সই থেকে আসা টুকরা বাদ: অক্ষর বা অঙ্ক নেই, বা বাংলা পাতায় এক থেকে তিনটি অনিশ্চিত অক্ষর
    const bangla = lines.filter(l => BANGLA.test(l.text)).length > lines.length / 2, real = s => (s.text.match(/[\p{L}\p{N}]/gu) || []).length > (bangla && s.sure < (s.bangla ? 60 : 80) ? 3 : 0);
    const bits = lines.flatMap(cut).filter(real).sort((a, b) => a.y - b.y), rows = [];
    for (const s of bits) {
      const row = rows.at(-1);
      if (row && s.y - row[0].y < 0.5 * Math.min(s.em, row[0].em)) row.push(s); else rows.push([s]);
    }
    rows.forEach(row => row.sort((a, b) => a.x0 - b.x0));

    const grids = tables.map(t => grid(t, k, piece)), inner = t => t.rows.flat().flatMap(c => c?.lines || []), all = [...bits, ...grids.flatMap(inner)];
    // লেখার বাম ও ডান সীমা; কিনারার দাগ, সই বা page নম্বর যেন সীমা না বাড়ায়, তাই লেখার ৫% পর্যন্ত বাইরে থাকতে পারে
    const sides = [...grids.map(t => ({ x0: t.x, x1: t.x + sum(t.widths), n: sum(inner(t).map(s => s.text.length)) })), ...bits.map(s => ({ ...s, n: s.text.length }))], most = 0.05 * sum(sides.map(s => s.n));
    const limit = (key, way) => { let n = 0; return [...sides].sort((a, b) => way * (a[key] - b[key])).find(s => (n += s.n) > most)?.[key] ?? 0; };
    const L = limit('x0', 1), R = limit('x1', -1), weighed = (list, key) => middle(list.flatMap(s => Array(s.text.length).fill(s[key]))), body = weighed(all, 'em');
    for (const script of [true, false]) {                         // মোটা অক্ষর: একই পাতার একই লিপির বেশিরভাগ লেখার চেয়ে মোটা কলম। ছোট লেখা পরিষ্কার করতে গিয়ে তুলনায় একটু মোটা হয়, তাই মাপের হিসাব
      const same = all.filter(s => s.bangla === script && /\p{L}/u.test(s.text)), normal = same.length && weighed(same, 'pen');
      for (const s of same) { s.heavy = s.pen * (s.em / body) ** 0.3 / normal; s.bold = s.heavy > 1.22; }
    }
    for (const row of grids.flatMap(t => t.rows)) {                 // টেবিলে পুরো সারির গড় ধরে (শিরোনামের সারি), নইলে একই সারিতে এলোমেলো হয়
      const own = row.flatMap(c => c?.lines || []).filter(s => s.heavy), bold = own.length > 1 && sum(own.map(s => s.heavy)) / own.length > 1.22;
      for (const s of own) s.bold = bold;
    }

    const blocks = [], spots = [...grids];
    for (let i = 0; i < rows.length;) {
      const n = columns(rows, i);
      if (n) spots.push(open(rows.slice(i, i + n.rows), n.cols)); else spots.push({ y: rows[i][0].y, row: rows[i] });
      i += n ? n.rows : 1;
    }
    spots.sort((a, b) => a.y - b.y);
    for (let i = 0; i < spots.length; i++) {
      if (!spots[i].row) { blocks.push(spots[i]); continue; }
      if (spots[i].row.length > 1) { blocks.push(tabbed(spots[i].row, L, R)); continue; }
      const run = [];
      while (spots[i]?.row?.length === 1) run.push(spots[i++].row[0]);
      i--;
      blocks.push(...flow(run, L, R));
    }
    for (const b of blocks) if (!b.rows && Math.abs(b.size / body - 1) < 0.15) b.size = body;       // একই মাপের লেখা যেন একই মাপে থাকে
    for (const b of blocks) b.size = half(clamp(b.size, 7, 40));
    return { pw, ph, left: L, right: pw - R, blocks };
  }

  // পরপর সারিতে লেখা কলামে কলামে সাজানো কি না (দাগ ছাড়া টেবিল, বা দুই পাশের সই এর জায়গা)। ফল: কয় সারি আর কলামগুলোর জায়গা
  function columns(rows, from) {
    let cols = [], best = null;
    for (let i = from; i < rows.length; i++) {
      if (i > from && rows[i][0].y - rows[i - 1][0].y > 5 * rows[i][0].em) break;
      const next = [];
      for (const s of [...cols, ...rows[i]].sort((a, b) => a.x0 - b.x0)) {
        if (next.length && s.x0 < next.at(-1).x1) next.at(-1).x1 = Math.max(next.at(-1).x1, s.x1); else next.push({ x0: s.x0, x1: s.x1 });
      }
      if (next.length < Math.max(2, cols.length, rows[i].length)) break;
      cols = next;
      if (rows[i].length > 1 && i > from) best = { rows: i - from + 1, cols };
    }
    return rows[from].length > 1 && best;
  }
  function open(rows, cols) {
    const edges = [cols[0].x0, ...cols.slice(1).map((c, i) => (c.x0 + cols[i].x1) / 2), cols.at(-1).x1 + 6], at = s => cols.findIndex(c => s.x0 < c.x1);
    const ys = rows.map(r => r[0].y), em = middle(rows.flat().map(s => s.em)), tops = ys.map((y, i) => (i ? (y + ys[i - 1]) / 2 : y - 0.7 * em)), end = ys.at(-1) + 0.7 * em;
    return {
      x: edges[0], y: tops[0], border: false, size: em, widths: cols.map((_, i) => edges[i + 1] - edges[i]), heights: tops.map((y, i) => (tops[i + 1] ?? end) - y),
      rows: rows.map(row => cols.map((c, i) => ({ rs: 1, cs: 1, x: edges[i], width: edges[i + 1] - edges[i], lines: row.filter(s => at(s) === i) }))),
    };
  }

  // দাগ টানা টেবিল। rows[r][c]: ঘর { rs, cs, lines }, জোড়া ঘরের বাকি জায়গায় null
  function grid({ x, y, width, height, tops, lefts, cells }, k, piece) {
    const steps = (list, end) => list.map((v, i) => ((list[i + 1] ?? end) - v) * k), widths = steps(lefts, x + width), rows = tops.map(() => lefts.map(() => null));
    for (const { r, c, rs, cs, lines } of cells) rows[r][c] = { rs, cs, x: lefts[c] * k, width: sum(widths.slice(c, c + cs)), lines: oneRow(lines.map(l => piece(l))) };
    const sizes = rows.flat().flatMap(c => c?.lines || []).map(l => l.em);
    return { x: x * k, y: y * k, border: true, size: sizes.length ? middle(sizes) * 0.97 : 10, widths, heights: steps(tops, y + height), rows };
  }

  // Engine ঘরের একই লাইন কখনো দুই টুকরায় দেয়
  function oneRow(list) {
    const rows = [];
    for (const s of list.sort((a, b) => a.y - b.y)) {
      const last = rows.at(-1), [a, b] = last && last.x0 < s.x0 ? [last, s] : [s, last];
      if (last && s.y - last.y < 0.5 * s.em && a.x1 < b.x0 + s.em) Object.assign(last, { text: `${a.text} ${b.text}`, x0: a.x0, x1: b.x1, first: a.first }); else rows.push(s);
    }
    return rows;
  }

  // লাইন জুড়ে paragraph। পরের লাইনের প্রথম শব্দ আগের লাইনে আঁটত না মানে জায়গার অভাবে ভাঙা, তাই একই paragraph; আঁটত মানে ইচ্ছা করে নতুন লাইন
  const MARK = /^(\(?([০-৯]{1,3}|[0-9]{1,3}|[ক-হa-zA-Z])[.)।]|[•●▪◦*–-])\s/;
  function flow(lines, L, R, inCell) {
    const centred = l => Math.abs(l.x0 + l.x1 - L - R) < (inCell ? 1 : 2) * l.em && l.x0 - L > (inCell ? 0.7 : 1.5) * l.em;
    const wraps = lines.map((s, i) => {
      const last = lines[i - 1], step = last && s.x0 - last.x0;
      if (!last || (centred(last) ? R - L - (last.x1 - last.x0) : R - last.x1) > s.first + (inCell ? 0.6 : 0.9) * s.em) return false;
      if (s.y - last.y > 1.95 * s.em || Math.abs(s.em / last.em - 1) > 0.18 || !s.bold !== !last.bold || s.bangla !== last.bangla || MARK.test(s.text) || inCell && /^[(০-৯0-9]/.test(s.text)) return false;
      return centred(s) && centred(last) || Math.abs(step) < 0.8 * s.em || (step < 0 ? step > -6 * s.em && s.x0 - L < s.em : MARK.test(last.text) && step < 4 * s.em);      // প্রথম লাইন ভেতরে ঢোকানো, বা নম্বরের পরে বাকি লাইনগুলো ঢোকানো
    });
    const keep = inCell && wraps.filter(Boolean).length < (lines.length - 1) / 2, list = [];          // ঘরে বেশিরভাগ লাইন ইচ্ছা করে আলাদা (নাম, পদবি, আইডি) হলে সবই আলাদা
    lines.forEach((s, i) => { if (wraps[i] && !keep) list.at(-1).push(s); else list.push([s]); });
    return list.map(para => {
      const [one] = para, size = middle(para.map(l => l.em)), rest = para.slice(1), start = Math.min(...(rest.length ? rest : para).map(l => l.x0)), snug = v => (Math.abs(v) < 0.8 * size ? 0 : v);
      const align = para.every(l => centred(l) || (rest.length && l.x0 - L < size && R - l.x1 < size)) && para.some(centred) ? 'center'
        : !inCell && para.every(l => R - l.x1 < size && l.x0 - L > 0.3 * (R - L)) ? 'right' : rest.length && !inCell ? 'both' : 'left';
      return {
        text: para.map(l => l.text).reduce((a, b) => a + (/\S-$/.test(a) ? '' : ' ') + b), size, align, bold: one.bold, under: para.every(l => l.under),
        left: align === 'left' || align === 'both' ? snug(start - L) : 0, first: rest.length && align === 'both' ? snug(one.x0 - start) : 0,
        y: one.y, end: para.at(-1).y, lines: para.length, x0: one.x0, mid: (one.x0 + one.x1) / 2, wide: rest.length ? 0 : one.x1 - one.x0, shift: 0,
      };
    }).map((p, i, all) => {                                       // পাতার মাঝে নয়, কিন্তু ওপরের বা নিচের লাইনের সাথে মাঝ মেলে: letterhead বা সই এর নিচের নাম-পদবি
      const near = q => q?.lines === 1 && Math.abs(q.mid - p.mid) < p.size && Math.abs(q.x0 - p.x0) > p.size && Math.abs(q.y - p.y) < 3 * p.size;
      return inCell || p.lines > 1 || p.align === 'center' || !(near(all[i - 1]) || near(all[i + 1])) ? p : { ...p, align: 'center', left: 0, shift: p.mid - (L + R) / 2 };
    }).map(p => ({ ...p, out: Math.max(0, 1.05 * p.wide - (R - L - p.left - 2 * Math.abs(p.shift))) }));
  }
  // এক সারিতে দূরে দূরে কয়েকটি লেখা: tab দিয়ে
  const tabbed = (row, L, R) => ({
    text: row.map(s => s.text).join('\t'), parts: row, size: middle(row.map(s => s.em)), align: 'left', bold: row.every(s => s.bold), under: false, left: Math.max(0, row[0].x0 - L), first: 0, out: Math.max(0, row.at(-1).x1 + row.at(-1).em - R), y: row[0].y, end: row[0].y, lines: 1,
    tabs: row.slice(1).map((s, i) => (i === row.length - 2 && R - s.x1 < 2 * s.em ? ['right', R - L] : ['left', s.x0 - L])),
  });
  const inside = cell => {
    const list = flow(cell.lines, cell.x, cell.x + cell.width, true), even = cell.lines.every(l => Math.abs(l.x0 + l.x1 - 2 * cell.x - cell.width) < l.em);
    return even && list.some(p => p.align === 'center') ? list.map(p => ({ ...p, align: 'center' })) : list;
  };
  const upright = (cell, y, h) => (cell.lines.length && Math.abs((cell.lines[0].y + cell.lines.at(-1).y) / 2 - y - h / 2) > 0.15 * h ? 'top' : 'center');       // ঘরের লেখা ওপরে না মাঝে

  // ---------- ফাইল বানানো ----------
  const WHOLE = { '\u09af\u09bc': '\u09df', '\u09a1\u09bc': '\u09dc', '\u09a2\u09bc': '\u09dd' };      // য় ড় ঢ় এক অক্ষর হিসেবে: keyboard এ এভাবেই লেখা হয়, আর ভাঙা থাকলে Excel এ ফোঁটা সরে যায়
  const safe = text => text.replace(/[\u09af\u09a1\u09a2]\u09bc/g, c => WHOLE[c]).replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const types = list => `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${list.map(([path, type]) => `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`).join('')}</Types>`;
  const links = list => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, to], i) => `<Relationship Id="rId${i + 1}" Type="${OFFICE}/${type}" Target="${to}"/>`).join('')}</Relationships>`;

  // docx ও xlsx আসলে zip। files: { path: লেখা }; লেখা ছোট, তাই চাপানো (compress) হয় না
  function zip(files) {
    const table = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
    const parts = [], list = [];
    let size = 0;
    const put = (to, sign, numbers, name, data = new Uint8Array()) => {
      const head = new DataView(new ArrayBuffer(4 + sum(numbers.map(([bytes]) => bytes))));
      head.setUint32(0, sign, true);
      let at = 4;
      for (const [bytes, v] of numbers) { if (bytes === 2) head.setUint16(at, v, true); else head.setUint32(at, v, true); at += bytes; }
      to.push(head, name, data);
      return head.byteLength + name.length + data.length;
    };
    for (const [path, text] of Object.entries(files)) {
      const name = new TextEncoder().encode(path), data = new TextEncoder().encode(text);
      let crc = -1;
      for (const b of data) crc = table[(crc ^ b) & 255] ^ (crc >>> 8);
      const facts = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 33], [4, ~crc >>> 0], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
      put(list, 0x02014b50, [[2, 20], ...facts, [2, 0], [2, 0], [2, 0], [4, 0], [4, size]], name);
      size += put(parts, 0x04034b50, facts, name, data);
    }
    const n = Object.keys(files).length, index = sum(list.map(x => x.byteLength));
    put(list, 0x06054b50, [[2, 0], [2, 0], [2, n], [2, n], [4, index], [4, size], [2, 0]], new Uint8Array());
    return [...parts, ...list];
  }

  // ---------- Word ----------
  const tw = pt => Math.round(pt * 20);                           // Word এর মাপ: ১ pt এর ২০ ভাগের ১ ভাগ
  function word(pages) {
    const letters = (size, bold, under) => `<w:rPr>${bold ? '<w:b/><w:bCs/>' : ''}<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>${under ? '<w:u w:val="single"/>' : ''}</w:rPr>`;
    const lineOf = (p, size = p.size) => size * LINE * (p.lines > 1 ? clamp((p.end - p.y) / (p.lines - 1) / (size * LINE), 0.9, 2) : 1);       // এক লাইনের উচ্চতা, কাগজের লাইনের ফাঁক থেকে
    const indent = ({ align, left, first, shift = 0, out }) => {     // out: এক লাইনের লেখা সীমার কতটা বাইরে যায়; ততটা জায়গা না দিলে ভেঙে দুই লাইন হয়
      const from = align === 'center' ? Math.max(0, 2 * shift) - out / 2 : Math.max(0, left), to = align === 'center' ? Math.max(0, -2 * shift) - out / 2 : -out;
      return from || to || first ? `<w:ind w:left="${tw(from)}" w:right="${tw(to)}"${first > 0 ? ` w:firstLine="${tw(first)}"` : first ? ` w:hanging="${tw(-first)}"` : ''}/>` : '';
    };
    const para = (p, size, before, more = '', tight = 1) => {
      const look = letters(size, p.bold, p.under);
      return `<w:p><w:pPr>${p.tabs ? `<w:tabs>${p.tabs.map(([kind, at]) => `<w:tab w:val="${kind}" w:pos="${tw(at)}"/>`).join('')}</w:tabs>` : ''}<w:spacing w:before="${tw(before)}" w:after="0" w:line="${Math.round(240 * tight * lineOf(p, size) / (size * LINE))}" w:lineRule="auto"/>${
        indent(p)}<w:jc w:val="${p.align}"/>${look}${more}</w:pPr>${
        p.text.split('\t').map((t, i) => `<w:r>${look}${i ? '<w:tab/>' : ''}<w:t xml:space="preserve">${safe(t)}</w:t></w:r>`).join('')}</w:p>`;
    };
    const blank = (size, more = '') => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${tw(size)}" w:lineRule="exact"/>${letters(1)}${more}</w:pPr></w:p>`;
    const table = (t, L, rowly) => {
      let top = t.y;
      const rows = t.rows.map((row, r) => {
        const cells = [];
        for (let c = 0; c < row.length;) {
          let from = r;
          while (!t.rows[from][c]) from--;                        // ওপরের ঘরের সাথে জোড়া
          const cell = t.rows[from][c], wide = sum(t.widths.slice(c, c + cell.cs)), tall = sum(t.heights.slice(r, r + cell.rs));
          cells.push(`<w:tc><w:tcPr><w:tcW w:w="${tw(wide)}" w:type="dxa"/>${cell.cs > 1 ? `<w:gridSpan w:val="${cell.cs}"/>` : ''}${cell.rs > 1 ? `<w:vMerge${from === r ? ' w:val="restart"' : ''}/>` : ''}<w:vAlign w:val="${upright(cell, top, tall)}"/></w:tcPr>${
            (from === r && inside(cell).map(p => para({ ...p, left: 0, out: 0, lines: 1 }, t.size, 0, '', TIGHT)).join('')) || `<w:p><w:pPr>${letters(t.size)}</w:pPr></w:p>`}</w:tc>`);
          c += cell.cs;
        }
        top += t.heights[r];
        return `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${tw(t.heights[r] * rowly)}" w:hRule="atLeast"/></w:trPr>${cells.join('')}</w:tr>`;
      });
      return `<w:tbl><w:tblPr>${t.border ? '<w:tblStyle w:val="TableGrid"/>' : ''}<w:tblW w:w="${tw(sum(t.widths))}" w:type="dxa"/><w:tblInd w:w="${tw(t.x - L)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="50" w:type="dxa"/><w:right w:w="50" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${t.widths.map(v => `<w:gridCol w:w="${tw(v)}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`;
    };
    const body = pages.map(({ pw, ph, left, right, blocks }, i) => {
      const start = b => (b.rows ? b.y : b.y - b.size * LINE / 2), stop = b => (b.rows ? b.y + sum(b.heights) : b.end + b.size * LINE / 2), top = blocks.length ? clamp(start(blocks[0]), 24, 90) : 72;
      const gaps = blocks.map((b, j) => Math.max(0, start(b) - (j ? stop(blocks[j - 1]) : top)));
      // Word এ কত জায়গা লাগবে তার হিসাব, যাতে এক পাতার লেখা এক পাতাতেই থাকে। না আঁটলে নিচের margin, লাইন ও সারি একটু করে চাপানো, আর বাকি জায়গা অনুযায়ী মাঝের ফাঁক
      let bottom, tight, rowly, fit;
      for ([bottom, tight, rowly] of [[50, 1, 0.96], [30, 0.92, 0.9], [14, 0.85, 0.75]]) {
        const need = b => (b.rows ? sum(b.rows.map((row, r) => Math.max(b.heights[r] * rowly, ...row.map(c => (c?.rs === 1 ? sum(inside(c).map(p => p.lines)) * b.size * LINE * TIGHT + 1 : 0))) + 0.5)) : b.lines * (lineOf(b) * tight + 0.1 * b.size));       // একটু বেশি ধরা: বাংলা-English মেশানো লাইন ও সারির দাগ কিছু বাড়তি জায়গা নেয়
        bottom = blocks.length ? clamp(ph - stop(blocks.at(-1)) - 12, 14, bottom) : 72;
        fit = clamp((ph - top - bottom - 8 - sum(blocks.map(need))) / (sum(gaps) || 1), 0, 0.96);
        if (fit > 0.5) break;
      }
      const section = `<w:sectPr><w:pgSz w:w="${tw(pw)}" w:h="${tw(ph)}"${pw > ph ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${tw(top)}" w:right="${tw(clamp(right, 24, 100))}" w:bottom="${tw(bottom)}" w:left="${tw(clamp(left, 24, 100))}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
      const final = i === pages.length - 1, out = [];
      blocks.forEach((b, j) => {
        const room = gaps[j] * fit;
        if (!b.rows) return out.push(para(b, b.size, room, !final && j === blocks.length - 1 ? section : '', tight));
        if (j && (blocks[j - 1].rows || room > 2)) out.push(blank(Math.max(1, room)));       // পরপর দুই টেবিল মাঝে কিছু না থাকলে Word জুড়ে ফেলে
        out.push(table(b, left, rowly));
      });
      if (!blocks.length || blocks.at(-1).rows) out.push(blank(1, final ? '' : section));
      return out.join('') + (final ? section : '');
    }).join('');
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', edge = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`).join('');
    return zip({
      '[Content_Types].xml': types([['word/document.xml', 'wordprocessingml.document.main'], ['word/styles.xml', 'wordprocessingml.styles'], ['word/settings.xml', 'wordprocessingml.settings']]),
      '_rels/.rels': links([['officeDocument', 'word/document.xml']]),
      'word/_rels/document.xml.rels': links([['styles', 'styles.xml'], ['settings', 'settings.xml']]),
      'word/document.xml': `${XML}<w:document ${W}><w:body>${body}</w:body></w:document>`,
      'word/settings.xml': `${XML}<w:settings ${W}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
      'word/styles.xml': `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${EN}" w:hAnsi="${EN}" w:eastAsia="${EN}" w:cs="${BN}"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:bidi="bn-BD"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/></w:tblPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>${edge}</w:tblBorders></w:tblPr></w:style></w:styles>`,
    });
  }

  // ---------- Excel ----------
  const LAKH = ['[>=10000000]##\\,##\\,##\\,##0', '[>=100000]##\\,##\\,##0', '##,##0'];
  // পুরো ঘরটি একটি সংখ্যা হলে আসল সংখ্যা, যাতে যোগ-বিয়োগ চলে, কিন্তু দেখতে কাগজের মতোই (বাংলা অঙ্ক, কমা, দশমিক, /-)। সামনে ০ থাকলে (ফোন, কোড) লেখাই থাকে
  function number(text) {
    const bangla = /[০-৯]/.test(text), m = !(bangla && /[0-9]/.test(text)) && /^(-?)(\d[\d,]*)(\.\d+)?(\/-)?$/.exec(text.replace(/[০-৯]/g, d => d.charCodeAt(0) - 0x9e6));
    if (!m || /^0\d/.test(m[2])) return null;
    const whole = m[2].replace(/,/g, ''), tail = (m[3] ? '.' + '0'.repeat(m[3].length - 1) : '') + (m[4] ? '"/-"' : ''), lead = bangla ? '[$-5000445]' : '';
    if (whole.length + (m[3] || '').length > 15) return null;
    const ways = [['en-IN', LAKH], ['en-US', ['#,##0']]], way = m[2] === whole ? ['0'] : (bangla ? ways : ways.reverse()).find(([place]) => (+whole).toLocaleString(place) === m[2])?.[1];
    return way ? { value: +(m[1] + whole + (m[3] || '')), format: way.map(f => f.replace(/^(\[>=\d+\])?/, `$1${lead}`) + tail).join(';') } : null;
  }
  function excel(pages) {
    const fonts = [`<font><sz val="11"/><name val="Calibri"/></font>`], formats = [], looks = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>'];
    const index = (list, x) => { if (!list.includes(x)) list.push(x); return list.indexOf(x); };
    const style = ({ text, size, bold, under, align = 'left', v = 'center', left = 0, border, wrap = true }, format) => index(looks, `<xf numFmtId="${format ? 164 + index(formats, format) : text ? 49 : 0}" fontId="${
      index(fonts, `<font>${bold ? '<b/>' : ''}${under ? '<u/>' : ''}<sz val="${size}"/><name val="${/[\u0980-\u09ff]/.test(text) || !text ? BN : EN}"/></font>`)}" fillId="0" borderId="${border ? 1 : 0}" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${align === 'both' ? 'left' : align}" vertical="${v}"${align === 'left' && left ? ` indent="${Math.round(left / 7)}"` : ''}${wrap ? ' wrapText="1"' : ''}/></xf>`);
    const name = c => (c > 25 ? name(Math.floor(c / 26) - 1) : '') + String.fromCharCode(65 + c % 26), ref = (r, c) => name(c) + (r + 1);

    const sheets = pages.map(({ pw, ph, left, right, blocks }) => {
      const tables = blocks.filter(b => b.rows), n = Math.max(1, ...tables.map(t => t.widths.length), ...blocks.map(b => b.parts?.length || 1)), full = pw - left - right;
      const widths = Array.from({ length: n }, (_, c) => Math.max(0, ...tables.map(t => t.widths[c] || 0)) || full / n), total = sum(widths), rows = [], merges = [];
      const cell = (r, c, look) => {
        const found = look.text && number(look.text), s = style(look, found?.format);
        return found ? `<c r="${ref(r, c)}" s="${s}"><v>${found.value}</v></c>` : look.text ? `<c r="${ref(r, c)}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${safe(look.text)}</t></is></c>` : `<c r="${ref(r, c)}" s="${s}"/>`;
      };
      const add = (height, cells) => rows.push(`<row r="${rows.length + 1}" ht="${clamp(height, 4, 409).toFixed(1)}" customHeight="1">${cells(rows.length)}</row>`);
      const tall = (text, size, wide) => sum(text.split('\n').map(t => Math.ceil(width(t) * size * 1.05 / (wide - 6)) || 1)) * size * 1.4 + size * 0.5;       // লেখা ভাঁজ হয়ে কত উঁচু হবে
      const merge = (r, c, rs, cs) => { if (rs * cs > 1) merges.push(`${ref(r, c)}:${ref(r + rs - 1, c + cs - 1)}`); };
      let y = null;
      for (const b of blocks) {
        const from = b.rows ? b.y : b.y - b.size * LINE / 2;
        if (y != null && from - y > 0.8 * b.size) add(Math.min(from - y, 30), () => '');
        if (b.rows) {
          const base = rows.length;
          let top = b.y;
          b.rows.forEach((row, r) => {
            const texts = row.map(c => c && inside(c)), heights = row.map((c, i) => (c && c.rs === 1 ? tall(texts[i].map(p => p.text).join('\n'), b.size, sum(widths.slice(i, i + c.cs))) + 2 : 0));
            add(Math.max(b.heights[r], ...heights), at => b.rows[r].map((c, i) => {
              if (!c) return b.border ? cell(at, i, { text: '', size: b.size, border: true }) : '';
              merge(base + r, i, c.rs, c.cs);
              const list = texts[i];
              return cell(at, i, { text: list.map(p => p.text).join('\n'), size: b.size, bold: list.length > 0 && list.every(p => p.bold), align: list[0]?.align, v: upright(c, top, sum(b.heights.slice(r, r + c.rs))), border: b.border });
            }).join(''));
            top += b.heights[r];
          });
          y = b.y + sum(b.heights);
        } else if (b.parts) {
          const slots = [];                                       // প্রতিটি টুকরা কাগজে যে কলামের জায়গায়; একই কলামে দুটি পড়লে একসাথে
          b.parts.forEach((s, i, all) => {
            const end = i === all.length - 1 && b.tabs.at(-1)[0] === 'right';
            let c = 0, x = left;
            while (c < n - 1 && (end || s.x0 >= x + widths[c])) x += widths[c++];
            slots[c] = { ...s, text: slots[c] ? `${slots[c].text} ${s.text}` : s.text, bold: slots[c] ? b.bold : s.bold, size: b.size, align: end ? 'right' : 'left', left: 0, wrap: false };
          });
          add(b.size * 1.4, at => slots.map((s, c) => cell(at, c, s)).join(''));
          y = b.end + b.size * LINE / 2;
        } else {
          merge(rows.length, 0, 1, n);
          add(Math.max(b.size * 1.4, tall(b.text, b.size, total)), at => cell(at, 0, b));
          y = b.end + b.size * LINE / 2;
        }
      }
      const cols = widths.map((v, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(2, (v * 96 / 72 - 5) / 7).toFixed(2)}" customWidth="1"/>`).join('');
      return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${rows.join('')}</sheetData>${
        merges.length ? `<mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="${Math.max(pw, ph) > 1000 ? 5 : 9}" orientation="${pw > ph ? 'landscape' : 'portrait'}" fitToHeight="0"/></worksheet>`;
    });
    const line = ['left', 'right', 'top', 'bottom'].map(s => `<${s} style="thin"><color auto="1"/></${s}>`).join(''), list = (tag, items) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
    return zip({
      '[Content_Types].xml': types([['xl/workbook.xml', 'spreadsheetml.sheet.main'], ['xl/styles.xml', 'spreadsheetml.styles'], ...sheets.map((_, i) => [`xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet'])]),
      '_rels/.rels': links([['officeDocument', 'xl/workbook.xml']]),
      'xl/workbook.xml': `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}"><sheets>${sheets.map((_, i) => `<sheet name="Page ${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': links([...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']]),
      'xl/styles.xml': `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${formats.length ? list('numFmts', formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${safe(f)}"/>`)) : ''}${list('fonts', fonts)}${
        list('fills', ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'])}${list('borders', ['<border><left/><right/><top/><bottom/><diagonal/></border>', `<border>${line}<diagonal/></border>`])}${list('cellStyleXfs', [looks[0]])}${list('cellXfs', looks)}</styleSheet>`,
      ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, s])),
    });
  }

  // ---------- চালানো ----------
  const maker = (tool, make, ext, type) => async files => {
    let file, n;
    await job(async () => {
      const pages = await TextTool.readFiles(files, tool);
      if (!pages.length) return;
      n = pages.length;
      file = new File(make(pages.map(layout)), fileName(baseOf(files[0])) + ext, { type: 'application/vnd.openxmlformats-officedocument.' + type });
    });
    if (file) shareFiles([file], file.name, `${count(n, 'page')} · Check names and numbers against the original`);
  };
  return {
    layout, word, excel,
    toWord: maker('Convert to Word', word, '.docx', 'wordprocessingml.document'),
    toExcel: maker('Convert to Excel', excel, '.xlsx', 'spreadsheetml.sheet'),
  };
})();
