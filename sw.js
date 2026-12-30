// Offline এ চলার জন্য: internet থাকলে নতুন ফাইল, না থাকলে আগে রাখা কপি।
// no-cache: browser এর জমা কপি বদলেছে কি না প্রতিবার server কে জিজ্ঞাসা করে। নইলে upload এর পর ১০ মিনিট নতুন page এর সাথে পুরোনো style.css মিশে যায়
const CACHE = 's-scanner', FILES = ['./', 'style.css', 'scan.js', 'pdf.js', 'store.js', 'app.js', 'code.js', 'camera.js', 'motion.js', 'manifest.webmanifest', 'logo.svg', 'logo-focus.png', 'safwan-scan.svg', 'safwan-tech.svg',
  'lib/opencv.js', 'lib/pdf.min.js', 'lib/pdf.worker.min.js', 'lib/zxing.js', 'lib/zxing.wasm.js'];
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'no-cache' })))));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(got => {
    const r = new Response(got.body, got);
    r.headers.set('Cache-Control', 'no-cache');            // page নিজের memory র কপিও যেন না নেয়
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
