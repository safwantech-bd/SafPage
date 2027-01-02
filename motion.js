// Motion: মঞ্চে আলোর টান, জমা scan এর হিসাব ও শুরুর পর্দা। Scan এর কোনো কাজ এখানে নেই, এই ফাইল ছাড়াও সব বাটন চলে।
// নড়াচড়া সব style.css এ, শুধু transform ও opacity দিয়ে, তাই ভারী হিসাব চলার সময়ও আটকায় না।
{
  const bed = $('.bed'), splash = $('#splash');

  // ---------- Scan বাটনের নিচে: app এখন কী করছে, আর জমা scan ও page এর সংখ্যা ----------
  function paintLcd() {
    const total = (id, word) => { const n = +$(id).textContent; return `${n} ${word}${n === 1 ? '' : 's'}`; };
    $('#lcd b').textContent = $('#splash') ? 'Warming up' : document.body.classList.contains('busy') ? 'Working' : 'Ready';
    $('#lcd span').textContent = total('#n-docs', 'scan') + ' · ' + total('#n-pages', 'page');
  }
  const watch = new MutationObserver(paintLcd);
  watch.observe($('#n-pages'), { childList: true });
  watch.observe(document.body, { attributeFilter: ['class'] });

  // ---------- আলো একবার মঞ্চ পার হয়: Home এ এলে, আর mouse Scan বাটনের উপর গেলে ----------
  const pass = () => { bed.classList.remove('run'); void bed.offsetWidth; bed.classList.add('run'); };
  $('.core').onpointerenter = e => {
    if (e.pointerType === 'mouse' && !bed.getAnimations({ subtree: true }).some(a => a.playState === 'running')) pass();
  };
  addEventListener('hashchange', () => setTimeout(() => {       // app.js এর route() আগে শেষ হোক
    document.documentElement.classList.remove('boot');
    if (at === 'home') pass();
  }));

  // ---------- শুরু: পর্দা মুছে পেজ বের হয়, তারপর মঞ্চের আলো চলে; চাপ দিলে বাকিটা বাদ ----------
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
