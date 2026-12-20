// Аниматик VALPOD — редактор болванки: карта сверху, вид камеры, таймлайн с ключами.
// Координаты сцены как в Blender: x, y — пол, z — вверх. Время ключей героев и предметов — абсолютное, в секундах.
import * as THREE from 'three';

const $ = id => document.getElementById(id);
const FPS = 24, WALK = 0.7;
const SIZES = [['Деталь', 0.4], ['Крупный', 0.75], ['Молочный', 1.0], ['Поясной', 1.5], ['Средний', 2.3], ['Общий', 4.5]];
const ease = u => u * u * (3 - 2 * u);
const lerp = (a, b, u) => a + (b - a) * u;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- сцена-данные ----------
function demoScene() {
  return { fps: 24, name: 'Новая сцена',
    statics: [
      { id: 'Пол', shape: 'box', size: [10, 8, 0.02], pos: [0, 0, -0.01], rot: 0, color: [0.25, 0.27, 0.28] },
      { id: 'Стена', shape: 'box', size: [10, 0.15, 3], pos: [0, 3, 1.5], rot: 0, color: [0.32, 0.32, 0.33] },
      { id: 'Стол', shape: 'box', size: [0.9, 1.6, 0.04], pos: [0, 0.8, 0.75], rot: 0, color: [0.62, 0.46, 0.3] }],
    heroes: [
      { id: 'ОНА', color: [0.85, 0.55, 0.12], kid: false, keys: [{ t: 0, x: -2.2, y: -0.4, r: 20, m: 'stand' }, { t: 2.5, x: -0.75, y: 0.5, r: 0, m: 'stand' }, { t: 3.1, x: -0.75, y: 0.5, r: 0, m: 'sit' }], head: [] },
      { id: 'ОН', color: [0.15, 0.3, 0.6], kid: false, keys: [{ t: 0, x: 0.75, y: 0.8, r: 180, m: 'sit' }], head: [] }],
    props: [],
    shots: [
      { id: '1', dur: 3.5, plan: 'Общий', act: 'Она подходит и садится.', cam: [{ t: 0, pos: [-1.2, -3.2, 1.4], aim: [0, 0.6, 1.0], lens: 28 }] },
      { id: '2', dur: 3, plan: 'Поясной', act: 'Он слушает.', cam: [{ t: 0, pos: [-1.3, -0.9, 1.25], aim: [0.75, 0.8, 1.05], lens: 60 }] }] };
}
let SC, T = 0, playing = false, sel = null, selKey = -1, undo = [];
// sel: {kind:'hero'|'prop'|'cam', id}

const total = () => SC.shots.reduce((s, x) => s + x.dur, 0);
function shotAt(t) {
  let a = 0;
  for (let i = 0; i < SC.shots.length; i++) { const s = SC.shots[i]; if (t < a + s.dur || i === SC.shots.length - 1) return { i, s, start: a, u: clamp((t - a) / s.dur, 0, 1) }; a += s.dur; }
}
const shotStart = i => SC.shots.slice(0, i).reduce((s, x) => s + x.dur, 0);
function pair(keys, t) {           // соседние ключи по времени
  if (!keys || !keys.length) return null;
  let i = -1;
  for (let k = 0; k < keys.length; k++) if (keys[k].t <= t + 1e-6) i = k;
  if (i < 0) return { a: null, b: keys[0], u: 0 };
  const a = keys[i], b = keys[i + 1];
  return { a, b, u: b ? clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1) : 0 };
}
const HGT = (m, kid) => m === 'sit' ? [0.45, kid ? 0.42 : 0.62] : m === 'lap' ? [0.62, 0.42] : [0, kid ? 0.95 : 1.42];
function heroAt(h, t) {
  const p = pair(h.keys, t);
  if (!p || !p.a || p.a.off) return null;
  const a = p.a, b = p.b;
  if (!b || b.off) { const [bs, hg] = HGT(a.m, h.kid); return { x: a.x, y: a.y, r: a.r, base: bs, hgt: hg, m: a.m }; }
  const u = ease(p.u), ha = HGT(a.m, h.kid), hb = HGT(b.m, h.kid);
  let dr = ((b.r - a.r + 540) % 360) - 180;
  return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), r: a.r + dr * u, base: lerp(ha[0], hb[0], u), hgt: lerp(ha[1], hb[1], u), m: u < 0.5 ? a.m : b.m };
}
function headAt(h, t) {
  const p = pair(h.head, t); if (!p || !p.a) return 0;
  return p.b ? lerp(p.a.a, p.b.a, ease(p.u)) : p.a.a;
}
function posAt(keys, t, fallback) {
  const p = pair(keys, t);
  if (!p) return fallback || null;
  if (!p.a) return fallback || null;
  if (p.a.off) return null;
  if (!p.b || p.b.off) return p.a.p;
  const jump = Math.hypot(p.b.p[0] - p.a.p[0], p.b.p[1] - p.a.p[1]) > 5;
  if (jump) return p.a.p;
  const u = ease(p.u); return [0, 1, 2].map(i => lerp(p.a.p[i], p.b.p[i], u));
}
function camAt(s, u) {
  const p = pair(s.cam, u) || {};
  const a = p.a || s.cam[0], b = p.b;
  if (!b || !p.a) return { pos: a.pos.slice(), aim: a.aim.slice(), lens: a.lens };
  const e = ease(p.u), L = (x, y) => [0, 1, 2].map(i => lerp(x[i], y[i], e));
  return { pos: L(a.pos, b.pos), aim: L(a.aim, b.aim), lens: lerp(a.lens, b.lens, e) };
}

// ---------- three ----------
const view = $('view');
const renderer = new THREE.WebGLRenderer({ canvas: view, antialias: true, preserveDrawingBuffer: true });
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x1f2023);
const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.02, 200);
scene.add(new THREE.AmbientLight(0xffffff, 1.15));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(5.5, 7.5, 3.5); scene.add(sun);
const V = p => new THREE.Vector3(p[0], p[2], -p[1]);
const mat = c => new THREE.MeshLambertMaterial({ color: new THREE.Color(c[0], c[1], c[2]) });
function meshOf(shape, size, color) {
  let g;
  if (shape === 'cyl') g = new THREE.CylinderGeometry(size[0] / 2, size[0] / 2, size[2], 24);
  else if (shape === 'sph') g = new THREE.SphereGeometry(size[0] / 2, 16, 10);
  else g = new THREE.BoxGeometry(size[0], size[2], size[1]);
  return new THREE.Mesh(g, mat(color));
}
let M = { statics: [], heroes: {}, props: {} }, root = null;
function rebuild() {
  if (root) scene.remove(root);
  root = new THREE.Group(); scene.add(root); M = { statics: [], heroes: {}, props: {} };
  for (const s of SC.statics) { const m = meshOf(s.shape, s.size, s.color); m.position.copy(V(s.pos)); m.rotation.y = (s.rot || 0) * Math.PI / 180; root.add(m); M.statics.push([s, m]); }
  for (const h of SC.heroes) {
    const g = new THREE.Group(), w = h.kid ? 0.34 : 0.46, d = h.kid ? 0.3 : 0.34, hs = h.kid ? 0.18 : 0.23;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, 1, d), mat(h.color));
    const head = new THREE.Mesh(new THREE.BoxGeometry(hs, hs * 1.1, hs), mat([0.78, 0.74, 0.7]));
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.05), mat([0.6, 0.5, 0.45])); nose.position.x = hs / 2 + 0.03; head.add(nose);
    g.add(body, head);
    let badge = null;
    if (h.badge) { badge = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.055, 0.045), mat([0.1, 0.55, 0.35])); g.add(badge); }
    root.add(g); M.heroes[h.id] = { g, body, head, badge, hs };
  }
  for (const p of SC.props) {
    const m = meshOf(p.shape || 'box', p.size, p.color);
    for (const k of p.kids || []) { const c = meshOf('box', k.size, k.color); c.position.copy(V(k.pos)); m.add(c); }
    root.add(m); M.props[p.id] = m;
  }
  drawList();
}
function apply(t) {
  for (const [s, m] of M.statics) {
    if (s.keys) { const p = posAt(s.keys, t, s.pos); if (p) m.position.copy(V(p)); }
    if (s.ckeys) { const p = pair(s.ckeys, t); const c = (p && p.a ? p.a : s.ckeys[0]).c; m.material.color.setRGB(c[0], c[1], c[2]); }
  }
  for (const h of SC.heroes) {
    const o = M.heroes[h.id], st = heroAt(h, t); o.g.visible = !!st; if (!st) continue;
    o.g.position.set(st.x, 0, -st.y); o.g.rotation.y = st.r * Math.PI / 180;
    o.body.scale.y = st.hgt; o.body.position.y = st.base + st.hgt / 2;
    o.head.position.y = st.base + st.hgt + (h.kid ? 0.11 : 0.14); o.head.rotation.y = headAt(h, t) * Math.PI / 180;
    if (o.badge) o.badge.position.set(0.235, st.base + st.hgt - 0.2, -0.12);
  }
  for (const p of SC.props) { const m = M.props[p.id], q = posAt(p.keys, t); m.visible = !!q; if (q) m.position.copy(V(q)); }
  const sh = shotAt(t), c = camAt(sh.s, sh.u);
  cam.fov = 2 * Math.atan((18 / c.lens) * (9 / 16)) * 180 / Math.PI; cam.updateProjectionMatrix();
  cam.position.copy(V(c.pos)); cam.up.set(0, 1, 0); cam.lookAt(V(c.aim));
  return { sh, c };
}

// ---------- карта ----------
const map = $('map'), mx = map.getContext('2d');
let MV = { cx: 0, cy: 0.5, k: 70 }, lastShot = -1;
const w2s = (x, y) => [map.width / 2 + (x - MV.cx) * MV.k * DPR, map.height / 2 - (y - MV.cy) * MV.k * DPR];
const s2w = (px, py) => [MV.cx + (px * DPR - map.width / 2) / (MV.k * DPR), MV.cy - (py * DPR - map.height / 2) / (MV.k * DPR)];
const DPR = Math.min(2, window.devicePixelRatio || 1);
const css = c => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`;
function drawMap(st) {
  const W = map.width, H = map.height; mx.fillStyle = '#15191c'; mx.fillRect(0, 0, W, H);
  // сетка 1 м
  mx.strokeStyle = '#1e2428'; mx.lineWidth = 1; mx.beginPath();
  const [x0, y1] = s2w(0, 0), [x1, y0] = s2w(W / DPR, H / DPR);
  for (let x = Math.floor(x0); x <= x1; x++) { const [px] = w2s(x, 0); mx.moveTo(px, 0); mx.lineTo(px, H); }
  for (let y = Math.floor(y0); y <= y1; y++) { const [, py] = w2s(0, y); mx.moveTo(0, py); mx.lineTo(W, py); }
  mx.stroke();
  const rect = (pos, size, rot, fill, stroke) => {
    const [px, py] = w2s(pos[0], pos[1]); mx.save(); mx.translate(px, py); mx.rotate(-(rot || 0) * Math.PI / 180);
    const w = size[0] * MV.k * DPR, h = size[1] * MV.k * DPR;
    if (fill) { mx.fillStyle = fill; mx.fillRect(-w / 2, -h / 2, w, h); }
    if (stroke) { mx.strokeStyle = stroke; mx.strokeRect(-w / 2, -h / 2, w, h); }
    mx.restore();
  };
  for (const [s, m] of M.statics) {
    const p = [m.position.x, -m.position.z];
    if (s.size[2] < 0.03 && s.size[0] > 3) rect(p, s.size, s.rot, null, '#2c343a');
    else { mx.globalAlpha = s.size[2] > 2 ? 0.9 : 0.55; rect(p, s.size, s.rot, css(s.color)); mx.globalAlpha = 1; }
  }
  for (const p of SC.props) { const q = posAt(p.keys, T); if (!q) continue; rect(q, [Math.max(p.size[0], 0.08), Math.max(p.size[1], 0.08)], 0, css(p.color), sel && sel.kind === 'prop' && sel.id === p.id ? '#fff' : null); }
  // камера
  const c = st.c, [cx, cy] = w2s(c.pos[0], c.pos[1]), [ax, ay] = w2s(c.aim[0], c.aim[1]);
  const ang = Math.atan2(c.aim[1] - c.pos[1], c.aim[0] - c.pos[0]), half = Math.atan(18 / c.lens), R = 6 * MV.k * DPR;
  mx.fillStyle = 'rgba(39,211,230,.07)'; mx.strokeStyle = 'rgba(39,211,230,.55)'; mx.beginPath(); mx.moveTo(cx, cy);
  mx.lineTo(cx + Math.cos(ang + half) * R, cy - Math.sin(ang + half) * R); mx.lineTo(cx + Math.cos(ang - half) * R, cy - Math.sin(ang - half) * R); mx.closePath(); mx.fill(); mx.stroke();
  mx.setLineDash([4, 4]); mx.beginPath(); mx.moveTo(cx, cy); mx.lineTo(ax, ay); mx.stroke(); mx.setLineDash([]);
  const camSel = sel && sel.kind === 'cam';
  mx.fillStyle = '#27d3e6'; mx.fillRect(cx - 7 * DPR, cy - 5 * DPR, 14 * DPR, 10 * DPR);
  mx.beginPath(); mx.arc(ax, ay, 5 * DPR, 0, 7); mx.fillStyle = camSel ? '#fff' : '#27d3e6'; mx.fill();
  // герои
  mx.font = `${11 * DPR}px sans-serif`; mx.textAlign = 'center';
  for (const h of SC.heroes) {
    const s = heroAt(h, T); if (!s) continue;
    const [px, py] = w2s(s.x, s.y), r = (h.kid ? 0.17 : 0.23) * MV.k * DPR, a = s.r * Math.PI / 180;
    const isSel = sel && sel.kind === 'hero' && sel.id === h.id;
    if (isSel) {        // путь по ключам
      mx.strokeStyle = 'rgba(255,210,60,.6)'; mx.beginPath(); let first = true;
      for (const k of h.keys) { if (k.off) { first = true; continue; } const [kx, ky] = w2s(k.x, k.y); first ? mx.moveTo(kx, ky) : mx.lineTo(kx, ky); first = false; }
      mx.stroke();
      for (const k of h.keys) { if (k.off) continue; const [kx, ky] = w2s(k.x, k.y); mx.fillStyle = '#ffd23c'; mx.fillRect(kx - 3 * DPR, ky - 3 * DPR, 6 * DPR, 6 * DPR); }
    }
    mx.beginPath(); mx.arc(px, py, r, 0, 7); mx.fillStyle = css(h.color); mx.fill();
    mx.lineWidth = (isSel ? 3 : 1) * DPR; mx.strokeStyle = isSel ? '#fff' : '#0008'; mx.stroke(); mx.lineWidth = 1;
    mx.strokeStyle = '#fff'; mx.beginPath(); mx.moveTo(px, py); mx.lineTo(px + Math.cos(a) * r * 1.5, py - Math.sin(a) * r * 1.5); mx.stroke();
    mx.fillStyle = '#cfd5da'; mx.fillText(h.id + (s.m === 'sit' ? ' ·сидит' : ''), px, py - r - 4 * DPR);
  }
}
function hit(px, py) {
  const [wx, wy] = s2w(px, py), tol = 12 / MV.k;
  const sh = shotAt(T), c = camAt(sh.s, sh.u);
  if (Math.hypot(wx - c.aim[0], wy - c.aim[1]) < tol) return { kind: 'cam', part: 'aim' };
  if (Math.hypot(wx - c.pos[0], wy - c.pos[1]) < tol * 1.2) return { kind: 'cam', part: 'pos' };
  for (const h of SC.heroes) { const s = heroAt(h, T); if (s && Math.hypot(wx - s.x, wy - s.y) < 0.28) return { kind: 'hero', id: h.id }; }
  for (const p of SC.props) { const q = posAt(p.keys, T); if (q && Math.abs(wx - q[0]) < Math.max(0.1, p.size[0] / 2) && Math.abs(wy - q[1]) < Math.max(0.1, p.size[1] / 2)) return { kind: 'prop', id: p.id }; }
  return null;
}

// ---------- правки ----------
function push() { undo.push(JSON.stringify(SC)); if (undo.length > 60) undo.shift(); }
function saveLocal() { try { localStorage.setItem('valpod_animatik', JSON.stringify(SC)); } catch (e) { } }
function changed(struct) { if (struct) rebuild(); saveLocal(); drawInsp(); frame(); }
const R3 = v => Math.round(v * 1000) / 1000;
function keyAt(keys, t, make) {      // ключ в текущем кадре: найти или создать
  let k = keys.find(k => Math.abs(k.t - t) < 0.5 / FPS);
  if (!k && make) { k = make(); k.t = R3(t); keys.push(k); keys.sort((a, b) => a.t - b.t); }
  return k;
}
const hero = id => SC.heroes.find(h => h.id === id), prop = id => SC.props.find(p => p.id === id);
function heroKey(h) {
  return keyAt(h.keys, T, () => { const s = heroAt(h, T); return s ? { x: R3(s.x), y: R3(s.y), r: Math.round(s.r), m: s.m } : { x: 0, y: 0, r: 0, m: 'stand' }; });
}
function walk(h, wx, wy) {
  push(); const s = heroAt(h, T);
  if (!s) { h.keys.push({ t: R3(T), x: R3(wx), y: R3(wy), r: 0, m: 'stand' }); h.keys.sort((a, b) => a.t - b.t); return changed(); }
  const k0 = heroKey(h), d = Math.hypot(wx - s.x, wy - s.y), t1 = R3(T + Math.max(0.4, d / WALK));
  const r = Math.round(Math.atan2(wy - s.y, wx - s.x) * 180 / Math.PI);
  k0.m = 'stand';
  h.keys = h.keys.filter(k => k === k0 || k.t <= T || k.t > t1 + 1e-6);     // новый путь заменяет ключи на отрезке
  h.keys.push({ t: t1, x: R3(wx), y: R3(wy), r, m: 'stand' }); h.keys.sort((a, b) => a.t - b.t);
  T = Math.min(t1, total() - 1 / FPS); changed();
}
function camKey() {                  // ключ камеры текущего шота под курсором времени
  const sh = shotAt(T), s = sh.s;
  if (s.cam.length === 1) return s.cam[0];
  return keyAt(s.cam, sh.u, () => camAt(s, sh.u)) ;
}
function selKeys() {
  if (!sel) return null;
  if (sel.kind === 'hero') return { keys: hero(sel.id).keys, abs: true };
  if (sel.kind === 'prop') return { keys: prop(sel.id).keys, abs: true };
  const sh = shotAt(T); return { keys: sh.s.cam, abs: false, sh };
}
function ripple(t0, dt) {            // сдвинуть всё, что позже t0
  const mv = ks => { for (const k of ks || []) if (k.t >= t0 - 1e-6) k.t = R3(k.t + dt); };
  for (const h of SC.heroes) { mv(h.keys); mv(h.head); }
  for (const p of SC.props) mv(p.keys);
  for (const s of SC.statics) { mv(s.keys); mv(s.ckeys); }
}

// ---------- список и инспектор ----------
function drawList() {
  const ul = $('list'); ul.innerHTML = '';
  const add = (kind, id, label, color) => {
    const li = document.createElement('li'); li.innerHTML = `<i style="background:${color}"></i>${label}`;
    if (sel && sel.kind === kind && sel.id === id) li.className = 'sel';
    li.onclick = () => { sel = { kind, id }; selKey = -1; drawList(); drawInsp(); frame(); }; ul.appendChild(li);
  };
  add('cam', undefined, 'Камера шота', '#27d3e6');
  for (const h of SC.heroes) add('hero', h.id, h.id, css(h.color));
  for (const p of SC.props) add('prop', p.id, p.id, css(p.color));
}
function drawInsp() {
  const el = $('insp'), sh = shotAt(T), s = sh.s; let html = '';
  html += `<h3>Шот ${s.id}</h3>
    <div class="row"><label>Номер</label><input type="text" id="iId" value="${s.id}" style="width:70px"><label style="min-width:0">сек</label><input type="number" id="iDur" step="0.1" min="0.5" value="${s.dur}"></div>
    <div class="row"><label>План</label><input type="text" id="iPlan" value="${(s.plan || '').replace(/"/g, '&quot;')}"></div>
    <div class="row"><textarea id="iAct" rows="3" style="width:100%;background:#232930;color:inherit;border:1px solid var(--line);border-radius:6px;font:inherit">${s.act || ''}</textarea></div>
    <div class="row"><button id="iDelShot">Удалить шот</button></div>`;
  if (sel && sel.kind === 'cam') {
    const c = camAt(s, sh.u);
    html += `<h3>Камера</h3>
      <div class="row"><label>Высота</label><input type="number" id="cZ" step="0.05" value="${R3(c.pos[2])}"><label style="min-width:0">прицел</label><input type="number" id="cAZ" step="0.05" value="${R3(c.aim[2])}"></div>
      <div class="row"><label>Объектив</label><input type="number" id="cL" step="1" value="${Math.round(c.lens)}"></div>
      <div class="row"><label>Крупность</label>${SIZES.map(([n], i) => `<button data-size="${i}">${n}</button>`).join('')}</div>
      <div class="row"><label>Движение</label>${['Статика', 'Наезд', 'Отъезд', 'Проезд ←', 'Проезд →', 'Кран ↑', 'Кран ↓', 'Облёт ←', 'Облёт →'].map((n, i) => `<button data-move="${i}">${n}</button>`).join('')}</div>
      <div class="row"><button id="cKey">Ключ камеры здесь</button></div>`;
  } else if (sel && sel.kind === 'hero') {
    const h = hero(sel.id), st = heroAt(h, T);
    html += `<h3>${h.id}</h3>
      <div class="row"><button data-mode="stand" class="${st && st.m === 'stand' ? 'on' : ''}">Стоит</button><button data-mode="sit" class="${st && st.m === 'sit' ? 'on' : ''}">Сидит</button><button data-mode="off" class="${!st ? 'on' : ''}">Нет в кадре</button></div>
      <div class="row"><label>Поворот</label><input type="number" id="hR" step="5" value="${st ? Math.round(st.r) : 0}"><label style="min-width:0">голова</label><input type="number" id="hH" step="5" value="${Math.round(headAt(h, T))}"></div>
      <div class="row"><label>Цвет</label><input type="color" id="hC" value="#${h.color.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}"><label style="min-width:0"><input type="checkbox" id="hKid" ${h.kid ? 'checked' : ''}> ребёнок</label></div>
      <div class="row"><button id="hDel">Удалить персонажа</button></div>`;
  } else if (sel && sel.kind === 'prop') {
    const p = prop(sel.id), q = posAt(p.keys, T);
    html += `<h3>${p.id}</h3><div class="row"><label>Высота</label><input type="number" id="pZ" step="0.05" value="${q ? R3(q[2]) : 0.8}"><button id="pOff">Убрать из кадра</button></div><div class="row"><button id="pDel">Удалить предмет</button></div>`;
  }
  el.innerHTML = html;
  const on = (id, ev, fn) => { const e = $(id); if (e) e.addEventListener(ev, fn); };
  on('iId', 'change', e => { push(); s.id = e.target.value; changed(); });
  on('iPlan', 'change', e => { push(); s.plan = e.target.value; changed(); });
  on('iAct', 'change', e => { push(); s.act = e.target.value; changed(); });
  on('iDur', 'change', e => { const d = Math.max(0.5, +e.target.value); push(); ripple(sh.start + s.dur, d - s.dur); s.dur = R3(d); changed(); });
  on('iDelShot', 'click', () => { if (SC.shots.length < 2) return; push(); ripple(sh.start + s.dur, -s.dur); SC.shots.splice(sh.i, 1); T = Math.min(T, total() - 1 / FPS); changed(); });
  const camEdit = fn => { push(); const k = camKey(); fn(k); changed(); };
  on('cZ', 'change', e => camEdit(k => k.pos[2] = +e.target.value));
  on('cAZ', 'change', e => camEdit(k => k.aim[2] = +e.target.value));
  on('cL', 'change', e => camEdit(k => k.lens = Math.max(8, +e.target.value)));
  on('cKey', 'click', () => { push(); const k = keyAt(s.cam, sh.u, () => camAt(s, sh.u)); selKey = s.cam.indexOf(k); changed(); });
  el.querySelectorAll('[data-size]').forEach(b => b.onclick = () => camEdit(k => { const d = Math.hypot(k.aim[0] - k.pos[0], k.aim[1] - k.pos[1], k.aim[2] - k.pos[2]); k.lens = Math.round(36 * d / SIZES[+b.dataset.size][1]); s.plan = SIZES[+b.dataset.size][0]; }));
  el.querySelectorAll('[data-move]').forEach(b => b.onclick = () => { push(); camMove(s, +b.dataset.move); changed(); });
  el.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
    push(); const h = hero(sel.id), m = b.dataset.mode;
    if (m === 'off') { const k = keyAt(h.keys, T, () => ({})); for (const f of ['x', 'y', 'r', 'm']) delete k[f]; k.off = 1; }
    else { const k = heroKey(h); if (k.off) { delete k.off; Object.assign(k, { x: MV.cx, y: MV.cy, r: 0 }); } k.m = m; }
    changed();
  });
  on('hR', 'change', e => { push(); heroKey(hero(sel.id)).r = +e.target.value; changed(); });
  on('hH', 'change', e => { push(); const h = hero(sel.id); h.head = h.head || []; keyAt(h.head, T, () => ({ a: 0 })).a = +e.target.value; changed(); });
  on('hC', 'change', e => { push(); const v = e.target.value; hero(sel.id).color = [1, 3, 5].map(i => R3(parseInt(v.substr(i, 2), 16) / 255)); changed(true); });
  on('hKid', 'change', e => { push(); hero(sel.id).kid = e.target.checked; changed(true); });
  on('hDel', 'click', () => { push(); SC.heroes = SC.heroes.filter(h => h.id !== sel.id); sel = null; changed(true); });
  on('pZ', 'change', e => { push(); const p = prop(sel.id), q = posAt(p.keys, T) || [MV.cx, MV.cy, 0.8]; const k = keyAt(p.keys, T, () => ({ p: q.slice() })); delete k.off; k.p = [q[0], q[1], +e.target.value]; changed(); });
  on('pOff', 'click', () => { push(); const k = keyAt(prop(sel.id).keys, T, () => ({})); delete k.p; k.off = 1; changed(); });
  on('pDel', 'click', () => { push(); SC.props = SC.props.filter(p => p.id !== sel.id); sel = null; changed(true); });
}
function camMove(s, type) {          // типовые движения: два ключа от текущей рамки
  const a = camAt(s, 0), b = { pos: a.pos.slice(), aim: a.aim.slice(), lens: a.lens };
  const dir = [a.aim[0] - a.pos[0], a.aim[1] - a.pos[1], a.aim[2] - a.pos[2]];
  const hl = Math.hypot(dir[0], dir[1]) || 1, right = [dir[1] / hl, -dir[0] / hl];
  const shift = (o, k) => { o.pos[0] += right[0] * k; o.pos[1] += right[1] * k; o.aim[0] += right[0] * k; o.aim[1] += right[1] * k; };
  const orbit = deg => { const r = deg * Math.PI / 180, vx = a.pos[0] - a.aim[0], vy = a.pos[1] - a.aim[1]; b.pos[0] = a.aim[0] + vx * Math.cos(r) - vy * Math.sin(r); b.pos[1] = a.aim[1] + vx * Math.sin(r) + vy * Math.cos(r); };
  if (type === 1) for (let i = 0; i < 3; i++) b.pos[i] = a.pos[i] + dir[i] * 0.3;
  if (type === 2) for (let i = 0; i < 3; i++) b.pos[i] = a.pos[i] - dir[i] * 0.35;
  if (type === 3) shift(b, -0.5); if (type === 4) shift(b, 0.5);
  if (type === 5) b.pos[2] += 0.6; if (type === 6) b.pos[2] = Math.max(0.15, b.pos[2] - 0.6);
  if (type === 7) orbit(35); if (type === 8) orbit(-35);
  const rr = o => ({ t: 0, pos: o.pos.map(R3), aim: o.aim.map(R3), lens: Math.round(o.lens) });
  s.cam = type === 0 ? [rr(a)] : [rr(a), Object.assign(rr(b), { t: 1 })];
}

// ---------- таймлайн ----------
const tl = $('tl'), tx = tl.getContext('2d');
let TV = { pps: 12, off: 0 };
const t2x = t => (t - TV.off) * TV.pps * DPR, x2t = px => px * DPR / (TV.pps * DPR) + TV.off;
function drawTL() {
  const W = tl.width, H = tl.height; tx.fillStyle = '#14181b'; tx.fillRect(0, 0, W, H);
  tx.font = `${11 * DPR}px sans-serif`; tx.textBaseline = 'middle';
  const rowS = 22 * DPR, yS = 20 * DPR, yK = yS + rowS + 14 * DPR;
  // линейка
  tx.fillStyle = '#6f7a84'; tx.textAlign = 'left';
  const step = TV.pps > 40 ? 1 : TV.pps > 12 ? 5 : 10;
  for (let s = 0; s <= total(); s += step) { const x = t2x(s); tx.fillRect(x, 0, 1, 6 * DPR); tx.fillText(s + 'с', x + 3 * DPR, 9 * DPR); }
  // шоты
  let a = 0; const cur = shotAt(T).i;
  SC.shots.forEach((s, i) => {
    const x = t2x(a), w = s.dur * TV.pps * DPR;
    tx.fillStyle = i === cur ? '#1f4c55' : (i % 2 ? '#242b31' : '#2b333a'); tx.fillRect(x, yS, w - 1, rowS);
    tx.fillStyle = '#dfe5ea'; tx.save(); tx.beginPath(); tx.rect(x, yS, w - 2, rowS); tx.clip(); tx.fillText(`${s.id}  ${s.plan || ''}`, x + 5 * DPR, yS + rowS / 2); tx.restore();
    if (sel && sel.kind === 'cam' && i === cur) s.cam.forEach((k, j) => diamond(x + k.t * (w - 1), yK, j === selKey));
    a += s.dur;
  });
  // ключи выбранного
  tx.fillStyle = '#8a939c'; tx.fillText(sel ? (sel.kind === 'cam' ? 'Ключи камеры шота' : 'Ключи: ' + sel.id) : 'Выбери персонажа или камеру — здесь появятся ключи', 6 * DPR, yK + 22 * DPR);
  if (sel && sel.kind !== 'cam') {
    const ks = selKeys().keys;
    tx.strokeStyle = '#3a444c'; tx.beginPath(); tx.moveTo(0, yK); tx.lineTo(W, yK); tx.stroke();
    ks.forEach((k, j) => diamond(t2x(k.t), yK, j === selKey, k.off));
  }
  // плейхед
  const px = t2x(T); tx.fillStyle = '#ff5a4d'; tx.fillRect(px - DPR, 0, 2 * DPR, H);
  function diamond(x, y, on, off) { const r = 6 * DPR; tx.beginPath(); tx.moveTo(x, y - r); tx.lineTo(x + r, y); tx.lineTo(x, y + r); tx.lineTo(x - r, y); tx.closePath(); tx.fillStyle = off ? '#59626a' : (on ? '#fff' : '#ffd23c'); tx.fill(); }
  drawTL.yS = yS / DPR; drawTL.rowS = rowS / DPR; drawTL.yK = yK / DPR;
}
function tlHit(px, py) {
  if (Math.abs(py - drawTL.yK) < 10 && sel) {
    const sk = selKeys();
    for (let j = 0; j < sk.keys.length; j++) {
      const kx = sk.abs ? t2x(sk.keys[j].t) / DPR : (t2x(sk.sh.start) / DPR + sk.keys[j].t * sk.sh.s.dur * TV.pps);
      if (Math.abs(px - kx) < 8) return { key: j };
    }
  }
  if (py > drawTL.yS && py < drawTL.yS + drawTL.rowS) {
    let a = 0;
    for (let i = 0; i < SC.shots.length; i++) { a += SC.shots[i].dur; if (Math.abs(px - t2x(a) / DPR) < 5) return { edge: i }; }
  }
  return null;
}

// ---------- кадр ----------
function frame() {
  const st = apply(T);
  if (st.sh.i !== lastShot) { lastShot = st.sh.i; MV.cx = (st.c.pos[0] + st.c.aim[0]) / 2; MV.cy = (st.c.pos[1] + st.c.aim[1]) / 2; drawInsp(); }
  renderer.render(scene, cam); drawMap(st); drawTL();
  const s = st.sh.s;
  $('plate').style.display = $('cPlate').checked ? '' : 'none';
  $('plate').innerHTML = `<b>${s.id} · ${s.dur.toFixed(1)} с · ${s.plan || ''}</b><span>${s.act || ''}</span>`;
  $('tc').textContent = `${T.toFixed(2)} / ${total().toFixed(2)} с`;
}
function resize() {
  for (const c of [map, tl]) { const r = c.getBoundingClientRect(); c.width = Math.round(r.width * DPR); c.height = Math.round(r.height * DPR); }
  const r = $('viewBox').getBoundingClientRect(); renderer.setPixelRatio(DPR); renderer.setSize(r.width, r.height, false);
  TV.pps = Math.max(TV.pps, 4); frame();
}
let lastTS = 0;
function tick(ts) {
  if (playing) { T += Math.min(0.1, (ts - lastTS) / 1000); if (T >= total()) { T = 0; if (rec) stopRec(); else playing = false; $('bPlay').textContent = '▶ Играть'; } frame(); if (rec) recFrame(); }
  lastTS = ts; requestAnimationFrame(tick);
}

// ---------- мышь: карта ----------
let drag = null;
const mpos = (e, c) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
map.addEventListener('contextmenu', e => e.preventDefault());
map.addEventListener('mousedown', e => {
  const [px, py] = mpos(e, map);
  if (e.button !== 0) { drag = { pan: [px, py, MV.cx, MV.cy] }; return; }
  const h = hit(px, py);
  if (h && h.kind === 'cam') { sel = { kind: 'cam' }; push(); drag = { cam: h.part }; drawList(); drawInsp(); }
  else if (h) { sel = { kind: h.kind, id: h.id }; selKey = -1; drag = { obj: h, moved: false }; drawList(); drawInsp(); }
  else if (sel && sel.kind === 'hero') { const [wx, wy] = s2w(px, py); walk(hero(sel.id), wx, wy); }
  else if (sel && sel.kind === 'prop') { const [wx, wy] = s2w(px, py); push(); const p = prop(sel.id), q = posAt(p.keys, T) || [0, 0, 0.8]; const k = keyAt(p.keys, T, () => ({ p: q.slice() })); delete k.off; k.p = [R3(wx), R3(wy), q[2]]; changed(); }
  frame();
});
window.addEventListener('mousemove', e => {
  if (!drag) return;
  if (drag.pan) { const [px, py] = mpos(e, map); MV.cx = drag.pan[2] - (px - drag.pan[0]) / MV.k; MV.cy = drag.pan[3] + (py - drag.pan[1]) / MV.k; return frame(); }
  if (drag.cam) { const [wx, wy] = s2w(...mpos(e, map)), k = camKey(), part = k[drag.cam]; part[0] = R3(wx); part[1] = R3(wy); return frame(); }
  if (drag.obj) {
    const [wx, wy] = s2w(...mpos(e, map));
    if (!drag.moved) { push(); drag.moved = true; }
    if (drag.obj.kind === 'hero') { const k = heroKey(hero(drag.obj.id)); k.x = R3(wx); k.y = R3(wy); }
    else { const p = prop(drag.obj.id), q = posAt(p.keys, T); const k = keyAt(p.keys, T, () => ({ p: q.slice() })); k.p = [R3(wx), R3(wy), k.p[2]]; }
    return frame();
  }
  if (drag.tl) {
    const [px] = mpos(e, tl), t = clamp(x2t(px), 0, total() - 1 / FPS);
    if (drag.tl === 'scrub') T = Math.round(t * FPS) / FPS;
    else if (drag.tl.key !== undefined) {
      const sk = selKeys(), k = sk.keys[drag.tl.key];
      if (!drag.moved) { push(); drag.moved = true; }
      k.t = sk.abs ? R3(Math.round(x2t(px) * FPS) / FPS) : R3(clamp((x2t(px) - sk.sh.start) / sk.sh.s.dur, 0, 1));
      if (sk.abs) T = clamp(k.t, 0, total() - 1 / FPS);
    } else if (drag.tl.edge !== undefined) {
      const i = drag.tl.edge, s = SC.shots[i], st = shotStart(i), d = Math.max(0.5, Math.round((x2t(px) - st) * FPS) / FPS);
      if (!drag.moved) { push(); drag.moved = true; }
      ripple(st + s.dur, d - s.dur); s.dur = R3(d);
    }
    frame();
  }
});
window.addEventListener('mouseup', () => {
  if (drag && (drag.cam || drag.moved)) { const sk = selKeys(); if (sk) sk.keys.sort((a, b) => a.t - b.t); changed(); }
  drag = null;
});
map.addEventListener('wheel', e => { e.preventDefault(); const [px, py] = mpos(e, map), [wx, wy] = s2w(px, py); MV.k = clamp(MV.k * (e.deltaY < 0 ? 1.15 : 0.87), 12, 400); const [nx, ny] = s2w(px, py); MV.cx += wx - nx; MV.cy += wy - ny; frame(); }, { passive: false });
// ---------- мышь: таймлайн ----------
tl.addEventListener('mousedown', e => {
  const [px, py] = mpos(e, tl), h = tlHit(px, py);
  if (h && h.key !== undefined) { selKey = h.key; const sk = selKeys(); if (sk.abs) T = clamp(sk.keys[h.key].t, 0, total() - 1 / FPS); drag = { tl: h, moved: false }; }
  else if (h) drag = { tl: h, moved: false };
  else { drag = { tl: 'scrub' }; T = Math.round(clamp(x2t(px), 0, total() - 1 / FPS) * FPS) / FPS; }
  drawInsp(); frame();
});
tl.addEventListener('mousemove', e => { const [px, py] = mpos(e, tl), h = tlHit(px, py); tl.style.cursor = h ? (h.edge !== undefined ? 'ew-resize' : 'pointer') : 'default'; });
tl.addEventListener('wheel', e => { e.preventDefault(); const [px] = mpos(e, tl), t = x2t(px); if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) TV.off = Math.max(0, TV.off + (e.deltaX || e.deltaY) / TV.pps); else { TV.pps = clamp(TV.pps * (e.deltaY < 0 ? 1.2 : 0.83), 4, 240); TV.off = Math.max(0, t - px / TV.pps); } frame(); }, { passive: false });

// ---------- кнопки ----------
function setScene(s) { SC = s; SC.heroes = SC.heroes || []; SC.props = SC.props || []; SC.statics = SC.statics || []; T = 0; sel = null; selKey = -1; lastShot = -1; undo = []; rebuild(); fitTL(); drawInsp(); saveLocal(); frame(); }
function fitTL() { const w = tl.getBoundingClientRect().width || 1200; TV.pps = Math.max(4, (w - 20) / total()); TV.off = 0; }
const uniq = (base, arr) => { let n = base, i = 2; while (arr.some(o => o.id === n)) n = base + ' ' + i++; return n; };
$('bPlay').onclick = () => { if (!playing && T >= total() - 0.05) T = 0; playing = !playing; $('bPlay').textContent = playing ? '❚❚ Пауза' : '▶ Играть'; };
$('bHero').onclick = () => { const name = prompt('Имя персонажа', 'ГЕРОЙ'); if (!name) return; push(); const id = uniq(name, SC.heroes); const pal = [[0.85, 0.55, 0.12], [0.15, 0.3, 0.6], [0.35, 0.45, 0.35], [0.85, 0.12, 0.12], [0.5, 0.25, 0.6], [0.95, 0.82, 0.1], [0.9, 0.45, 0.6]]; SC.heroes.push({ id, color: pal[SC.heroes.length % pal.length], kid: false, keys: [{ t: R3(T), x: R3(MV.cx), y: R3(MV.cy), r: 0, m: 'stand' }], head: [] }); sel = { kind: 'hero', id }; changed(true); };
$('bProp').onclick = () => { const name = prompt('Название предмета', 'ПРЕДМЕТ'); if (!name) return; push(); const id = uniq(name, SC.props); SC.props.push({ id, shape: 'box', size: [0.3, 0.2, 0.12], color: [0.95, 0.93, 0.88], keys: [{ t: R3(T), p: [R3(MV.cx), R3(MV.cy), 0.84] }] }); sel = { kind: 'prop', id }; changed(true); };
$('bShot').onclick = () => { push(); const sh = shotAt(T), c = camAt(sh.s, sh.u), end = sh.start + sh.s.dur; ripple(end, 3); const n = uniq(String(sh.s.id) + '_1', SC.shots); SC.shots.splice(sh.i + 1, 0, { id: n, dur: 3, plan: sh.s.plan, act: '', cam: [{ t: 0, pos: c.pos.map(R3), aim: c.aim.map(R3), lens: Math.round(c.lens) }] }); T = end; sel = { kind: 'cam' }; fitTL(); drawList(); changed(); };
function delKey() { const sk = selKeys(); if (!sk || selKey < 0 || !sk.keys[selKey]) return; if (!sk.abs && sk.keys.length < 2) return; push(); sk.keys.splice(selKey, 1); if (!sk.abs && sk.keys.length === 1) sk.keys[0].t = 0; selKey = -1; changed(); }
$('bDelKey').onclick = delKey;
function doUndo() { if (!undo.length) return; SC = JSON.parse(undo.pop()); selKey = -1; if (sel && sel.kind === 'hero' && !hero(sel.id)) sel = null; if (sel && sel.kind === 'prop' && !prop(sel.id)) sel = null; T = Math.min(T, total() - 1 / FPS); rebuild(); saveLocal(); drawInsp(); frame(); }
$('bUndo').onclick = doUndo;
$('bNew').onclick = () => { if (confirm('Начать новую сцену? Текущая останется только в сохранённом файле.')) setScene(demoScene()); };
$('bSave').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(SC)], { type: 'application/json' })); a.download = (SC.name || 'сцена').replace(/[^\wа-яА-ЯёЁ .-]+/g, '_') + '.scene.json'; a.click(); };
$('bOpen').onclick = () => $('file').click();
$('file').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const s = JSON.parse(await f.text()); if (!s.shots || !s.shots.length) throw 0; s.name = s.name || f.name.replace(/\.scene\.json$|\.json$/, ''); setScene(s); } catch (err) { alert('Не удалось прочитать файл сцены.'); } e.target.value = ''; };
$('cPlate').onchange = frame;
window.addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); $('bPlay').click(); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); delKey(); }
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); doUndo(); }
  if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') { T = clamp(T + (e.code === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 1 / FPS), 0, total() - 1 / FPS); frame(); }
});

// ---------- запись видео ----------
let rec = null, recCv = null, recCx = null;
function recFrame() {
  recCx.drawImage(view, 0, 0, 1280, 720);
  if ($('cPlate').checked) { const s = shotAt(T).s; recCx.fillStyle = 'rgba(15,15,18,.4)'; recCx.fillRect(0, 0, 1280, 76); recCx.fillStyle = '#fff'; recCx.font = 'bold 22px sans-serif'; recCx.fillText(`${s.id} · ${s.dur.toFixed(1)} с · ${s.plan || ''}`, 16, 30); recCx.font = '20px sans-serif'; recCx.fillStyle = '#e6e6e6'; recCx.fillText(s.act || '', 16, 60); }
}
function stopRec() { playing = false; rec.stop(); }
$('bRec').onclick = () => {
  if (rec) return stopRec();
  recCv = document.createElement('canvas'); recCv.width = 1280; recCv.height = 720; recCx = recCv.getContext('2d');
  const type = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  if (!type) return alert('Этот браузер не умеет записывать видео со страницы.');
  const chunks = []; rec = new MediaRecorder(recCv.captureStream(FPS), { mimeType: type, videoBitsPerSecond: 8e6 });
  rec.ondataavailable = e => chunks.push(e.data);
  rec.onstop = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(chunks, { type })); a.download = (SC.name || 'аниматик') + ($('cPlate').checked ? '' : '_clean') + (type.includes('mp4') ? '.mp4' : '.webm'); a.click(); rec = null; $('bRec').textContent = 'Видео'; };
  T = 0; frame(); recFrame(); rec.start(); playing = true; $('bRec').textContent = '■ Стоп'; $('bPlay').textContent = '❚❚ Пауза';
};

// ---------- старт ----------
let init = null;
try { init = JSON.parse(localStorage.getItem('valpod_animatik')); } catch (e) { }
window.addEventListener('resize', resize);
SC = init && init.shots && init.shots.length ? init : demoScene();
rebuild(); resize(); fitTL(); drawInsp(); frame(); requestAnimationFrame(tick);
window.ANIM = { setScene, w2s: (x, y) => w2s(x, y).map(v => v / DPR), get sel() { return sel; }, get T() { return T; }, get scene() { return SC; }, seek: t => { T = t; frame(); }, walkTo: (id, x, y) => { sel = { kind: 'hero', id }; walk(hero(id), x, y); } };
