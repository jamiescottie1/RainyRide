'use strict';

/* ---------- Things you may want to change ---------- */
const CONFIG = {
  // Swap for real cutouts (transparent PNG/WebP, same size and pose)
  sad: 'assets/dad-sad.png',
  happy: 'assets/dad-happy.png',
  sameOutline: true,  // identical pose: cut the happy photo with the sad one's cleaner edge
  lines: ['Gutschein', '50 CHF'],
  fillSeconds: 8.5,   // holding time until the letters are full
  drainSeconds: 22,   // time for full letters to drain again
};

const $ = id => document.getElementById(id);
const stage = $('stage'), canvas = $('canvas'), ctx = canvas.getContext('2d');
const startBtn = $('start'), umbrella = $('umbrella'), message = $('message'), mute = $('mute');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a = 1, b = 0) => b + Math.random() * (a - b);
const smooth = t => { t = clamp(t); return t * t * (3 - 2 * t); };
const easeOut = t => 1 - Math.pow(1 - clamp(t), 3);
const approach = (v, target, rate) => v < target ? Math.min(target, v + rate) : Math.max(target, v - rate);
const FONT = 'ui-rounded, "Arial Rounded MT Bold", "Avenir Next", system-ui, sans-serif';

/* ---------- State ---------- */
let phase = 'start';     // start -> intro -> play -> done
let phaseTime = 0, time = 0;
let held = false;
let cam = 0, dadIn = 0, aura = 0, flow = 0, fill = 0, rainAmount = 1, glow = 0;

let W, H, dpr, L;        // L: everything derived from the screen size
let sky, scene, water, wctx, mask, rim, glowText;
let dadSad, dadHappy, dadProfile = null;

function setPhase(p) { phase = p; phaseTime = 0; }

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * dpr));
  c.height = Math.max(1, Math.round(h * dpr));
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  return [c, g];
}

/* ---------- Layout ---------- */
function layout() {
  W = stage.clientWidth; H = stage.clientHeight;
  if (!W || !H) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);

  const cx = W / 2, shift = H * 0.32, groundY = H * 0.72;
  const buttonTop = umbrella.offsetTop || H - 110;

  // Letters: as wide as the screen allows, sitting just above the button
  const probe = 100;
  ctx.font = `900 ${probe}px ${FONT}`;
  const widest = Math.max(...CONFIG.lines.map(t => ctx.measureText(t).width));
  const size = Math.min(probe * Math.min(W * 0.9, 620) / widest, H * 0.13);
  ctx.font = `900 ${size}px ${FONT}`;
  let y = buttonTop - 22;
  const lines = CONFIG.lines.map(text => {
    const m = ctx.measureText(text);
    return { text, half: m.width / 2, up: m.actualBoundingBoxAscent, down: m.actualBoundingBoxDescent };
  });
  for (const l of [...lines].reverse()) {
    l.bottom = y; l.base = y - l.down; l.top = l.base - l.up;
    y = l.top - size * 0.2;
  }

  const lettersTop = lines[0].top;
  const auraY = Math.max(H * 0.13, 62);
  const dadTop = auraY + H * 0.05;
  const dadH = lettersTop + H * 0.03 - dadTop;
  const auraHalf = Math.min(W * 0.42, Math.max(lines[0].half * 0.93, dadH * 0.5));

  L = { cx, shift, groundY, size, lines, lettersTop, auraY, auraHalf, auraDrop: H * 0.055,
        dadTop, dadH, lampX: cx + Math.min(W * 0.1, 60), lampY: H * 0.17 };

  paintScene();
  paintLetters();
  prepareDad();
  if (!rain.length) seedRain();   // keep particles when Safari's toolbar resizes the page
}

const auraAt = x => { const u = (x - L.cx) / L.auraHalf; return L.auraY + L.auraDrop * u * u; };

/* ---------- Background, painted once ---------- */
function paintScene() {
  const worldH = H + L.shift + 4;
  let g;
  [sky, g] = makeCanvas(W, worldH);
  let grad = g.createLinearGradient(0, 0, 0, L.groundY);
  grad.addColorStop(0, '#060b1c'); grad.addColorStop(.6, '#12254a'); grad.addColorStop(1, '#2a4568');
  g.fillStyle = grad; g.fillRect(0, 0, W, worldH);
  const ridge = (base, amp, color, seed) => {
    g.fillStyle = color; g.beginPath(); g.moveTo(0, worldH);
    for (let x = 0; x <= W + 6; x += 6) {
      const u = x / Math.min(W, 500);
      g.lineTo(x, base - amp * (Math.abs(Math.sin(u * 2.3 + seed)) + .28 * Math.abs(Math.sin(u * 7.1 + seed * 2)) + .07 * Math.sin(u * 23)));
    }
    g.lineTo(W, worldH); g.fill();
  };
  ridge(L.groundY - H * .06, H * .2, '#1a3052', .5);
  ridge(L.groundY - H * .02, H * .12, '#12233f', 2.1);
  // Fir trees
  g.fillStyle = '#0b182c';
  for (let x = -10; x < W + 20; x += 17) {
    const h = H * (.07 + .055 * Math.abs(Math.sin(x * 1.7))), b = L.groundY + 8;
    for (let k = 0; k < 3; k++) {
      const top = b - h + k * h * .25, w = 6 + k * 4;
      g.beginPath(); g.moveTo(x, top); g.lineTo(x + w, top + h * .5); g.lineTo(x - w, top + h * .5); g.fill();
    }
  }
  g.fillRect(0, L.groundY - H * .03, W, worldH);

  [scene, g] = makeCanvas(W, worldH);
  const gy = L.groundY, unit = Math.min(W, H * .6, 460);
  // Ground
  grad = g.createLinearGradient(0, gy, 0, worldH);
  grad.addColorStop(0, '#1c2b3f'); grad.addColorStop(.35, '#111d31'); grad.addColorStop(1, '#070d1b');
  g.fillStyle = grad; g.fillRect(0, gy, W, worldH - gy);
  // Pool of light, then puddles catching it
  g.save();
  g.translate(L.lampX, gy + H * .05); g.scale(1, .2);
  grad = g.createRadialGradient(0, 0, 0, 0, 0, unit * .72);
  grad.addColorStop(0, 'rgba(255,205,120,.62)'); grad.addColorStop(.5, 'rgba(255,180,90,.24)'); grad.addColorStop(1, 'rgba(255,170,80,0)');
  g.fillStyle = grad; g.fillRect(-W, -W, W * 2, W * 2);
  g.restore();
  for (const [px, py, pw] of [[-.3, .085, .15], [.2, .11, .2], [-.08, .19, .24], [.36, .25, .13], [-.33, .3, .14]]) {
    const x = L.cx + px * unit, yy = gy + py * H, w = pw * unit;
    grad = g.createLinearGradient(x - w, 0, x + w, 0);
    const warm = clamp(1 - Math.abs(x - L.lampX) / unit * 1.6 - py);
    grad.addColorStop(0, 'rgba(95,130,170,.3)'); grad.addColorStop(.55, `rgba(255,205,130,${.15 + warm * .5})`); grad.addColorStop(1, 'rgba(95,130,170,.22)');
    g.fillStyle = grad; g.beginPath(); g.ellipse(x, yy, w, w * .13, 0, 0, TAU); g.fill();
  }
  // Fence
  const railH = unit * .035, fenceTop = gy - unit * .36;
  for (const fy of [.08, .22]) {
    g.fillStyle = '#5a412f'; g.fillRect(0, fenceTop + unit * fy, W, railH);
    g.fillStyle = '#8a6544'; g.fillRect(0, fenceTop + unit * fy, W, railH * .25);
  }
  const gap = unit * .36;
  for (let x = L.cx - Math.ceil(W / 2 / gap) * gap - gap * .4; x < W + gap; x += gap) {
    g.fillStyle = '#4b3527'; g.fillRect(x, fenceTop, unit * .05, gy - fenceTop + H * .012);
    g.fillStyle = '#7d5a3d'; g.fillRect(x, fenceTop, unit * .015, gy - fenceTop + H * .012);
    g.fillStyle = '#94704c'; g.fillRect(x - 1, fenceTop - 3, unit * .05 + 2, 4);
  }
  // Lamp post, arm and head
  const postX = Math.min(W - 16, L.lampX + unit * .36), r = unit * .1;
  g.strokeStyle = '#0a1120'; g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = unit * .024;
  g.beginPath(); g.moveTo(postX, gy + H * .02); g.lineTo(postX, L.lampY + r * .3);
  g.quadraticCurveTo(postX, L.lampY - r * .7, postX - r, L.lampY - r * .7);
  g.lineTo(L.lampX, L.lampY - r * .7); g.lineTo(L.lampX, L.lampY - r * .3); g.stroke();
  g.lineWidth = unit * .045; g.beginPath(); g.moveTo(postX, gy + H * .02); g.lineTo(postX, gy - unit * .1); g.stroke();
  g.fillStyle = '#0a1120'; g.beginPath(); g.moveTo(L.lampX - r * .25, L.lampY - r * .4); g.lineTo(L.lampX + r * .25, L.lampY - r * .4);
  g.lineTo(L.lampX + r * .7, L.lampY); g.lineTo(L.lampX - r * .7, L.lampY); g.fill();

  paintBike(g, L.cx - unit * .29, gy + H * .025, unit * .5);

  // Light cone in front of everything
  const coneB = gy + H * .05, spread = unit * .55;
  grad = g.createLinearGradient(0, L.lampY, 0, coneB);
  grad.addColorStop(0, 'rgba(255,222,150,.42)'); grad.addColorStop(1, 'rgba(255,200,120,.04)');
  g.fillStyle = grad;
  for (const k of [1, .8, .6]) {
    g.globalAlpha = .45; g.beginPath(); g.moveTo(L.lampX - r * .6, L.lampY); g.lineTo(L.lampX + r * .6, L.lampY);
    g.lineTo(L.lampX + spread * k, coneB); g.quadraticCurveTo(L.lampX, coneB + H * .05, L.lampX - spread * k, coneB); g.fill();
  }
  g.globalAlpha = 1;
  g.fillStyle = '#fff3cf'; g.beginPath(); g.ellipse(L.lampX, L.lampY, r * .55, r * .2, 0, 0, TAU); g.fill();
  grad = g.createRadialGradient(L.lampX, L.lampY, 0, L.lampX, L.lampY, unit * .4);
  grad.addColorStop(0, 'rgba(255,232,170,.75)'); grad.addColorStop(.25, 'rgba(255,210,130,.22)'); grad.addColorStop(1, 'rgba(255,200,110,0)');
  g.fillStyle = grad; g.fillRect(0, 0, W, worldH);
}

// Origin: ground under the rear axle. s = pixels per metre.
function paintBike(g, x, y, s) {
  g.save(); g.translate(x, y); g.scale(s, s); g.transform(1, 0, .05, 1, 0, 0);
  g.lineCap = 'round'; g.lineJoin = 'round';
  const R = .36, rear = [0, -R], front = [1.18, -R], bb = [.43, -.33];
  const seat = [.3, -.76], headT = [.83, -.97], headB = [.88, -.83];
  const line = (color, w, ...pts) => {
    g.strokeStyle = color; g.lineWidth = w; g.beginPath();
    pts.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.stroke();
  };
  g.fillStyle = 'rgba(0,0,0,.4)'; g.beginPath(); g.ellipse(.6, .01, .95, .045, 0, 0, TAU); g.fill();
  for (const [wx, wy] of [rear, front]) {
    g.strokeStyle = '#0b0f18'; g.lineWidth = .065; g.beginPath(); g.arc(wx, wy, R - .035, 0, TAU); g.stroke();
    g.lineCap = 'butt'; g.lineWidth = .03; g.setLineDash([.03, .028]); g.beginPath(); g.arc(wx, wy, R, 0, TAU); g.stroke();
    g.setLineDash([]); g.lineCap = 'round';
    g.strokeStyle = '#a9b6c6'; g.lineWidth = .014; g.beginPath(); g.arc(wx, wy, R - .075, 0, TAU); g.stroke();
    g.strokeStyle = 'rgba(200,215,230,.45)'; g.lineWidth = .005; g.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * TAU; g.moveTo(wx + Math.cos(a + .5) * .03, wy + Math.sin(a + .5) * .03);
      g.lineTo(wx + Math.cos(a) * (R - .08), wy + Math.sin(a) * (R - .08));
    }
    g.stroke();
    g.strokeStyle = '#8d99a8'; g.lineWidth = .012; g.beginPath(); g.arc(wx, wy, .08, 0, TAU); g.stroke();
  }
  line('#d9482b', .034, rear, bb); line('#d9482b', .03, rear, [.335, -.62]);
  line('#56657e', .045, headB, [.96, -.68]); line('#c3ccd6', .03, [.96, -.68], front);
  line('#56657e', .03, seat, [.27, -.9]);
  line('#f05a36', .055, bb, headB); line('#f05a36', .045, bb, seat); line('#f05a36', .045, [.31, -.73], headT);
  line('#f05a36', .06, headT, headB);
  line('#ffb08d', .01, [.33, -.75], [.8, -.965]);
  line('#46536b', .06, [.16, -.92], [.27, -.92], [.38, -.905]);
  line('#46536b', .035, headT, [.87, -1.04]); line('#46536b', .042, [.87, -1.04], [.78, -1.08]);
  g.strokeStyle = '#b9c4d0'; g.lineWidth = .016; g.beginPath(); g.arc(...bb, .095, 0, TAU); g.stroke();
  line('#8d99a8', .009, [.43, -.425], [0, -.42]); line('#8d99a8', .009, [.43, -.235], [.03, -.3]);
  line('#c3ccd6', .026, bb, [.52, -.18]); line('#46536b', .035, [.46, -.175], [.58, -.175]);
  g.restore();
}

/* ---------- Letters: a mask that only the water reveals ---------- */
function paintLetters() {
  const top = L.lettersTop - 40, bottom = L.lines[L.lines.length - 1].bottom + 40;
  L.boxY = top; L.boxH = bottom - top;
  const text = g => {
    g.font = `900 ${L.size}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    for (const l of L.lines) g.fillText(l.text, L.cx, l.base - top);
  };
  let g;
  [mask, g] = makeCanvas(W, L.boxH); g.fillStyle = '#fff'; text(g);
  // Rim: everything outside the letters, grown inwards a little. strokeText would
  // also trace the overlapping shapes that some fonts build their letters from.
  const [outside, o] = makeCanvas(W, L.boxH);
  o.fillStyle = '#e1f8ff'; o.fillRect(0, 0, W, L.boxH);
  o.globalCompositeOperation = 'destination-out'; text(o);
  [rim, g] = makeCanvas(W, L.boxH);
  for (let i = 0; i < 16; i++) g.drawImage(outside, Math.cos(i / 16 * TAU) * 1.3, Math.sin(i / 16 * TAU) * 1.3, W, L.boxH);
  [glowText, g] = makeCanvas(W, L.boxH);
  g.shadowColor = '#5cc8ff'; g.fillStyle = '#e9faff';
  for (const b of [34, 16, 6]) { g.shadowBlur = b * dpr; text(g); }
  [water, wctx] = makeCanvas(W, L.boxH);
}

// How full a line is at x (0..1). The outer letters, under the streams, lead.
function levelAt(i, x) {
  const n = L.lines.length, share = n > 1 ? .62 : 1;
  const p = clamp((fill - (n > 1 ? i * (1 - share) / (n - 1) : 0)) / share);
  const inner = 1 - Math.min(1, Math.abs(x - L.cx) / L.lines[i].half);
  return clamp(p * 1.4 - .4 * inner);
}
function surfaceAt(i, x) {
  const l = L.lines[i], q = levelAt(i, x);
  const wave = (Math.sin(x * .06 + time * 4) + .6 * Math.sin(x * .11 - time * 5.3)) * 2.2 * Math.min(1, q * 8, (1 - q) * 8);
  return lerp(l.bottom + 2, l.top - 2, q) + wave;
}

function drawLetters() {
  if (fill > 0) {
    const g = wctx;
    g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, L.boxH);
    L.lines.forEach((l, i) => {
      const x0 = L.cx - l.half - 8, x1 = L.cx + l.half + 8;
      const grad = g.createLinearGradient(0, l.top - L.boxY, 0, l.bottom - L.boxY);
      grad.addColorStop(0, '#9be6ff'); grad.addColorStop(.5, '#46b0f5'); grad.addColorStop(1, '#2476da');
      g.beginPath(); g.moveTo(x0, l.bottom - L.boxY + 3);
      for (let x = x0; x <= x1 + 4; x += 4) g.lineTo(x, Math.min(l.bottom + 3, surfaceAt(i, x)) - L.boxY);
      g.lineTo(x1, l.bottom - L.boxY + 3); g.closePath();
      g.fillStyle = grad; g.fill();
      g.strokeStyle = '#e4f9ff'; g.lineWidth = 3; g.stroke();
    });
    g.globalCompositeOperation = 'source-atop'; g.globalAlpha = .6; g.drawImage(rim, 0, 0, W, L.boxH); g.globalAlpha = 1;
    g.globalCompositeOperation = 'destination-in'; g.drawImage(mask, 0, 0, W, L.boxH);
    ctx.drawImage(water, 0, L.boxY, W, L.boxH);
  }
  if (glow > 0) {
    ctx.globalAlpha = glow * (.86 + .14 * Math.sin(time * 2.2));
    ctx.drawImage(glowText, 0, L.boxY, W, L.boxH);
    ctx.globalAlpha = 1;
  }
}

/* ---------- Dad ---------- */
const photos = {};
for (const key of ['sad', 'happy']) {
  const img = new Image();
  img.onload = () => { photos[key] = img; if (L) prepareDad(); };
  img.onerror = () => console.error('Bild fehlt:', CONFIG[key]);
  img.src = CONFIG[key];
}

function prepareDad() {
  if (!photos.sad || !photos.happy) return;
  const ratio = photos.sad.naturalWidth / photos.sad.naturalHeight;
  let h = L.dadH, w = h * ratio;
  if (w > W * .8) { w = W * .8; h = w / ratio; }
  L.dadW = w; L.dadDrawH = h; L.dadY = L.dadTop + L.dadH - h;
  const tint = (img, color, outline) => {
    const [c, g] = makeCanvas(w, h);
    const k = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const iw = img.naturalWidth * k, ih = img.naturalHeight * k;
    g.drawImage(img, (w - iw) / 2, h - ih, iw, ih);
    if (outline) { g.globalCompositeOperation = 'destination-in'; g.drawImage(outline, (w - iw) / 2, h - ih, iw, ih); }
    g.globalCompositeOperation = 'source-atop'; g.fillStyle = color; g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-in';     // fade out at the chest
    const f = g.createLinearGradient(0, h * .8, 0, h);
    f.addColorStop(0, '#000'); f.addColorStop(1, 'transparent');
    g.fillStyle = f; g.fillRect(0, 0, w, h);
    const s = g.createLinearGradient(0, 0, w, 0);      // and where the photo cuts off a shoulder
    s.addColorStop(0, 'transparent'); s.addColorStop(.1, '#000'); s.addColorStop(.86, '#000'); s.addColorStop(1, 'transparent');
    g.fillStyle = s; g.fillRect(0, 0, w, h);
    return c;
  };
  dadSad = tint(photos.sad, 'rgba(18,38,84,.42)');
  dadHappy = tint(photos.happy, 'rgba(70,150,215,.12)', CONFIG.sameOutline && photos.sad);

  // Outline seen from above, so drops land on hair and shoulders
  const n = 60;
  dadProfile = new Array(n).fill(Infinity);
  try {
    const c = document.createElement('canvas'); c.width = n; c.height = n;
    const g = c.getContext('2d'); g.drawImage(dadSad, 0, 0, n, n);
    const d = g.getImageData(0, 0, n, n).data;
    for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) if (d[(y * n + x) * 4 + 3] > 120) { dadProfile[x] = y / n * h; break; }
  } catch { // reading pixels is blocked when opened as file://
    for (let x = 0; x < n; x++) { const u = (x / n - .5) * 2; dadProfile[x] = Math.abs(u) < .45 ? h * .15 : h * .75; }
  }
}
const dadX = () => lerp(W + 20, L.cx - L.dadW / 2, dadIn);
function dadTopAt(x) {
  if (!dadProfile || dadIn < .05) return Infinity;
  const u = (x - dadX()) / L.dadW;
  return u < 0 || u >= 1 ? Infinity : L.dadY + dadProfile[Math.floor(u * dadProfile.length)];
}
function drawDad() {
  if (!dadSad || dadIn <= 0) return;
  const joy = smooth(aura * 1.3), shiver = calm ? 0 : (1 - joy) * Math.sin(time * 38) * .7 * (Math.sin(time * 1.7) > .2);
  const x = dadX() + shiver, y = L.dadY + (calm ? 0 : Math.sin(time * 2.4) * 2 * joy);
  if (joy < 1) { ctx.globalAlpha = Math.min(1, 2 - 2 * joy); ctx.drawImage(dadSad, x, y, L.dadW, L.dadDrawH); }
  if (joy > 0) { ctx.globalAlpha = Math.min(1, 2 * joy); ctx.drawImage(dadHappy, x, y, L.dadW, L.dadDrawH); }
  ctx.globalAlpha = 1;
}

/* ---------- Rain, runoff, splashes, sparkles ---------- */
let rain = [], runoff = [], splashes = [], sparks = [];
const groundTop = () => L.groundY - cam * L.shift;

function resetDrop(d, anywhere) {
  d.z = Math.random();
  d.x = rand(W * 1.05, -10);
  d.y = anywhere ? rand(H) : rand(-10, -120);
  d.v = lerp(520, 1050, d.z);
  d.end = lerp(groundTop() + 6, H + 20, d.z * d.z);
  return d;
}
function seedRain() {
  rain = Array.from({ length: Math.round(clamp(W * H / 1000, 200, 520)) }, () => resetDrop({}, true));
  runoff = []; splashes = []; sparks = [];
}
function splash(x, y, n = 2, power = 1) {
  while (n-- && splashes.length < 240) splashes.push({ x, y, vx: rand(70, -70) * power, vy: rand(-40, -130) * power, life: rand(.32, .16) });
}
function spark(x, y, power = 1) {
  if (sparks.length < 150) sparks.push({ x, y, vx: rand(26, -26) * power, vy: rand(20, -30) * power, size: rand(7, 2), age: 0, life: rand(1.1, .4) });
}
const keep = (list, fn) => { let j = 0; for (const p of list) if (fn(p)) list[j++] = p; list.length = j; };

function updateParticles(dt) {
  const active = Math.round(rain.length * rainAmount);
  for (let i = 0; i < rain.length; i++) {
    const d = rain[i];
    if (i >= active && d.y < 0) continue;            // rain easing off
    const before = d.y;
    d.y += d.v * dt; d.x -= d.v * dt * .035;
    if (aura > .5 && d.z > .3 && Math.abs(d.x - L.cx) < L.auraHalf) {
      const ay = auraAt(d.x);
      if (before <= ay && d.y > ay) {
        if (runoff.length < 320) runoff.push({ x: d.x, y: ay, vx: 0, vy: 0, side: Math.sign(d.x - L.cx) || 1, on: true });
        if (Math.random() < .4) splash(d.x, ay, 1);
        resetDrop(d); continue;
      }
    }
    if (d.z > .45) {
      const top = dadTopAt(d.x);
      if (before <= top + 8 && d.y > top) { splash(d.x, top, 2); resetDrop(d); continue; }
    }
    if (d.y > d.end) {
      if (d.end < H && Math.random() < .5) splash(d.x, d.end, 1, .7);
      resetDrop(d);
    }
  }

  keep(runoff, p => {
    if (p.on) {                                      // sliding along the band
      if (aura < .3) p.on = false;
      p.vx += p.side * 900 * dt; p.x += p.vx * dt; p.y = auraAt(p.x) - 2;
      if (Math.abs(p.x - L.cx) > L.auraHalf) { p.on = false; p.vx = p.side * rand(26, 0); p.vy = 120; }
      return true;
    }
    p.vy += 1300 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
    const i = p.line || 0, l = L.lines[i];
    if (Math.abs(p.x - L.cx) < l.half + 6) {
      const s = Math.min(l.bottom, surfaceAt(i, p.x));
      if (p.y > s) { splash(p.x, s, 1, .8); return false; }
    }
    return p.y < H;
  });
  // The first line spills over into the next
  if (phase === 'play' && flow > .5) for (let i = 1; i < L.lines.length; i++) {
    const l = L.lines[i], q = levelAt(i, L.cx + l.half);
    if (q > 0 && Math.random() < dt * 60) runoff.push({ x: L.cx + rand(l.half, -l.half), y: L.lines[i - 1].bottom - 4, vx: 0, vy: 30, line: i });
  }

  keep(splashes, p => { p.vy += 620 * dt; p.x += p.vx * dt; p.y += p.vy * dt; return (p.life -= dt) > 0; });
  if (aura > .2 && Math.random() < dt * 45 * aura) { const x = L.cx + rand(L.auraHalf, -L.auraHalf); spark(x, auraAt(x) + rand(8, -8)); }
  if (glow > .3 && Math.random() < dt * 9) { const l = L.lines[Math.floor(rand(L.lines.length))]; spark(L.cx + rand(l.half, -l.half), rand(l.bottom, l.top), .4); }
  keep(sparks, p => { p.x += p.vx * dt; p.y += p.vy * dt; return (p.age += dt) < p.life; });
}

function drawRain(front) {
  const bins = front ? [[.45, .75, 1.3, .42], [.75, 1.01, 1.8, .55]] : [[0, .45, .9, .32]];
  const lampY = L.lampY - cam * L.shift;
  for (const [lo, hi, width, alpha] of bins) for (const lit of [false, true]) {
    ctx.strokeStyle = lit ? `rgba(255,226,170,${alpha + .2})` : `rgba(165,200,235,${alpha})`;
    ctx.lineWidth = width; ctx.beginPath();
    for (const d of rain) {
      if (d.z < lo || d.z >= hi || d.y < -40) continue;
      const inLight = d.y > lampY && Math.abs(d.x - L.lampX) < 12 + (d.y - lampY) * .42 && d.y < groundTop() + 60;
      if (inLight !== lit) continue;
      const len = d.v * .024;
      ctx.moveTo(d.x, d.y); ctx.lineTo(d.x + len * .035, d.y - len);
    }
    ctx.stroke();
  }
}
function drawRunoff() {
  ctx.strokeStyle = 'rgba(165,226,255,.85)'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath();
  for (const p of runoff) {
    const k = .02, y = p.on ? auraAt(p.x - p.vx * k) - 2 : p.y - p.vy * k;
    ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * k, y);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(200,232,255,.75)';
  for (const p of splashes) ctx.fillRect(p.x - 1, p.y - 1, 2, 2);
}
function drawAura() {
  if (aura <= .01) return;
  const half = L.auraHalf * easeOut(aura);
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
  // The parabola as a quadratic curve
  ctx.beginPath(); ctx.moveTo(L.cx - half, auraAt(L.cx - half));
  ctx.quadraticCurveTo(L.cx, 2 * L.auraY - auraAt(L.cx + half), L.cx + half, auraAt(L.cx + half));
  const pulse = 1 + .12 * Math.sin(time * 5);
  for (const [w, a] of [[42, .07], [26, .12], [14, .22], [5, .6], [1.8, .9]]) {
    ctx.lineWidth = w * pulse; ctx.strokeStyle = `rgba(120,212,255,${a * aura})`; ctx.stroke();
  }
  const g = ctx.createLinearGradient(0, L.auraY, 0, L.lettersTop);
  g.addColorStop(0, `rgba(110,200,255,${.2 * aura})`); g.addColorStop(1, 'rgba(110,200,255,0)');
  ctx.fillStyle = g; ctx.lineTo(L.cx + half * .85, L.lettersTop); ctx.lineTo(L.cx - half * .85, L.lettersTop); ctx.fill();
  ctx.restore();
}
function drawSparks() {
  ctx.fillStyle = '#e6faff';
  for (const p of sparks) {
    const s = p.size * Math.sin(p.age / p.life * Math.PI), t = s * .16;
    ctx.beginPath(); ctx.moveTo(p.x, p.y - s); ctx.lineTo(p.x + t, p.y - t); ctx.lineTo(p.x + s, p.y); ctx.lineTo(p.x + t, p.y + t);
    ctx.lineTo(p.x, p.y + s); ctx.lineTo(p.x - t, p.y + t); ctx.lineTo(p.x - s, p.y); ctx.lineTo(p.x - t, p.y - t); ctx.fill();
  }
}

/* ---------- Main loop ---------- */
function update(dt) {
  time += dt; phaseTime += dt;
  if (phase === 'intro') {
    cam = calm ? 1 : smooth((phaseTime - .2) / 1.9);
    dadIn = calm ? 1 : easeOut((phaseTime - 1.3) / 1.1);
    if (phaseTime > 2.7) { cam = dadIn = 1; umbrella.disabled = false; umbrella.classList.add('show'); setPhase('play'); }
  }
  const on = phase === 'done' || (phase === 'play' && held);
  aura = approach(aura, on ? 1 : 0, dt * (on ? 3.2 : 4));
  flow = approach(flow, on ? 1 : 0, dt * (on ? 1.1 : 4));   // the water needs a moment to arrive
  if (phase === 'play') {
    if (held) { if (flow > .75) fill = Math.min(1, fill + dt / CONFIG.fillSeconds); }
    else fill = Math.max(0, fill - dt / CONFIG.drainSeconds);
    if (fill >= 1) finish();
  }
  if (phase === 'done') {
    glow = approach(glow, 1, dt * 1.6);
    rainAmount = approach(rainAmount, .3, dt * .16);
  }
  updateParticles(dt);
  sound.update();
}

function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const worldH = H + L.shift + 4;
  ctx.drawImage(sky, 0, -cam * L.shift * .55, W, worldH);
  ctx.drawImage(scene, 0, -cam * L.shift, W, worldH);
  if (cam > 0) { ctx.fillStyle = `rgba(5,10,26,${.42 * cam})`; ctx.fillRect(0, 0, W, H); }
  drawRain(false);
  drawDad();
  drawAura();
  drawLetters();
  drawRain(true);
  drawRunoff();
  drawSparks();
  if (phase === 'done' && !calm && phaseTime < .7) { ctx.fillStyle = `rgba(205,240,255,${.45 * (1 - phaseTime / .7)})`; ctx.fillRect(0, 0, W, H); }
}

let last = 0;
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, .05); last = now;
  if (L) { update(dt); draw(); }
  requestAnimationFrame(frame);
}

function finish() {
  fill = 1; setPhase('done'); release();
  umbrella.disabled = true; umbrella.classList.remove('show');
  message.classList.add('show');
  message.setAttribute('aria-label', message.dataset.voucher + ', ' + message.innerText);
  for (let i = 0; i < 70; i++) { const l = L.lines[i % L.lines.length]; spark(L.cx + rand(l.half, -l.half), rand(l.bottom, l.top), 3); }
  sound.finale();
}

/* ---------- Sound: all synthesised, nothing to download ---------- */
const sound = (() => {
  let ac, master, rainFilter, rainGain, hum, on = true, nextPlink = 0;
  function init() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (ac || !AC) return;
    ac = new AC();
    master = ac.createGain(); master.gain.value = on ? 1 : 0; master.connect(ac.destination);
    const buf = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate), d = buf.getChannelData(0);
    let low = 0;
    for (let i = 0; i < d.length; i++) { const w = rand(1, -1); low = .97 * low + .03 * w; d[i] = w * .22 + low * 1.6; }
    const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
    rainFilter = ac.createBiquadFilter(); rainFilter.type = 'lowpass'; rainFilter.frequency.value = 5200;
    rainGain = ac.createGain(); rainGain.gain.value = 0;
    src.connect(rainFilter).connect(rainGain).connect(master); src.start();
    hum = ac.createGain(); hum.gain.value = 0; hum.connect(master);
    for (const f of [220, 277.2, 329.6, 440.8]) {
      const o = ac.createOscillator(); o.frequency.value = f; o.connect(hum); o.start();
    }
  }
  // Schedule a change only when the target really moved, so audio events don't pile up
  const targets = new Map();
  function glide(param, value, seconds) {
    if (targets.get(param) === value) return;
    targets.set(param, value);
    param.setTargetAtTime(value, ac.currentTime, seconds);
  }
  function note(freq, at, length, vol) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = freq; o.connect(g).connect(master);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + .008);
    g.gain.exponentialRampToValueAtTime(.0001, at + length);
    o.start(at); o.stop(at + length + .05);
  }
  return {
    wake() { init(); if (ac && ac.state !== 'running') ac.resume().catch(() => {}); },
    sleep() { if (ac) ac.suspend().catch(() => {}); },
    toggle() { on = !on; if (ac) master.gain.setTargetAtTime(on ? 1 : 0, ac.currentTime, .05); return on; },
    update() {
      if (!ac || ac.state !== 'running') return;
      const t = ac.currentTime;
      glide(rainFilter.frequency, aura > .5 ? 650 : 5200, .15);
      glide(rainGain.gain, phase === 'done' ? .19 : .32, phase === 'done' ? 1.5 : .4);
      glide(hum.gain, aura > .5 ? (phase === 'done' ? .005 : .012) : 0, .15);
      if (phase === 'play' && held && flow > .75 && t > nextPlink) {   // plinks rise as the letters fill
        const scale = [0, 2, 4, 7, 9];
        const step = Math.floor(fill * 9) + Math.floor(rand(3));
        note(440 * Math.pow(2, (scale[step % 5] + 12 * Math.floor(step / 5)) / 12), t, .22, .045);
        nextPlink = t + rand(.2, .08);
      }
    },
    finale() {
      if (!ac || ac.state !== 'running') return;
      [440, 554.4, 659.3, 880, 1108.7, 1318.5].forEach((f, i) => note(f, ac.currentTime + i * .11, 2.2, .11));
    },
  };
})();

/* ---------- Input ---------- */
let pointer = null;
function press() { if (phase === 'play') { held = true; umbrella.classList.add('held'); } }
function release() { held = false; pointer = null; umbrella.classList.remove('held'); }

startBtn.addEventListener('click', () => {
  if (phase !== 'start') return;
  sound.wake();
  startBtn.classList.add('gone'); startBtn.disabled = true;
  setPhase('intro');
});
umbrella.addEventListener('pointerdown', e => {
  if (pointer !== null || e.button > 0) return;
  pointer = e.pointerId;
  try { umbrella.setPointerCapture(pointer); } catch {}
  press();
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
  umbrella.addEventListener(type, e => { if (e.pointerId === pointer) release(); });
umbrella.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); press(); } });
umbrella.addEventListener('keyup', release);
umbrella.addEventListener('blur', release);
// iOS: stop long-press gestures (magnifier, selection, page dragging) at the source
umbrella.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
stage.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('gesturestart', e => e.preventDefault());

mute.addEventListener('click', () => mute.setAttribute('aria-pressed', sound.toggle()));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { release(); sound.sleep(); }
  else if (phase !== 'start') sound.wake();
});
document.addEventListener('pointerup', () => { if (phase !== 'start') sound.wake(); });
window.addEventListener('blur', release);

new ResizeObserver(() => { if (stage.clientWidth !== W || stage.clientHeight !== H) layout(); }).observe(stage);
layout();
requestAnimationFrame(t => { last = t; frame(t); });
