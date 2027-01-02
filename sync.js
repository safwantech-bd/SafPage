// Sync: scan গুলোর কপি user এর Google Drive এ, অথবা এই device এর একটি folder এ। দুই দিকেই চলে, তাই অন্য device এর scan ও আসে।
//   <folder>/<নাম>.pdf                   user এর দেখার জন্য
//   SafPage data/<doc>.<rev>.json        scan এর তথ্য
//   SafPage data/<page>.<ver>.page       page এর আসল ছবি, edit ও ফল
// Version ফাইলের নামেই, তাই না খুলেই বোঝা যায় কী বদলেছে। আগে page, শেষে json লেখা হয়, তাই মাঝপথে থামলে আধা scan তৈরি হয় না।
// App এ মুছলে কপি থেকে যায়। PDF টি Drive বা folder থেকে মুছলে তার data ও মোছে।
const Sync = (() => {
  const DATA = 'SafPage data', API = 'https://www.googleapis.com/', DIR = 'application/vnd.google-apps.folder', PDF = 'application/pdf';
  const canDrive = location.protocol.startsWith('http') && !location.hostname.endsWith('.github.io');      // GitHub Pages এ login এর function চলে না
  const SERVER = 'https://safpage-server.safwantechbd2026.workers.dev';       // কে login করেছে তার হিসাব (../premium-server)
  const canPick = 'showDirectoryPicker' in window && location.protocol.startsWith('http');
  const revOf = d => d.rev || d.time.toString(36);                // আগের version এ জমা scan এ rev ও ver নেই
  const keyOf = p => `${p.id}.${p.ver || 0}`;
  const pool = (list, work) => Promise.all([1, 2, 3, 4].map(async () => { while (list.length) await work(list.shift()); }));
  const problem = (text, more) => Object.assign(new Error(text), { text, ...more });

  // place: { kind: 'drive' | 'folder', name, handle, root, docs: { id: শেষ sync এর json }, last, off, me: { full, photo, code, since } (Drive এর profile),
  //   of: { scan এর id: [কোন কোন Google account এর] } (account বদলালে তবেই লেখা হয়), who: শেষ Google account, folder এ sync করলেও মনে থাকে }
  // আলাদা database: scan এর database এর version বদলালে internet ছাড়া খোলা পুরোনো app আর scan পেত না
  let place = null, busy = false, note = '', timer = 0;
  const db = new Promise((done, fail) => {
    const q = indexedDB.open('s-scanner-sync', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('kv');
    q.onsuccess = () => done(q.result);
    q.onerror = () => fail(q.error);
  });
  db.catch(() => {});
  const kv = async (mode, work) => {
    const q = work((await db).transaction('kv', mode).objectStore('kv'));
    return new Promise((done, fail) => { q.onsuccess = () => done(q.result); q.onerror = () => fail(q.error); });
  };
  const keepPlace = () => kv('readwrite', s => s.put(place, 'place'));

  // একই browser এ একাধিক Google account: একজনের scan যেন অন্যজনের Drive এ না যায়
  const account = () => (place?.kind === 'drive' ? place.name : place?.who);
  const foreign = d => place.kind === 'drive' && !!place.of?.[d.id] && !place.of[d.id].includes(place.name);
  // নতুন জায়গায় যাওয়ার আগে। আগের account এ sync হওয়া scan তার; account বদলালে এখানকার বাকি scan ও তার ধরা হয়
  function owners(next) {
    const last = account(), of = {};
    for (const { id } of docs) {
      const its = place?.of?.[id] || (last && (next !== last || place.kind === 'drive' && place.docs[id]) ? [last] : null);
      if (its) of[id] = its;
    }
    return of;
  }
  async function addOthers() {
    const list = docs.filter(foreign), n = list.length;
    if (!n || !await ask(`${count(n, 'scan')} ${n > 1 ? 'were' : 'was'} already in this browser. Copy ${n > 1 ? 'them' : 'it'} to the Google Drive of ${place.name} too? If ${n > 1 ? 'they belong' : 'it belongs'} to someone else, choose No.`, 'Copy')) return;
    list.forEach(d => { place.of[d.id] = [...place.of[d.id], place.name]; });
    await keepPlace();
    soon();
  }

  // ---------- page এর একটি ফাইল: [লেখার মাপ][লেখা][ছবিগুলো] ----------
  function pack(page) {
    const blobs = [];
    let at = 0;
    const text = new TextEncoder().encode(JSON.stringify(page, (k, v) => {
      if (!(v instanceof Blob)) return v;
      blobs.push(v);
      at += v.size;
      return { blob: at - v.size, size: v.size, type: v.type };
    }));
    return new Blob([new Uint32Array([text.length]), text, ...blobs]);
  }
  async function unpack(file) {
    const start = 4 + new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0, true);
    return JSON.parse(await file.slice(4, start).text(), (k, v) =>
      (v && typeof v.blob === 'number' ? file.slice(start + v.blob, start + v.blob + v.size, v.type) : v));
  }

  // ---------- Google Drive ----------
  // Login থাকে server এর function এ (functions/drive), এখানে আসে শুধু ১ ঘণ্টার চাবি। ফাইল সরাসরি browser থেকে Drive এ যায়
  let token = '', until = 0;
  const offline = () => problem('No internet. Syncing continues when you are back online.');
  async function call(url, opt = {}, again = true) {
    if (Date.now() > until) {
      const r = await fetch('/drive/token', { method: 'POST' }).catch(() => { throw offline(); });
      if (r.status === 401) throw problem('Google needs you to sign in again.', { out: true });
      if (!r.ok) throw new Error('token ' + r.status);
      const got = await r.json();
      token = got.access_token;
      until = Date.now() + (got.expires_in - 60) * 1000;
    }
    const r = await fetch(url, { ...opt, headers: { ...opt.headers, Authorization: 'Bearer ' + token } }).catch(() => { throw offline(); });
    if (r.status === 401 && again) { until = 0; return call(url, opt, false); }
    if (r.ok) return r;
    const why = await r.text();
    if (why.includes('storageQuotaExceeded')) throw problem('Your Google Drive is full. Free some space, then tap “Sync now”.');
    throw Object.assign(new Error(`Drive ${r.status}: ${why}`), { lost: r.status === 404 });
  }
  const api = async (path, method, body) => (await call(API + 'drive/v3/' + path, method && { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

  const about = async () => (await api('about?fields=user(emailAddress,displayName,photoLink)')).user;

  async function drive() {
    // অনুমতি শুধু app এর নিজের বানানো ফাইলে (drive.file), তাই এই তালিকায় user এর অন্য কিছু আসে না
    const all = [];
    let next = '';
    do {
      const r = await api('files?' + new URLSearchParams({ q: 'trashed=false', pageSize: 1000, orderBy: 'createdTime', fields: 'nextPageToken,files(id,name,parents,mimeType,appProperties)', ...next && { pageToken: next } }));
      all.push(...r.files);
      next = r.nextPageToken;
    } while (next);
    const folder = async (name, parent, mark) => (await api('files?fields=id', 'POST', { name, mimeType: DIR, parents: parent && [parent], appProperties: mark && { safpage: mark } })).id;
    const marked = mark => all.find(f => f.mimeType === DIR && f.appProperties?.safpage === mark)?.id;
    const root = marked('root') || await folder('SafPage', null, 'root'), store = marked('data') || await folder(DATA, root, 'data');
    const inside = (f, id) => f.parents?.includes(id);
    const dirs = new Map(all.filter(f => f.mimeType === DIR && f.id !== store && inside(f, root)).map(f => [f.name, f.id]));
    const pdfs = new Map(all.filter(f => f.mimeType === PDF).map(f => [f.id, f]));

    async function upload(path, body, blob, query = '') {
      const start = await call(`${API}upload/drive/v3/files${path}?uploadType=resumable&fields=id${query}`, { method: path ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return (await (await call(start.headers.get('Location'), { method: 'PUT', body: blob })).json()).id;
    }
    return {
      root, sure: true,
      data: new Map(all.filter(f => inside(f, store)).map(f => [f.name, f.id])),
      read: async id => (await call(`${API}drive/v3/files/${id}?alt=media`)).blob(),
      write: (name, blob) => upload('', { name, parents: [store], mimeType: blob.type || 'application/octet-stream' }, blob),
      drop: id => api(`files/${id}?fields=id`, 'PATCH', { trashed: true }),
      // তালিকায় না থাকলে আলাদা করে জিজ্ঞাসা, কারণ ফল না থাকলে data মোছা হয়
      async find(m) {
        if (pdfs.has(m.pdf)) return m.pdf;
        const f = await api(`files/${m.pdf}?fields=id,parents,trashed`).catch(e => { if (e.lost) return null; throw e; });
        if (!f || f.trashed) return null;
        pdfs.set(f.id, f);
        return f.id;
      },
      async putPdf(old, m, file) {
        if (m.folder && !dirs.has(m.folder)) dirs.set(m.folder, await folder(m.folder, root));
        const dir = m.folder ? dirs.get(m.folder) : root, name = fileName(m.name) + '.pdf';
        if (!old) return upload('', { name, parents: [dir], mimeType: PDF }, file);
        const from = pdfs.get(old.pdf).parents || [], query = old.folder !== m.folder && !from.includes(dir) ? `&addParents=${dir}&removeParents=${from}` : '';
        if (file) await upload('/' + old.pdf, { name }, file, query);
        else await api(`files/${old.pdf}?fields=id${query}`, 'PATCH', { name });
        return old.pdf;
      },
    };
  }

  // ---------- এই device এর folder ----------
  async function local() {
    const root = place.handle, data = new Map(), paths = new Map();
    let store, root_ = place.root;
    try { store = await root.getDirectoryHandle(DATA); }
    catch (e) {                                                   // নতুন folder, বা data মোছা হয়েছে
      if (e.name !== 'NotFoundError') throw e;
      store = await root.getDirectoryHandle(DATA, { create: true }).catch(() => { throw problem('The folder was not found. Choose it again.'); });
      root_ = newId();
    }
    for await (const name of store.keys()) data.set(name, name);
    for await (const [name, h] of root.entries()) {
      if (h.kind === 'file') paths.set(name, h);
      else if (name !== DATA && !name.startsWith('.')) for await (const [n, f] of h.entries()) if (f.kind === 'file') paths.set(name + '/' + n, f);
    }
    const put = async (dir, name, blob) => {
      const h = await dir.getFileHandle(name, { create: true }), w = await h.createWritable();
      await w.write(blob);
      await w.close();
      return h;
    };
    const split = path => { const i = path.indexOf('/'); return i < 0 ? ['', path] : [path.slice(0, i), path.slice(i + 1)]; };
    const dirOf = name => (name ? root.getDirectoryHandle(name, { create: true }) : root);
    const taken = path => [...paths.keys()].some(p => p.toLowerCase() === path.toLowerCase());       // Windows ও Android এ ছোট-বড় হাতের অক্ষর একই নাম
    return {
      root: root_ || newId(), data, paths,
      read: async name => (await store.getFileHandle(name)).getFile(),
      write: async (name, blob) => { await put(store, name, blob); return name; },
      drop: name => store.removeEntry(name),
      // নাম বা জায়গা বদলালে একই মাপের যে PDF টি কারও নয়, সেটিই
      async find(m, claimed) {
        if (paths.has(m.pdf)) return m.pdf;
        for (const [path, h] of paths) if (/\.pdf$/i.test(path) && !claimed.has(path) && (await h.getFile()).size === m.size) return path;
        return null;
      },
      async putPdf(old, m, file) {
        const want = (m.folder ? m.folder + '/' : '') + [...fileName(m.name)].slice(0, 80).join('').trim(), same = p => old && p.toLowerCase() === old.pdf.toLowerCase();
        let path = want + '.pdf';
        for (let n = 2; taken(path) && !same(path); n++) path = `${want} (${n}).pdf`;
        if (same(path)) path = old.pdf;
        if (!file && path === old?.pdf) return path;
        const [dir, name] = split(path);
        paths.set(path, await put(await dirOf(dir), name, file || await paths.get(old.pdf).getFile()));
        if (old && old.pdf !== path && paths.delete(old.pdf)) {
          const [was, gone] = split(old.pdf);
          await (await dirOf(was)).removeEntry(gone);
        }
        return path;
      },
    };
  }

  // ---------- এক দফা sync ----------
  // এই device এর scan (rev), শেষ sync এর json (base) আর ওখানকার json (there) মিলিয়ে ঠিক হয় কোন দিকে যাবে
  async function work(byHand) {
    const here = place;
    await queue;
    const to = await (here.kind === 'drive' ? drive() : local());
    if (to.root !== here.root) Object.assign(here, { root: to.root, docs: {} });
    const base = here.docs, there = new Map(), claimed = new Set(), late = new Set();
    const settle = m => { base[m.id] = m; return place === here && keepPlace(); };
    // এক scan এর ফাইল না পেলে বাকিগুলো থামে না: অন্য device এখনও পাঠাচ্ছে হতে পারে, পরের বার আবার
    const each = async (id, act) => {
      try { await act(); }
      catch (e) {
        if (!e.lost && e.name !== 'NotFoundError' && !(e instanceof SyntaxError)) throw e;
        console.warn(id, e);
        late.add(id);
      }
    };
    const read = name => { if (to.data.has(name)) return to.read(to.data.get(name)); throw Object.assign(new Error(name + ' is missing'), { lost: true }); };
    const drop = async name => { if (to.data.has(name)) { await to.drop(to.data.get(name)); to.data.delete(name); } };
    const jsonOf = m => `${m.id}.${m.rev}.json`, pageOf = key => key + '.page';

    for (const name of to.data.keys()) {
      const [, id, rev] = name.match(/^([a-z0-9]+)\.([a-z0-9]+)\.json$/) || [];
      if (id && !(there.get(id)?.rev > rev)) there.set(id, base[id]?.rev === rev ? base[id] : { id, rev });
    }
    await pool([...there.values()].filter(m => !m.pages), m => each(m.id, async () => there.set(m.id, JSON.parse(await (await read(jsonOf(m))).text()))));

    there.forEach(m => m.pdf && claimed.add(m.pdf));
    for (const m of there.values()) if (!late.has(m.id)) await each(m.id, async () => {
      const pdf = await to.find(m, claimed);
      if (pdf) { claimed.add(pdf); Object.assign(m, { pdf, seen: true }); return; }
      if (!to.sure && !m.seen) return;                            // folder টি অন্য app দিয়ে sync হলে PDF পরে আসতে পারে
      for (const key of m.pages) await drop(pageOf(key));
      await drop(jsonOf(m));
      there.delete(m.id);
    });

    async function push(d, old) {
      const now = { ...d, pages: [...d.pages] }, own = await Store.pages(now);
      if (!own.length || own.includes(undefined)) return;         // প্রথম page এখনও তৈরি হচ্ছে, বা এইমাত্র মোছা হলো
      const m = { id: d.id, rev: revOf(now), name: now.name, folder: now.folder || '', time: now.time, pages: own.map(keyOf), seen: true };
      await pool(own.filter(p => !to.data.has(pageOf(keyOf(p)))), async p => { const name = pageOf(keyOf(p)); to.data.set(name, await to.write(name, pack(p))); });
      const file = old && old.pages.join() === m.pages.join() ? null : await pdfFile(own, now.name);
      m.pdf = old && !file && old.name === m.name && old.folder === m.folder ? old.pdf : await to.putPdf(old, m, file);
      m.size = file ? file.size : old.size;
      to.data.set(jsonOf(m), await to.write(jsonOf(m), new Blob([JSON.stringify(m)], { type: 'application/json' })));
      claimed.add(m.pdf);
      await settle(m);
      if (!old) return;
      await drop(jsonOf(old));
      for (const key of old.pages) if (!m.pages.includes(key)) await drop(pageOf(key));
    }

    // both: দুই জায়গায় আলাদা বদল হলে এখানকারটি আলাদা scan হয়ে থাকে, কিছু হারায় না
    async function pull(m, d, both) {
      const before = d && revOf(d), mine = d ? (await Store.pages(d)).filter(Boolean) : [], got = [];
      await pool(m.pages.map((key, i) => [key, i]), async ([key, i]) => { got[i] = mine.find(p => keyOf(p) === key) || await unpack(await read(pageOf(key))); });
      const next = { id: m.id, name: m.name, folder: m.folder, time: m.time, rev: m.rev, pages: got.map(p => p.id), bytes: got.reduce((t, p) => t + p.bytes, 0), thumb: await toJpeg(await imageToCanvas(got[0].out, 420), 0.8) };
      const apply = queue.then(async () => {
        if (place !== here || doc?.id === m.id || (d && (revOf(d) !== before || !docs.includes(d)))) return;       // এর মধ্যে খোলা, বদলানো বা মোছা হয়েছে
        if (both) {
          const pages = mine.map(p => ({ ...p, id: newId() })), copy = { ...d, id: newId(), name: d.name + ' (Copy)', pages: pages.map(p => p.id) };
          await Store.save(copy, ...pages);
          docs.push(copy);
          soon();
        }
        await Store.take(next, got, d ? d.pages.filter(id => !next.pages.includes(id)) : []);
        if (d) Object.assign(d, next); else docs.push(next);
        docs.sort((a, b) => b.time - a.time);
        renderLists();
        await settle(m);
      });
      queue = apply.catch(() => {});                              // user এর কাজের সারিতেই, তাই একসাথে একই scan এ লেখা হয় না
      await apply;
    }

    const mine = new Map(docs.map(d => [d.id, d])), todo = [];
    for (const id of new Set([...mine.keys(), ...there.keys()])) {
      const d = mine.get(id), m = there.get(id), was = base[id], now = d && revOf(d);
      if (late.has(id) || (d && foreign(d))) continue;
      if (!d) { if (!was) todo.push([id, () => pull(m)]); }       // was আছে অথচ d নেই: এই device এ মোছা, তাই আর আনা হয় না
      else if (!m) { if (was?.rev !== now) todo.push([id, () => push(d)]); }      // একই rev: PDF ওখান থেকে মোছা
      else if (m.rev === now) base[id] = m;
      else if (was?.rev === m.rev) todo.push([id, () => push(d, m)]);
      else if (doc !== d) todo.push([id, () => pull(m, d, was?.rev !== now)]);
    }
    for (const [i, [id, act]] of todo.entries()) {
      if (place !== here) return;
      note = `Syncing ${i + 1} of ${todo.length}…`;
      paint();
      await each(id, act);
    }
    if (place !== here) return;
    here.last = Date.now();
    await keepPlace();
    note = late.size ? `${count(late.size, 'scan')} could not be synced yet. SafPage will try again.` : '';
    if (byHand && to.paths && !late.size) await bringIn(to, claimed);
  }

  // Folder এ user এর রাখা নতুন PDF ও ছবি app এ আনা। একবার দেখা ফাইলের তালিকা folder এই থাকে, তাই অন্য device এ আবার আসে না
  async function bringIn(to, claimed) {
    const seen = to.data.has('seen.json') ? JSON.parse(await (await to.read('seen.json')).text()) : [], found = [];
    for (const [path, h] of to.paths) {
      if (claimed.has(path) || !/\.(pdf|jpe?g|png|webp)$/i.test(path)) continue;
      const file = await h.getFile(), mark = path + '|' + file.size;
      if (!seen.includes(mark)) found.push([path, file, mark]);
    }
    if (!found.length) return;
    const yes = await ask(`${count(found.length, 'new file')} in “${place.name}”. Bring ${found.length > 1 ? 'them' : 'it'} into SafPage?`, 'Bring in');
    await to.write('seen.json', new Blob([JSON.stringify([...seen, ...found.map(f => f[2])])], { type: 'application/json' }));
    if (!yes) return;
    job(async () => {
      for (const [path, file] of found) {
        const d = startDoc(file.name.replace(/\.[^.]+$/, '') + ' (Scan)');
        d.folder = path.includes('/') ? path.split('/')[0] : '';
        await readFile(d, file, found.map(f => f[1]));
        dropEmpty(d);
      }
    });
  }

  async function run(byHand) {
    if (!place || place.off || busy) return;
    busy = true;
    note = 'Syncing…';
    paint();
    try {
      if (place.handle) {
        const rw = { mode: 'readwrite' };
        if (await place.handle.queryPermission(rw) !== 'granted' && !(byHand && await place.handle.requestPermission(rw) === 'granted')) throw problem('Tap “Sync now” to let SafPage use the folder again.');
      }
      note = '';
      await navigator.locks.request('safpage-sync', { ifAvailable: true }, lock => lock && work(byHand));       // দুটি tab একসাথে নয়
      if (place) place.out = false;
      if (byHand) showOk($('#sync-now'));
    } catch (e) {
      console.error(e);
      note = e.text || 'Sync stopped. Tap “Sync now” to try again.';
      if (e.out && !place.out) { place.out = true; if (!running) say('Google needs you to sign in again. Open Me to keep syncing.'); }
    }
    busy = false;
    paint();
  }
  const waiting = () => place && !place.off && docs.some(d => d.pages.length && !foreign(d) && place.docs[d.id]?.rev !== revOf(d));
  function soon() {                                               // পরপর অনেক বদল হলে শেষটার পরে একবার
    clearTimeout(timer);
    timer = waiting() ? setTimeout(() => { timer = 0; if (busy) soon(); else run(); }, 8000) : 0;
    paint();
  }

  // ---------- Me পেজ ----------
  function paint() {
    const on = place && !place.off, isDrive = on && place.kind === 'drive', left = isDrive ? docs.filter(foreign).length : 0;
    $('#sync-what').textContent = on ? `${isDrive ? 'Google Drive' : 'Folder on this device'}: ${place.name}` : canDrive
      ? 'Your scans are only in this browser now. Add your Google account to copy them to your Google Drive automatically, and to see them on your other devices.'
      : 'Your scans are only in this browser now. To copy them to your Google Drive, open SafPage at safpage.pages.dev.';
    $('#sync-say').textContent = !on ? '' : note || (waiting() ? 'New changes will be synced in a moment.' : place.last ? 'Last synced ' + date.format(place.last) : '');
    $('#sync-login').hidden = !canDrive || (isDrive && !place.out);
    $('#sync-login button').textContent = isDrive ? 'Sign in again' : 'Add Google account';
    $('#sync-pick').hidden = !canPick || on;
    $('#sync-now').hidden = !on || place.out;
    $('#sync-now').disabled = busy;
    $('#sync-add').hidden = !left;
    $('#sync-add').textContent = `Add ${count(left, 'more scan')}`;
    $('#sync-off').hidden = !on;
    $('#sync-off').textContent = isDrive ? 'Sign out' : 'Stop';
    $('#sync-tip').textContent = isDrive ? (left ? `${count(left, 'scan')} in this browser ${left > 1 ? 'are' : 'is'} not part of this account, so ${left > 1 ? 'they are' : 'it is'} not synced. ` : '') + 'SafPage can only see the files it made in your Drive, in the “SafPage” folder. Syncing runs while the app is open.'
      : on ? 'Put a PDF or photo in this folder and tap “Sync now” to bring it into SafPage.'
        : canPick ? 'Without an account, you can sync with a folder on this device. Choose an empty folder.' : '';
    paintWho();
  }

  // ---------- Profile ----------
  const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' });
  let shown = null, meeting = false;                              // shown: এখন দেখানো ছবি
  function paintWho() {
    const on = place?.kind === 'drive' && !place.off, me = on && place.me || {}, name = on ? me.full || place.name : '';
    $('#nav .note').hidden = canDrive;                            // যেখানে login চলে না সেখানে আগের লেখা
    $$('.who').forEach(b => {
      b.hidden = !canDrive;
      b.querySelector('b').textContent = name || 'Sign in';
      b.querySelector('small').textContent = !on ? 'with Google' : place.out ? 'Sign in again' : me.full ? place.name : 'View your profile';
    });
    $$('.face').forEach(f => {
      const img = f.querySelector('img');
      f.querySelector('i').textContent = [...name].slice(0, 1).join('').toUpperCase();      // ছবি না থাকলে নামের প্রথম অক্ষর
      img.hidden = !me.photo;
      if (me.photo && me.photo !== shown) showImage(img, me.photo);
    });
    shown = me.photo;
    $('#pf-name').textContent = name || 'Your profile';
    $('#pf-mail').textContent = !on ? 'You are not signed in' : me.full ? place.name : '';
    $('#pf-id b').textContent = me.code || 'Shown when you are online';
    $('#pf-id button').hidden = !me.code;
    const [since, scans, sync] = $$('#pf-more dd');
    since.parentNode.hidden = !me.since;
    since.textContent = me.since ? day.format(me.since) : '';
    scans.textContent = docs.length;
    sync.textContent = $('#sync-say').textContent || 'Not synced yet';
    $('#pf-hello').hidden = on;
    $('#pf-id').hidden = $('#pf-more').hidden = $('#pf-google').hidden = $('#pf-out').hidden = !on;
    $('#pf-drive').hidden = !on || !place.root;
    $('#pf-drive').href = 'https://drive.google.com/drive/folders/' + place?.root;
    $('#pf-login').hidden = on && !place.out;
    $('#pf-login button').textContent = on ? 'Sign in again' : 'Sign in with Google';
  }
  // নাম ও ছবি Google থেকে, Customer ID আমাদের server থেকে (এই login টিও সেখানে লেখা হয়)। একটি না এলেও অন্যটি বসে, sync ও চলে
  async function meet(user) {
    if (meeting) return;
    meeting = true;
    const here = place, add = got => { here.me = { ...here.me, ...got }; if (place === here) { paint(); return keepPlace(); } };
    add({ full: user.displayName });
    await Promise.all([
      fetch(SERVER + '/sync-login', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).then(r => r.json()).then(add).catch(console.warn),
      user.photoLink && fetch(user.photoLink.replace(/=s\d+.*$/, '=s192-c'), { referrerPolicy: 'no-referrer' }).then(async r => r.ok && add({ photo: await r.blob() })).catch(console.warn),
    ]);
    meeting = false;
  }
  $$('.who').forEach(b => {
    b.onclick = () => {
      paint();
      $('#profile').showModal();
      // Customer ID চালুর আগে login করা, বা তখন server এ পৌঁছানো যায়নি
      if (place?.kind === 'drive' && !place.off && !place.out && !place.me?.code) about().then(meet).catch(console.warn);
    };
  });
  $('#profile').onclick = e => { if (e.target === e.currentTarget) e.currentTarget.close(); };      // বাইরে চাপ দিলে বন্ধ
  $('#pf-policy').onclick = $('#policy').onclick;
  $('#pf-id button').onclick = e => {
    const b = e.target;
    navigator.clipboard.writeText(place.me.code).then(() => showOk(b), e => { console.error(e); b.textContent = 'Copy failed'; });
  };

  // আগের জায়গাই আবার দিলে কোন scan আগে থেকে মেলানো তা মনে থাকে। এই device এ মোছা scan তখন আবার আসে
  async function join(next, same) {
    const docsThere = same ? Object.fromEntries(Object.entries(place.docs).filter(([id]) => docs.some(d => d.id === id))) : {};
    place = { ...next, root: same ? place.root : undefined, docs: docsThere, of: owners(next.kind === 'drive' ? next.name : account()), who: account() };
    note = '';
    await keepPlace();
    return run(true);
  }
  $('#sync-login').onsubmit = $('#pf-login').onsubmit = e => { if (running) e.preventDefault(); };      // Google এর পাতায় গেলে তৈরি হতে থাকা scan হারিয়ে যেত
  $('#sync-pick').onclick = async () => {
    let handle;
    try { handle = await showDirectoryPicker({ id: 'safpage', mode: 'readwrite' }); }
    catch (e) { if (e.name !== 'AbortError') { console.error(e); say('This folder cannot be used. Choose another one.'); } return; }
    join({ kind: 'folder', name: handle.name, handle }, place?.handle && await handle.isSameEntry(place.handle));
  };
  $('#sync-now').onclick = () => run(true);
  $('#sync-add').onclick = addOthers;
  $('#sync-off').onclick = $('#pf-out').onclick = async () => {
    const isDrive = place.kind === 'drive';
    $('#profile').close();
    if (!await (isDrive ? ask('Sign out? Syncing stops. Your scans stay in this browser, and the copies stay in your Google Drive.', 'Sign out')
      : ask(`Stop syncing with “${place.name}”? Your scans stay here, and the copies stay there.`, 'Stop'))) return;
    place = { ...place, off: true, me: null };
    until = 0;
    await keepPlace();
    if (isDrive) fetch('/drive/logout', { method: 'POST' }).catch(console.error);
    paint();
  };

  async function start() {
    const back = location.hash.match(/^#me\/drive-(\w+)$/)?.[1];   // Google থেকে ফেরা (functions/drive)
    if (back) history.replaceState(null, '', '#me');
    place = await kv('readonly', s => s.get('place')).catch(console.error) || null;
    paint();
    if (back === 'no') say('Google Drive was not added. To sync, tick the box that lets SafPage save files in your Drive.');
    if (back === 'off') say('Adding a Google account is not ready yet. Please try again later.');
    if (back === 'ok') {
      try {
        const user = await about(), name = user.emailAddress, same = place?.kind === 'drive' && place.name === name, on = same && !place.off;
        const joined = on ? Object.assign(place, { out: false }) : join({ kind: 'drive', name }, same);
        meet(user);
        if (!same) addOthers();
        if (!on) return joined;
      } catch (e) { console.error(e); return say(e.text || 'Google Drive could not be reached. Try again.'); }
    }
    run();
  }
  addEventListener('online', () => run());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden ? timer : !(place?.last > Date.now() - 60000)) { clearTimeout(timer); timer = 0; run(); }
  });

  return { DATA, start, soon };
})();
