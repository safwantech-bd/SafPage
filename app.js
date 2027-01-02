const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const icon = name => `<svg><use href="#i-${name}"/></svg>`;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const A4_LONG = 841.89, LEGAL_LONG = 1008;  // pt
const LOAD_LONG = 3000;                    // PDF page ও বড় ছবি এই মাপে নেওয়া হয় (px)

const loadScript = src => new Promise((done, fail) => {
  document.head.append(Object.assign(document.createElement('script'), { src, onload: done, onerror: () => fail(new Error(src + ' not found')) }));
});

// opencv.js বড় (১১ MB), তাই পেজ দেখানোর পরে আলাদা করে load
const cvReady = new Promise((done, fail) => {
  const s = document.createElement('script');
  s.src = 'lib/opencv.js';
  s.onload = () => (cv.Mat ? done() : (cv.onRuntimeInitialized = () => done()));
  s.onerror = () => fail(new Error('lib/opencv.js not found'));
  setTimeout(() => document.head.append(s), $('#splash') ? 2600 : 0);      // শুরুর পর্দা ও আলো চলার সময় load হলে সেটা আটকে যায়
});

let docs = [];                             // জমা থাকা সব scan, নতুনটা আগে (গঠন store.js এ)
let doc = null, pages = [];                // এখন খোলা scan ও তার page গুলো
let chosen = [];                           // তালিকায় বাছাই করা scan, বাছার ক্রমে

// কাজ শেষ: যে বাটনে চাপ দেওয়া হয়েছিল সেটি কিছুক্ষণ ✓ দেখায় (style.css এর .ok)
function showOk(b) {
  b.classList.add('ok');
  setTimeout(() => b.classList.remove('ok'), 1600);
}

// ---------- ছবি ও canvas ----------
function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })];
}
const toJpeg = (c, q) => new Promise(done => c.toBlob(done, 'image/jpeg', q));

async function imageToCanvas(blob, long = LOAD_LONG * 1.34) {   // crop এ অংশ বাদ যায়, তাই একটু বড়
  const img = await createImageBitmap(blob);
  const k = Math.min(1, long / Math.max(img.width, img.height));
  const [c, x] = canvasOf(Math.round(img.width * k), Math.round(img.height * k));
  x.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return c;
}

function showImage(img, blob) {
  if (img.src) URL.revokeObjectURL(img.src);
  img.src = URL.createObjectURL(blob);
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---------- কাজের সারি: একটার পর একটা চলে, শেষে সমস্যা থাকলে জানায় ----------
let queue = Promise.resolve(), running = 0, troubles = [];
function say(text) {
  $('#status span').textContent = text;
  $('#status').hidden = !text;
}
function job(work) {
  if (!running++) troubles = [];
  document.body.classList.add('busy');
  queue = queue.then(work).catch(e => { console.error(e); troubles.push('Something went wrong. Please try again.'); }).then(() => {
    if (--running) return;
    document.body.classList.remove('busy');
    say([...new Set(troubles)].join(' '));
    Sync.soon();
  });
  return queue;
}

// ---------- ফাইল থেকে scan ----------
// target দিলে সেই scan এ page যোগ হয়, না দিলে নতুন scan
function addFiles(files, target, name) {
  if (!files.length) return;
  if (retake) return swap(files[0]);
  let first;
  const d = target || startDoc(name || files[0].name.replace(/\.[^.]+$/, '') + ' (Scan)');
  open(d);
  return job(async () => {
    first = d.pages.length;
    making(d);
    say('Opening files…');
    for (const f of files) await readFile(d, f, files);
    making(null);
    dropEmpty(d);
  }).then(() => editNew(d, d.pages[first]));
}
async function readFile(d, f, files) {
  try {
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
      for await (const { canvas, longPt, i, n } of pdfPages(f)) {
        say(`Processing page ${i} of ${n}`);
        await addPage(d, canvas, longPt);
      }
    } else {
      if (files.length > 1) say(`Processing page ${files.indexOf(f) + 1} of ${files.length}`);
      else say('Processing page…');
      if (!await addPage(d, await imageToCanvas(f), 0, f.quad)) troubles.push(files.length > 1 ? NO_EDGES : NO_EDGE);
    }
  } catch (e) { cannotOpen(f, e); }
}
// Scan শেষ হলে নতুন page টি edit screen এ খোলে; user এর মধ্যে অন্য কিছু খুললে নয়
function editNew(d, id) {
  const page = doc === d && pages.find(p => p.id === id);
  if (page && !running && !$('dialog[open]')) Edit.open(page);
}
const BLURRY = 'The photo is blurry, so the text will not be clear. Hold the phone still and take it again once the text looks sharp.';
const NO_EDGES = 'On some pages the paper edges were not found, so the full image was kept. Pages to look at are marked “Check crop”.';
const NO_EDGE = 'The paper edges were not found, so the full image was kept. Tap “Crop” to adjust it by hand.';
function cannotOpen(f, e) {
  console.error(e);
  troubles.push(`Could not open ${f.name}${e.name === 'PasswordException' ? ' (password-protected PDF)' : ''}.`);
}

async function* pdfPages(file) {
  // isEvalSupported: false → PDF এর ভেতরের কোনো code চলতে পারবে না
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i), size = page.getViewport({ scale: 1 });
    const longPt = Math.max(size.width, size.height);
    const viewport = page.getViewport({ scale: LOAD_LONG / longPt });
    const [canvas, canvasContext] = canvasOf(Math.round(viewport.width), Math.round(viewport.height));
    await page.render({ canvasContext, viewport, background: '#fff' }).promise;
    page.cleanup();
    yield { canvas, longPt, i, n: pdf.numPages };
  }
  await pdf.destroy();
}

// longPt: PDF এর page এর মাপ, ছবি হলে ০ (photo: তখন fix() কাগজ দেখে ঠিক করে)। quad: live camera তোলার সময়ই কোনা পেলে সেটা, না হলে fix() নিজে খোঁজে
async function addPage(d, canvas, longPt, quad = null) {
  const page = { id: newId(), card: false, look: firstLook, photo: !longPt, longPt, parts: [{ src: await toJpeg(canvas, 0.92), quad, rot: 0 }] };
  const found = await fix(page, canvas);
  await keep(d, page);
  return found;
}

// কার্ডের সামনে ও পেছনের ছবি → একটি A4 page
function addCard(shots) {
  const d = startDoc('ID Card ' + stamp());
  open(d);
  return job(async () => {
    making(d);
    say('Placing the card…');
    const page = { id: newId(), card: true, longPt: A4_LONG, parts: [] };
    for (const f of shots) {
      try { page.parts.push({ src: await toJpeg(await imageToCanvas(f), 0.92), quad: f.quad || null, rot: 0 }); }
      catch (e) { cannotOpen(f, e); }
    }
    if (page.parts.length) {
      if (!await fix(page)) troubles.push(NO_EDGE);
      await keep(d, page);
    }
    making(null);
    dropEmpty(d);
  }).then(() => editNew(d, d.pages[0]));
}

// ---------- একটি page এর ছবি তৈরি। ফল: কাগজের কিনারা পাওয়া গেছে কি না ----------
async function fix(page, canvas) {
  await cvReady;
  await new Promise(r => setTimeout(r, 30));                    // আগে স্ক্রিনে অগ্রগতি দেখানোর সুযোগ
  const make = page.card ? Scan.crop : Scan.process, done = [];   // page.look: Filter
  let all = true;
  for (const part of page.parts) {
    const from = canvas || await imageToCanvas(part.src);
    const fresh = !part.quad, { image, quad, found, unsure, blurry } = make(from.getContext('2d').getImageData(0, 0, from.width, from.height), asQuad(part.quad), part.rot, lookOf(page));
    const [c, x] = canvasOf(image.width, image.height);
    x.putImageData(image, 0, 0);
    part.quad = quad;
    if (fresh) part.unsure = unsure;                            // কিনারা না পেলে page এ "Check crop"; হাতে ঠিক করলে যায়
    all = all && found;
    if (blurry) troubles.push(BLURRY);
    done.push(c);
  }
  const c = page.card ? layCards(done, page.parts) : done[0];
  Object.assign(page, { w: c.width, h: c.height });
  if (page.photo) page.longPt = Math.abs(Math.max(c.width, c.height) / Math.min(c.width, c.height) / Scan.LEGAL - 1) < 0.002 ? LEGAL_LONG : A4_LONG;
  await seal(page, c);
  return all;
}
const lookOf = page => page.look || (page.card ? 'basic' : 'pro');

// নতুন page এর Filter, Me পেজে বাছা; শুধু এই device এ
let firstLook = 'pro';
try { firstLook = localStorage.getItem('look') || firstLook; } catch (e) { console.warn(e); }
const paintLook = () => $$('#first-look button').forEach(b => b.setAttribute('aria-pressed', b.dataset.look === firstLook));
$$('#first-look button').forEach(b => {
  b.onclick = () => {
    firstLook = b.dataset.look;
    paintLook();
    try { localStorage.setItem('look', firstLook); } catch (e) { console.warn(e); }
  };
});
paintLook();

// পরিষ্কার page (c, না দিলে আগেরটা) এর ওপর marks (edit.js) বসিয়ে শেষ ছবি out। Marks থাকলে পরিষ্কারটাও base এ থাকে, যাতে পরে সরানো যায়
async function seal(page, c) {
  const clean = c ? await toJpeg(c, 0.85) : page.base || page.out, marks = page.marks || [];
  if (marks.length) {
    c ||= await imageToCanvas(clean);
    Edit.draw(c, marks);
  }
  Object.assign(page, { base: marks.length ? clean : null, out: marks.length ? await toJpeg(c, 0.85) : clean });
}
// জমা রাখলে Scan.FULL এর কপি হয়ে যায়, কিন্তু scan.js আসলটাই চেনে
const isFull = quad => quad.join() === Scan.FULL.join();
const asQuad = quad => (quad && isFull(quad) ? Scan.FULL : quad);

function layCards(cards, parts) {
  const mm = LOAD_LONG / 297, [c, x] = canvasOf(Math.round(210 * mm), LOAD_LONG);
  const LONG = 85.6, SHORT = 53.98, GAP = 18;                   // কার্ডের আন্তর্জাতিক মাপ (mm)
  const boxes = cards.map((card, i) => {
    const wide = card.width >= card.height, ratio = Math.max(card.width, card.height) / Math.min(card.width, card.height);
    const real = !isFull(parts[i].quad) && Math.abs(ratio / (LONG / SHORT) - 1) < 0.12;
    const short = real ? SHORT : LONG / ratio;                  // অন্য মাপের কাগজ হলে টেনে লম্বা করা হয় না
    return { w: (wide ? LONG : short) * mm, h: (wide ? short : LONG) * mm, r: real ? 3.2 * mm : 0 };
  });
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingQuality = 'high';
  let y = (c.height - boxes.reduce((t, b) => t + b.h, GAP * mm * (boxes.length - 1))) / 2;
  boxes.forEach(({ w, h, r }, i) => {
    const left = (c.width - w) / 2;
    x.save();
    x.beginPath();
    x.roundRect(left, y, w, h, r);
    x.clip();
    x.drawImage(cards[i], left, y, w, h);
    x.restore();
    y += h + GAP * mm;
  });
  return c;
}

// ---------- জমা রাখা ----------
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
function stamp() {
  const t = new Date(), two = n => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())} ${two(t.getHours())}.${two(t.getMinutes())}`;
}

function startDoc(name) {
  const d = { id: newId(), name, folder, time: Date.now(), pages: [], bytes: 0, thumb: null };
  docs.unshift(d);
  return d;
}
function dropEmpty(d) {
  if (d.pages.length) return;
  docs = docs.filter(x => x !== d);
  renderLists();
  if (location.hash === '#doc/' + d.id) location.replace('#home');
}

// page নতুন হলে যোগ, পুরনো হলে বদল; সাথে সাথে device এ জমা
async function keep(d, page) {
  const size = page.parts.reduce((t, p) => t + p.src.size, page.out.size + (page.base?.size || 0));
  d.bytes += size - (page.bytes || 0);
  page.bytes = size;
  if (!d.pages.includes(page.id)) d.pages.push(page.id);
  await touch(d, page, () => Store.save(d, page));
  if (doc !== d) return;
  if (!pages.some(p => p.id === page.id)) {
    pages.push(page);
    const li = makeCard(page);
    li.classList.add('new');
    $('#pages').append(li);
  }
  refresh();
}

// scan বদলেছে: তারিখ, ছোট ছবি ও তালিকা নতুন করে, তারপর save
async function touch(d, first, save) {
  if (first && d.pages[0] === first.id) d.thumb = await toJpeg(await imageToCanvas(first.out, 420), 0.8);
  d.time = Date.now();
  docs = [d, ...docs.filter(x => x !== d)];
  try {
    await save();
    navigator.storage?.persist?.();        // জায়গা কম পড়লে browser যেন নিজে থেকে না মোছে
  } catch (e) {
    console.error(e);
    troubles.push('Could not save on this device. Download the PDF now.');
  }
  renderLists();
}

// ---------- একটি scan এর পেজ ----------
// যে scan এ এখন page তৈরি হচ্ছে, তার শেষে একটি কাগজের উপর scan এর আলো চলে (style.css এর .ghost)
let maker = null;
const ghost = Object.assign(document.createElement('li'), { className: 'ghost', innerHTML:
  '<div class="shot"><svg viewBox="0 0 100 100" aria-hidden="true"><rect x="26" y="20" width="48" height="60" rx="4"/><path d="M34 33h20M34 43h32M34 53h32M34 63h22"/><use href="#i-focus"/></svg></div><p>Scanning…</p>' });
function making(d) { maker = d; paintGhost(); }
function paintGhost() { if (maker && maker === doc) $('#pages').append(ghost); else ghost.remove(); }

function open(d) {
  const hash = '#doc/' + d.id;
  if (location.hash === hash) return;
  if (at === 'camera') location.replace(hash); else location.hash = hash;
}

async function showDoc(d) {
  if (doc === d) return;
  doc = picking = null;
  $('#pages').replaceChildren();
  $('#name').value = d.name;
  $('[data-page=doc] .top a').href = filesOf(d.folder);
  $('#add-shot').href = '#camera/scan/' + d.id;
  let list;
  do list = await Store.pages(d).catch(() => []); while (list.length && list.length !== d.pages.length);   // এর মধ্যে page যোগ হলে আবার
  if (location.hash !== '#doc/' + d.id) return;
  doc = d;
  pages = list.filter(Boolean);
  $('#pages').replaceChildren(...pages.map(makeCard));
  refresh();
}

function refresh() {
  paintGhost();
  const list = wanted();
  pages.forEach((p, i) => {
    const li = cardOf(p), shot = li.querySelector('.shot'), on = !!picking && list.includes(p);
    li.querySelector('.no').textContent = i + 1;
    li.querySelector('.check').hidden = !p.parts.some(x => x.unsure);
    li.classList.toggle('on', on);
    shot.setAttribute('aria-label', picking ? `Page ${i + 1}` : 'View larger');
    if (picking) { shot.setAttribute('role', 'checkbox'); shot.setAttribute('aria-checked', on); }
    else { shot.removeAttribute('role'); shot.removeAttribute('aria-checked'); }
  });
  $('[data-page=doc]').classList.toggle('picking', !!picking);
  $('#few').hidden = $('#reorder').hidden = !!picking || pages.length < 2;
  $('#few-all').hidden = $('#few-del').hidden = $('#few-x').hidden = !picking;
  $('#meta').textContent = picking ? `${list.length} of ${count(pages.length, 'page')} selected` : `${date.format(doc.time)} · ${count(pages.length, 'page')} · ${mb(doc.bytes)}`;
  $('#save span').textContent = 'PDF Download';
  $$('[data-page=doc] .bar .btn, #print, #few-del').forEach(b => { b.disabled = !list.length; });
}
const mb = bytes => (bytes / 1048576).toFixed(1) + ' MB';
const cardOf = page => document.getElementById('p-' + page.id);

// ---------- কয়েকটি page বাছা ----------
// চালু থাকলে নিচের JPG, Share, PDF Download আর Print শুধু বাছা page এ চলে
let picking = null;                        // বাছা page এর id গুলো, চালু না থাকলে null
const wanted = () => (picking ? pages.filter(p => picking.has(p.id)) : pages);
function pick(list) { picking = list && new Set(list); refresh(); }
$('#few').onclick = () => pick([]);
$('#few-x').onclick = () => pick(null);
$('#few-all').onclick = () => pick(wanted().length < pages.length ? pages.map(p => p.id) : []);
$('#few-del').onclick = () => dropPages(wanted());
function wantedName() {
  const list = wanted(), nos = list.map(p => pages.indexOf(p) + 1).join(', ');
  return list.length === pages.length ? doc.name : `${doc.name} (${nos.length > 20 ? count(list.length, 'page') : (list.length > 1 ? 'pages ' : 'page ') + nos})`;
}

function makeCard(page) {
  const li = $('#card').content.firstElementChild.cloneNode(true), tools = li.querySelector('.tools');
  li.id = 'p-' + page.id;
  li.querySelector('.shot').onclick = () => (picking ? pick(picking.has(page.id) ? [...picking].filter(id => id !== page.id) : [...picking, page.id]) : openView(page));
  li.querySelector('.edit').onclick = () => Edit.open(page);
  li.querySelector('.check').onclick = () => openCrop(page, page.parts.find(x => x.unsure));
  const tool = (name, text, act, box) => {
    const b = document.createElement('button');
    b.innerHTML = icon(name) + text;
    b.onclick = act;
    box.append(b);
  };
  const rows = document.createElement('div');
  tools.append(rows);
  page.parts.forEach((part, i) => {
    const box = document.createElement('div');
    if (page.card) box.innerHTML = `<span>${i ? 'Back' : 'Front'}</span>`;
    tool('crop', 'Crop', () => openCrop(page, part), box);
    tool('turn', 'Rotate', () => redo(page, part, { rot: (part.rot + 1) % 4 }), box);
    rows.append(box);
  });
  tool('trash', 'Delete', () => dropPages([page]), tools);
  showImage(li.querySelector('img'), page.out);
  return li;
}

// part এ change ({ quad }, { rot }, নতুন ছবির { src, quad, rot }, বা page নিজে part হলে { look }) বসিয়ে page আবার তৈরি
async function redo(page, part, change) {
  if (running) return;
  const turning = 'rot' in change && !change.src && !page.card;
  if (!turning && !change.look && !change.src && !await mayLose(page)) return;
  const wait = [cardOf(page), $('#edit')], d = doc, marks = page.marks || [];
  if (turning) page.marks = marks.map(m => Edit.turned(m, page.h / page.w));
  else if (!change.look) page.marks = marks.filter(Edit.stays);
  wait.forEach(e => e.classList.add('wait'));
  Object.assign(part, change);
  await job(async () => {
    if (!await fix(page) && change.src) troubles.push(NO_EDGE);
    await renew(d, page);
  });
  wait.forEach(e => e.classList.remove('wait'));
  Edit.reload(page);
}
async function renew(d, page) {
  await keep(d, page);
  if (cardOf(page)) showImage(cardOf(page).querySelector('img'), page.out);
}
// কাটা বা ছবি বদলালে লেখার জায়গা সরে যায়, তাই তার ওপর বসানো জিনিস আর মেলে না
const mayLose = async page => !(page.marks || []).some(m => !Edit.stays(m)) ||
  ask('This removes the text, signatures, drawings and erased parts you added to this page. Continue?', 'Continue');

// Retake: একই page এ নতুন ছবি; Filter, শিরোনাম ও watermark আগেরটাই থাকে
let retake = null;                         // { d, id: page, i: কার্ডের কোন পাশ }
async function shootAgain(page, i) {
  if (!await mayLose(page)) return;
  retake = { d: doc, id: page.id, i };
  if (isPhone) $('#in-capture').click(); else location.hash = '#camera/scan/' + doc.id;
}
async function swap(file) {
  const { d, id, i } = retake, hash = '#doc/' + d.id;
  retake = null;
  open(d);
  while (doc !== d && location.hash === hash) await new Promise(r => setTimeout(r, 50));   // computer এ camera পেজ থেকে ফেরা
  const page = doc === d && pages.find(p => p.id === id);
  if (!page) return;
  let src;
  try { src = await toJpeg(await imageToCanvas(file), 0.92); }
  catch (e) { return job(() => cannotOpen(file, e)); }
  await redo(page, page.parts[i], { src, quad: file.quad || null, rot: 0, unsure: false });
  Edit.open(page);
}

async function dropPages(list) {
  if (running) return;
  const ids = list.map(p => p.id), many = list.length > 1;
  if (list.length === pages.length) return dropDocs([doc], `${many ? 'You selected every page' : 'This is the last page'}. Delete the whole scan?`);
  if (!await ask(`Delete ${many ? count(list.length, 'page') : 'this page'}?`)) return;
  const d = doc;
  pages = pages.filter(p => !list.includes(p));
  list.forEach(p => cardOf(p).remove());
  d.pages = d.pages.filter(id => !ids.includes(id));
  d.bytes -= list.reduce((t, p) => t + p.bytes, 0);
  job(() => touch(d, pages[0], () => Store.dropPages(d, ids)));
  pick(null);
}

// ---------- Page আগে-পরে সরানো (#order) ----------
// টেনে, অথবা একটিতে চাপ দিয়ে তারপর যেখানে যাবে সেখানে চাপ (keyboard ও লম্বা scan এর জন্য)। ক্রম তালিকার li থেকেই নেওয়া হয়
const rack = $('#order ul'), placeOf = li => [...rack.children].indexOf(li);
let held = null, drag = null;              // held: চাপ দিয়ে বাছা li; drag: { li, on, … } টানার সময়
function paintOrder() {
  [...rack.children].forEach((li, i) => {
    const b = li.firstChild;
    b.querySelector('b').textContent = i + 1;
    b.setAttribute('aria-label', `Page ${i + 1}`);
    b.setAttribute('aria-pressed', li === held);
  });
  $('#order p').textContent = held ? `Now tap where page ${placeOf(held) + 1} should go.` : `${isPhone ? 'Hold a page and drag it' : 'Drag a page'} to its new place. Or tap a page, then tap where it should go.`;
}
function place(li, to) {                   // li বসে to এর জায়গায়, মাঝেরগুলো এক ঘর সরে
  to[placeOf(li) < placeOf(to) ? 'after' : 'before'](li);
  paintOrder();
}
$('#reorder').onclick = () => {
  if (running) return;
  held = null;
  rack.replaceChildren(...pages.map(p => {
    const li = document.createElement('li');
    li.innerHTML = '<button><img alt="" draggable="false"><b></b></button>';
    li.dataset.id = p.id;
    showImage(li.querySelector('img'), p.out);
    li.firstChild.onclick = () => {
      const from = held;
      held = from ? null : li;
      if (from && from !== li) place(from, li); else paintOrder();
    };
    return li;
  }));
  paintOrder();
  $('#order').showModal();
};
$('#order').onclose = () => { dropDrag(); $$('#order img').forEach(i => URL.revokeObjectURL(i.src)); };
$('#order-ok').onclick = () => {
  const list = [...rack.children].map(li => pages.find(p => p.id === li.dataset.id)), d = doc;
  $('#order').close();
  if (running || list.every((p, i) => p === pages[i])) return;
  pages = list;
  d.pages = list.map(p => p.id);
  $('#pages').append(...list.map(cardOf));
  refresh();
  job(() => touch(d, pages[0], () => Store.save(d)));
};
function dropDrag() {
  clearTimeout(drag?.wait);
  if (drag?.on) { drag.li.classList.remove('held'); drag.li.style.translate = ''; }
  drag = null;
}
rack.onpointerdown = e => {
  const li = e.target.closest('li');
  if (!li || e.button || drag) return;
  drag = { li, x: e.clientX, y: e.clientY, left: li.offsetLeft, top: li.offsetTop - rack.scrollTop, on: false };
  const mine = drag;
  drag.start = () => { if (drag !== mine) return; held = null; drag.on = true; li.classList.add('held'); rack.setPointerCapture(e.pointerId); paintOrder(); };
  if (e.pointerType !== 'mouse') drag.wait = setTimeout(drag.start, 220);      // আঙুলে একটু ধরে রাখলে তবেই টানা, নইলে তালিকা scroll হয়
};
rack.onpointermove = e => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.on) {
    if (Math.hypot(dx, dy) < 6) return;
    if (e.pointerType !== 'mouse') return dropDrag();
    drag.start();
  }
  const to = document.elementFromPoint(e.clientX, e.clientY)?.closest('#order li'), { li } = drag;
  if (to && to !== li) place(li, to);
  li.style.translate = `${dx - li.offsetLeft + drag.left}px ${dy - li.offsetTop + rack.scrollTop + drag.top}px`;
};
rack.onpointerup = rack.onpointercancel = dropDrag;
rack.addEventListener('touchmove', e => { if (drag?.on) e.preventDefault(); }, { passive: false });
rack.oncontextmenu = e => e.preventDefault();      // ফোনে ছবি ধরে রাখলে যে তালিকা আসে

async function dropDocs(list, question) {
  if (running || !await ask(question)) return;
  docs = docs.filter(d => !list.includes(d));
  job(() => Store.remove(list));
  choose([]);
  renderLists();
  if (at === 'doc') location.replace(filesOf(list[0].folder));
}

function ask(question, yes = 'Yes, delete') {
  const box = $('#ask');
  box.querySelector('.main').textContent = yes;
  box.querySelector('p').textContent = question;
  box.returnValue = '';
  box.showModal();
  return new Promise(done => { box.onclose = () => done(box.returnValue === 'yes'); });
}

for (const box of [$('#name'), $('#edit-name')]) {
  box.onchange = () => {
    const name = box.value.trim(), d = doc;
    if (!d || !name) { box.value = d ? d.name : ''; return; }
    d.name = $('#name').value = $('#edit-name').value = name;
    job(() => touch(d, null, () => Store.save(d)));
  };
  box.onkeydown = e => { if (e.key === 'Enter') box.blur(); };
}
$('#del-doc').onclick = () => doc && dropDocs([doc], `Delete “${doc.name}”? This cannot be undone.`);

// ---------- download ও share এর ফাইল ----------
const fileName = name => name.replace(/[\\/:*?"<>|]/g, '-');    // এই চিহ্নগুলো ফাইলের নামে চলে না
async function pdfFile(pages, name, level = null) {           // level: Share এর ছোট মাপ (PdfTools.slim)। B&W page এমনিতেই ছোট
  const list = [];
  for (const p of pages) {                                      // একটার পর একটা, নইলে বড় scan এর সব ছবি একসাথে memory তে খোলে
    const ink = isInk(p), { out, w, h } = level === null || ink ? p : await PdfTools.slim(p, level), k = p.longPt / Math.max(w, h);
    list.push({ jpg: new Uint8Array(await out.arrayBuffer()), bits: ink ? await oneBit((await imageToCanvas(out)).getContext('2d').getImageData(0, 0, w, h)) : null, w, h, pw: w * k, ph: h * k });
  }
  return new File([buildPdf(list)], fileName(name) + '.pdf', { type: 'application/pdf' });
}
// B&W page এ শুধু কালো ও সাদা আছে কি না: রঙিন সই, লেখা বা হালকা watermark বসালে থাকে না
const isInk = p => lookOf(p) === 'bw' && !(p.marks || []).some(m => m.t === 'water' || (m.t !== 'erase' && m.color !== Edit.BLACK));
const jpgFiles = (blobs, name) => blobs.map((b, i) =>
  new File([b], fileName(name) + (blobs.length > 1 ? ` - ${i + 1}.jpg` : '.jpg'), { type: 'image/jpeg' }));

async function save(files) {
  for (const f of files) {
    download(f, f.name);
    await new Promise(r => setTimeout(r, 400));                 // একসাথে অনেকগুলো দিলে browser কিছু বাদ দেয়
  }
}
$('#save').onclick = async () => { if (!running) { await save([await pdfFile(wanted(), wantedName())]); showOk($('#save')); } };
$('#save-jpg').onclick = async () => { if (!running) { await save(jpgFiles(wanted().map(p => p.out), wantedName())); showOk($('#save-jpg')); } };

// ---------- print ----------
// Page এর ছবিগুলোই ছাপা হয় (style.css এর @media print), PDF নয়: ফোনের browser PDF ছাপাতে পারে না
$('#print').onclick = async () => {
  const list = wanted();
  if (running || !list.length) return;
  const wide = list[0].w > list[0].h, sheets = [];
  say('Preparing to print…');
  for (const p of list) {
    let blob = p.out;
    if ((p.w > p.h) !== wide) {                                 // কাগজ সব এক দিকে থাকে, তাই অন্য দিকের page ঘুরিয়ে বসে
      const image = await imageToCanvas(blob), [c, x] = canvasOf(image.height, image.width);
      x.rotate(Math.PI / 2);
      x.drawImage(image, 0, -image.height);
      blob = await toJpeg(c, 0.92);
    }
    const img = new Image();
    showImage(img, blob);
    await img.decode();
    sheets.push(img);
  }
  clearPrint();
  $('#sheets').classList.toggle('wide', wide);
  $('#sheets').append(...sheets);
  say('');
  print();
};
function clearPrint() {                    // ছাপার জানালা বন্ধ হলেই নয়: Android এ তখনও পাতা তৈরি হতে পারে। তাই এই scan থেকে বেরোলে
  $$('#sheets img').forEach(i => { URL.revokeObjectURL(i.src); i.remove(); });
}

// ---------- share ----------
// কোনো website নিজে WhatsApp বা Gmail এ ফাইল বসাতে পারে না। তাই ফোনে ফাইলসহ ফোনের share তালিকা খোলে,
// আর computer এ ফাইল download হয়ে WhatsApp Web বা Gmail খোলে।
// ফাইল আগেই বানিয়ে রাখা হয়: চাপ দেওয়ার সাথে সাথে না খুললে browser share আটকে দেয়।
const SITES = {
  whatsapp: () => 'https://web.whatsapp.com/',
  email: () => 'https://mail.google.com/mail/?view=cm&fs=1&su=' + encodeURIComponent($('#share-name').textContent),
};
const MAX_FILES = 10, MAX_BYTES = 50 * 1048576;                 // browser একবারে এর বেশি share করতে দেয় না
let sharing = [], asJpg = false, slimmer = 0, ready = [];
const SIZES = [null, 1, 0];                                     // Original, Medium, Small → pdf-tools.js এর LEVELS

function openShare(list) {
  if (running) return;
  sharing = list;
  $('#share-kind').hidden = false;
  $('#share-name').textContent = list.length > 1 ? `${list[0].name} and ${list.length - 1} more` : list[0].name;
  $('#share').showModal();
  pack(false);
}
// তৈরি PDF (pdf-tools.js) সরাসরি share sheet এ; note: মাপের জায়গায় অন্য কিছু দেখাতে
function shareFiles(files, title, note) {
  sharing = files;
  $('#share-kind').hidden = $('#share-size').hidden = true;
  $('#share-name').textContent = title;
  $('#share').showModal();
  offer(files, 'Select fewer pages', note);
}
async function pack(jpg, size = 0) {
  const list = sharing, small = $('#share small'), files = [];
  asJpg = jpg;
  slimmer = size;
  $('#share-size').hidden = jpg;
  $$('#share-kind button').forEach((b, i) => b.setAttribute('aria-pressed', !!i === jpg));
  $$('#share-size button').forEach((b, i) => b.setAttribute('aria-pressed', i === size));
  $$('#share [data-to]').forEach(b => { b.disabled = true; });
  small.textContent = 'Preparing files…';
  try {
    for (const d of list) {
      const own = (await Store.pages(d)).filter(Boolean);
      files.push(...jpg ? jpgFiles(own.map(p => p.out), d.name) : [await pdfFile(own, d.name, SIZES[size])]);
    }
  } catch (e) { console.error(e); small.textContent = 'Could not prepare the files'; return; }
  if (list !== sharing || jpg !== asJpg || size !== slimmer) return;                // এর মধ্যে অন্য কিছু বাছা হয়েছে
  offer(files, jpg ? 'Choose PDF' : 'Select fewer scans');
}
function offer(files, advice, note) {
  const hint = $('#share p');
  ready = files;
  const bytes = files.reduce((t, f) => t + f.size, 0), fits = files.length <= MAX_FILES && bytes <= MAX_BYTES;
  const office = navigator.vendor === 'Google Inc.' && files.some(f => /\.(docx|xlsx)$/.test(f.name));       // Chrome Word ও Excel ফাইল share করতে দেয় না, অথচ canShare হ্যাঁ বলে
  const native = fits && !office && !!navigator.canShare?.({ files });
  $('#share small').textContent = note || `${count(files.length, 'file')} · ${mb(bytes)}`;
  $$('#share [data-to]').forEach(b => { b.disabled = isPhone && !native && b.dataset.to !== 'save'; });
  $('#share [data-to=more]').hidden = !native;
  if (!isPhone) hint.textContent = 'WhatsApp Web or Gmail will open and the file will download. Drag the downloaded file into it.';
  else if (native) hint.textContent = 'Your phone’s share menu opens next. Choose WhatsApp, Gmail or another app there.';
  else if (fits && office) hint.textContent = 'This browser cannot send Word or Excel files directly. Tap Download, then send the file from your phone’s Files app.';
  else if (fits) hint.textContent = 'This browser cannot share files. Open the app in Chrome, or download the file and send it.';
  else hint.textContent = `You can share up to ${MAX_FILES} files or ${MAX_BYTES / 1048576} MB at once. ${advice}, or download them.`;
}
$('#share-doc').onclick = () => doc && openShare([picking ? { ...doc, name: wantedName(), pages: wanted().map(p => p.id) } : doc]);
$('#share-many').onclick = () => openShare(chosen);
$$('#share-kind button').forEach((b, i) => { b.onclick = () => pack(!!i); });
$$('#share-size button').forEach((b, i) => { b.onclick = () => pack(false, i); });
$$('#share [data-to]').forEach(b => { b.onclick = () => shareTo(b.dataset.to); });
$('#share').onclick = $('#source').onclick = e => { if (e.target === e.currentTarget) e.currentTarget.close(); };   // বাইরে চাপ দিলে বন্ধ

async function shareTo(to) {
  $('#share').close();
  if (to === 'save') return save(ready);
  if (isPhone || to === 'more') {
    try { await navigator.share({ files: ready, title: $('#share-name').textContent }); }      // email এ title টি subject হয়
    catch (e) {
      if (e.name === 'AbortError') return;                      // user নিজে বাতিল করেছেন
      console.error(e);
      say('Sharing failed. Download the file and attach it in WhatsApp or email.');
    }
    return;
  }
  save(ready);
  Object.assign(document.createElement('a'), { href: SITES[to](), target: '_blank', rel: 'noopener' }).click();
  say(`File downloaded. Drag it into ${to === 'email' ? 'Gmail' : 'WhatsApp Web'}.`);
}

async function saveImages(blobs, name) {
  await save(jpgFiles(blobs, name));
  troubles.push(`${count(blobs.length, 'image')} downloaded.`);
}
// PDF থেকে ছবি: যেমন আছে তেমন, জমা থাকে না
const pdfToJpg = file => job(async () => {
  const blobs = [];
  try {
    for await (const { canvas, i, n } of pdfPages(file)) {
      say(`Creating image ${i} of ${n}`);
      blobs.push(await toJpeg(canvas, 0.92));
    }
  } catch (e) { return cannotOpen(file, e); }
  await saveImages(blobs, file.name.replace(/\.pdf$/i, ''));
});

// ---------- Tool এর ফাইল: app এ জমা scan, নাকি এই device এর folder ----------
// App থেকে হলে Files পেজে (#files/<tool>) scan এ চাপ দিয়ে বাছা; লেখাগুলো সেখানে দেখায়। Merge এ কয়েকটি লাগে, তাই গোল ঘরে বাছা
const USES = {
  merge: 'Tap the circle beside each scan you want in one PDF. They are merged in the order you select them.',
  split: 'Tap the scan you want to split.',
  compress: 'Tap the scan you want to make smaller.',
  pdf: 'Tap the scan you want as images.',
  text: 'Tap the scan you want to read the text from.',
  word: 'Tap the scan you want as a Word file.',
  excel: 'Tap the scan you want as an Excel file.',
};
// files: device এর ফাইল, বা জমা scan { name, pages }
const OCR = { text: files => TextTool.extract(files), word: files => Convert.toWord(files), excel: files => Convert.toExcel(files) };
const baseOf = f => (f.pages ? f.name : f.name.replace(/\.[^.]+$/, ''));
const [inApp, onDevice] = $$('#source .to button');
function askSource(kind) {
  const need = kind === 'merge' ? 2 : 1;
  $('#source-title').textContent = $(`[data-page=tools] [data-pick=${kind}] b`).textContent;
  inApp.disabled = docs.length < need;
  $('#source p').textContent = docs.length >= need ? '' : need > 1 ? 'This app needs at least 2 saved scans to merge.' : 'No scans are saved in this app yet.';
  inApp.onclick = () => { $('#source').close(); location.hash = '#files/' + kind; };
  onDevice.onclick = () => { $('#source').close(); $('#in-' + kind).click(); };
  $('#source').showModal();
}
$('#all').onclick = e => {
  const kind = location.hash.split('/')[1], a = e.target.closest('a');
  if (!a || !USES[kind] || kind === 'merge') return;
  e.preventDefault();
  location.replace('#files');
  useScan(kind, docs.find(d => d.id === a.parentNode.dataset.id));
};
async function useScan(kind, d) {
  await queue;                                                  // scan টি এখনও তৈরি হতে থাকলে আগে শেষ হোক
  const own = (await Store.pages(d)).filter(Boolean);
  if (!own.length) return;
  if (kind === 'pdf') job(() => saveImages(own.map(p => p.out), d.name));
  else if (OCR[kind]) OCR[kind]([{ name: d.name, pages: own }]);
  else PdfTools[kind](await pdfFile(own, d.name));
}

// ---------- Home এর চাবি: Tools পেজের যেকোনো ৫টি (Smart Scan সব সময় থাকে) ----------
// বাটনগুলো Tools পেজের বাটনেই চাপ দেয়, তাই কাজ এক জায়গায় লেখা। পছন্দ এই browser এ মনে থাকে
const TOOLS = new Map($$('[data-page=tools] .jobs > :not([href="#camera/scan"])').map(b => [b.dataset.pick || b.hash.split('/')[1], b]));
const USUAL = ['merge', 'compress', 'text', 'word', 'files'], orbText = b => b.querySelector('svg').outerHTML + `<span>${b.dataset.orb || b.querySelector('b').textContent}</span>`;
let circle = USUAL, slots = [];                                 // slots: বাছাইয়ের সময়; বাদ দিলে সেই জায়গা null, পরেরটা সেখানেই বসে
try {
  const kept = (localStorage.getItem('circle') || '').split(',');
  if (kept.length === USUAL.length && kept.every(k => TOOLS.has(k))) circle = kept;
} catch (e) { console.warn(e); }
function paintCircle() {
  $$('#hub .orb:not(.core)').forEach((orb, i) => {
    const tool = TOOLS.get(circle[i]);
    orb.innerHTML = orbText(tool);
    orb.setAttribute('aria-label', tool.querySelector('b').textContent);
    orb.onclick = () => tool.click();
  });
}
paintCircle();

$('#tuner ul').replaceChildren(...[...TOOLS].map(([kind, tool]) => {
  const li = document.createElement('li');
  li.innerHTML = `<button role="checkbox">${orbText(tool)}<b></b></button>`;
  li.firstChild.onclick = () => {
    const i = slots.indexOf(kind);
    if (i >= 0) slots[i] = null; else slots[slots.indexOf(null)] = kind;
    paintTuner();
  };
  return li;
}));
function paintTuner() {
  const free = slots.filter(k => !k).length;
  $$('#tuner li button').forEach((b, i) => {
    const n = slots.indexOf([...TOOLS.keys()][i]);
    b.setAttribute('aria-checked', n >= 0);
    b.querySelector('b').textContent = n >= 0 ? n + 1 : '';
    b.disabled = n < 0 && !free;
  });
  $('#tuner .tell').textContent = free ? `Choose ${free} more.` : 'Tap a tool to take it out, then tap the one you want in its place.';
  $('#tuner-ok').disabled = !!free;
}
$('#tune').onclick = () => { slots = [...circle]; paintTuner(); $('#tuner').showModal(); };
$('#tuner-reset').onclick = () => { slots = [...USUAL]; paintTuner(); };
$('#tuner-ok').onclick = () => {
  circle = slots;
  try { localStorage.setItem('circle', circle); } catch (e) { console.warn(e); }
  paintCircle();
  $('#tuner').close();
};

// ---------- Folder: এক স্তরের, নাম scan এর ভেতরেই থাকে (d.folder) ----------
let folder = '';                           // Files পেজে এখন খোলা folder; নতুন scan এখানেই জমা হয়
let made = [];                             // হাতে বানানো folder এর নাম, যাতে খালি folder ও থাকে
try { made = JSON.parse(localStorage.getItem('folders')) || []; } catch (e) { console.warn(e); }
const folderNames = () => [...new Set([...made, ...docs.map(d => d.folder)])].filter(Boolean).sort((a, b) => a.localeCompare(b, 'bn', { numeric: true }));
const filesOf = name => '#files' + (name ? '/in/' + encodeURIComponent(name) : '');
function keepFolders(list) {
  made = list;
  try { localStorage.setItem('folders', JSON.stringify(made)); } catch (e) { console.warn(e); }
}
function moveTo(list, name) {
  list.forEach(d => { d.folder = name; });
  job(async () => { for (const d of list) await Store.save(d); });
  choose([]);
  renderLists();
}
// নাম চাওয়া; ফল: নতুন নাম, বাতিল করলে ''। নামটি Drive ও device এ আসল folder হয়, তাই সেখানে যা চলে না তা বাদ
function askFolder(title, old = '') {
  const box = $('#folder'), input = box.querySelector('input'), tell = box.querySelector('.tell');
  let name = '';
  $('#folder-title').textContent = title;
  input.value = old;
  tell.textContent = '';
  box.querySelector('form').onsubmit = e => {
    const want = fileName(input.value).replace(/^[. ]+|[. ]+$/g, ''), low = want.toLowerCase();
    if (!want) tell.textContent = 'Type a name for the folder.';
    else if (low === Sync.DATA.toLowerCase() || folderNames().some(f => f !== old && f.toLowerCase() === low)) tell.textContent = 'This name is already used. Type another one.';
    else { name = want; return; }
    e.preventDefault();
  };
  box.showModal();
  return new Promise(done => { box.onclose = () => done(name); });
}
async function newFolder() {
  const name = await askFolder('New folder');
  if (name) keepFolders([...made, name]);
  return name;
}
$('#folder-new').onclick = async () => { if (await newFolder()) renderLists(); };
$('#folder-pen').onclick = async () => {
  const old = folder, name = await askFolder('Rename folder', old);
  if (!name || name === old) return;
  keepFolders([...made.filter(f => f !== old), name]);
  moveTo(docs.filter(d => d.folder === old), name);
  location.replace(filesOf(name));
};
$('#folder-del').onclick = async () => {
  const old = folder, list = docs.filter(d => d.folder === old);
  if (!await ask(`Delete the folder “${old}”?` + (list.length ? ' The scans in it are kept and move to All scans.' : ''))) return;
  keepFolders(made.filter(f => f !== old));
  if (list.length) moveTo(list, '');
  location.replace('#files');
};
$('#move-many').onclick = () => {
  const box = $('#move'), list = chosen, put = (name, text, kind) => {
    const li = document.createElement('li');
    li.innerHTML = `<button>${icon(kind)}<span></span></button>`;
    li.querySelector('span').textContent = text;
    li.firstChild.onclick = async () => {
      box.close();
      const to = name === null ? await newFolder() : name;
      if (to || name === '') moveTo(list, to);
    };
    return li;
  };
  const free = folderNames().filter(f => list.some(d => d.folder !== f));
  box.querySelector('ul').replaceChildren(put(null, 'New folder', 'folder-new'), ...(list.some(d => d.folder) ? [put('', 'No folder', 'files')] : []), ...free.map(f => put(f, f, 'folder')));
  box.showModal();
};

// ---------- তালিকা: Recents ও Files ----------
let byName = false;
function renderLists() {
  const word = $('#find').value.trim().toLowerCase(), all = word || USES[location.hash.split('/')[1]];      // খোঁজা বা Tool এর জন্য বাছার সময় সব folder এর scan একসাথে
  const found = docs.filter(d => (all ? d.name.toLowerCase().includes(word) : (d.folder || '') === folder));
  if (byName) found.sort((a, b) => a.name.localeCompare(b.name, 'bn', { numeric: true }));
  fill($('#recent'), docs.slice(0, 6));
  fill($('#all'), found);
  $('#none').textContent = word ? 'No scans match this name' : folder ? 'This folder is empty' : docs.length ? 'All your scans are in folders' : 'No scans yet';
  $('#total').textContent = `(${all || folder ? found.length : docs.length})`;
  $('#in-folder').hidden = all || !folder;
  $('#in-folder h2').textContent = folder;
  $('#list-name').textContent = all || !folder ? 'All scans' : 'Scans';
  $('#folder-new').hidden = all || !!folder;
  $('#folders').replaceChildren(...(all || folder ? [] : folderNames()).map(name => {
    const a = document.createElement('a');
    a.href = filesOf(name);
    a.innerHTML = icon('folder') + '<span><b></b><small></small></span>';
    a.querySelector('b').textContent = name;
    a.querySelector('small').textContent = count(docs.filter(d => d.folder === name).length, 'scan');
    return a;
  }));
  $('#n-docs').textContent = docs.length;
  $('#n-pages').textContent = docs.reduce((t, d) => t + d.pages.length, 0);
  $('#n-size').textContent = mb(docs.reduce((t, d) => t + d.bytes, 0));
  $('#wipe').disabled = !docs.length;
  paintChosen();
}

function fill(ul, list) {
  ul.querySelectorAll('img').forEach(i => URL.revokeObjectURL(i.src));
  ul.replaceChildren(...list.map(d => {
    const li = $('#row').content.firstElementChild.cloneNode(true);
    li.dataset.id = d.id;
    li.querySelector('a').href = '#doc/' + d.id;
    li.querySelector('b').textContent = d.name;
    li.querySelector('time').textContent = date.format(d.time);
    li.querySelector('.n').textContent = d.pages.length;
    if (d.thumb) showImage(li.querySelector('img'), d.thumb);
    li.querySelector('.tick').setAttribute('aria-label', 'Select ' + d.name);
    li.querySelector('.tick').onclick = () => choose(chosen.includes(d) ? chosen.filter(x => x !== d) : [...chosen, d]);
    return li;
  }));
  ul.hidden = !list.length;
}

function choose(list) { chosen = list; paintChosen(); }
function paintChosen() {
  $$('.docs li').forEach(li => {
    const i = chosen.findIndex(d => d.id === li.dataset.id), tick = li.querySelector('.tick');
    tick.setAttribute('aria-checked', i >= 0);
    tick.textContent = i >= 0 ? i + 1 : '';
  });
  $('#chosen').hidden = !chosen.length;
  $('#chosen b').innerHTML = chosen.length + '<span> selected</span>';
  $('#merge').disabled = chosen.length < 2;
}
$('#unpick').onclick = () => choose([]);
$('#del-many').onclick = () => dropDocs(chosen, `Delete ${count(chosen.length, 'scan')}? This cannot be undone.`);
$('#wipe').onclick = () => dropDocs(docs, `Delete all ${count(docs.length, 'saved scan')}? This cannot be undone.`);

$('#merge').onclick = () => {
  if (running) return;
  const from = chosen, d = startDoc(from[0].name + ' (Merge)');
  job(async () => {
    say('Merging PDF…');
    const all = (await Promise.all(from.map(Store.pages))).flat().filter(Boolean).map(p => ({ ...p, id: newId() }));
    Object.assign(d, { pages: all.map(p => p.id), bytes: all.reduce((t, p) => t + p.bytes, 0) });
    await touch(d, all[0], () => Store.save(d, ...all));
    open(d);
  });
};

$('#find').oninput = renderLists;
$('#sort').onclick = () => { byName = !byName; paintSort(); renderLists(); };
const paintSort = () => $('#sort').setAttribute('aria-label', $('#sort').title = byName ? 'Sorted by name' : 'Sorted by newest first');
$('#layout').onclick = () => { $('#all').classList.toggle('grid'); paintLayout(); };
const paintLayout = () => {
  const grid = $('#all').classList.contains('grid');
  $('#layout use').setAttribute('href', grid ? '#i-list' : '#i-grid');
  $('#layout').setAttribute('aria-label', $('#layout').title = grid ? 'List view' : 'Grid view');
};
paintSort();
paintLayout();

// ---------- বড় করে দেখা, আগে/পরে ----------
let shown, shownPart, before;
function openView(page) {
  shown = page;
  before = true;
  $('#flip').click();
  $('#flip').hidden = page.card;
  $('#view').showModal();
}
$('#flip').onclick = () => {
  before = !before;
  showImage($('#view img'), before ? shown.parts[0].src : shown.out);
  $('#flip').textContent = before ? 'Show result' : 'Show original';
};

// ---------- হাতে কোনা ঠিক করা ----------
const dots = $$('#crop i');
let corners;
function openCrop(page, part) {
  if (running) return;
  shown = page;
  shownPart = part;
  corners = part.quad.map(p => [...p]);
  $('#crop .hint').textContent = '';
  showImage($('#crop img'), part.src);
  $('#crop').showModal();
  $('#crop img').decode().then(drawCorners, () => {});       // line এর কাত মাপতে ছবির মাপ লাগে
}
addEventListener('resize', () => $('#crop').open && drawCorners());
function drawCorners() {
  corners.forEach(([x, y], i) => { dots[i].style.left = x * 100 + '%'; dots[i].style.top = y * 100 + '%'; });
  $('#crop polygon').setAttribute('points', corners.map(p => p.join()).join(' '));
  const b = $('#crop img').getBoundingClientRect();
  corners.forEach(([x, y], i) => {
    const [u, v] = corners[(i + 1) % 4], tilt = Math.atan2((v - y) * b.height, (u - x) * b.width);
    for (const [k, n] of Object.entries({ x1: x, y1: y, x2: u, y2: v })) edges[i].setAttribute(k, n);
    Object.assign(grips[i].style, { left: (x + u) * 50 + '%', top: (y + v) * 50 + '%', transform: `rotate(${tilt}rad)` });
  });
}
// পুরো line ধরে টানা: line নিজের সমান্তরালে সরে, আর দুই মাথা পাশের দুই line ধরে পিছলায়, তাই বাকি তিন পাশ নড়ে না
const edges = $$('#crop line'), grips = $$('#crop b');
[edges, grips].forEach(list => list.forEach((el, i) => {
  let from, start;
  el.onpointerdown = e => { el.setPointerCapture(e.pointerId); e.preventDefault(); from = corners; start = [e.clientX, e.clientY]; };
  el.onpointermove = e => {
    if (!el.hasPointerCapture(e.pointerId)) return;
    const b = $('#crop img').getBoundingClientRect(), [p, q, r, s] = [0, 1, 2, 3].map(n => { const [x, y] = from[(i + n) % 4]; return [x * b.width, y * b.height]; });
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = (p[1] - q[1]) / long, ny = (q[0] - p[0]) / long;
    // মাথা a, পাশের line এর অন্য মাথা c: line টি d সরলে a কোথায় যায়; উল্টে গেলে বা ছবির বাইরে গেলে null
    const slip = (a, c, d) => {
      const t = d / ((c[0] - a[0]) * nx + (c[1] - a[1]) * ny), x = (a[0] + (c[0] - a[0]) * t) / b.width, y = (a[1] + (c[1] - a[1]) * t) / b.height;
      return t < 0.95 && Math.min(x, y) >= Math.min(0, a[0] / b.width, a[1] / b.height) && Math.max(x, y) <= Math.max(1, a[0] / b.width, a[1] / b.height) ? [x, y] : null;
    };
    const want = (e.clientX - start[0]) * nx + (e.clientY - start[1]) * ny;
    let ok = 0, no = 1, to = [from[i], from[(i + 1) % 4]];
    for (let n = 0, k = 1; n < 12; n++, k = (ok + no) / 2) {        // সীমার বাইরে টানলে যতটা যাওয়া যায় ততটাই
      const two = [slip(p, s, want * k), slip(q, r, want * k)];
      if (two.every(Boolean)) { ok = k; to = two; if (k === 1) break; } else no = k;
    }
    corners = from.map((c, n) => (n === i ? to[0] : n === (i + 1) % 4 ? to[1] : c));
    drawCorners();
  };
}));
// আতশ কাচ: কোনা টানার সময় আঙুলে ঢাকা জায়গাটা ৩ গুণ বড় হয়ে উল্টো কোনায় দেখায়
const loupe = $('#loupe'), lens = loupe.getContext('2d');
function magnify(i) {
  const img = $('#crop img'), b = img.getBoundingClientRect(), [x, y] = corners[i], size = loupe.width;
  loupe.hidden = false;
  Object.assign(loupe.style, { left: x < 0.5 ? 'auto' : '8px', right: x < 0.5 ? '8px' : 'auto', top: y < 0.5 ? 'auto' : '8px', bottom: y < 0.5 ? '8px' : 'auto' });
  const k = 3 * size / loupe.offsetWidth, half = size / 2 / k * img.naturalWidth / b.width;       // k: পর্দার ১ px এখানে কত px
  lens.clearRect(0, 0, size, size);
  lens.drawImage(img, x * img.naturalWidth - half, y * img.naturalHeight - half, 2 * half, 2 * half, 0, 0, size, size);
  lens.beginPath();
  for (const n of [1, 3]) {
    const [u, v] = corners[(i + n) % 4];
    lens.moveTo(size / 2, size / 2);
    lens.lineTo(size / 2 + (u - x) * b.width * k, size / 2 + (v - y) * b.height * k);
  }
  Object.assign(lens, { strokeStyle: '#e5762b', lineWidth: 6 });
  lens.stroke();
}
dots.forEach((dot, i) => {
  dot.onpointerdown = e => { dot.setPointerCapture(e.pointerId); e.preventDefault(); $('#crop .hint').textContent = ''; magnify(i); };
  dot.onlostpointercapture = () => { loupe.hidden = true; };
  dot.onpointermove = e => {
    if (!dot.hasPointerCapture(e.pointerId)) return;
    const b = $('#crop img').getBoundingClientRect(), unit = v => Math.min(1, Math.max(0, v));
    corners[i] = [unit((e.clientX - b.left) / b.width), unit((e.clientY - b.top) / b.height)];
    drawCorners();
    magnify(i);
  };
});
$('#whole').onclick = () => { corners = Scan.FULL.map(p => [...p]); drawCorners(); };
$('#again').onclick = async () => {
  const part = shownPart, hint = $('#crop .hint'), b = $('#again');
  b.disabled = true;
  hint.textContent = 'Looking for the paper edges…';
  await cvReady;
  const c = await imageToCanvas(part.src);
  await new Promise(r => setTimeout(r, 30));                    // আগে বার্তাটা দেখানোর সুযোগ
  const quad = Scan.find(c.getContext('2d').getImageData(0, 0, c.width, c.height));
  b.disabled = false;
  if (part !== shownPart) return;
  if (quad) { corners = quad; drawCorners(); }
  hint.textContent = quad ? 'Paper edges found.' : 'No paper edges were found. Drag the corners by hand.';
};
$('#apply').onclick = () => {
  $('#crop').close();
  redo(shown, shownPart, { quad: corners, unsure: false });
};
$$('dialog .close').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
$('#policy').onclick = e => { if (running) e.preventDefault(); };      // আলাদা page, তাই scan তৈরির মাঝে গেলে কাজটা হারিয়ে যেত

// ---------- পেজ বদল (#home, #files/<find|tool|in>/<folder>, #tools, #me, #doc/<id>, #camera/<scan|id|code>/<doc id>) ----------
let at = 'home';
function route() {
  const [name, a, b] = location.hash.slice(1).split('/');
  const page = $$('[data-page]').find(p => p.dataset.page === name) || $('[data-page=home]');
  const d = docs.find(x => x.id === (page.dataset.page === 'doc' ? a : b));
  if (page.dataset.page === 'doc' && !d) return location.replace('#home');
  const last = at;
  at = document.body.dataset.at = page.dataset.page;
  if (at === 'home' || at === 'tools' || at === 'files') folder = a === 'in' ? decodeURIComponent(b) : '';
  if (folder && at === 'files' && !folderNames().includes(folder)) return location.replace('#files');
  if (at === 'files') renderLists();
  $$('[data-page]').forEach(p => { p.hidden = p !== page; });
  $$('#nav a').forEach(l => {
    if (l.hash === '#' + (at === 'doc' ? 'files' : at)) l.setAttribute('aria-current', 'page');
    else l.removeAttribute('aria-current');
  });
  $('meta[name=theme-color]').content = at === 'camera' ? '#000000' : '#fbf2e7';
  scrollTo(0, 0);
  choose([]);
  if (last === 'camera') { Camera.close(); retake = null; }
  Edit.close();
  clearPrint();
  if (at !== 'doc') doc = null;
  if (at === 'doc') showDoc(d);
  if (at === 'camera') Camera.open(['id', 'code'].includes(a) ? a : 'scan', d);
  if (at === 'files') {
    $('#use-tip').hidden = !USES[a];
    $('#use-tip').textContent = USES[a] || '';
    $('#all').classList.toggle('using', !!USES[a] && a !== 'merge');
    if (a === 'find') $('#find').focus();
  }
}

// ---------- input ----------
// ফোনে app এর live camera নয়, ফোনের নিজের camera খোলে: focus ও ছবির মান ভালো, আর তারপর upload করা ছবির মতোই auto crop ও Magic Pro হয়
const isPhone = !matchMedia('(hover: hover) and (pointer: fine)').matches;
document.body.classList.toggle('phone', isPhone);
onDevice.querySelector('span').textContent = isPhone ? 'From this phone' : 'From this computer';
document.addEventListener('click', e => {
  const b = e.target.closest('[data-pick]');
  if (at !== 'camera' && e.target.closest('[data-pick], a[href^="#camera/"]')) retake = null;       // আগের Retake এ ছবি না তুলে ফিরে এলে
  if (b) { if (USES[b.dataset.pick]) askSource(b.dataset.pick); else $('#in-' + b.dataset.pick).click(); }
  const shot = isPhone && e.target.closest('a[href^="#camera/"]:not([href="#camera/code"])');
  if (!shot) return;
  if (!shot.hash.startsWith('#camera/id')) e.preventDefault();   // ID Card এ দুই পাশ তুলতে হয়, তাই camera পেজেও যাওয়া লাগে
  $('#in-capture').click();
});
for (const kind of ['files', 'images', 'capture', 'pdf', 'merge', 'split', 'compress', 'text', 'word', 'excel']) {
  $('#in-' + kind).onchange = e => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    if (kind === 'pdf') pdfToJpg(files[0]);
    else if (kind === 'merge') PdfTools.merge(files);
    else if (PdfTools[kind]) PdfTools[kind](files[0]);
    else if (OCR[kind]) OCR[kind](files);
    else if (at === 'camera') Camera.take(files);
    else addFiles(files, doc, kind === 'capture' ? 'Scan ' + stamp() : '');
  };
}
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('over'); });
addEventListener('drop', e => {
  e.preventDefault();
  document.body.classList.remove('over');
  const files = [...e.dataTransfer.files];
  if (location.hash === '#camera/code') Camera.take(files); else addFiles(files, doc);
});
$('#status button').onclick = () => say('');

addEventListener('DOMContentLoaded', async () => {
  try { docs = (await Store.docs()).sort((a, b) => b.time - a.time); Sync.start(); }
  catch (e) { console.error(e); say('This browser cannot save scans, so download the PDF when you finish.'); }
  renderLists();
  route();
  addEventListener('hashchange', route);
});

// ---------- ফোনে app হিসেবে install ----------
// Chrome এর install বার্তা website থেকে খোলা যায়, তবে Chrome তৈরি হলে তবেই (প্রথমবার প্রায় ৩০ সেকেন্ড পরে)।
// তার আগে, আর iPhone ও অন্য browser এ, হাতে করার নিয়ম দেখানো হয়।
let installer = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; });
addEventListener('appinstalled', () => { $('#install').hidden = true; });
$('#install').onclick = () => {
  if (installer) { installer.prompt(); installer = null; }      // একটি বার্তা একবারই খোলা যায়
  else if (/iPhone|iPad|Macintosh/.test(navigator.userAgent)) say('Tap Share in the browser (in Safari it may be under •••), then “Add to Home Screen”.');
  else say('Open the browser menu (⋮) and tap “Add to Home screen”, then “Install”. Already installed? Open it from your Home screen.');
};

if (location.protocol.startsWith('http')) navigator.serviceWorker?.register('sw.js');
