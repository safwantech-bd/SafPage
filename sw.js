// Offline এ চলার জন্য: internet থাকলে নতুন ফাইল, না থাকলে আগে রাখা কপি।
// no-cache: browser এর জমা কপি বদলেছে কি না প্রতিবার server কে জিজ্ঞাসা করে। নইলে upload এর পর ১০ মিনিট নতুন page এর সাথে পুরোনো style.css মিশে যায়
const CACHE = 's-scanner', FILES = ['./', 'style.css', 'scan.js', 'pdf.js', 'store.js', 'app.js', 'edit.js', 'code.js', 'code128.js', 'camera.js', 'pdf-tools.js', 'text.js', 'convert.js', 'motion.js', 'manifest.webmanifest', 'logo.svg', 'logo-frame-512.png', 'logo-frame-192.png', 'logo-frame-mask-512.png', 'logo-frame-mask-192.png', 'safpage.svg', 'safwan-tech.svg', 'privacy.html',
  'lib/opencv.js', 'lib/pdf.min.js', 'lib/pdf.worker.min.js', 'lib/pdf-lib.min.js', 'lib/zxing.js', 'lib/zxing.wasm.js',
  'lib/tesseract/tesseract.min.js', 'lib/tesseract/worker.min.js', 'lib/tesseract/core.wasm.js', 'lib/tesseract/Bengali.traineddata'];
const KEEP = FILES.map(f => new URL(f, self.registration.scope).href);
const plain = url => url.replace(/[?#].*$/, '').replace(/\/index\.html$/, '/');       // ?x=1 সহ খুললেও একই ফাইল, তাই একটিই কপি

async function fresh(url) {
  const got = await fetch(url, { cache: 'no-cache' });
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
  const url = plain(e.request.url);
  e.respondWith(fresh(e.request.url).then(r => {
    if (r.ok && KEEP.includes(url)) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(url, copy))); }
    return r;
  }).catch(() => caches.match(url)));
});
