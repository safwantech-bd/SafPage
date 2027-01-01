// Tools এর PDF অংশ: Merge (device এর কয়েকটি PDF এক করা; জমা scan এর merge app.js এ), Split (page বেছে আলাদা PDF) ও Compress (ভেতরের ছবি ছোট করা)। lib/pdf-lib.min.js মূল PDF এর page ই নেয়, তাই লেখা লেখাই থাকে, ছবি হয়ে যায় না।
// ফল জমা থাকে না, সরাসরি #share এ যায় (Download, WhatsApp, Email)।
const PdfTools = (() => {
  const base = file => file.name.replace(/\.pdf$/i, ''), pause = () => new Promise(r => setTimeout(r, 30));     // পর্দায় অগ্রগতি দেখানোর সুযোগ
  const toFile = (bytes, name) => new File([bytes], fileName(name) + '.pdf', { type: 'application/pdf' });
  let lib = null;

  async function load(bytes) {
    await (lib ||= loadScript('lib/pdf-lib.min.js').catch(e => { lib = null; throw e; }));
    try { return await PDFLib.PDFDocument.load(bytes, { updateMetadata: false }); }
    catch (e) { throw /encrypted/.test(e.message) ? Object.assign(e, { name: 'PasswordException' }) : e; }
  }

  // ---------- Split ----------
  const box = $('#split'), input = $('#split-pages'), modes = $$('#split .switch button');
  let from = null, mode = 0;                                     // from: { name, pdf, n }; mode: ০ সব এক PDF এ, ১ প্রতিটি range আলাদা, ২ প্রতিটি page আলাদা

  const label = ([a, b]) => (a === b ? `${a}` : `${a}-${b}`);
  // "1-3, 5" → [[1, 3], [5, 5]]; এমন page না থাকলে null
  function ranges() {
    const parts = input.value.replace(/[০-৯]/g, d => d.charCodeAt(0) - 0x9e6).replace(/\s*[-–—]\s*/g, '-').split(/[\s,;،]+/).filter(Boolean);
    const list = parts.map(p => /^(\d+)(?:-(\d+))?$/.exec(p)).map(m => m && [+m[1], +(m[2] || m[1])].sort((a, b) => a - b));
    return list.every(r => r && r[0] >= 1 && r[1] <= from.n) ? list : null;
  }
  const pagesOf = list => [...new Set(list.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)))];
  // কোন কোন PDF হবে: [{ pages, name }]
  function plan(list) {
    if (mode === 1) return list.map(r => ({ pages: pagesOf([r]), name: 'pages ' + label(r) }));
    if (mode === 2) return pagesOf(list).map(p => ({ pages: [p], name: 'page ' + p }));
    const all = list.map(label).join(', ');
    return [{ pages: pagesOf(list), name: all.length > 40 ? 'split' : 'pages ' + all }];
  }

  function paint() {
    const list = ranges(), on = new Set(list ? pagesOf(list) : []), n = on.size;
    $$('#split li button').forEach((b, i) => b.setAttribute('aria-checked', on.has(i + 1)));
    modes.forEach((b, i) => b.setAttribute('aria-pressed', i === mode));
    $('#split-ok').disabled = !n;
    $('#split .tell').textContent = !list ? `Use page numbers from 1 to ${from.n}, like 1-3, 5.` : !n ? 'Tap the pages you want, or type their numbers, like 1-3, 5.'
      : mode === 0 ? `Makes 1 PDF with ${count(n, 'page')}.` : mode === 1 ? `Makes ${count(list.length, 'PDF')}, one for each range: ${list.map(label).join(', ')}.` : `Makes ${count(n, 'PDF')}, one for each page.`;
  }
  function tap(p) {                                              // লেখা range গুলো যেমন আছে তেমন রেখে একটি page যোগ বা বাদ
    const list = ranges() || [], had = list.some(([a, b]) => a <= p && p <= b), before = list.find(r => r[1] === p - 1);
    let next = list;
    if (had) next = list.flatMap(([a, b]) => (p < a || p > b ? [[a, b]] : [[a, p - 1], [p + 1, b]].filter(([c, d]) => c <= d)));
    else if (before) before[1] = p;
    else next = [...list, [p, p]].sort((x, y) => x[0] - y[0]);
    input.value = next.map(label).join(', ');
    paint();
  }

  const split = file => job(async () => {
    say('Opening PDF…');
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
      const pdf = await load(bytes);
      from = { name: base(file), pdf, n: pdf.getPageCount() };
    } catch (e) { return cannotOpen(file, e); }
    if (from.n < 2) return troubles.push('This PDF has only one page, so there is nothing to split.');
    freePages(from.pdf);
    mode = 0;
    input.value = '';
    $('#split small').textContent = `${file.name} · ${count(from.n, 'page')}`;
    $('#split ul').replaceChildren(...Array.from({ length: from.n }, (_, i) => {
      const li = document.createElement('li');
      li.innerHTML = `<button role="checkbox" aria-label="Page ${i + 1}"><img alt=""><b>${i + 1}</b></button>`;
      li.firstChild.onclick = () => tap(i + 1);
      return li;
    }));
    paint();
    box.showModal();
    drawThumbs(bytes, from).catch(console.error);                // ছোট ছবি না এলেও নম্বর দিয়ে কাজ চলে
  });

  async function drawThumbs(bytes, mine) {
    const pdf = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise, imgs = $$('#split li img');
    for (let i = 0; i < pdf.numPages && from === mine; i++) {
      const page = await pdf.getPage(i + 1), size = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: 260 / Math.max(size.width, size.height) });
      const [c, canvasContext] = canvasOf(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvasContext, viewport, background: '#fff' }).promise;
      page.cleanup();
      imgs[i].src = c.toDataURL('image/jpeg', 0.75);
    }
    await pdf.destroy();
  }

  // অন্য page এর সাথে জোড়া খোলা: নইলে ভেতরের link বা form ধরে বাদ দেওয়া page গুলোও নতুন PDF এ চলে যায়
  function freePages(pdf) {
    const { PDFName, PDFDict } = PDFLib, is = (d, key, name) => d.lookup(PDFName.of(key)) === PDFName.of(name);
    if (pdf.catalog.has(PDFName.of('AcroForm'))) {
      try { pdf.getForm().flatten({ updateFieldAppearances: false }); }           // form এ লেখা তথ্য page এর লেখা হয়ে থাকে
      catch (e) { console.error(e); }
    }
    for (const page of pdf.getPages()) {
      const notes = page.node.Annots();
      for (let i = (notes?.size() || 0) - 1; i >= 0; i--) {
        const note = notes.lookup(i), act = note instanceof PDFDict && note.lookup(PDFName.of('A'));
        if (note instanceof PDFDict && is(note, 'Subtype', 'Link') && (note.has(PDFName.of('Dest')) || act instanceof PDFDict && is(act, 'S', 'GoTo'))) notes.remove(i);
      }
    }
  }

  input.oninput = paint;
  input.onkeydown = e => { if (e.key === 'Enter') $('#split-ok').click(); };
  modes.forEach((b, i) => { b.onclick = () => { mode = i; paint(); }; });
  box.onclose = () => { from = null; $('#split ul').replaceChildren(); };
  $('#split-ok').onclick = async () => {
    const { name, pdf } = from, list = plan(ranges()), files = [];
    box.close();
    await job(async () => {
      for (const part of list) {
        say(`Making PDF ${files.length + 1} of ${list.length}`);
        await pause();
        const out = await PDFLib.PDFDocument.create();
        (await out.copyPages(pdf, part.pages.map(p => p - 1))).forEach(p => out.addPage(p));
        files.push(toFile(await out.save(), `${name} - ${part.name}`));
      }
    });
    if (files.length === list.length) shareFiles(files, files.length > 1 ? `${name} (${files.length} PDFs)` : files[0].name);
  };

  // ---------- Merge ----------
  const joiner = $('#join');
  let all = [], order = [];                                      // all: দেখানো ফাইল; order: যেগুলো এক হবে, ক্রমে
  function paintJoin() {
    $$('#join li button').forEach((b, i) => {
      const n = order.indexOf(all[i]);
      b.setAttribute('aria-checked', n >= 0);
      b.querySelector('b').textContent = n >= 0 ? n + 1 : '';
    });
    $('#join-ok').disabled = order.length < 2;
  }
  function merge(files) {                                        // পর্দা খোলা থাকলে আগেরগুলোর সাথে যোগ হয়
    if (!joiner.open) { all = []; order = []; $('#join ul').replaceChildren(); joiner.showModal(); }
    all.push(...files);
    order.push(...files);
    $('#join ul').append(...files.map(f => {
      const li = document.createElement('li');
      li.innerHTML = '<button role="checkbox"><b></b><span></span><small></small></button>';
      li.querySelector('span').textContent = f.name;
      li.querySelector('small').textContent = size(f.size);
      li.firstChild.onclick = () => { order = order.includes(f) ? order.filter(x => x !== f) : [...order, f]; paintJoin(); };
      return li;
    }));
    paintJoin();
  }
  $('#join-more').onclick = () => $('#in-merge').click();
  $('#join-ok').onclick = async () => {
    const list = order;
    let file;
    joiner.close();
    await job(async () => {
      let out;
      for (const [i, f] of list.entries()) {
        say(`Adding PDF ${i + 1} of ${list.length}`);
        await pause();
        try {
          const pdf = await load(new Uint8Array(await f.arrayBuffer()));
          freePages(pdf);
          out ||= await PDFLib.PDFDocument.create();
          (await out.copyPages(pdf, pdf.getPageIndices())).forEach(p => out.addPage(p));
        } catch (e) { return cannotOpen(f, e); }                 // একটি বাদ দিয়ে বাকিগুলো জুড়লে user টের না-ও পেতে পারেন
      }
      file = toFile(await out.save(), base(list[0]) + ' (Merge)');
    });
    if (file) shareFiles([file], file.name);
  };

  // ---------- Compress ----------
  const LEVELS = [                                               // dpi: page এর মাপে ছবি এর বেশি ঘন থাকে না; q: JPEG এর মান
    { dpi: 120, q: 0.5, tell: 'The smallest file. Good for sending by WhatsApp or email.' },
    { dpi: 150, q: 0.65, tell: 'Much smaller, and still clear on screen and on paper.' },
    { dpi: 220, q: 0.8, tell: 'A little smaller, with almost no visible change.' },
  ];
  const press = $('#compress'), levels = $$('#compress .switch button');
  let level = 1, heavy = null;
  const size = n => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : mb(n));

  function paintLevel() {
    levels.forEach((b, i) => b.setAttribute('aria-pressed', i === level));
    $('#compress .tell').textContent = LEVELS[level].tell;
  }
  levels.forEach((b, i) => { b.onclick = () => { level = i; paintLevel(); }; });
  function compress(file) {
    heavy = file;
    $('#compress small').textContent = `${file.name} · ${size(file.size)}`;
    paintLevel();
    press.showModal();
  }
  $('#compress-ok').onclick = async () => {
    const file = heavy, { dpi, q } = LEVELS[level];
    let small = null;
    press.close();
    await job(async () => {
      say('Opening PDF…');
      let pdf;
      try { pdf = await load(new Uint8Array(await file.arrayBuffer())); } catch (e) { return cannotOpen(file, e); }
      const { PDFName, PDFRawStream } = PDFLib, all = pdf.context.enumerateIndirectObjects(), masks = new Set();
      const images = all.filter(([, o]) => o instanceof PDFRawStream && o.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image'));
      for (const [, o] of images) for (const key of ['SMask', 'Mask']) masks.add(o.dict.get(PDFName.of(key)));      // স্বচ্ছতার ছবি, JPEG করা যায় না
      const longPt = Math.max(...pdf.getPages().map(p => Math.max(p.getWidth(), p.getHeight())));
      let i = 0;
      const work = async () => {
        const { draw, stop } = painter();
        while (i < images.length) {
          const [ref, image] = images[i++];
          say(`Compressing picture ${i} of ${images.length}`);
          if (masks.has(ref)) continue;
          try {
            const less = await shrink(image, longPt, dpi, q, draw);
            if (less) pdf.context.assign(ref, less);
          } catch (e) { console.error(e); }                      // পড়া না গেলে সেই ছবি যেমন আছে তেমন থাকে
        }
        stop();
      };
      const { hardwareConcurrency: cores = 2, deviceMemory: gb = 4 } = navigator;        // একসাথে কয়টি ছবি: কম memory র ফোনে কম
      await Promise.all(Array.from({ length: Math.max(1, Math.min(8, cores - 1, gb / 2)) }, work));
      const bytes = await pdf.save();
      if (bytes.length > file.size * 0.95) return troubles.push(`This PDF could not be made smaller${level ? ' at this quality' : ''}.`);
      small = toFile(bytes, base(file) + ' (Compressed)');
    });
    if (small) shareFiles([small], small.name, `${size(file.size)} → ${size(small.size)} · ${Math.round(100 - small.size / file.size * 100)}% smaller`);
  };

  // ছবি আঁকার আলাদা thread। পেজের canvas.toBlob অবসর সময়ের অপেক্ষায় থাকে, animation চললে প্রতি ছবিতে কয়েক সেকেন্ড বসে থাকে; Worker এ সেই অপেক্ষা নেই
  function painter() {
    if (!window.OffscreenCanvas) return { draw: redraw, stop() {} };                     // পুরোনো browser: আগের মতো পেজেই
    const url = URL.createObjectURL(new Blob([`onmessage = e => (${redraw})(e.data).then(b => postMessage(b, [b.buffer]), () => postMessage(null))`]));
    const worker = new Worker(url);
    return {
      draw: task => new Promise((done, fail) => {
        worker.onmessage = e => (e.data ? done(e.data) : fail(new Error('Picture not readable')));
        worker.onerror = fail;
        worker.postMessage(task);
      }),
      stop() { worker.terminate(); URL.revokeObjectURL(url); },
    };
  }
  // Worker এর ভেতরেও চলে, তাই বাইরের কিছু ব্যবহার করা যাবে না
  async function redraw({ src, w, h, q }) {
    const pic = await createImageBitmap(src, { colorSpaceConversion: 'none' });
    const c = self.OffscreenCanvas ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(pic, 0, 0, w, h);
    pic.close();
    const jpg = await (c.convertToBlob ? c.convertToBlob({ type: 'image/jpeg', quality: q }) : new Promise(done => c.toBlob(done, 'image/jpeg', q)));
    return new Uint8Array(await jpg.arrayBuffer());
  }

  // Share এর Medium ও Small: page এর ছবি Compress এর মাপে; লাভ না হলে যেমন ছিল
  async function slim(page, level) {
    const { dpi, q } = LEVELS[level], k = Math.min(1, dpi * page.longPt / 72 / Math.max(page.w, page.h)), w = Math.round(page.w * k), h = Math.round(page.h * k);
    const jpg = await redraw({ src: page.out, w, h, q });
    return jpg.length < page.out.size ? { out: new Blob([jpg]), w, h } : page;
  }

  // একটি ছবি ছোট করে JPEG: ফল নতুন stream, লাভ না হলে বা ধরন না চিনলে null
  async function shrink(image, longPt, dpi, q, draw) {
    const { PDFName, PDFArray, PDFNumber, PDFRawStream, decodePDFRawStream } = PDFLib, { dict } = image, name = PDFName.of;
    const get = (key, d = dict) => d.lookup(name(key)), num = (key, d) => get(key, d)?.asNumber?.() ?? 0, list = v => (v instanceof PDFArray ? v.asArray().map((_, i) => v.lookup(i)) : v ? [v] : []);
    const w = num('Width'), h = num('Height'), space = list(get('ColorSpace')), filters = list(get('Filter')).map(String), parms = list(get('DecodeParms'))[0];
    const kind = String(space[0]), colors = kind === '/ICCBased' ? num('N', space[1].dict) : { '/DeviceRGB': 3, '/CalRGB': 3, '/DeviceGray': 1, '/CalGray': 1 }[kind];
    if (image.contents.length < 10000 || num('BitsPerComponent') !== 8 || ![1, 3].includes(colors) || get('Decode') || get('Mask') instanceof PDFArray || get('SMask')?.dict.has(name('Matte'))) return null;

    let bytes = image.contents, src;
    if (filters[0] === '/FlateDecode') { bytes = decodePDFRawStream(PDFRawStream.of(dict.context.obj({ Filter: 'FlateDecode' }), bytes)).decode(); filters.shift(); }
    if (filters.length === 1 && filters[0] === '/DCTDecode') {
      const jpg = plainJpeg(bytes);
      if (jpg.colors !== colors) return null;
      src = jpg.blob;
    } else if (!filters.length) {
      const how = parms ? num('Predictor', parms) : 0;
      if (how === 2) return null;
      if (how >= 10) bytes = unfilter(bytes, w * colors, h, colors);
      if (bytes.length < w * h * colors) return null;
      src = new ImageData(w, h);
      for (let i = 0, d = src.data; i < w * h; i++) { for (let c = 0; c < 3; c++) d[4 * i + c] = bytes[i * colors + (colors === 3 ? c : 0)]; d[4 * i + 3] = 255; }
    } else return null;

    const long = Math.max(w, h), inches = (Math.abs(long - longPt) < longPt * 0.02 ? A4_LONG : longPt) / 72;     // কিছু app ১ px = ১ pt ধরে বিশাল page বানায়, আসলে সেটা A4 এর মতোই
    const fit = inches * dpi / long, k = fit < 0.9 ? fit : 1, to = { w: Math.round(w * k), h: Math.round(h * k) };
    const jpg = await draw({ src, ...to, q });
    if (jpg.length > image.contents.length * 0.9) return null;
    const next = dict.clone();
    next.set(name('Width'), PDFNumber.of(to.w));
    next.set(name('Height'), PDFNumber.of(to.h));
    next.set(name('Filter'), name('DCTDecode'));
    next.delete(name('DecodeParms'));
    if (colors === 1) next.set(name('ColorSpace'), name('DeviceRGB'));             // canvas সব সময় তিন রঙের JPEG দেয়
    return PDFRawStream.of(next, jpg);
  }

  // EXIF বাদ (PDF এ ছবি ঘোরানোর EXIF মানা হয় না, কিন্তু browser মানে), আর কয় রঙের JPEG (৪ = CMYK, browser এ রং বদলে যায়)
  function plainJpeg(b) {
    const keep = [b.subarray(0, 2)];
    let i = 2, colors = 0;
    while (i < b.length - 9 && b[i] === 0xff && b[i + 1] !== 0xda) {
      const mark = b[i + 1], end = i + 2 + (b[i + 2] << 8) + b[i + 3];
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) colors = b[i + 9];
      if (mark !== 0xe1) keep.push(b.subarray(i, end));
      i = end;
    }
    return { colors, blob: new Blob([...keep, b.subarray(i)], { type: 'image/jpeg' }) };
  }

  // PNG এর মতো পাশের ও উপরের pixel এর সাথে তফাত হিসেবে রাখা ছবি খোলা
  function unfilter(b, row, h, step) {
    const o = new Uint8Array(row * h);
    for (let y = 0; y < h; y++) {
      const type = b[y * (row + 1)], from = y * (row + 1) + 1, to = y * row;
      for (let i = 0; i < row; i++) {
        const a = i < step ? 0 : o[to + i - step], up = y ? o[to + i - row] : 0, c = i < step || !y ? 0 : o[to + i - row - step], p = a + up - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
        o[to + i] = b[from + i] + [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][type];
      }
    }
    return o;
  }

  return { merge, split, compress, slim };
})();
