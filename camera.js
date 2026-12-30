// ফোনে: ফোনের নিজের camera দিয়ে তোলার পেজ (ID Card এর দুই পাশ)। Computer এ: live camera, কাগজের কিনারা দেখায়, স্থির হলে নিজে থেকে ছবি তোলে, তারপর addFiles() বা addCard() এ দেয়।
const Camera = (() => {
  const video = $('#finder video'), edge = $('#finder polygon'), shutter = $('#shutter'), tip = $('#tip');
  let stream = null, turn = 0;                 // turn: কতবার খোলা/বন্ধ হয়েছে; দেরিতে আসা camera চেনার জন্য
  let shots = [], kind = 'scan', target, many = false;
  let quad = null, missed = 0;                 // এখনকার সবুজ দাগ (০..১), আর পর পর কতবার কাগজ পাওয়া যায়নি
  let base = null, since = 0;                  // দাগটা কোথায় কখন থেকে স্থির
  let done = null;                             // শেষ তোলা কাগজের ছোট নমুনা; কাগজ না বদলানো পর্যন্ত আবার তোলা হয় না
  let auto = true;
  try { auto = localStorage.getItem('auto') !== 'off'; } catch (e) { console.warn(e); }   // site data বন্ধ থাকলে পড়া যায় না

  async function open(k, d) {
    if (k !== kind || d !== target) shots = [];
    kind = k;
    target = d;
    paint();
    const mine = ++turn;
    $('#cam-off').hidden = true;
    $('#finder').hidden = $('#torch').hidden = true;
    shutter.disabled = true;
    lose();
    done = null;
    if (isPhone && kind !== 'code') return off();
    try {
      const s = await (kind === 'code' ? start(1920, 1080) : start(4000, 3000)).catch(e => { if (e.name === 'NotAllowedError') throw e; console.warn(e); return start(1920, 1440); });   // কিছু ফোন বড় মাপে চালু হয় না
      if (mine !== turn) return stop(s);
      stream = s;
    } catch (e) {
      if (mine === turn) off(e);
      return;
    }
    video.srcObject = stream;
    await video.play();
    if (mine !== turn) return;
    $('#finder').hidden = shutter.disabled = false;
    const [track] = stream.getVideoTracks(), can = track.getCapabilities?.() || {};
    $('#torch').hidden = !can.torch;
    if (can.focusMode?.includes('continuous') && track.getSettings().focusMode !== 'continuous') track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(console.warn);
    $('#torch').setAttribute('aria-pressed', false);
    if (kind === 'code') return Code.watch(video, () => mine === turn);
    tip.textContent = window.cv?.Mat ? '' : 'Loading paper detection…';
    cvReady.then(() => look(mine));
  }

  // ছবি video র frame থেকেই নেওয়া হয়, তাই camera যত বড় দিতে পারে তত বড় চাওয়া হয়
  const start = (w, h) => navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment', width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 24 } },
  });

  function off(e) {
    $('#cam-off p').textContent = !e ? 'Take a photo with your phone camera. It will be cropped and straightened automatically.'
      : e.name === 'NotAllowedError'
      ? 'Camera access is blocked. Allow it in the browser site settings, or use the buttons below.'
      : 'The camera cannot be started here. Use the buttons below to add an image.';
    $('#cam-off').hidden = false;
  }

  const stop = s => s?.getTracks().forEach(t => t.stop());
  function close() {
    turn++;
    stop(stream);
    stream = video.srcObject = null;
    lose();
    $('#codes').close();
  }
  function lose() {
    quad = base = null;
    draw(false);
    tip.textContent = '';
  }
  function draw(hold) {
    edge.setAttribute('points', quad ? quad.map(p => p.join()).join(' ') : '');
    $('#finder').classList.toggle('hold', hold);
  }

  function paint() {
    $('#cam-say').textContent = kind === 'scan' ? '' : kind === 'code' ? 'QR / Barcode' : shots.length ? 'Now the back of the card' : 'Front of the card';
    $('.cam').classList.toggle('code', kind === 'code');
    $('#finder').classList.toggle('card', kind !== 'scan');
    $$('.modes button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.kind === kind); });
    $$('#many button').forEach((b, i) => { b.setAttribute('aria-pressed', !!i === many); });
    $('.modes').hidden = !!target || shots.length > 0;
    $('#many').hidden = kind !== 'scan' || shots.length > 0;
    $('#auto').setAttribute('aria-pressed', auto);
    $('#done').hidden = !shots.length;
    if (!shots.length) return;
    showImage($('#done img'), shots.at(-1));
    $('#done span').textContent = shots.length;
  }

  function look(mine) {
    if (mine !== turn) return;
    const from = performance.now();
    if (video.videoWidth && !shutter.disabled) track(from);
    const spent = performance.now() - from;
    setTimeout(look, Math.min(250, Math.max(60, spent)), mine);      // ধীর ফোনেও যেন বাটন সাড়া দেয়
  }

  const move = (p, q) => Math.max(...p.map(([x, y], i) => Math.hypot(x - q[i][0], y - q[i][1])));
  const small = (from, w, h, long) => {
    const k = long / Math.max(w, h), [c, x] = canvasOf(Math.round(w * k), Math.round(h * k));
    x.drawImage(from, 0, 0, c.width, c.height);
    return x.getImageData(0, 0, c.width, c.height);
  };

  // এক frame এ কাগজ খুঁজে দাগ বসানো; কাগজ পুরোটা দেখা গেলে, স্থির থাকলে ও লেখা ধারালো হলে নিজে থেকে তোলা
  function track(now) {
    const w = video.videoWidth, h = video.videoHeight, image = small(video, w, h, 480), found = Scan.detect(image, true, quad);
    if (!found || (quad && !missed && move(found, quad) > 0.06)) {     // এক frame এর ভুলে দাগ লাফায় না, পর পর না পেলে তবেই সরে
      if (++missed > 3) { lose(); done = null; }
    } else {
      missed = 0;
      quad = quad && move(found, quad) < 0.03 ? quad.map((p, i) => p.map((v, j) => (v + found[i][j]) / 2)) : found;   // অল্প নড়লে গড়, নইলে কাঁপে
      if (!base || move(quad, base) > 0.025) { base = quad; since = now; }
    }
    if (done && quad && !missed && change(sample(image, quad), done) > 0.38) done = null;

    const area = quad ? Math.abs(quad.reduce((t, p, i) => { const z = quad[(i + 1) % 4]; return t + p[0] * z[1] - z[0] * p[1]; }, 0)) / 2 : 0;
    const say = !quad ? 'Fit the whole page inside the frame'
      : quad.flat().some(v => v < 0.01 || v > 0.99) ? 'Some corners are out of view, move back a little'
      : area < 0.2 ? 'Move closer' : '';
    const good = !say && !missed, held = now - since;
    tip.textContent = say || (!auto ? '' : done ? (kind === 'id' ? 'Turn the card over' : 'Place the next page') : 'Hold still…');
    draw(good && !done);
    // Focus ঠিক হওয়ার জন্য একটু অপেক্ষা; তবু ঝাপসা থাকলে আটকে না থেকে তুলি, পরে app আবার তুলতে বলে
    if (auto && good && !done && held > 900 && (held > 3000 || !Scan.blurry(middle(video, w, h)))) shoot();
  }

  // কাগজের ভেতরের ১২×১৬ ঘর আশপাশের ঘরের চেয়ে কতটা উজ্জ্বল (image: লম্বায় ৪৮০ px)। ফোন নড়লে বা ছায়া পড়লে প্রায় একই থাকে, page বদলালে বদলায়।
  const NX = 12, NY = 16;
  function sample({ data, width: w, height: h }, [a, b, c, d]) {
    const cell = Array.from({ length: NX * NY }, (_, n) => {
      const u = 0.06 + 0.88 * (n % NX + 0.5) / NX, v = 0.06 + 0.88 * (Math.floor(n / NX) + 0.5) / NY;       // ধার বাদ, সেখানে টেবিল ঢুকতে পারে
      const [cx, cy] = [w, h].map((size, k) => Math.round(((a[k] * (1 - u) + b[k] * u) * (1 - v) + (d[k] * (1 - u) + c[k] * u) * v) * size));
      return mean(cx, cy, 5, w, h, (x, y) => data[(y * w + x) * 4 + 1]);
    });
    return cell.map((v, n) => v / (mean(n % NX, Math.floor(n / NX), 2, NX, NY, (x, y) => cell[y * NX + x]) || 1) - 1);
  }
  function mean(cx, cy, r, w, h, at) {
    let sum = 0, n = 0;
    for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) { sum += at(x, y); n++; }
    return n ? sum / n : 0;
  }
  // ০ = একই page, ১ = একদম আলাদা। আসল পাতায় একই page এ ০.২৮ পর্যন্ত, অন্য page এ ০.৪৭ থেকে।
  const change = (p, q) => {
    let far = 0, all = p.length * 2e-4;                              // প্রায় ফাঁকা page এ শুধু দানা মিলিয়ে যেন "আলাদা" না বলে
    p.forEach((v, i) => { far += (v - q[i]) ** 2; all += v * v + q[i] ** 2; });
    return far / all;
  };

  // কাগজের মাঝখানের টুকরা, শেষ page যে মাপে তৈরি হয় প্রায় সেই মাপে, যাতে লেখা ধারালো কি না বোঝা যায়
  function middle(from, w, h) {
    const q = quad || Scan.FULL, long = Math.max(...q.map((p, i) => Math.hypot((p[0] - q[(i + 1) % 4][0]) * w, (p[1] - q[(i + 1) % 4][1]) * h)));
    const side = 640 * long / 2600, mid = n => q.reduce((t, p) => t + p[n], 0) / 4, [c, x] = canvasOf(640, 640);
    x.drawImage(from, mid(0) * w - side / 2, mid(1) * h - side / 2, side, side, 0, 0, 640, 640);
    return x.getImageData(0, 0, 640, 640);
  }
  function sharpness(from, w, h) {
    const { data: d } = middle(from, w, h);
    let sum = 0;
    for (let j = 1; j < d.length - 8; j += 4) sum += (d[j + 8] - d[j]) ** 2;   // পাশাপাশি pixel এর তফাত (সবুজ)
    return sum;
  }

  // ছবি আসে video র frame থেকে: সেখানে focus আগেই ঠিক থাকে, আর সবুজ দাগ যা দেখায় ছবিতেও তা-ই থাকে।
  // takePhoto() তে Android এর Chrome preview বন্ধ করে focus এর অপেক্ষা ছাড়াই প্রথম frame টা নেয়, তাই ছবি ঝাপসা হয়।
  // Camera ছোট frame দিলে তবেই সেটা চেষ্টা করা হয়, আর সত্যিই বেশি ধারালো হলে তবেই নেওয়া হয়।
  async function photo() {
    let best = await sharpestFrame(), last = quad;
    if (!best) return null;
    if (window.ImageCapture && Math.max(best.width, best.height) < 2400) {
      try {
        const big = await imageToCanvas(await fullPhoto());
        if (sharpness(big, big.width, big.height) > sharpness(best, best.width, best.height)) { best = big; last = null; }   // এতে চারপাশ কম-বেশি আসতে পারে, তাই live এর কোনা মেলে না
      } catch (e) { console.warn(e); }
    }
    const { width: w, height: h } = best, corners = window.cv?.Mat ? Scan.detect(small(best, w, h, 600), false, last) || last : null;
    const blob = await toJpeg(best, 0.95);
    blob.quad = corners;
    done = corners && sample(small(best, w, h, 480), corners);
    return blob;
  }

  function fullPhoto() {
    const cap = new ImageCapture(stream.getVideoTracks()[0]);
    const late = new Promise((_, fail) => setTimeout(fail, 4000, new Error('takePhoto timed out')));
    const full = async () => {
      const { imageWidth: w, imageHeight: h } = await cap.getPhotoCapabilities();
      return cap.takePhoto({ imageWidth: w.max, imageHeight: h.max });
    };
    return Promise.race([full().catch(e => { console.warn(e); return cap.takePhoto(); }), late]);   // কিছু ফোন মাপ বলে দিলে নেয় না
  }

  // হাত কাঁপলে এক একটা frame ঝাপসা হয়, তাই পর পর ৩টির মধ্যে সবচেয়ে ধারালোটা
  async function sharpestFrame() {
    let best = null, top = -1, spare = null;
    for (let i = 0; i < 3 && stream; i++) {
      if (i) await new Promise(r => setTimeout(r, 100));
      const c = spare || document.createElement('canvas');         // ১২ MP এর canvas, তাই দুটোর বেশি বানানো হয় না
      c.width = video.videoWidth;
      c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      const now = sharpness(c, c.width, c.height);
      if (now > top) { spare = best; best = c; top = now; } else spare = c;
    }
    return best;
  }

  function take(files) {
    if (kind === 'code') {
      const mine = turn;
      $('#cam-say').textContent = 'Reading…';
      Code.read(files, () => mine === turn).then(paint);
      return;
    }
    shots.push(...files);
    if (kind === 'id' ? shots.length >= 2 : !many || !stream) finish();
    else paint();
  }

  function finish() {
    const got = shots;
    shots = [];
    if (kind === 'id') addCard(got.slice(0, 2));
    else addFiles(got, target, target ? '' : 'Scan ' + stamp());
  }

  async function shoot() {
    if (shutter.disabled) return;
    shutter.disabled = true;
    const mine = turn;
    $('#finder').classList.add('flash');
    const blob = await photo().catch(e => { console.error(e); return null; });
    $('#finder').classList.remove('flash');
    if (mine !== turn) return;
    shutter.disabled = false;
    base = null;                                 // পরেরটার জন্য আবার শুরু থেকে স্থির থাকতে হবে
    if (blob) take([blob]);
  }
  shutter.onclick = shoot;
  $('#auto').onclick = () => {
    auto = !auto;
    base = null;
    paint();
    try { localStorage.setItem('auto', auto ? 'on' : 'off'); } catch (e) { console.warn(e); }
  };
  $('#done').onclick = finish;
  $$('#many button').forEach((b, i) => { b.onclick = () => { many = !!i; paint(); }; });
  $$('.modes button').forEach(b => { b.onclick = () => location.replace('#camera/' + b.dataset.kind); });
  $('#torch').onclick = async () => {
    const on = $('#torch').getAttribute('aria-pressed') !== 'true';
    await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] });
    $('#torch').setAttribute('aria-pressed', on);
  };
  $('#cam-x').onclick = async () => {
    if (shots.length && !await ask(`Discard ${count(shots.length, 'photo')}?`)) return;
    shots = [];
    location.replace(target ? '#doc/' + target.id : '#home');
  };
  video.onresize = () => video.style.setProperty('--r', video.videoWidth / video.videoHeight);

  return { open, close, take };
})();
