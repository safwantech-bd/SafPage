// Motion: কাচের ruler, LCD, আলোর টান ও শুরুর ঢাকনা। Scan এর কোনো কাজ এখানে নেই, এই ফাইল ছাড়াও সব বাটন চলে।
// নড়াচড়া সব style.css এ, শুধু transform ও opacity দিয়ে, তাই ভারী হিসাব চলার সময়ও আটকায় না।
{
  const bed = $('.bed'), splash = $('#splash');

  // ---------- ruler: প্রতি সেমি ১৫ px, তাই ২১ এ A4 ও ৪২ এ A3 ----------
  $$('.rule').forEach(r => {
    const marks = [5, 10, 15, 20, 25, 30, 35, 40, 45].map(n => `<i style="--at:${n}">${n}</i>`);
    if (!r.matches('.side')) marks.push('<i class="size" style="--at:21">A4</i>', '<i class="size" style="--at:42">A3</i>');
    r.innerHTML = marks.join('');
  });

  // ---------- LCD: ২০ অক্ষরের ২ লাইন, প্রতি অক্ষর ৫×৭ বিন্দু ----------
  // প্রতি টুকরা: অক্ষর, তারপর বাঁ থেকে ৫ কলাম (hex); কলামের সবচেয়ে ছোট bit টি উপরের বিন্দু
  const FONT = Object.fromEntries(('A7E1111117E C3E41414122 D7F4141221C E7F49494941 G3E41415132 I00417F4100 K7F08142241 M7F0204027F N7F0408107F O3E4141413E '
    + 'P7F09090906 R7F09192946 S4649494931 U3F4040403F W3F4038403F Y0304780403 03E5149453E 100427F4000 24261514946 32141454B31 41814127F10 52745454539 '
    + '63C4A494930 70171090503 83649494936 9064949291E').split(' ').map(s => [s[0], s.slice(1).match(/../g).map(h => parseInt(h, 16))]));
  const lcd = $('#lcd'), pen = lcd.getContext('2d');
  function show(...lines) {
    pen.clearRect(0, 0, lcd.width, lcd.height);
    lines.forEach((line, row) => [...line.padEnd(20)].forEach((letter, i) => {
      for (let x = 0; x < 5; x++) for (let y = 0; y < 7; y++) {
        pen.fillStyle = FONT[letter]?.[x] >> y & 1 ? '#17211a' : '#17211a14';
        pen.fillRect((i * 6 + x) * 4, (row * 9 + y) * 4, 3, 3);
      }
    }));
  }
  function paintLcd() {
    const total = (id, word) => { const n = +$(id).textContent; return `${n} ${word}${n === 1 ? '' : 'S'}`; };
    const state = $('#splash') ? 'WARMING UP' : document.body.classList.contains('busy') ? 'WORKING' : 'READY';
    show(state, total('#n-docs', 'SCAN') + ' ' + total('#n-pages', 'PAGE'));
  }
  const watch = new MutationObserver(paintLcd);
  watch.observe($('#n-pages'), { childList: true });
  watch.observe(document.body, { attributeFilter: ['class'] });

  // ---------- আলো একবার কাচ পার হয়: Home এ এলে, আর mouse Scan চাবির উপর গেলে ----------
  const pass = () => { bed.classList.remove('run'); void bed.offsetWidth; bed.classList.add('run'); };
  $('.core').onpointerenter = e => {
    if (e.pointerType === 'mouse' && !bed.getAnimations({ subtree: true }).some(a => a.playState === 'running')) pass();
  };
  addEventListener('hashchange', () => setTimeout(() => {       // app.js এর route() আগে শেষ হোক
    document.documentElement.classList.remove('boot');
    if (at === 'home') pass();
  }));

  // ---------- শুরু: ঢাকনা ওঠে, আলো পুরো পাতা পার হয়, তারপর কাচের আলো চলে; চাপ দিলে বাকিটা বাদ ----------
  const ready = () => { splash.remove(); paintLcd(); };
  if (splash) {
    // animationend নয়: ধীর ফোনে এই ফাইল আসার আগেই আলো শেষ হয়, তখন সেই সংকেত আর আসে না। finished আগে শেষ হলেও জানায়
    Promise.all(splash.getAnimations({ subtree: true }).map(a => a.finished)).then(ready, () => {});
    splash.onclick = () => { document.documentElement.classList.remove('boot'); ready(); pass(); };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) ready();
  }
  bed.classList.add('run');
  paintLcd();
}
