// QR ও barcode পড়া (lib/zxing.js)। Camera পেজের "QR / Barcode" অংশ থেকে live video বা ছবি আসে, ফল #codes এ দেখায়। কিছু জমা থাকে না, নিজে থেকে কোনো link খোলে না।
const Code = (() => {
  const box = $('#codes'), tip = $('#tip');
  let lib = null;

  // Library ১.৩ MB, তাই প্রথমবার লাগলে তবেই load। .wasm ফাইলটি base64 করে রাখা, যাতে index.html এ double-click করলেও চলে
  const load = src => new Promise((done, fail) => {
    document.head.append(Object.assign(document.createElement('script'), { src, onload: done, onerror: () => fail(new Error(src + ' not found')) }));
  });
  const ready = () => lib ||= Promise.all([load('lib/zxing.js'), load('lib/zxing.wasm.js')])
    .then(() => ZXingWASM.prepareZXingModule({ overrides: { wasmBinary: Uint8Array.from(atob(ZXING_WASM), c => c.charCodeAt(0)).buffer }, fireImmediately: true }))
    .catch(e => { lib = null; throw e; });                       // পরের বার আবার চেষ্টা

  async function decode(canvas) {
    await ready();
    const found = await ZXingWASM.readBarcodes(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height));
    return found.filter((c, i) => c.text && found.findIndex(d => d.text === c.text) === i);
  }

  // live(): camera পেজ এখনো খোলা কি না
  async function watch(video, live) {
    tip.textContent = 'Loading code reader…';
    try { await ready(); } catch (e) {
      console.error(e);
      if (live()) tip.textContent = 'The code reader could not be loaded. Check your internet and open this page again.';
      return;
    }
    const [c, x] = canvasOf(1, 1);
    let last = '', seen = [], empty = 0;                         // seen: দেখানো হয়ে গেছে; camera র সামনে থেকে না সরা পর্যন্ত আবার দেখায় না
    while (live()) {
      if (!box.open && video.videoWidth) {
        tip.textContent = 'Point the camera at a QR code or barcode';
        c.width = video.videoWidth;
        c.height = video.videoHeight;
        x.drawImage(video, 0, 0);
        const found = await decode(c), fresh = found.filter(f => !seen.includes(f.text)), now = fresh.map(f => f.text).sort().join('\n');
        if (!live()) return;
        empty = found.length ? 0 : empty + 1;
        if (empty > 4) seen = [];
        if (now && now === last) { seen = found.map(f => f.text); show(fresh); }      // পর পর দুই frame এ একই ফল এলে তবেই, যাতে ভুল পড়া না দেখায়
        last = now;
      }
      await new Promise(r => setTimeout(r, 100));
    }
  }

  async function read(files, live) {
    const found = [];
    let hint = 'Try a sharper picture with the whole code in view.';
    for (const f of files) {
      try { found.push(...await decode(await imageToCanvas(f))); }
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
      copy.onclick = () => navigator.clipboard.writeText(text).then(() => { copy.textContent = 'Copied'; }, e => { console.error(e); copy.textContent = 'Copy failed'; });
      share.hidden = !navigator.share;
      share.onclick = () => navigator.share({ text }).catch(e => { if (e.name !== 'AbortError') console.error(e); });
      return li;
    }));
    if (!box.open) box.showModal();
  }
  box.onclick = e => { if (e.target === box) box.close(); };     // বাইরে চাপ দিলে বন্ধ

  return { watch, read };
})();
