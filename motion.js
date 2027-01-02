// Motion: শুরুর পর্দা, জমা scan এর হিসাব, 3D কার্ড আনা ও scroll এর গল্প। Scan এর কোনো কাজ এখানে নেই, এই ফাইল ছাড়াও সব বাটন চলে।
// বাকি নড়াচড়া style.css এ, শুধু transform ও opacity দিয়ে, তাই ভারী হিসাব চলার সময়ও আটকায় না।
{
  const splash = $('#splash'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Scan বাটনের কাছে: app এখন কী করছে, আর জমা scan ও page এর সংখ্যা ----------
  function paintLcd() {
    const total = (id, word) => { const n = +$(id).textContent; return `${n} ${word}${n === 1 ? '' : 's'}`; };
    $('#lcd b').textContent = $('#splash') ? 'Warming up' : document.body.classList.contains('busy') ? 'Working' : 'Ready';
    $('#lcd span').textContent = total('#n-docs', 'scan') + ' · ' + total('#n-pages', 'page');
  }
  const watch = new MutationObserver(paintLcd);
  watch.observe($('#n-pages'), { childList: true });
  watch.observe(document.body, { attributeFilter: ['class'] });

  // ---------- Scroll এর গল্প: কোনা ধরা, সোজা করা, সাফ করা। শেষ অবস্থাটা style.css এ, এখানে শুধু শুরুরটা ----------
  const tell = () => {
    gsap.registerPlugin(ScrollTrigger);
    gsap.matchMedia().add('(min-height: 500px)', () => {                       // ফোন আড়াআড়ি ধরলে জায়গা কম, তখন শেষ অবস্থাটাই
      $('.story').classList.add('live');
      play();
      return () => $('.story').classList.remove('live');
    });
    // ScrollTrigger চালু থাকলে বসে থাকা পর্দাতেও প্রতি frame এ জাগে, তাই গল্প পর্দায় এলে তবেই চালু
    let near = false;
    new IntersectionObserver(([e]) => {
      near = e.isIntersecting;
      if (near) { ScrollTrigger.enable(); ScrollTrigger.refresh(); return; }
      ScrollTrigger.disable(false);
      ScrollTrigger.getAll().forEach(t => t.animation.progress(t.progress));      // মাঝপথে থেমে না থাকে
    }).observe($('.story'));
    new ResizeObserver(() => { if (near) ScrollTrigger.refresh(); }).observe($('main'));      // তালিকা লম্বা বা ছোট হলে মাপ আবার
  };
  const play = () => {
    const [one, two, three] = $$('.story li');
    gsap.timeline({ defaults: { ease: 'none', duration: .5 }, scrollTrigger: { trigger: '.story', start: () => 'top ' + getComputedStyle($('.pin')).top, end: 'bottom bottom', scrub: .4, invalidateOnRefresh: true } })
      .from('.story .focus', { scale: 1.3, opacity: 0, transformOrigin: '50% 50%', duration: 2, ease: 'power2.out' }, 0)
      .from('.story .leaf', { rotation: -9, rotationX: 34, rotationY: -14, scale: .8, duration: 2.6, ease: 'power1.inOut' }, 3)
      .to(one, { opacity: 0, y: -24 }, 2.8).from(two, { opacity: 0, y: 24 }, 3.3)
      .to(two, { opacity: 0, y: -24 }, 5.8).from(three, { opacity: 0, y: 24 }, 6.3)
      .from('.dawn', { opacity: 0, duration: 1 }, 5.8).from('.story .focus', { stroke: '#fbf2e7', duration: 1 }, 5.8)
      .fromTo('.beam', { opacity: 0 }, { opacity: 1, duration: .2 }, 6.4).fromTo('.beam', { yPercent: -100 }, { yPercent: 0, duration: 2.6 }, 6.4)
      .fromTo('.grime', { yPercent: 0 }, { yPercent: 100, duration: 2.6 }, 6.4)
      .fromTo('.grime svg', { yPercent: 0 }, { yPercent: -100, duration: 2.6 }, 6.4)
      .to('.beam', { opacity: 0, duration: .4 }, 9)
      .to({}, { duration: .8 });
  };

  // ---------- শুরু: পর্দা মুছে পেজ বের হয়; চাপ দিলে বাকিটা বাদ। তারপর গল্প ও (mouse থাকলে) 3D কার্ড আসে ----------
  const unboot = () => document.documentElement.classList.remove('boot');       // এরপর পেজের অংশগুলো আবার উঠে আসতে পারে (style.css এর rise)
  addEventListener('hashchange', unboot, { once: true });
  const ready = () => {
    splash?.remove();
    paintLcd();
    if (calm) return;
    loadScript('lib/gsap.js').then(tell).catch(console.warn);
    if (!isPhone) loadScript('lib/three.js').then(() => loadScript('hero.js')).catch(console.warn);
  };
  if (splash && !calm) {
    // animationend নয়: ধীর ফোনে এই ফাইল আসার আগেই আলো শেষ হয়, তখন সেই সংকেত আর আসে না। finished আগে শেষ হলেও জানায়
    const over = Promise.all(splash.getAnimations({ subtree: true }).map(a => a.finished)), skip = new Promise(go => { splash.onclick = () => { unboot(); go(); }; });
    Promise.race([over, skip]).then(ready, ready);
  } else ready();
  paintLcd();
}
