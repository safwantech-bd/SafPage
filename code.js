// QR ও barcode পড়া (lib/zxing.js)। Camera পেজের "QR / Barcode" অংশ থেকে live video বা ছবি আসে, ফল #codes এ দেখায়। কিছু জমা থাকে না, নিজে থেকে কোনো link খোলে না।
const Code = (() => {
  const box = $('#codes'), tip = $('#tip');
  const WIDE = 1920;                                             // পুরো frame এই মাপে পড়া হয় (px), নইলে ফোনে ধীর
  let lib = null;

  // Library ১.৩ MB, তাই প্রথমবার লাগলে তবেই load। .wasm ফাইলটি base64 করে রাখা, যাতে index.html এ double-click করলেও চলে
  const ready = () => lib ||= Promise.all(['lib/zxing.js', 'lib/zxing.wasm.js', 'code128.js'].map(loadScript))
    .then(() => ZXingWASM.prepareZXingModule({ overrides: { wasmBinary: Uint8Array.from(atob(ZXING_WASM), c => c.charCodeAt(0)).buffer }, fireImmediately: true }))
    .catch(e => { lib = null; throw e; });                       // পরের বার আবার চেষ্টা

  async function decode(canvas, options) {
    await ready();
    const found = await ZXingWASM.readBarcodes(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), options);
    return found.filter((c, i) => c.text && found.findIndex(d => d.text === c.text) === i);
  }

  // Library না পারলে: কালি ছড়ানো Code 128 (code128.js)
  const blotted = canvas => {
    const text = Code128.find(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height));
    return text ? [{ text, format: 'Code128' }] : [];
  };

  // live(): camera পেজ এখনো খোলা কি না
  async function watch(video, live) {
    tip.textContent = 'Loading code reader…';
    try { await ready(); } catch (e) {
      console.error(e);
      if (live()) tip.textContent = 'The code reader could not be loaded. Check your internet and open this page again.';
      return;
    }
    const [c, x] = canvasOf(1, 1);
    const part = (w, h, long) => {                               // frame এর মাঝখানের w×h অংশ, লম্বায় long এর বেশি নয়
      const k = Math.min(1, long / Math.max(w, h));
      c.width = Math.round(w * k);
      c.height = Math.round(h * k);
      x.drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - h) / 2, w, h, 0, 0, c.width, c.height);
      return c;
    };
    let last = '', seen = [], empty = 0;                         // seen: দেখানো হয়ে গেছে; camera র সামনে থেকে না সরা পর্যন্ত আবার দেখায় না
    while (live()) {
      if (!box.open && video.videoWidth) {
        tip.textContent = 'Fit the QR code or barcode inside the box';
        const w = video.videoWidth, h = video.videoHeight, big = Math.max(w, h) > WIDE;
        const whole = () => part(w, h, WIDE), near = () => part(0.86 * w, Math.min(0.86 * w / 1.586, 0.86 * h), 2600);
        let found = await decode(whole());
        if (!found.length && big) {                              // ঘন barcode এর সরু দাগ ছোট করলে মিশে যায়, তাই দাগ দেওয়া ঘরটা (style.css এর .guide) আসল মাপে
          await new Promise(r => setTimeout(r, 30));
          if (!live()) return;
          found = await decode(near(), { tryInvert: false, tryDownscale: false });
        }
        if (!found.length) {
          await new Promise(r => setTimeout(r, 30));
          if (!live()) return;
          found = blotted(c);
          if (found.length && !seen.includes(found[0].text)) {   // এখনই নতুন frame এ মিলিয়ে নেওয়া, নইলে আবার পুরো একবার ঘুরে আসতে কয়েক সেকেন্ড লাগে
            await new Promise(r => setTimeout(r, 30));
            if (!live()) return;
            if (blotted((big ? near : whole)())[0]?.text === found[0].text) last = found[0].text;
          }
        }
        const fresh = found.filter(f => !seen.includes(f.text)), now = fresh.map(f => f.text).sort().join('\n');
        if (!live()) return;
        empty = found.length ? 0 : empty + 1;
        if (empty > 4) seen = [];
        if (now && now === last) { seen = found.map(f => f.text); show(fresh); }      // দুই frame এ একই ফল এলে তবেই, যাতে ভুল পড়া না দেখায়
        if (now) last = now;                                     // মাঝে এক দুই frame এ না পড়লেও চলে
      }
      await new Promise(r => setTimeout(r, 100));
    }
  }

  async function read(files, live) {
    const found = [];
    let hint = 'Try a sharper picture with the whole code in view.';
    for (const f of files) {
      try {
        let c = await imageToCanvas(f), codes = await decode(c);
        if (!codes.length) { c = await imageToCanvas(f, 4200); codes = blotted(c); }         // ঘন barcode এর জন্য বড় মাপে
        found.push(...codes);
      }
      catch (e) { console.error(e); hint = `Could not read ${f.name}.`; }
    }
    if (live()) show(found, hint);
  }

  function show(list, hint) {
    $('#codes h2').textContent = list.length > 1 ? `${list.length} codes found` : list.length ? 'Code found' : 'No code found';
    $('#codes p').textContent = list.length ? '' : hint;
    $('#codes ul').replaceChildren(...list.map(({ text, format }) => {
      const li = $('#code-row').content.firstElementChild.cloneNode(true), open = li.querySelector('a'), [copy, share] = li.querySelectorAll('button');
      li.querySelector('small').textContent = ZXingWASM.formatToLabel(format);
      li.querySelector('b').textContent = text;
      open.hidden = !/^(https?|mailto|tel):/i.test(text);        // অন্য ধরনের link (যেমন javascript:) খোলা নিরাপদ নয়
      if (!open.hidden) open.href = text;
      copy.onclick = () => navigator.clipboard.writeText(text).then(() => { copy.textContent = 'Copied'; showOk(copy); }, e => { console.error(e); copy.textContent = 'Copy failed'; });
      share.hidden = !navigator.share;
      share.onclick = () => navigator.share({ text }).catch(e => { if (e.name !== 'AbortError') console.error(e); });
      return li;
    }));
    if (!box.open) box.showModal();
  }
  box.onclick = e => { if (e.target === box) box.close(); };     // বাইরে চাপ দিলে বন্ধ

  return { watch, read };
})();
