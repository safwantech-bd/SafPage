// Home এর 3D কার্ড: তিনটি camera র কাজ (Smart Scan, ID Card, QR), mouse যেদিকে সেদিকে কাত হয়।
// motion.js এটি আনে শুধু mouse থাকলে; ফোনে hero.svg, যা এই দৃশ্যেরই ছবি। এখানে কিছু বদলালে hero.svg ও আবার তুলতে হবে।
// Mouse না নড়লে কিছুই আঁকা হয় না।
document.fonts.load('600 44px "DM Sans"').then(() => {
  const { Scene, PerspectiveCamera, WebGLRenderer, Group, Mesh, InstancedMesh, Shape, ExtrudeGeometry, PlaneGeometry, BoxGeometry, Matrix4,
    MeshLambertMaterial, ShadowMaterial, CanvasTexture, DirectionalLight, HemisphereLight, SRGBColorSpace, VSMShadowMap } = THREE;
  const IVORY = '#fbf2e7', TEAL = '#104c5b', NIGHT = '#0a2e38';
  const stage = $('.stage3'), canvas = document.createElement('canvas');
  const gl = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = VSMShadowMap;
  const scene = new Scene(), eye = new PerspectiveCamera(26, 1, 1, 60);

  // ---------- আলো ----------
  scene.add(new HemisphereLight('#ffffff', '#f1ece6', 2.05));
  const sun = new DirectionalLight('#ffffff', 1.5);
  sun.position.set(-2.4, 4.4, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 9;
  sun.shadow.blurSamples = 20;
  sun.shadow.bias = -.0006;
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 5, bottom: -5, near: 1, far: 24 });
  scene.add(sun);
  const floor = new Mesh(new PlaneGeometry(30, 20), new ShadowMaterial({ color: NIGHT, opacity: .42 }));
  floor.position.z = -.55;
  floor.receiveShadow = true;
  scene.add(floor);

  // ---------- গড়ন ----------
  const matte = color => new MeshLambertMaterial({ color });
  const cast = mesh => { mesh.castShadow = mesh.receiveShadow = true; return mesh; };
  function slab(w, h, depth, r, color) {                         // গোল কোনার পাত, উপরের পিঠ z = 0 তে
    const s = new Shape(), x = w / 2, y = h / 2;
    s.moveTo(r - x, -y).lineTo(x - r, -y).quadraticCurveTo(x, -y, x, r - y).lineTo(x, y - r).quadraticCurveTo(x, y, x - r, y).lineTo(r - x, y).quadraticCurveTo(-x, y, -x, y - r).lineTo(-x, r - y).quadraticCurveTo(-x, -y, r - x, -y);
    return cast(new Mesh(new ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -depth), matte(color)));
  }
  function print(w, h, draw) {                                   // পাতের উপর ছাপা: draw(x, এক একক = ২৫৬ px)
    const c = document.createElement('canvas'), k = 256;
    c.width = w * k; c.height = h * k;
    const x = c.getContext('2d');
    x.scale(k, k);
    x.lineCap = 'round';
    draw(x);
    const map = new CanvasTexture(c);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    const m = new Mesh(new PlaneGeometry(w, h), new MeshLambertMaterial({ map, transparent: true }));
    m.receiveShadow = true;
    m.position.z = .004;
    return m;
  }
  const rule = (x, width, list) => { x.lineWidth = width; x.beginPath(); for (const [a, y, b] of list) { x.moveTo(a, y); x.lineTo(b, y); } x.stroke(); };

  // ---------- তিনটি কার্ড: ivory ফ্রেম, ভেতরে teal ছবি, ছবি থেকে জিনিসটা উঠে আছে ----------
  function card(name, back) {
    const g = new Group(), frame = slab(2, 2.7, .09, .13, IVORY), photo = slab(1.72, 1.98, .02, .07, back);
    photo.position.set(0, .22, .012);
    const label = print(1.72, .44, x => { x.fillStyle = TEAL; x.font = '600 .2px "DM Sans"'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(name, .86, .22); });
    label.position.y = -1.06;
    g.add(frame, photo, label);
    return g;
  }
  const put = (g, mesh, x, y, z, turn = 0) => { mesh.position.set(x, y, z); mesh.rotation.z = turn; g.add(mesh); return mesh; };

  const page = card('Smart Scan', TEAL), sheet = new Group();
  sheet.add(slab(1.02, 1.36, .02, .03, '#ffffff'), print(1.02, 1.36, x => {
    x.strokeStyle = TEAL;
    rule(x, .07, [[.15, .2, .58]]);
    x.globalAlpha = .45;
    rule(x, .03, [[.14, .4, .88], [.14, .52, .88], [.14, .64, .72], [.14, .82, .88], [.14, .94, .88], [.14, 1.06, .5]]);
  }));
  put(page, sheet, 0, .22, .34, -.1);
  for (const [a, b] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {   // ধরা পড়া চার কোনা
    put(page, slab(.26, .05, .03, .02, IVORY), a * .59, .22 + b * .8, .3);
    put(page, slab(.05, .26, .03, .02, IVORY), a * .695, .22 + b * .695, .3);
  }

  const id = card('ID Card', '#2b6a79'), plate = new Group();
  plate.add(slab(1.42, .92, .045, .08, IVORY), print(1.42, .92, x => {
    x.fillStyle = TEAL;
    x.fillRect(0, .1, 1.42, .14);
    x.beginPath(); x.roundRect(.12, .34, .42, .46, .05); x.fill();
    x.fillStyle = IVORY;
    x.beginPath(); x.arc(.33, .51, .09, 0, 7); x.fill();
    x.beginPath(); x.ellipse(.33, .8, .16, .16, 0, Math.PI, 0); x.fill();
    x.strokeStyle = TEAL;
    rule(x, .05, [[.66, .41, 1.14]]);
    x.globalAlpha = .45;
    rule(x, .03, [[.66, .56, 1.26], [.66, .67, 1.26], [.66, .78, .98]]);
  }));
  put(id, plate, 0, .22, .4, .12);

  // https://safpage.pages.dev এর আসল QR, প্রতিটি ঘর একটি ছোট block
  const code = card('QR / Barcode', TEAL), qr = 'jvf5r a6jwh el2e5 el5y5 ek8rh a5rnl jvfy7 ge8 ixx25 iqof6 1sja8 85ajw jcj5j 5mk1d 9uuty anodt 4d1q7 1rf9 jus7r a5c7k einll ekgyn ekwnq a7g9g jw6m7'.split(' ').map(n => parseInt(n, 36).toString(2).padStart(25, '0'));
  const spots = qr.flatMap((row, r) => [...row].flatMap((on, c) => (on === '1' ? [[c, r]] : []))), cell = 1.2 / 25;
  const blocks = cast(new InstancedMesh(new BoxGeometry(cell, cell, .07), matte(TEAL), spots.length));
  spots.forEach(([c, r], i) => blocks.setMatrixAt(i, new Matrix4().makeTranslation((c - 12) * cell, (12 - r) * cell, .035)));
  const tile = new Group();
  tile.add(slab(1.42, 1.42, .04, .07, IVORY), blocks);
  put(code, tile, 0, .22, .26, -.06);

  const cards = [[id, -1.95, -.12, 0, .1, .2], [page, 0, .1, .62, -.03, 0], [code, 2.06, -.08, .1, -.11, -.2]].map(([g, x, y, z, roll, yaw]) => {
    scene.add(g);
    return { g, x, y, z, roll, yaw };
  });

  // ---------- নড়া ----------
  const aim = [0, 0, 0], now = [0, 0, 0];                        // mouse এর জায়গা (-1 থেকে 1), আর mouse মঞ্চে আছে কি না
  const began = performance.now();
  let last = began, going = false;
  const out = t => 1 - (1 - Math.min(1, Math.max(0, t))) ** 4;
  function draw(t) {
    const step = 1 - Math.exp(-(t - last) / 130);
    last = t;
    let far = 0;
    aim.forEach((a, i) => { now[i] += (a - now[i]) * step; far = Math.max(far, Math.abs(a - now[i])); });
    cards.forEach((c, i) => {
      const rise = out((t - began - i * 90) / 900), near = now[2] * Math.max(0, 1 - Math.abs(now[0] * 2.8 - c.x) / 1.8);     // mouse এর কাছের কার্ডটি এগিয়ে আসে
      c.g.position.set(c.x + now[0] * .12, c.y - (1 - rise) * 4, c.z + near * .7);
      c.g.rotation.set(now[1] * .34 - (1 - rise) * .9, c.yaw + now[0] * .46, c.roll);
    });
    gl.render(scene, eye);
    going = far > .002 || t - began < 1200;
    if (going) requestAnimationFrame(draw);
  }
  const wake = () => { if (!going) { going = true; last = performance.now(); requestAnimationFrame(draw); } };
  $('.hero').addEventListener('pointermove', e => {
    const b = canvas.getBoundingClientRect(), side = v => Math.max(-1, Math.min(1, v));
    aim[0] = side((e.clientX - b.left) / b.width * 2 - 1);
    aim[1] = side((e.clientY - b.top) / b.height * 2 - 1);
    aim[2] = 1;
    wake();
  });
  $('.hero').addEventListener('pointerleave', () => { aim.fill(0); wake(); });

  new ResizeObserver(() => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;                                        // অন্য পেজে
    gl.setPixelRatio(Math.min(2, devicePixelRatio));
    gl.setSize(w, h, false);
    eye.aspect = w / h;
    eye.position.z = Math.max(3.5, 6.4 / eye.aspect) / 2 / Math.tan(13 * Math.PI / 180) + .5;      // তিনটি কার্ডই যেন আঁটে
    eye.updateProjectionMatrix();
    wake();
  }).observe(canvas);
  canvas.addEventListener('webglcontextlost', () => stage.classList.remove('live'));
  stage.append(canvas);
  stage.classList.add('live');
});
