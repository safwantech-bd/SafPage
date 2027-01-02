// Offline এ চলার জন্য: internet থাকলে নতুন ফাইল, না থাকলে বা সাড়া না দিলে আগে রাখা কপি।
// no-cache: browser এর জমা কপি বদলেছে কি না প্রতিবার server কে জিজ্ঞাসা করে। নইলে upload এর পর ১০ মিনিট নতুন page এর সাথে পুরোনো style.css মিশে যায়
const CACHE = 's-scanner', FILES = ['./', 'font.css', 'style.css', 'hero.svg', 'scan.js', 'pdf.js', 'store.js', 'app.js', 'edit.js', 'code.js', 'code128.js', 'camera.js', 'pdf-tools.js', 'text.js', 'convert.js', 'sync.js', 'motion.js', 'manifest.webmanifest', 'logo.svg', 'logo-frame-512.png', 'logo-frame-192.png', 'logo-frame-mask-512.png', 'logo-frame-mask-192.png', 'safpage.svg', 'safpage-white.svg', 'safwan-tech.svg', 'safwan-tech-white.svg', 'privacy.html',
  'lib/gsap.js', 'lib/opencv.js', 'lib/pdf.min.js', 'lib/pdf.worker.min.js', 'lib/pdf-lib.min.js', 'lib/zxing.js', 'lib/zxing.wasm.js',
  'lib/tesseract/tesseract.min.js', 'lib/tesseract/worker.min.js', 'lib/tesseract/core.wasm.js', 'lib/tesseract/Bengali.traineddata'];
// hero.js ও lib/three.js ইচ্ছা করেই নেই: ফোনে লাগে না, তাই ফোন যেন ওই ০.৬ MB না নামায়। Computer এ offline থাকলে স্থির ছবিটাই দেখা যায়
const KEEP = FILES.map(f => new URL(f, self.registration.scope).href);
const plain = url => url.replace(/[?#].*$/, '').replace(/\/index\.html$/, '/');       // ?x=1 সহ খুললেও একই ফাইল, তাই একটিই কপি

const old = new Set();                                     // যেসব page রাখা কপি থেকে খুলেছে

async function fresh(url, limit) {                         // limit: এত ms এ সাড়া না এলে থামা
  const stop = new AbortController(), timer = limit && setTimeout(() => stop.abort(), limit);
  const got = await fetch(url, { cache: 'no-cache', signal: stop.signal });
  clearTimeout(timer);                                     // সাড়া এসেছে, এখন বড় ফাইল নামতে যত সময় লাগে লাগুক
  const r = new Response(got.body, got);                   // নতুন Response: Cloudflare privacy.html কে /privacy তে পাঠায়, আর redirect হওয়া উত্তর offline এ page হিসেবে দেখানো যায় না
  r.headers.set('Cache-Control', 'no-cache');              // page নিজের memory র কপিও যেন না নেয়
  return r;
}
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(KEEP.map(async url => {
    const r = await fresh(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return c.put(url, r);
  }))));
});
// তালিকায় নেই এমন পুরোনো কপি মোছা
self.addEventListener('activate', e => e.waitUntil(caches.open(CACHE).then(async c =>
  Promise.all((await c.keys()).filter(q => !KEEP.includes(q.url)).map(q => c.delete(q))))));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  if (new URL(e.request.url).pathname.startsWith('/drive/')) return;      // Google login এর আসা-যাওয়া (functions/drive): এখানে ধরলে redirect ভেঙে যায়
  const url = plain(e.request.url), kept = KEEP.includes(url), page = e.request.mode === 'navigate';
  // Page রাখা কপি থেকে খুললে তার বাকি ফাইলও সেখান থেকে, নইলে পুরোনো page এর সাথে নতুন style.css মিশে যায়
  if (kept && !page && old.has(e.clientId)) return e.respondWith(caches.match(url));
  e.respondWith(fresh(e.request.url, kept && (page ? 4000 : 10000)).then(r => {
    if (r.ok && kept) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(url, copy))); }
    return r;
  }).catch(() => {
    if (page) old.add(e.resultingClientId);
    return caches.match(url);
  }));
});
