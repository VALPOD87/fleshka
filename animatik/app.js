// Аниматика by VALPOD — редактор болванки: карта сверху, вид камеры, таймлайн с ключами по параметрам.
// Координаты сцены как в Blender: x, y — пол, z — вверх. Время ключей героев и предметов — от начала ролика,
// ключей камеры — от начала её шота, всё в секундах.
import * as THREE from 'three';
import { PRESETS, SMOOTH, LINEAR, INF, ktype, refPos, bindOff, heroH, bez, val, step, seg, heroState, propState, propRot, camState, staticPos, rotKeys, migrate } from './model.js?v=12230040';
import { Muxer, ArrayBufferTarget } from './mp4-muxer.js';

const $ = id => document.getElementById(id);
const FPS = 24, WALK = 0.7;
// крупность: какая доля роста героя помещается в кадр по высоте (глаза при этом стоят в выбранной точке сетки)
const FR_HERO = [['Крупный', 0.2], ['Молочный', 0.32], ['Поясной', 0.47], ['Средний', 0.72], ['Общий', 1.25], ['Дальний', 2.4]];
const FR_PROP = [['Деталь', 1.3], ['С воздухом', 3]];
const LENSES = [18, 24, 28, 35, 50, 85, 135];
const SIDES = [['Фронт', 0], ['3/4 слева', 40], ['3/4 справа', -40], ['Профиль слева', 90], ['Профиль справа', -90], ['Со спины', 180]];
const MOVES = ['Статика', 'Наезд', 'Отъезд', 'Проезд ←', 'Проезд →', 'Кран ↑', 'Кран ↓', 'Облёт ←', 'Облёт →'];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const R3 = v => Math.round(v * 1000) / 1000;
const snap = t => Math.round(t * FPS) / FPS;
const TRACKS = {
  hero: [['pos', 'Позиция', 'vec'], ['rot', 'Поворот', 'ang'], ['head', 'Голова', 'ang'], ['tilt', 'Наклон головы', 'num'], ['lookTo', 'Взгляд на', 'step'], ['look', 'Точка взгляда', 'vec'], ['pose', 'Поза', 'step']],
  prop: [['pos', 'Позиция', 'vec'], ['rot', 'Поворот', 'vec'], ['vis', 'Видимость', 'step']],
  cam: [['pos', 'Позиция', 'vec'], ['aim', 'Цель', 'vec'], ['lens', 'Объектив', 'num']],
};

const HS = (h, t) => heroState(h, t, SC);
const startOf = s => { let t = 0; for (const q of SC.shots) { if (q === s) break; t += q.dur; } return t; };
const CS = (s, ts) => camState(s, ts, SC, startOf(s));
const toRaw = (s, n, ts, w) => { const o = bindOff(s, n, ts, SC, startOf(s)); return w.map((x, i) => R3(x - o[i])); };
const camPut = (s, n, ts, w, force) => setVal(s.tr[n], ts, toRaw(s, n, ts, w), force);
function setBind(s, n, ref) {          // сменить привязку, не сдвинув камеру: ключи пересчитываются в новые смещения
  const t0 = startOf(s), world = s.tr[n].map(k => { const o = bindOff(s, n, k.t, SC, t0); return k.v.map((x, i) => x + o[i]); });
  s.bind = s.bind || {}; if (ref) s.bind[n] = ref; else delete s.bind[n];
  s.tr[n].forEach((k, j) => { const o = bindOff(s, n, k.t, SC, t0); k.v = world[j].map((x, i) => R3(x - o[i])); });
}
function aimManual(s) { if (s.bind && s.bind.aim) setBind(s, 'aim', ''); delete s.fr; }      // цель подвинули руками: камера больше ни за кем не следит
function lookAt(s, ts, ref) {            // «на кого»: цель приклеена к глазам героя или к предмету
  if (!ref) { aimManual(s); return; }
  const w = CS(s, ts).aim; s.bind = s.bind || {}; s.bind.aim = ref; s.tr.aim = [{ t: 0, v: [0, 0, 0] }]; s.sw = s.sw || {}; s.sw.aim = 0; s.fr = { ref, gx: 0, gy: 0 };
  if (!subj(ref, startOf(s) + ts)) { s.tr.aim[0].v = toRaw(s, 'aim', ts, w); }
}
// ---------- кадрирование: крупность на героя или предмет, точка сетки 3×3, ракурс ----------
function subj(ref, t) {
  if (!ref) return null; const i = ref.indexOf(':'), kind = ref.slice(0, i), id = ref.slice(i + 1);
  if (kind === 'hero') { const h = SC.heroes.find(q => q.id === id), st = h && HS(h, t); if (!st) return null; return { kind, A: [st.x, st.y, st.eye], face: st.r + st.head, sizes: FR_HERO, hf: k => FR_HERO[k][1] * heroH(h) * 1.12 }; }
  const p = SC.props.find(q => q.id === id); if (!p) return null; const q = val(p.tr.pos, t, 'vec', [0, 0, 0.8]), z = p.size || [0.3, 0.3, 0.3];
  return { kind, A: q.slice(0, 3), face: 90, sizes: FR_PROP, hf: k => Math.max(z[2], Math.max(z[0], z[1]) * 9 / 16, 0.05) * FR_PROP[Math.min(k, 1)][1] };
}
function aimFor(pos, A, lens, nx, ny, D) {     // куда смотреть, чтобы точка A встала в кадре в (nx, ny), где края кадра — ±1
  const tx = 18 / lens, ty = tx * 9 / 16, d = A.map((x, i) => x - pos[i]);
  let y = Math.atan2(d[1], d[0]) + Math.atan(nx * tx), p = Math.atan2(d[2], Math.hypot(d[0], d[1])) - Math.atan(ny * ty), f;
  for (let i = 0; i < 8; i++) {
    f = [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)]; const r = [Math.sin(y), -Math.cos(y), 0], u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const dot = v => d[0] * v[0] + d[1] * v[1] + d[2] * v[2], cz = Math.max(1e-6, dot(f));
    y += Math.atan((nx - dot(r) / (cz * tx)) * tx) * 0.9; p -= Math.atan((ny - dot(u) / (cz * ty)) * ty) * 0.9;
  }
  f = [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)]; return pos.map((x, i) => x + f[i] * D);
}
function frameOn(fr, from) {           // fr: { ref, size, gx, gy }; from — новая точка камеры (ракурс), иначе берётся текущая
  const sh = shotAt(T), s = sh.s, c = CS(s, sh.ts), o = subj(fr.ref, T); if (!o) return false;
  const A = o.A, cp = from || c.pos, ty = 18 / c.lens * 9 / 16;
  const D = fr.size === null || fr.size === undefined ? Math.max(0.15, Math.hypot(...cp.map((x, i) => x - A[i]))) : o.hf(fr.size) / (2 * ty);
  let ux = cp[0] - A[0], uy = cp[1] - A[1], hl = Math.hypot(ux, uy); if (hl < 1e-3) { ux = 0; uy = -1; hl = 1; } ux /= hl; uy /= hl;
  let dz = cp[2] - A[2]; if (Math.abs(dz) > 0.8 * D) dz = Math.sign(dz) * 0.8 * D;
  const Dh = Math.sqrt(D * D - dz * dz), pos = [A[0] + ux * Dh, A[1] + uy * Dh, Math.max(0.05, A[2] + dz)];
  if (!(s.bind && s.bind.aim === fr.ref)) setBind(s, 'aim', fr.ref);
  camPut(s, 'pos', sh.ts, pos); camPut(s, 'aim', sh.ts, aimFor(pos, A, c.lens, (fr.gx || 0) / 3, (fr.gy || 0) / 3, D)); s.fr = fr; return true;
}
function setAngle(fr, side, hgt) {     // side: градусы от направления лица или 'ots:ИМЯ'; hgt: eye | low | high
  const sh = shotAt(T), c = CS(sh.s, sh.ts), o = subj(fr.ref, T); if (!o) return false; const A = o.A, D = Math.max(0.3, Math.hypot(...c.pos.map((x, i) => x - A[i])));
  let from = c.pos.slice();
  if (typeof side === 'string' && side.startsWith('ots:')) {
    const x = subj('hero:' + side.slice(4), T); if (!x) return false;
    let vx = x.A[0] - A[0], vy = x.A[1] - A[1]; const l = Math.hypot(vx, vy) || 1; vx /= l; vy /= l;
    const sg = (vx * (c.pos[1] - A[1]) - vy * (c.pos[0] - A[0])) >= 0 ? 1 : -1;          // остаёмся по ту же сторону оси, где камера стоит сейчас
    from = [x.A[0] + vx * 0.6 - vy * 0.24 * sg, x.A[1] + vy * 0.6 + vx * 0.24 * sg, x.A[2] + 0.06];
    fr = { ...fr, size: null, gx: sg, gy: 1, side, hgt: '' };
  } else {
    if (side !== '' && side !== undefined && side !== null) { const a = (o.face + +side) * Math.PI / 180, dh = Math.hypot(c.pos[0] - A[0], c.pos[1] - A[1]) || D; from[0] = A[0] + Math.cos(a) * dh; from[1] = A[1] + Math.sin(a) * dh; }
    if (hgt) from[2] = hgt === 'eye' ? A[2] : hgt === 'low' ? Math.max(0.1, A[2] - 0.45 * D) : A[2] + 0.55 * D;
    fr = { ...fr, side: side === undefined ? fr.side : side, hgt: hgt === undefined ? fr.hgt : hgt };
  }
  return frameOn(fr, from);
}
const lookMode = h => step(h.tr.lookTo || [], T, 'none');
function setLook(h, m) {              // на кого смотрит с текущего кадра: none | pt | cam | hero:ИМЯ | prop:ИМЯ
  h.tr.lookTo = h.tr.lookTo || []; h.tr.look = h.tr.look || []; h.sw = h.sw || {}; h.sw.lookTo = 1; if (h.sw.look === undefined) h.sw.look = 0;
  if (m === 'pt' && !h.tr.look.length) { const st = HS(h, T) || { x: 0, y: 0, r: 0, head: 0, eye: 1.5 }, a = (st.r + st.head) * Math.PI / 180; h.tr.look.push({ t: 0, v: [R3(st.x + Math.cos(a) * 1.2), R3(st.y + Math.sin(a) * 1.2), R3(st.eye)] }); }
  if (!h.tr.lookTo.length && T > 0.01 && m !== 'none') h.tr.lookTo.push({ t: 0, v: 'none' });
  setVal(h.tr.lookTo, T, m, true);
}
function turnTo(h, ref) {             // разовый поворот корпуса к объекту или к точке взгляда
  const st = HS(h, T); if (!st) return false; const q = ref === 'look' ? st.look : ref === 'cam' ? CS(shotAt(T).s, shotAt(T).ts).pos : refPos(SC, ref, T, true); if (!q) return false;
  if (Math.hypot(q[0] - st.x, q[1] - st.y) < 0.03) return false; setVal(h.tr.rot, T, Math.round(Math.atan2(q[1] - st.y, q[0] - st.x) * 180 / Math.PI)); return true;
}
const defFr = ref => ({ ref, gx: 0, gy: ref && ref.startsWith('hero:') ? 1 : 0 });
function frameHTML(ref, pick) {        // блок «крупность, сетка, ракурс»; pick — показывать список «на кого»
  const s = shotAt(T).s, fr = s.fr && s.fr.ref === ref ? s.fr : defFr(ref), o = ref && subj(ref, T);
  const opt = (v, n, cur) => `<option value="${esc(String(v))}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(n)}</option>`;
  const refs = [...SC.heroes.filter(h => HS(h, T)).map(h => ['hero:' + h.id, h.id]), ...SC.props.filter(p => step(p.tr.vis, T, 1)).map(p => ['prop:' + p.id, p.id])];
  let h = pick ? `<div class="row"><label>На кого</label><select id="fRef">${opt('', '— выбери —', ref || '')}${refs.map(([v, n]) => opt(v, n, ref || '')).join('')}</select></div>` : '';
  if (!o) return h + (pick ? '' : '<div class="dim">Сейчас не в кадре.</div>');
  const others = o.kind === 'hero' ? SC.heroes.filter(q => 'hero:' + q.id !== ref && HS(q, T)) : [];
  h += `<div class="row"><label>Крупность</label><select id="fSize">${opt('', '—', fr.size === null || fr.size === undefined ? '' : fr.size)}${o.sizes.map(([n], i) => opt(i, n, fr.size === null || fr.size === undefined ? '' : fr.size)).join('')}</select>
    <div class="gridf" title="Куда в кадре поставить: пересечения третей или центр">${[[-1, 1], [1, 1], [-1, -1], [1, -1], [0, 0]].map(([gx, gy]) => `<button data-g="${gx},${gy}" class="${fr.gx === gx && fr.gy === gy ? 'on' : ''} ${gx || gy ? '' : 'c'}" style="left:${50 + gx * 16.67}%;top:${50 - gy * 16.67}%"></button>`).join('')}</div></div>`;
  if (o.kind === 'hero') h += `<div class="row"><label>Ракурс</label><select id="fSide">${opt('', 'сторона', fr.side === undefined ? '' : fr.side)}${SIDES.map(([n, v]) => opt(v, n, fr.side === undefined ? '' : fr.side)).join('')}${others.map(q => opt('ots:' + q.id, 'Из-за плеча: ' + q.id, fr.side)).join('')}</select>
    <select id="fHgt">${opt('', 'высота', fr.hgt || '')}${opt('eye', 'На уровне глаз', fr.hgt)}${opt('low', 'Снизу', fr.hgt)}${opt('high', 'Сверху', fr.hgt)}</select></div>`;
  return h;
}
function frameBind(el, ref) {
  const fr = () => { const s = shotAt(T).s; return s.fr && s.fr.ref === ref ? { ...s.fr } : defFr(ref); };
  const go = fn => { push(); if (fn() === false) undo.pop(); changed(); };
  const q = id => el.querySelector('#' + id);
  if (q('fRef')) q('fRef').onchange = e => { const sh = shotAt(T); push(); lookAt(sh.s, sh.ts, e.target.value); changed(); };
  if (q('fSize')) q('fSize').onchange = e => go(() => frameOn({ ...fr(), size: e.target.value === '' ? null : +e.target.value }));
  el.querySelectorAll('[data-g]').forEach(b => b.onclick = () => go(() => { const [gx, gy] = b.dataset.g.split(',').map(Number); return frameOn({ ...fr(), gx, gy }); }));
  if (q('fSide')) q('fSide').onchange = e => go(() => { const v = e.target.value; return setAngle(fr(), v.startsWith('ots:') ? v : v === '' ? '' : +v, undefined); });
  if (q('fHgt')) q('fHgt').onchange = e => go(() => setAngle(fr(), undefined, e.target.value));
}

function demoScene() {
  return { v: 2, fps: 24, name: 'Новая сцена',
    statics: [
      { id: 'Пол', shape: 'box', size: [10, 8, 0.02], pos: [0, 0, -0.01], rot: 0, color: [0.25, 0.27, 0.28] },
      { id: 'Стена', shape: 'box', size: [10, 0.15, 3], pos: [0, 3, 1.5], rot: 0, color: [0.32, 0.32, 0.33] },
      { id: 'Стол', shape: 'box', size: [0.9, 1.6, 0.04], pos: [0, 0.8, 0.75], rot: 0, color: [0.62, 0.46, 0.3] }],
    heroes: [
      { id: 'ОНА', color: [0.85, 0.55, 0.12], kid: false, tr: { pos: [{ t: 0, v: [-2.2, -0.4] }, { t: 2.5, v: [-0.75, 0.5] }], rot: [], head: [], pose: [{ t: 0, v: 'stand' }, { t: 3.1, v: 'sit' }] } },
      { id: 'ОН', color: [0.15, 0.3, 0.6], kid: false, tr: { pos: [{ t: 0, v: [0.75, 0.8] }], rot: [{ t: 0, v: 180 }], head: [], pose: [{ t: 0, v: 'sit' }] } }],
    props: [],
    shots: [
      { id: '1', dur: 3.5, plan: 'Общий', act: 'Она подходит и садится.', tr: { pos: [{ t: 0, v: [-1.2, -3.2, 1.4] }], aim: [{ t: 0, v: [0, 0.6, 1.0] }], lens: [{ t: 0, v: 28 }] } },
      { id: '2', dur: 3, plan: 'Поясной', act: 'Он слушает.', tr: { pos: [{ t: 0, v: [-1.3, -0.9, 1.25] }], aim: [{ t: 0, v: [0.75, 0.8, 1.05] }], lens: [{ t: 0, v: 60 }] } }] };
}
let SC, T = 0, playing = false, sel = null, selKey = null, undo = [];
// sel: {kind:'hero'|'prop'|'cam', id};  selKey: {tr, i} — ключ дорожки, {sum: t} — все ключи момента

const total = () => SC.shots.reduce((s, x) => s + x.dur, 0);
const shotStart = i => SC.shots.slice(0, i).reduce((s, x) => s + x.dur, 0);
function shotAt(t) {
  let a = 0;
  for (let i = 0; i < SC.shots.length; i++) { const s = SC.shots[i]; if (t < a + s.dur - 0.004 || i === SC.shots.length - 1) return { i, s, start: a, ts: clamp(t - a, 0, s.dur) }; a += s.dur; }
}
const hero = id => SC.heroes.find(h => h.id === id), prop = id => SC.props.find(p => p.id === id);
function selObj() {        // выбранный объект: его дорожки и сдвиг их времени относительно ролика
  if (!sel) return null;
  if (sel.kind === 'cam') { const sh = shotAt(T); return { tr: sh.s.tr, off: sh.start, kind: 'cam', name: 'Камера шота ' + sh.s.id, own: sh.s }; }
  const o = sel.kind === 'hero' ? hero(sel.id) : prop(sel.id);
  return o ? { tr: o.tr, off: 0, kind: sel.kind, name: o.id, o, own: o } : null;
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
function meshOf(shape, size, color, src) {
  let g;
  if (shape === 'mesh' && src && src.v && src.f) {          // готовая геометрия из Blender: v — x,y,z подряд от центра, f — треугольники
    const p = new Float32Array(src.f.length * 3); src.f.forEach((i, n) => { p[n * 3] = src.v[i * 3]; p[n * 3 + 1] = src.v[i * 3 + 2]; p[n * 3 + 2] = -src.v[i * 3 + 1]; });
    g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat(color)); m.material.side = THREE.DoubleSide; return m;
  }
  if (shape === 'cyl') g = new THREE.CylinderGeometry(size[0] / 2, size[0] / 2, size[2], 24);
  else if (shape === 'sph') g = new THREE.SphereGeometry(size[0] / 2, 16, 10);
  else g = new THREE.BoxGeometry(size[0], size[2], size[1]);
  return new THREE.Mesh(g, mat(color));
}
// хлопушка: форма 'burst' — вылет конфетти в момент, когда предмет становится видимым. dir — куда, n — сколько, power — м/с, spread — разброс, colors
const rnd = i => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
function burstOf(p) {
  const n = p.n || 160, m = new THREE.InstancedMesh(new THREE.PlaneGeometry(p.size[0], p.size[1]), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), n), cs = p.colors || [p.color];
  for (let i = 0; i < n; i++) { const c = cs[i % cs.length]; m.setColorAt(i, new THREE.Color(c[0], c[1], c[2])); }
  m.frustumCulled = false; const f = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 10), new THREE.MeshBasicMaterial({ color: 0xfff6d8 })); m.add(f); m.userData.flash = f; return m;
}
function burstAt(p, m, t) {             // положение частиц считается по времени, поэтому перемотка в любую сторону даёт один и тот же кадр
  const on = seg(p.tr.vis, t), a = Math.max(0, t - (on ? on.a.t : 0)) + 0.05, o = new THREE.Object3D(), d = V(p.dir || [0, 0, 1]).normalize(), k = 2.6;
  for (let i = 0; i < m.count; i++) {
    const r = j => rnd(i * 7 + j) * 2 - 1, w = (p.power || 6) * (0.35 + 0.65 * rnd(i * 7 + 6)), v = new THREE.Vector3(d.x + r(1) * (p.spread || 0.45), d.y + r(2) * (p.spread || 0.45), d.z + r(3) * (p.spread || 0.45)).normalize().multiplyScalar(w);
    const q = (1 - Math.exp(-k * a)) / k; o.position.set(v.x * q, v.y * q - 0.38 * a * a, v.z * q); o.rotation.set(r(4) * 3 + a * 7 * r(1), r(5) * 3 + a * 6 * r(2), r(3) * 3); o.updateMatrix(); m.setMatrixAt(i, o.matrix);
  }
  m.instanceMatrix.needsUpdate = true; const f = m.userData.flash, u = (a - 0.05) * 24; f.visible = u < 3.5; f.scale.setScalar(1 + u * 0.35);
}
let M = { statics: [], heroes: {}, props: {} }, root = null;
function rebuild() {
  if (root) scene.remove(root);
  root = new THREE.Group(); scene.add(root); scene.background = SC.sky ? new THREE.Color(...SC.sky) : new THREE.Color(0x1f2023); cam.far = SC.far || 200; M = { statics: [], heroes: {}, props: {} };
  for (const s of SC.statics) { const m = meshOf(s.shape, s.size, s.color, s); m.position.copy(V(s.pos)); m.rotation.y = (s.rot || 0) * Math.PI / 180; root.add(m); M.statics.push([s, m]); }
  for (const h of SC.heroes) {
    const g = new THREE.Group(), w = h.kid ? 0.34 : 0.46, d = h.kid ? 0.3 : 0.34, hs = h.kid ? 0.18 : 0.23;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, 1, d), mat(h.color));
    const head = new THREE.Mesh(new THREE.BoxGeometry(hs, hs * 1.1, hs), mat([0.78, 0.74, 0.7]));
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.05), mat([0.6, 0.5, 0.45])); nose.position.x = hs / 2 + 0.03; head.add(nose); head.rotation.order = 'YZX';
    g.add(body, head);
    let badge = null;
    if (h.badge) { badge = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.055, 0.045), mat([0.1, 0.55, 0.35])); g.add(badge); }
    root.add(g); M.heroes[h.id] = { g, body, head, badge };
  }
  for (const p of SC.props) {
    const m = p.shape === 'burst' ? burstOf(p) : meshOf(p.shape || 'box', p.size, p.color, p);
    for (const k of p.kids || []) { const c = meshOf(k.shape || 'box', k.size, k.color, k); c.position.copy(V(k.pos)); m.add(c); }
    root.add(m); M.props[p.id] = m;
  }
  drawList();
}
function apply(t) {
  for (const [s, m] of M.statics) {
    if (s.keys) m.position.copy(V(staticPos(s.keys, t, s.pos)));
    if (s.ckeys) { const p = seg(s.ckeys, t), c = (p && p.a.t <= t ? p.a : s.ckeys[0]).c; m.material.color.setRGB(c[0], c[1], c[2]); }
  }
  for (const h of SC.heroes) {
    const o = M.heroes[h.id], st = HS(h, t); o.g.visible = !!st; if (!st) continue;
    o.g.position.set(st.x, 0, -st.y); o.g.rotation.y = st.r * Math.PI / 180;
    o.body.scale.y = st.hgt; o.body.position.y = st.base + st.hgt / 2;
    o.head.position.y = st.base + st.hgt + (h.kid ? 0.11 : 0.14); o.head.rotation.y = st.head * Math.PI / 180; o.head.rotation.z = (st.pitch || 0) * Math.PI / 180;
    if (o.badge) o.badge.position.set(0.235, st.base + st.hgt - 0.2, -0.12);
  }
  for (const p of SC.props) { const m = M.props[p.id], q = propState(p, t); m.visible = !!q; if (!q) continue; m.position.copy(V(q)); if (p.shape === 'burst') { burstAt(p, m, t); continue; } const r = propRot(p, t).map(d => d * Math.PI / 180); m.rotation.set(r[0], r[2], -r[1], 'YXZ'); }
  const sh = shotAt(t), c = CS(sh.s, sh.ts);
  cam.fov = 2 * Math.atan((18 / c.lens) * (9 / 16)) * 180 / Math.PI; cam.updateProjectionMatrix();
  cam.position.copy(V(c.pos)); cam.up.set(0, 1, 0); cam.lookAt(V(c.aim));
  return { sh, c };
}

// ---------- карта ----------
const map = $('map'), mx = map.getContext('2d');
const DPR = Math.min(2, window.devicePixelRatio || 1);
let MV = { cx: 0, cy: 0.5, k: 70 }, lastShot = -1;
const w2s = (x, y) => [map.width / 2 + (x - MV.cx) * MV.k * DPR, map.height / 2 - (y - MV.cy) * MV.k * DPR];
const s2w = (px, py) => [MV.cx + (px * DPR - map.width / 2) / (MV.k * DPR), MV.cy - (py * DPR - map.height / 2) / (MV.k * DPR)];
const css = c => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`;
function drawPath(keys, at) {         // путь по ключам: выборкой, чтобы были видны дуги у плавных ключей
  mx.beginPath();
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i], b = keys[i + 1], n = a.e === 'hold' ? 1 : (a.sm || b.sm ? 24 : 1);
    for (let j = 0; j <= n; j++) { const p = at(a.e === 'hold' ? a.t : a.t + (b.t - a.t) * j / n - (j === n ? 1e-4 : 0)), [x, y] = w2s(p[0], p[1]); j ? mx.lineTo(x, y) : mx.moveTo(x, y); }
  }
  mx.stroke();
}
function drawPathKey(k, kx, ky, on) { const q = (on ? 5 : 3.5) * DPR; mx.fillStyle = on ? '#31f1fc' : '#ffd23c'; if (k.sm) { mx.beginPath(); mx.arc(kx, ky, q * 1.15, 0, 7); mx.fill(); } else mx.fillRect(kx - q, ky - q, q * 2, q * 2); }
function pathKeyAt(px, py) {           // ключ пути на карте под курсором: камера шота, выбранный герой или предмет
  const out = [], sh = shotAt(T);
  if (sel && sel.kind === 'cam') for (const k of sh.s.tr.pos) { const o = bindOff(sh.s, 'pos', k.t, SC, sh.start); out.push([k, ...w2s(k.v[0] + o[0], k.v[1] + o[1])]); }
  if (sel && sel.kind === 'hero') { const h = hero(sel.id); if (h) for (const k of h.tr.pos) out.push([k, ...w2s(k.v[0], k.v[1])]); }
  if (sel && sel.kind === 'prop') { const p = prop(sel.id); if (p) for (const k of p.tr.pos) out.push([k, ...w2s(k.v[0], k.v[1])]); }
  let best = null, bd = 10 * DPR; for (const [k, x, y] of out) { const d = Math.hypot(x - px, y - py); if (d < bd) { bd = d; best = k; } } return best;
}
function drawMap(st) {
  const W = map.width, H = map.height; mx.fillStyle = '#15191c'; mx.fillRect(0, 0, W, H);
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
    if (s.shape === 'mesh' || s.size[2] < 0.03 && s.size[0] > 3) rect(p, s.size, s.rot, null, '#2c343a');
    else { mx.globalAlpha = s.size[2] > 2 ? 0.9 : 0.55; rect(p, s.size, s.rot, css(s.color)); mx.globalAlpha = 1; }
  }
  for (const p of SC.props) { const q = propState(p, T); if (!q) continue; rect(q, [Math.max(p.size[0], 0.08), Math.max(p.size[1], 0.08)], propRot(p, T)[2], css(p.color), sel && sel.kind === 'prop' && sel.id === p.id ? '#fff' : null); }
  const c = st.c, [cx, cy] = w2s(c.pos[0], c.pos[1]), [ax, ay] = w2s(c.aim[0], c.aim[1]);
  const ang = Math.atan2(c.aim[1] - c.pos[1], c.aim[0] - c.pos[0]), half = Math.atan(18 / c.lens), R = 6 * MV.k * DPR;
  mx.fillStyle = 'rgba(49,241,252,.07)'; mx.strokeStyle = 'rgba(49,241,252,.55)'; mx.beginPath(); mx.moveTo(cx, cy);
  mx.lineTo(cx + Math.cos(ang + half) * R, cy - Math.sin(ang + half) * R); mx.lineTo(cx + Math.cos(ang - half) * R, cy - Math.sin(ang - half) * R); mx.closePath(); mx.fill(); mx.stroke();
  mx.setLineDash([4, 4]); mx.beginPath(); mx.moveTo(cx, cy); mx.lineTo(ax, ay); mx.stroke(); mx.setLineDash([]);
  if (sel && sel.kind === 'cam' && st.sh.s.tr.pos.length > 1) {        // путь камеры
    mx.strokeStyle = 'rgba(255,210,60,.6)'; mx.beginPath();
    const cs = st.sh.s, wk = cs.tr.pos.map(k => { const o = bindOff(cs, 'pos', k.t, SC, st.sh.start); return [k, ...w2s(k.v[0] + o[0], k.v[1] + o[1])]; });
    drawPath(cs.tr.pos, t => CS(cs, t).pos);
    for (const [k, kx, ky] of wk) drawPathKey(k, kx, ky, selIn(cs.tr.pos).includes(k));
  }
  mx.fillStyle = '#31f1fc'; mx.fillRect(cx - 7 * DPR, cy - 5 * DPR, 14 * DPR, 10 * DPR);
  mx.beginPath(); mx.arc(ax, ay, 5 * DPR, 0, 7); mx.fillStyle = sel && sel.kind === 'cam' ? '#fff' : '#31f1fc'; mx.fill();
  if (sel && sel.kind === 'prop') { const p = prop(sel.id); if (p && p.tr.pos.length > 1) { mx.strokeStyle = 'rgba(255,210,60,.6)'; drawPath(p.tr.pos, t => val(p.tr.pos, t, 'vec')); const sk = selIn(p.tr.pos); for (const k of p.tr.pos) { const [kx, ky] = w2s(k.v[0], k.v[1]); drawPathKey(k, kx, ky, sk.includes(k)); } } }
  mx.font = `${11 * DPR}px sans-serif`; mx.textAlign = 'center';
  for (const h of SC.heroes) {
    const s = HS(h, T); if (!s) continue;
    const [px, py] = w2s(s.x, s.y), r = (h.kid ? 0.17 : 0.23) * MV.k * DPR, a = s.r * Math.PI / 180;
    const isSel = sel && sel.kind === 'hero' && sel.id === h.id;
    if (isSel) {
      mx.strokeStyle = 'rgba(255,210,60,.6)'; drawPath(h.tr.pos, t => val(h.tr.pos, t, 'vec'));
      { const sk = selIn(h.tr.pos); for (const k of h.tr.pos) { const [kx, ky] = w2s(k.v[0], k.v[1]); drawPathKey(k, kx, ky, sk.includes(k)); } }
    }
    if (isSel && s.look) { const [lx, ly] = w2s(s.look[0], s.look[1]); mx.strokeStyle = 'rgba(255,255,255,.55)'; mx.setLineDash([4 * DPR, 4 * DPR]); mx.beginPath(); mx.moveTo(px, py); mx.lineTo(lx, ly); mx.stroke(); mx.setLineDash([]);
      if (lookMode(h) === 'pt') { mx.beginPath(); mx.arc(lx, ly, 5 * DPR, 0, 7); mx.fillStyle = '#ffd23c'; mx.fill(); mx.strokeStyle = '#000a'; mx.stroke(); } }
    mx.beginPath(); mx.arc(px, py, r, 0, 7); mx.fillStyle = css(h.color); mx.fill();
    mx.lineWidth = (isSel ? 3 : 1) * DPR; mx.strokeStyle = isSel ? '#fff' : '#0008'; mx.stroke(); mx.lineWidth = 1;
    mx.strokeStyle = '#fff'; mx.beginPath(); mx.moveTo(px, py); mx.lineTo(px + Math.cos(a) * r * 1.5, py - Math.sin(a) * r * 1.5); mx.stroke();
    mx.fillStyle = '#cfd5da'; mx.fillText(h.id + (s.m === 'sit' ? ' · сидит' : ''), px, py - r - 4 * DPR);
  }
}
// ---------- вид сбоку: та же сцена в разрезе, по вертикали — высота ----------
const sd = $('side2'), sx = sd.getContext('2d');
let SV = { a: 0, cz: 1.2 };          // a: 0 — спереди (по горизонтали X), 1 — сбоку (по горизонтали Y)
const sc0 = () => SV.a ? MV.cy : MV.cx;
const v2s = (hv, z) => [sd.width / 2 + (hv - sc0()) * MV.k * DPR, sd.height / 2 - (z - SV.cz) * MV.k * DPR];
const s2v = (px, py) => [sc0() + (px * DPR - sd.width / 2) / (MV.k * DPR), SV.cz - (py * DPR - sd.height / 2) / (MV.k * DPR)];
function drawSide(st) {
  const W = sd.width, H = sd.height, a = SV.a, K = MV.k * DPR; sx.fillStyle = '#13171a'; sx.fillRect(0, 0, W, H);
  const box = (hv, z, w, hh, fill, stroke) => { const [px, py] = v2s(hv, z); if (fill) { sx.fillStyle = fill; sx.fillRect(px - w * K / 2, py - hh * K / 2, w * K, hh * K); } if (stroke) { sx.strokeStyle = stroke; sx.strokeRect(px - w * K / 2, py - hh * K / 2, w * K, hh * K); } };
  for (const [s, m] of M.statics) {
    if (s.size[2] < 0.03 && s.size[0] > 3) continue;
    const p = [m.position.x, -m.position.z, m.position.y], q = Math.abs(Math.sin((s.rot || 0) * Math.PI / 180)) > 0.7 ? 1 - a : a;
    sx.globalAlpha = s.size[2] > 2 ? 0.22 : 0.5; box(p[a], p[2], s.size[q], s.size[2], css(s.color)); sx.globalAlpha = 1;
  }
  const [, fy] = v2s(0, 0); sx.strokeStyle = '#3a444c'; sx.beginPath(); sx.moveTo(0, fy); sx.lineTo(W, fy); sx.stroke();
  for (const h of SC.heroes) {
    const s = HS(h, T); if (!s) continue; const w = h.kid ? 0.34 : 0.46, hs = h.kid ? 0.18 : 0.23, on = sel && sel.kind === 'hero' && sel.id === h.id;
    box([s.x, s.y][a], s.base + s.hgt / 2, w, s.hgt, css(h.color), on ? '#fff' : null); box([s.x, s.y][a], s.base + s.hgt + (h.kid ? 0.11 : 0.14), hs, hs * 1.1, '#c7bdb3');
  }
  for (const p of SC.props) { const q = propState(p, T); if (!q) continue; box(q[a], q[2], Math.max(p.size[a], 0.05), Math.max(p.size[2], 0.05), css(p.color), sel && sel.kind === 'prop' && sel.id === p.id ? '#fff' : '#0006'); }
  const c = st.c, [cx, cy] = v2s(c.pos[a], c.pos[2]), [ax, ay] = v2s(c.aim[a], c.aim[2]);
  sx.strokeStyle = 'rgba(49,241,252,.55)'; sx.setLineDash([4, 4]); sx.beginPath(); sx.moveTo(cx, cy); sx.lineTo(ax, ay); sx.stroke(); sx.setLineDash([]);
  sx.fillStyle = '#31f1fc'; sx.fillRect(cx - 7 * DPR, cy - 5 * DPR, 14 * DPR, 10 * DPR);
  sx.beginPath(); sx.arc(ax, ay, 5 * DPR, 0, 7); sx.fillStyle = sel && sel.kind === 'cam' ? '#fff' : '#31f1fc'; sx.fill();
}
function sideHit(px, py) {
  const [hv, z] = s2v(px, py), tol = 12 / MV.k, a = SV.a, sh = shotAt(T), c = CS(sh.s, sh.ts);
  if (Math.hypot(hv - c.aim[a], z - c.aim[2]) < tol) return { kind: 'cam', part: 'aim' };
  if (Math.hypot(hv - c.pos[a], z - c.pos[2]) < tol * 1.2) return { kind: 'cam', part: 'pos' };
  for (const p of SC.props) { const q = propState(p, T); if (q && Math.abs(hv - q[a]) < Math.max(0.08, p.size[a] / 2) && Math.abs(z - q[2]) < Math.max(0.08, p.size[2] / 2)) return { kind: 'prop', id: p.id }; }
  for (const h of SC.heroes) { const s = HS(h, T); if (s && Math.abs(hv - [s.x, s.y][a]) < 0.25 && z > 0 && z < s.base + s.hgt + 0.3) return { kind: 'hero', id: h.id }; }
  return null;
}
sd.addEventListener('contextmenu', e => e.preventDefault());
sd.addEventListener('mousedown', e => {
  const [px, py] = mpos(e, sd);
  if (e.button !== 0) { drag = { span: [px, py, sc0(), SV.cz] }; return; }
  const h = sideHit(px, py); if (!h) return;
  if (h.kind === 'cam') { sel = { kind: 'cam', part: h.part }; selKey = null; drag = { scam: h.part, moved: false }; }
  else { if (!sel || sel.kind !== h.kind || sel.id !== h.id) selKey = null; sel = { kind: h.kind, id: h.id }; drag = { sobj: h, moved: false }; }
  drawList(); drawInsp(); frame();
});
sd.addEventListener('wheel', e => { e.preventDefault(); MV.k = clamp(MV.k * (e.deltaY < 0 ? 1.15 : 0.87), 12, 400); frame(); }, { passive: false });
let VIEW = 'top';
function setView(v) {
  VIEW = v; if (v !== 'top') SV.a = v === 'side' ? 1 : 0;
  $('pTop').style.display = v === 'top' ? '' : 'none'; $('pSide').style.display = v === 'top' ? 'none' : '';
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v)); resize();
}
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => setView(b.dataset.view));
function resetView() { const sh = shotAt(T), c = CS(sh.s, sh.ts); MV.k = 70; MV.cx = (c.pos[0] + c.aim[0]) / 2; MV.cy = (c.pos[1] + c.aim[1]) / 2; SV.cz = 1.2; frame(); }
$('bHome').onclick = resetView;

function hit(px, py) {
  const [wx, wy] = s2w(px, py), tol = 12 / MV.k, sh = shotAt(T), c = CS(sh.s, sh.ts);
  if (Math.hypot(wx - c.aim[0], wy - c.aim[1]) < tol) return { kind: 'cam', part: 'aim' };
  if (Math.hypot(wx - c.pos[0], wy - c.pos[1]) < tol * 1.2) return { kind: 'cam', part: 'pos' };
  if (sel && sel.kind === 'hero') { const h = hero(sel.id), s = h && HS(h, T); if (s && s.look && lookMode(h) === 'pt' && Math.hypot(wx - s.look[0], wy - s.look[1]) < tol) return { kind: 'look', id: h.id }; }
  for (const h of SC.heroes) { const s = HS(h, T); if (s && Math.hypot(wx - s.x, wy - s.y) < 0.28) return { kind: 'hero', id: h.id }; }
  for (const p of SC.props) { const q = propState(p, T); if (q && Math.abs(wx - q[0]) < Math.max(0.1, p.size[0] / 2) && Math.abs(wy - q[1]) < Math.max(0.1, p.size[1] / 2)) return { kind: 'prop', id: p.id }; }
  return null;
}

// ---------- правки ----------
const redo = [];
function push() { undo.push(JSON.stringify(SC)); if (undo.length > 60) undo.shift(); redo.length = 0; }
function saveLocal() { try { localStorage.setItem('valpod_animatik', JSON.stringify(SC)); } catch (e) { } fileDirty(); }
// Сцена может быть связана с файлом на диске: правки сразу пишутся в него, а если файл изменили снаружи
// (например, Claude поправил JSON), сцена перечитывается сама.
let FH = null, fhMod = 0, fhTimer = 0, fhBusy = false;
function fileDirty() { if (!FH) return; clearTimeout(fhTimer); fhTimer = setTimeout(fileWrite, 700); }
async function fileWrite() {
  if (!FH || fhBusy) return; fhBusy = true;
  try { const w = await FH.createWritable(); await w.write(JSON.stringify(SC)); await w.close(); fhMod = (await FH.getFile()).lastModified; fileLabel(''); }
  catch (e) { fileLabel(' — не удалось записать'); }
  fhBusy = false;
}
function fileLabel(x) { $('fname').textContent = FH ? '⛓ ' + FH.name + x : ''; }
setInterval(async () => {
  if (!FH || fhBusy || drag || modal || playing || GDR) return;
  try {
    const f = await FH.getFile(); if (f.lastModified <= fhMod) return;
    const sc = JSON.parse(await f.text()); if (!sc.shots || !sc.shots.length) return;
    fhMod = f.lastModified; const t = T, keep = sel; push(); SC = ensureSW(migrate(sc)); selKey = null; rebuild();
    sel = keep && (keep.kind === 'cam' || (keep.kind === 'hero' ? hero(keep.id) : prop(keep.id))) ? keep : null;
    T = Math.min(t, total() - 1 / FPS); lastShot = -1; try { localStorage.setItem('valpod_animatik', JSON.stringify(SC)); } catch (e) { }
    drawList(); drawInsp(); frame(); toast('Сцена обновлена из файла');
  } catch (e) { }
}, 1500);
function toast(t) { if (modal) return; const m = $('modal'); m.textContent = t; m.style.display = 'block'; setTimeout(() => { if (!modal) m.style.display = 'none'; }, 2200); }
function changed(struct) { if (struct) rebuild(); saveLocal(); drawInsp(); frame(); }
const sortT = keys => keys.sort((a, b) => a.t - b.t);
const findKey = (keys, t) => keys.find(k => Math.abs(k.t - t) < 0.5 / FPS);
// Правило как в After Effects: у параметра без анимации (0–1 ключ) правится само значение,
// у анимированного — ставится или меняется ключ в текущем кадре. force — поставить ключ в любом случае.
// Секундомер ⏱ параметра: o.sw[имя] — включён ли. Пока выключен, у параметра одно значение на весь ролик.
const STEP = { pose: 1, vis: 1, lookTo: 1 };
function ensureSW(sc) { for (const o of [...sc.heroes, ...sc.props, ...sc.shots]) { o.sw = o.sw || {}; for (const n in o.tr) if (o.sw[n] === undefined) o.sw[n] = STEP[n] || o.tr[n].length > 1 ? 1 : 0; } return sc; }
function owner(keys) { for (const o of [...SC.heroes, ...SC.props, ...SC.shots]) for (const n in o.tr) if (o.tr[n] === keys) return [o, n]; return null; }
const isOn = keys => { const w = owner(keys); return !!(w && w[0].sw && w[0].sw[w[1]]); };
// Если на таймлайне выделены ключи этого параметра, правка идёт в них, а не в текущий кадр:
// при перетаскивании — сдвигом на столько же, насколько сдвинули объект; при выборе значения — само значение.
const REL = new Map();
function selIn(keys) {
  const sum = selKey && selKey.sum !== undefined; if (!multi.size && !sum) return []; const o = selObj(); if (!o) return [];
  let own = false; for (const n in o.tr) if (o.tr[n] === keys) own = true; if (!own) return [];
  return keys.filter(k => multi.has(k) || (sum && Math.abs(k.t - selKey.sum) < 1e-4));
}
function selTimes() { const o = selObj(), out = new Set(); if (o) for (const n in o.tr) for (const k of selIn(o.tr[n])) out.add(R3(k.t + o.off)); return [...out].sort((a, b) => a - b); }
function setVal(keys, t, v, force) {
  if (!force) {
    const ks = selIn(keys);
    if (ks.length) {
      if ((drag || modal) && typeof v !== 'string') {
        const last = REL.has(keys) ? REL.get(keys) : val(keys, t, Array.isArray(v) ? 'vec' : 'num', v); REL.set(keys, Array.isArray(v) ? v.slice() : v);
        for (const k of ks) k.v = Array.isArray(v) ? k.v.map((x, i) => R3(x + v[i] - last[i])) : R3(k.v + v - last);
      } else for (const k of ks) k.v = Array.isArray(v) ? v.slice() : v;
      return ks[0];
    }
  }
  let k = findKey(keys, t);
  if (force) { const w = owner(keys); if (w) (w[0].sw = w[0].sw || {})[w[1]] = 1; }
  if (!k && !force && !isOn(keys)) k = keys[0];
  if (!k) { k = { t: R3(snap(t)), v }; keys.push(k); sortT(keys); }
  k.v = v; return k;
}
function walk(h, wx, wy) {
  push();
  const st = HS(h, T);
  if (!st) { setVal(h.tr.pose, T, 'stand', true); setVal(h.tr.pos, T, [R3(wx), R3(wy)], true); return changed(); }
  if (st.m !== 'stand') setVal(h.tr.pose, T, 'stand', true);
  const d = Math.hypot(wx - st.x, wy - st.y), t1 = R3(snap(T + Math.max(0.4, d / WALK)));
  const k0 = setVal(h.tr.pos, T, [R3(st.x), R3(st.y)], true); delete k0.e;
  h.tr.pos = h.tr.pos.filter(k => k === k0 || k.t < T || k.t > t1 + 1e-6);       // новый путь заменяет ключи на отрезке
  h.tr.pos.push({ t: t1, v: [R3(wx), R3(wy)] }); sortT(h.tr.pos);
  T = Math.min(t1, total() - 1 / FPS); changed();
}
function ripple(t0, dt) {            // сдвинуть всё, что позже t0
  const mv = ks => { for (const k of ks || []) if (k.t >= t0 - 1e-6) k.t = R3(k.t + dt); };
  for (const o of [...SC.heroes, ...SC.props]) for (const n in o.tr) mv(o.tr[n]);
  for (const s of SC.statics) { mv(s.keys); mv(s.ckeys); }
  for (const q of SC.subs || []) if (q.t >= t0 - 1e-6) q.t = R3(q.t + dt);          // титры едут вместе с действием
  if (SC.io) { if (SC.io.a >= t0 - 1e-6) SC.io.a = R6(SC.io.a + dt); if (SC.io.b > t0 + 1e-6) SC.io.b = R6(SC.io.b + dt); }
}
function sumTimes(tr, sw) { const s = new Set(); for (const n in tr) if (!sw || sw[n]) for (const k of tr[n]) s.add(R3(k.t)); return [...s].sort((a, b) => a - b); }
function curKey() {                  // выбранный ключ дорожки
  const o = selObj(); if (!o || !selKey || selKey.tr === undefined) return null;
  const k = o.tr[selKey.tr] && o.tr[selKey.tr][selKey.i]; return k ? { o, k, keys: o.tr[selKey.tr], def: TRACKS[o.kind].find(d => d[0] === selKey.tr) } : null;
}

// ---------- список и инспектор ----------
function drawList() {
  const ul = $('list'); ul.innerHTML = '';
  const add = (kind, id, label, color) => {
    const li = document.createElement('li'); li.innerHTML = `<i style="background:${color}"></i>${label}`;
    if (sel && sel.kind === kind && sel.id === id) li.className = 'sel';
    li.onclick = () => { sel = { kind, id }; selKey = null; drawList(); drawInsp(); frame(); }; ul.appendChild(li);
  };
  add('cam', undefined, 'Камера шота', '#31f1fc');
  for (const h of SC.heroes) add('hero', h.id, h.id, css(h.color));
  for (const p of SC.props) add('prop', p.id, p.id, css(p.color));
}
const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
function drawInsp() {
  if (selClip && (selClip.kind === 'sub' ? SC.subs : SC.audio)[selClip.i]) return drawClipInsp();
  const el = $('insp'), sh = shotAt(T), s = sh.s; let html = '';
  const kb = (n, keys, t) => { const on = isOn(keys); return `<button class="kbtn ${on ? 'on' : ''}" data-sw="${n}" title="Секундомер: анимировать параметр. Пока включён, любое изменение ставит ключ в текущем кадре">⏱</button>` + (on ? `<button class="kbtn ${findKey(keys, t) ? 'on' : ''}" data-key="${n}" title="Поставить или убрать ключ в текущем кадре">◆</button>` : ''); };
  html += `<h3>Шот ${esc(s.id)}</h3>
    <div class="row"><label>Номер</label><input type="text" id="iId" value="${esc(s.id)}" style="width:70px"><label style="min-width:0">сек</label><input type="number" id="iDur" step="0.1" min="0.5" value="${s.dur}"></div>
    <div class="row"><textarea id="iAct" rows="2" placeholder="Заметка к шоту">${esc(s.act)}</textarea></div>
    <div class="row"><button id="iDelShot">Удалить шот</button></div>`;
  if (sel && sel.kind === 'cam') {
    const c = CS(s, sh.ts);
    const opt = (v, n, cur) => `<option value="${esc(String(v))}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(n)}</option>`;
    const refs = [...SC.heroes.map(h => ['hero:' + h.id, h.id]), ...SC.props.map(p => ['prop:' + p.id, p.id])], bd = s.bind || {}, ln = Math.round(c.lens);
    html += `<h3>Камера</h3><div class="row"><button id="cCopy" title="Место, цель и объектив камеры в текущем кадре. Cmd+C">Копировать положение</button><button id="cPaste" ${CCLIP ? '' : 'disabled'} title="Поставить камеру этого шота так же. Cmd+V">Вставить${CCLIP ? ' из ' + esc(CCLIP.id) : ''}</button></div>` + frameHTML((s.bind && s.bind.aim) || (s.fr && s.fr.ref), true) + `
      <div class="row"><label>Объектив</label><select id="cLs">${LENSES.includes(ln) ? '' : opt(ln, ln + ' мм', ln)}${LENSES.map(v => opt(v, v + ' мм', ln)).join('')}</select>${kb('lens', s.tr.lens, sh.ts)}</div>
      <div class="row"><label>Движение</label><select id="cMove">${opt('', '— типовое —', '')}${MOVES.map((n, i) => opt(i, n, '')).join('')}</select></div>
      <div class="row"><label>Позиция</label>${kb('pos', s.tr.pos, sh.ts)}<select id="cBPos" title="Камера едет вместе с объектом">${opt('', 'свободна', bd.pos || '')}${refs.map(([v, n]) => opt(v, 'едет за: ' + n, bd.pos || '')).join('')}</select></div>
      <div class="row"><label>Цель</label>${kb('aim', s.tr.aim, sh.ts)}<span class="dim">${bd.aim ? 'следит за: ' + esc(bd.aim.slice(bd.aim.indexOf(':') + 1)) : 'свободна'}</span></div>
      <details id="cFine" ${drawInsp.fine ? 'open' : ''}><summary class="dim">Точно</summary>
      <div class="row"><label>Высота камеры</label><input type="number" id="cZ" step="0.05" value="${R3(c.pos[2])}"></div>
      <div class="row"><label>Высота цели</label><input type="number" id="cAZ" step="0.05" value="${R3(c.aim[2])}"></div>
      <div class="row"><label>Объектив, мм</label><input type="number" id="cL" step="1" value="${ln}"></div></details>`;
  } else if (sel && sel.kind === 'hero') {
    const h = hero(sel.id), st = HS(h, T);
    html += `<h3>${esc(h.id)}</h3>
      <div class="row"><button data-mode="stand" class="${st && st.m === 'stand' ? 'on' : ''}">Стоит</button><button data-mode="sit" class="${st && st.m === 'sit' ? 'on' : ''}">Сидит</button><button data-mode="off" class="${!st ? 'on' : ''}">Нет в кадре</button></div>
      <div class="row"><label>Позиция</label>${kb('pos', h.tr.pos, T)}<span class="dim">двигай на карте</span></div>
      <div class="row"><label>Поворот</label><input type="number" id="hR" step="5" value="${st ? Math.round(st.r) : 0}">${kb('rot', h.tr.rot, T)}${h.tr.rot.length ? '<button id="hAuto" class="kbtn" title="Убрать ключи поворота: персонаж сам поворачивается по ходу">авто</button>' : '<span class="dim">авто по ходу</span>'}</div>
      <div class="row"><label>Взгляд</label>${(() => { const m = lookMode(h), o = (v, n) => `<option value="${esc(v)}" ${v === m ? 'selected' : ''}>${esc(n)}</option>`; return `<select id="hLook">${o('none', 'прямо')}${o('pt', 'в точку')}${o('cam', 'в камеру')}${SC.heroes.filter(q => q !== h).map(q => o('hero:' + q.id, 'на: ' + q.id)).join('')}${SC.props.map(q => o('prop:' + q.id, 'на: ' + q.id)).join('')}</select>` + (m === 'pt' ? kb('look', h.tr.look, T) : ''); })()}</div>
      ${lookMode(h) === 'pt' ? `<div class="row"><label>Высота взгляда</label><input type="number" id="hLZ" step="0.05" value="${R3(val(h.tr.look, T, 'vec', [0, 0, 1.5])[2])}"><span class="dim">точку тяни на карте</span></div>` : ''}
      ${lookMode(h) === 'none' ? `<div class="row"><label>Голова, °</label><input type="number" id="hH" step="5" value="${st ? Math.round(st.head) : 0}">${kb('head', h.tr.head, T)}</div>
      <div class="row"><label title="Вверх-вниз: плюс — поднять голову, минус — опустить">Наклон, °</label><input type="number" id="hTl" step="5" min="-60" max="60" value="${st ? Math.round(st.pitch || 0) : 0}">${kb('tilt', h.tr.tilt || (h.tr.tilt = []), T)}</div>` : ''}
      <div class="row"><label>Корпус</label><select id="hTurn"><option value="">развернуть к…</option>${st && st.look ? '<option value="look">туда, куда смотрит</option>' : ''}<option value="cam">к камере</option>${SC.heroes.filter(q => q !== h).map(q => `<option value="hero:${esc(q.id)}">к: ${esc(q.id)}</option>`).join('')}${SC.props.map(q => `<option value="prop:${esc(q.id)}">к: ${esc(q.id)}</option>`).join('')}</select></div>
      <div class="row"><label>Цвет</label><input type="color" id="hC" value="#${h.color.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}"><label style="min-width:0">Рост, м</label><input type="number" id="hHt" step="0.05" min="0.5" max="2.3" value="${R3(heroH(h))}" style="width:64px"></div>
      <h3>Камера на героя</h3>${frameHTML('hero:' + h.id, false)}
      <div class="row"><button id="hDel">Удалить персонажа</button></div>`;
  } else if (sel && sel.kind === 'prop') {
    const p = prop(sel.id), q = val(p.tr.pos, T, 'vec', [0, 0, 0.8]), on = step(p.tr.vis, T, 1), r = propRot(p, T);
    const nums = (pre, arr, st) => ['X', 'Y', 'Z'].map((a, i) => `<input type="number" class="n3" data-${pre}="${i}" step="${st}" value="${R3(arr[i])}" title="${a}">`).join('');
    html += `<h3>${esc(p.id)}</h3>
      <div class="row"><button data-vis="1" class="${on ? 'on' : ''}">В кадре</button><button data-vis="0" class="${on ? '' : 'on'}">Убран</button></div>
      <div class="row"><label>Позиция</label>${nums('pp', q, 0.05)}${kb('pos', p.tr.pos, T)}</div>
      <div class="row"><label>Поворот</label>${nums('pr', r, 5)}${kb('rot', p.tr.rot || [], T)}</div>
      <div class="row"><label>Размер</label>${nums('ps', p.size, 0.05)}</div>
      <div class="row"><label>Форма</label>${[['box', 'Брусок'], ['cyl', 'Цилиндр'], ['sph', 'Шар']].map(([v, n]) => `<button data-shape="${v}" class="${(p.shape || 'box') === v ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="row"><label>Цвет</label><input type="color" id="pC" value="#${p.color.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}"></div>
      <h3>Камера на предмет</h3>${frameHTML('prop:' + p.id, false)}
      <div class="row"><button id="pDel">Удалить предмет</button></div>
      <div class="dim">G — двигать, R — вращать, S — размер; затем X, Y или Z — по одной оси.</div>`;
  }
  if (sel) html += '<div class="dim" style="margin-top:6px">⏱ включает анимацию параметра: дальше любое его изменение само ставит ключ в текущем кадре. ◆ — поставить или убрать ключ вручную.</div>';
  {
  }
  const ck = curKey();
  if (ck && ck.def[2] !== 'step') {
    const last = ck.keys.indexOf(ck.k) === ck.keys.length - 1;
    html += `<h3>Кривая ключа · ${ck.def[1]}</h3>` + (last ? '<div class="dim">Это последний ключ параметра — после него движения нет.</div>'
      : `<div class="row"><button data-kt="lin" title="Линейная интерполяция">◆ Линейно</button><button data-kt="bez" title="Безье">⧗ Безье</button><button data-kt="auto" title="Авто-Безье: проходит ключ без остановки">● Авто</button><button data-kt="hold" title="Скачок">■ Скачок</button></div>
<div class="row" id="infRow"><label>Влияние</label>вход <input type="number" class="n3" id="iIn" min="0.1" max="100" step="1">выход <input type="number" class="n3" id="iOut" min="0.1" max="100" step="1">%</div>
<canvas id="curve" width="230" height="150"></canvas><div class="dim" id="curveName"></div>
<div class="dim" style="margin-top:6px">Шаблоны: вход / выход, %</div><div id="presets">${PRESETS.map(([n], i) => `<div data-preset="${i}"><canvas width="52" height="28" data-thumb="${i}"></canvas><span>${n}</span></div>`).join('')}</div>`);
  } else if (ck) html += `<h3>Ключ · ${ck.def[1]}</h3><div class="dim">У этого параметра значение меняется скачком.</div>`;
  el.innerHTML = html;
  const on = (id, ev, fn) => { const e = $(id); if (e) e.addEventListener(ev, fn); };
  on('iId', 'change', e => { push(); s.id = e.target.value; changed(); });
  on('iAct', 'change', e => { push(); s.act = e.target.value; changed(); });
  on('iDur', 'change', e => { const d = Math.max(0.5, +e.target.value); push(); ripple(sh.start + s.dur, d - s.dur); s.dur = R3(d); changed(); });
  on('iDelShot', 'click', () => { if (SC.shots.length < 2) return; push(); ripple(sh.start + s.dur, -s.dur); SC.shots.splice(sh.i, 1); T = Math.min(T, total() - 1 / FPS); changed(); });
  const camSet = (n, fn) => { push(); if (n === 'lens') { setVal(s.tr.lens, sh.ts, fn(val(s.tr.lens, sh.ts, 'num'))); if (s.fr && s.fr.size !== null && s.fr.size !== undefined) frameOn({ ...s.fr }); } else camPut(s, n, sh.ts, fn(CS(s, sh.ts)[n].slice())); changed(); };
  frameBind(el, sel && sel.kind === 'cam' ? (s.bind && s.bind.aim) || (s.fr && s.fr.ref) : sel && sel.kind === 'hero' ? 'hero:' + sel.id : sel && sel.kind === 'prop' ? 'prop:' + sel.id : null);
  on('cLs', 'change', e => camSet('lens', () => +e.target.value));
  on('cMove', 'change', e => { if (e.target.value === '') return; push(); camMove(s, +e.target.value); selKey = null; changed(); });
  on('cCopy', 'click', copyCam);
  on('cPaste', 'click', pasteCam);
  on('cBPos', 'change', e => { push(); setBind(s, 'pos', e.target.value); changed(); });
  on('cFine', 'toggle', e => { drawInsp.fine = e.target.open; });
  on('cZ', 'change', e => camSet('pos', v => (v[2] = +e.target.value, v)));
  on('cAZ', 'change', e => { push(); aimManual(s); const v = CS(s, sh.ts).aim.slice(); v[2] = +e.target.value; camPut(s, 'aim', sh.ts, v); changed(); });
  on('cL', 'change', e => camSet('lens', () => Math.max(8, +e.target.value)));
  el.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
    push(); const h = hero(sel.id), m = b.dataset.mode;
    if (m !== 'off' && !h.tr.pos.length) setVal(h.tr.pos, T, [R3(MV.cx), R3(MV.cy)], true);
    setVal(h.tr.pose, T, m, true); changed();
  });
  el.querySelectorAll('[data-vis]').forEach(b => b.onclick = () => { push(); setVal(prop(sel.id).tr.vis, T, +b.dataset.vis, true); changed(); });
  el.querySelectorAll('[data-sw]').forEach(b => b.onclick = () => {        // ⏱ включить или выключить анимацию параметра
    push(); const o = selObj(), n = b.dataset.sw, t = T - o.off, def = TRACKS[o.kind].find(d => d[0] === n); o.own.sw = o.own.sw || {};
    if (o.tr[n] === undefined) o.tr[n] = [];
    const cur = n === 'rot' && o.kind === 'hero' ? (HS(o.o, T) || { r: 0 }).r : val(o.tr[n], t, def[2], n === 'head' ? 0 : n === 'rot' ? [0, 0, 0] : undefined);
    const v = Array.isArray(cur) ? cur.map(R3) : Math.round(cur);
    if (o.own.sw[n]) { o.own.sw[n] = 0; o.tr[n].length = 0; o.tr[n].push({ t: 0, v }); selKey = null; }
    else { o.own.sw[n] = 1; if (o.tr[n].length === 1) o.tr[n][0].t = R3(snap(t)); else setVal(o.tr[n], t, v, true); selKey = { tr: n, i: o.tr[n].indexOf(findKey(o.tr[n], t)) }; }
    changed();
  });
  on('hAuto', 'click', () => { push(); const h = hero(sel.id); h.tr.rot.length = 0; h.sw.rot = 0; selKey = null; changed(); });
  el.querySelectorAll('[data-key]').forEach(b => b.onclick = () => {       // ◆ поставить или убрать ключ в текущем кадре
    push(); const o = selObj(), n = b.dataset.key, keys = o.tr[n], t = T - o.off, ex = findKey(keys, t), def = TRACKS[o.kind].find(d => d[0] === n);
    if (ex) { if (keys.length > 1 || (o.kind === 'hero' && n !== 'pos')) { keys.splice(keys.indexOf(ex), 1); selKey = null; } }
    else { const v = n === 'rot' ? HS(o.o, T).r : val(keys, t, def[2], n === 'head' ? 0 : undefined); setVal(keys, t, Array.isArray(v) ? v.map(R3) : Math.round(v), true); selKey = { tr: n, i: keys.indexOf(findKey(keys, t)) }; }
    changed();
  });
  on('hR', 'change', e => { push(); setVal(hero(sel.id).tr.rot, T, +e.target.value); changed(); });
  on('hH', 'change', e => { push(); setVal(hero(sel.id).tr.head, T, +e.target.value); changed(); });
  on('hTl', 'change', e => { push(); const h = hero(sel.id); h.tr.tilt = h.tr.tilt || []; setVal(h.tr.tilt, T, clamp(Math.round(+e.target.value || 0), -60, 60)); changed(); });
  on('hC', 'change', e => { push(); const v = e.target.value; hero(sel.id).color = [1, 3, 5].map(i => R3(parseInt(v.substr(i, 2), 16) / 255)); changed(true); });
  on('hLook', 'change', e => { push(); setLook(hero(sel.id), e.target.value); changed(); });
  on('hLZ', 'change', e => { push(); const h = hero(sel.id), v = val(h.tr.look, T, 'vec', [0, 0, 1.5]).slice(); v[2] = R3(+e.target.value || 0); setVal(h.tr.look, T, v); changed(); });
  on('hTurn', 'change', e => { if (!e.target.value) return; push(); if (turnTo(hero(sel.id), e.target.value) === false) undo.pop(); changed(); });
  on('hHt', 'change', e => { push(); const h = hero(sel.id), v = clamp(+e.target.value || 1.68, 0.5, 2.3); h.h = R3(v); h.kid = v < 1.4; changed(true); });
  on('hDel', 'click', () => { push(); SC.heroes = SC.heroes.filter(h => h.id !== sel.id); sel = null; selKey = null; changed(true); });
  el.querySelectorAll('[data-pp]').forEach(b => b.onchange = () => { push(); const p = prop(sel.id), q = val(p.tr.pos, T, 'vec', [MV.cx, MV.cy, 0.8]).slice(); q[+b.dataset.pp] = +b.value; setVal(p.tr.pos, T, q); changed(); });
  el.querySelectorAll('[data-pr]').forEach(b => b.onchange = () => { push(); const p = prop(sel.id); p.tr.rot = p.tr.rot || []; const q = propRot(p, T).slice(); q[+b.dataset.pr] = +b.value; setVal(p.tr.rot, T, q); changed(); });
  el.querySelectorAll('[data-ps]').forEach(b => b.onchange = () => { push(); prop(sel.id).size[+b.dataset.ps] = Math.max(0.005, +b.value); changed(true); });
  el.querySelectorAll('[data-shape]').forEach(b => b.onclick = () => { push(); prop(sel.id).shape = b.dataset.shape; changed(true); });
  on('pC', 'change', e => { push(); const v = e.target.value; prop(sel.id).color = [1, 3, 5].map(i => R3(parseInt(v.substr(i, 2), 16) / 255)); changed(true); });
  on('pDel', 'click', () => { push(); SC.props = SC.props.filter(p => p.id !== sel.id); sel = null; selKey = null; changed(true); });
  if ($('curve')) curveUI(ck);
}
function camMove(s, type) {          // типовые движения: два ключа от текущей рамки
  const a = CS(s, 0), b = { pos: a.pos.slice(), aim: a.aim.slice() };
  const dir = a.aim.map((x, i) => x - a.pos[i]), hl = Math.hypot(dir[0], dir[1]) || 1, right = [dir[1] / hl, -dir[0] / hl];
  const shift = k => { for (const o of [b.pos, b.aim]) { o[0] += right[0] * k; o[1] += right[1] * k; } };
  const orbit = deg => { const r = deg * Math.PI / 180, vx = a.pos[0] - a.aim[0], vy = a.pos[1] - a.aim[1]; b.pos[0] = a.aim[0] + vx * Math.cos(r) - vy * Math.sin(r); b.pos[1] = a.aim[1] + vx * Math.sin(r) + vy * Math.cos(r); };
  if (type === 1) b.pos = a.pos.map((x, i) => x + dir[i] * 0.3);
  if (type === 2) b.pos = a.pos.map((x, i) => x - dir[i] * 0.35);
  if (type === 3) shift(-0.5); if (type === 4) shift(0.5);
  if (type === 5) b.pos[2] += 0.6; if (type === 6) b.pos[2] = Math.max(0.15, b.pos[2] - 0.6);
  if (type === 7) orbit(35); if (type === 8) orbit(-35);
  const two = (x, y) => type === 0 || x.every((q, i) => Math.abs(q - y[i]) < 1e-4) ? [{ t: 0, v: x.map(R3) }] : [{ t: 0, v: x.map(R3) }, { t: s.dur, v: y.map(R3) }];
  s.tr.pos = two(a.pos, b.pos); s.tr.aim = two(a.aim, b.aim); for (const n of ['pos', 'aim']) for (const k of s.tr[n]) k.v = toRaw(s, n, k.t, k.v); s.tr.lens = [{ t: 0, v: Math.round(a.lens) }];
  s.sw = { pos: s.tr.pos.length > 1 ? 1 : 0, aim: s.tr.aim.length > 1 ? 1 : 0, lens: 0 };
}

// ---------- редактор кривой ключа ----------
function drawCurve(cv, e, pad, handles) {
  if (e === 'auto') { e = [0.3, 0.3, 0.7, 0.7]; handles = false; }
  const x = cv.getContext('2d'), W = cv.width, H = cv.height, w = W - pad * 2, h = H - pad * 2;
  const X = u => pad + u * w, Y = v => H - pad - v * h * 0.62 - h * 0.19;       // запас сверху и снизу под перелёт
  x.clearRect(0, 0, W, H); x.fillStyle = '#14181b'; x.fillRect(0, 0, W, H);
  if (handles) { x.strokeStyle = '#2a3036'; x.strokeRect(X(0), Y(1), w, Y(0) - Y(1)); }
  x.strokeStyle = '#ffd23c'; x.lineWidth = handles ? 2 : 1.5; x.beginPath();
  if (e === 'hold') { x.moveTo(X(0), Y(0)); x.lineTo(X(1), Y(0)); x.lineTo(X(1), Y(1)); }
  else for (let i = 0; i <= 40; i++) { const u = i / 40, v = bez(e, u); i ? x.lineTo(X(u), Y(v)) : x.moveTo(X(u), Y(v)); }
  x.stroke(); x.lineWidth = 1;
  if (handles && e !== 'hold') {
    x.strokeStyle = '#31f1fc'; x.fillStyle = '#31f1fc';
    for (const [px, py, qx, qy] of [[0, 0, e[0], e[1]], [1, 1, e[2], e[3]]]) { x.beginPath(); x.moveTo(X(px), Y(py)); x.lineTo(X(qx), Y(qy)); x.stroke(); x.beginPath(); x.arc(X(qx), Y(qy), 6, 0, 7); x.fill(); }
  }
  return { w, h, pad };
}
function drawSpeed(cv, e, lw) {
  const x = cv.getContext('2d'), W = cv.width, H = cv.height, p = 3; x.clearRect(0, 0, W, H); x.strokeStyle = '#4f8df5'; x.lineWidth = lw || 1.5; x.beginPath();
  if (e === 'hold') { x.moveTo(p, H - p); x.lineTo(W - p, H - p); x.lineTo(W - p, p); x.stroke(); return; }
  const n = 80, v = []; for (let i = 0; i < n; i++) v.push((bez(e, (i + 1) / n) - bez(e, i / n)) * n);
  const lo = Math.min(0, ...v), hi = Math.max(1e-3, ...v);
  x.moveTo(p, H - p - (0 - lo) / (hi - lo) * (H - 2 * p));
  v.forEach((q, i) => x.lineTo(p + (i + 0.5) / n * (W - 2 * p), H - p - (q - lo) / (hi - lo) * (H - 2 * p)));
  x.lineTo(W - p, H - p - (0 - lo) / (hi - lo) * (H - 2 * p)); x.stroke();
}
function curveUI(ck) {
  const cv = $('curve'), get = () => ck.k.e === undefined ? SMOOTH : ck.k.e, J = JSON.stringify;
  const isInf = e => Array.isArray(e) && e[1] === 0 && e[3] === 1 && ktype(e) === 'bez';
  const name = () => {
    const e = get(), p = PRESETS.findIndex(([, q]) => J(q) === J(e)), t = ktype(e);
    $('curveName').textContent = t === 'lin' ? 'Линейно' : t === 'hold' ? 'Скачок' : t === 'auto' ? 'Авто-Безье: проходит через ключ без остановки' : isInf(e) ? '' : 'Своя кривая: ' + e.map(v => v.toFixed(2)).join(', ');
    document.querySelectorAll('[data-preset]').forEach(b => b.classList.toggle('on', +b.dataset.preset === p));
    document.querySelectorAll('[data-kt]').forEach(b => b.classList.toggle('on', b.dataset.kt === t));
    $('infRow').style.display = isInf(e) ? '' : 'none';
    if (isInf(e)) { $('iOut').value = +(e[0] * 100).toFixed(1); $('iIn').value = +((1 - e[2]) * 100).toFixed(1); }
  };
  let g = drawCurve(cv, get(), 16, true); name();
  document.querySelectorAll('[data-thumb]').forEach(c => drawSpeed(c, PRESETS[+c.dataset.thumb][1]));
  const setE = e => { push(); const ks = multi.size > 1 ? [...multi].filter(k => k.v !== undefined && typeof k.v !== 'string') : [ck.k]; for (const k of ks) { if (J(e) === J(SMOOTH)) delete k.e; else k.e = Array.isArray(e) ? e.slice() : e; } saveLocal(); g = drawCurve(cv, get(), 16, true); name(); frame(); };
  document.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => setE(PRESETS[+b.dataset.preset][1]));
  document.querySelectorAll('[data-kt]').forEach(b => b.onclick = () => { const t = b.dataset.kt; if (t === ktype(get())) return; setE(t === 'lin' ? LINEAR : t === 'hold' ? 'hold' : t === 'auto' ? 'auto' : INF(33, 33)); });
  const inf = () => setE(INF(clamp(+$('iOut').value || 0.1, 0.1, 100), clamp(+$('iIn').value || 0.1, 0.1, 100)));
  $('iOut').onchange = inf; $('iIn').onchange = inf;
  cv.onmousedown = ev => {
    let e = get(); if (!Array.isArray(e)) return; e = e.slice();
    const r = cv.getBoundingClientRect(), pt = m => [(m.clientX - r.left - g.pad) / g.w, (r.bottom - m.clientY - g.pad - g.h * 0.19) / (g.h * 0.62)];
    const [ux, uy] = pt(ev), d = i => Math.hypot((e[i] - ux) * g.w, (e[i + 1] - uy) * g.h * 0.62), i = d(0) < d(2) ? 0 : 2;
    if (d(i) > 16) return; push();
    const mv = m => { const [x, y] = pt(m); e[i] = R3(clamp(x, 0, 1)); e[i + 1] = R3(clamp(y, -0.5, 1.5)); ck.k.e = e; g = drawCurve(cv, e, 16, true); name(); frame(); };
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); saveLocal(); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  };
}

// ---------- звук и титры ----------
// В сцене: audio [{ id, name, t, gain, mute, dur }], subs [{ t, d, text }]. Сами звуковые файлы лежат в памяти браузера (IndexedDB).
const AUD = new Map();              // id -> { buf, peaks }
let AC = null, selClip = null, LANES = [], playRef = null, playSrc = [], lastPlayT = -1, scrubAt = 0;
const ac = () => AC || (AC = new (window.AudioContext || window.webkitAudioContext)());
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('valpod_animatik', 1); r.onupgradeneeded = () => r.result.createObjectStore('audio'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const idbDo = async (mode, fn) => { const db = await idb(); return new Promise((res, rej) => { const q = fn(db.transaction('audio', mode).objectStore('audio')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
async function decodeAudio(id, blob) {
  const buf = await ac().decodeAudioData(await blob.arrayBuffer()), n = Math.ceil(buf.duration * 100), peaks = new Float32Array(n), step = buf.sampleRate / 100;
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) { let m = peaks[i]; const e = Math.min(d.length, Math.floor((i + 1) * step)); for (let j = Math.floor(i * step); j < e; j += 4) { const v = Math.abs(d[j]); if (v > m) m = v; } peaks[i] = m; } }
  AUD.set(id, { buf, peaks }); return buf;
}
async function loadAudioAll() { for (const a of SC.audio || []) if (!AUD.has(a.id)) { try { const r = await idbDo('readonly', st => st.get(a.id)); if (r) { await decodeAudio(a.id, r.blob); frame(); } } catch (e) { } } }
async function pickAudio(forId, file) {
  let f = file || null;
  if (f) { } else if (window.showOpenFilePicker) { try { const [h] = await showOpenFilePicker({ types: [{ description: 'Звук или видео со звуком', accept: { 'audio/*': ['.wav', '.mp3', '.m4a', '.aac', '.ogg', '.flac', '.aif', '.aiff'], 'video/*': ['.mp4', '.mov', '.m4v', '.webm'] } }] }); f = await h.getFile(); } catch (e) { return; } }
  else f = await new Promise(res => { const i = $('afile'); i.onchange = () => { res(i.files[0]); i.value = ''; }; i.click(); });
  if (!f) return;
  const id = forId || 'a' + Date.now().toString(36); let buf;
  try { buf = await decodeAudio(id, f); } catch (e) { return alert('Не удалось взять звук из файла «' + f.name + '». Попробуй wav, mp3 или mp4.'); }
  try { await idbDo('readwrite', st => st.put({ blob: f, name: f.name }, id)); } catch (e) { toast('Звук не сохранился в памяти браузера: после перезагрузки его надо выбрать снова'); }
  push(); SC.audio = SC.audio || [];
  const old = SC.audio.find(a => a.id === id);
  if (old) { old.name = f.name; old.dur = R3(buf.duration); } else SC.audio.push({ id, name: f.name, t: 0, gain: 1, dur: R3(buf.duration) });
  selClip = { kind: 'aud', i: SC.audio.findIndex(a => a.id === id) }; changed();
}
// файл со звуком (или видео) можно бросить прямо на страницу
window.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
window.addEventListener('drop', async e => {
  const fs = [...(e.dataTransfer.files || [])]; if (!fs.length) return; e.preventDefault(); let bad = 0;
  for (const f of fs) if (/^(audio|video)\//.test(f.type) || /\.(wav|mp3|m4a|aac|ogg|flac|aiff?|mp4|mov|m4v|webm)$/i.test(f.name)) await pickAudio(null, f); else bad++;
  if (bad) toast('Сюда можно бросить звук или видео со звуком');
});
function stopAudio() { for (const s of playSrc) { try { s.stop(); } catch (e) { } } playSrc = []; playRef = null; }
function startAudio() {
  stopAudio(); const c = ac(); if (c.state !== 'running') c.resume();
  playRef = { T0: T, c0: c.currentTime };
  for (const a of SC.audio || []) {
    const d = AUD.get(a.id); if (!d || a.mute) continue;
    const off = T - a.t; if (off >= d.buf.duration) continue;
    const src = c.createBufferSource(), g = c.createGain(); src.buffer = d.buf; g.gain.value = a.gain === undefined ? 1 : a.gain; src.connect(g); g.connect(c.destination);
    src.start(c.currentTime + Math.max(0, -off), Math.max(0, off)); playSrc.push(src);
  }
}
function scrubAudio() {
  if (playing || !(SC.audio || []).length || performance.now() - scrubAt < 70) return; scrubAt = performance.now();
  const c = ac(); if (c.state !== 'running') c.resume();
  for (const a of SC.audio) { const d = AUD.get(a.id), off = T - a.t; if (!d || a.mute || off < 0 || off >= d.buf.duration) continue; const src = c.createBufferSource(), g = c.createGain(); src.buffer = d.buf; g.gain.value = a.gain === undefined ? 1 : a.gain; src.connect(g); g.connect(c.destination); src.start(0, off, 0.1); }
}
async function mixForRender() {       // сведённый звук и кодек, который умеет этот браузер: AAC, иначе Opus
  try {
    if (!window.AudioEncoder) return null; let codec = null;
    for (const c of ['mp4a.40.2', 'opus']) if ((await AudioEncoder.isConfigSupported({ codec: c, sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 })).supported) { codec = c; break; }
    const m = codec && await mixAudio(); if (m) m.codec = codec; return m || null;
  } catch (e) { return null; }
}
async function mixAudio() {          // сведение всех дорожек для рендера
  const list = (SC.audio || []).filter(a => AUD.has(a.id) && !a.mute); if (!list.length || !window.OfflineAudioContext) return null;
  const o = new OfflineAudioContext(2, Math.ceil(total() * 48000), 48000);
  for (const a of list) { const d = AUD.get(a.id), src = o.createBufferSource(), g = o.createGain(); src.buffer = d.buf; g.gain.value = a.gain === undefined ? 1 : a.gain; src.connect(g); g.connect(o.destination); if (a.t >= 0) src.start(a.t); else src.start(0, -a.t); }
  return o.startRendering();
}
const subAt = t => (SC.subs || []).find(q => t >= q.t - 1e-6 && t < q.t + q.d - 1e-6);
function wrapText(cx, text, maxW) { const out = []; for (const par of String(text).split('\n')) { let line = ''; for (const w of par.split(' ')) { const t = line ? line + ' ' + w : w; if (line && cx.measureText(t).width > maxW) { out.push(line); line = w; } else line = t; } out.push(line); } return out.slice(0, 3); }
function drawLanes(y0, W) {          // строки титров и звука под полосой шотов; возвращает высоту первой строки ключей
  LANES = []; let y = y0;
  const lane = (kind, h, label, i) => { tx.fillStyle = '#171b1f'; tx.fillRect(LBL - 6, y, W, h); LANES.push({ kind, y, h, label, i }); y += h + 3; };
  lane('sub', 18, 'Титры');
  (SC.subs || []).forEach((q, i) => {
    const x = t2x(q.t), w = Math.max(3, q.d * TV.pps), l = LANES[0], on = selClip && selClip.kind === 'sub' && selClip.i === i;
    tx.fillStyle = on ? '#31f1fc' : '#4a5560'; tx.fillRect(x, l.y + 1, w - 1, l.h - 2);
    tx.save(); tx.beginPath(); tx.rect(x, l.y, w - 2, l.h); tx.clip(); tx.fillStyle = on ? '#04252a' : '#e6e9ec'; tx.fillText(q.text.replace(/\n/g, ' '), x + 4, l.y + l.h / 2 + 1); tx.restore();
  });
  (SC.audio || []).forEach((a, i) => {
    lane('aud', 26, a.name.length > 12 ? a.name.slice(0, 11) + '…' : a.name, i);
    const l = LANES[LANES.length - 1], d = AUD.get(a.id), on = selClip && selClip.kind === 'aud' && selClip.i === i, x0 = t2x(a.t), w = a.dur * TV.pps, mid = l.y + l.h / 2;
    tx.fillStyle = on ? '#1f4c55' : '#20303a'; tx.fillRect(x0, l.y + 1, w, l.h - 2);
    if (!d) { tx.fillStyle = '#ffb14a'; tx.fillText('файла нет в этом браузере — кликни дважды, чтобы выбрать', Math.max(x0, LBL) + 6, mid); return; }
    tx.fillStyle = a.mute ? '#55616b' : (on ? '#31f1fc' : '#6fb7c4');
    const xa = Math.max(LBL, Math.floor(x0)), xb = Math.min(W, Math.ceil(x0 + w)), g = a.gain === undefined ? 1 : a.gain;
    for (let x = xa; x < xb; x++) { const i0 = Math.floor((x - x0) / TV.pps * 100), i1 = Math.max(i0 + 1, Math.floor((x + 1 - x0) / TV.pps * 100)); let m = 0; for (let j = i0; j < i1 && j < d.peaks.length; j++) if (d.peaks[j] > m) m = d.peaks[j]; const hh = Math.min(l.h / 2 - 1, m * g * (l.h / 2 - 1)); tx.fillRect(x, mid - hh, 1, Math.max(1, hh * 2)); }
  });
  return y + 12;
}
function clipHit(px, py) {
  for (const l of LANES) {
    if (py < l.y || py > l.y + l.h) continue;
    if (l.kind === 'sub') { const a = SC.subs || []; for (let i = a.length - 1; i >= 0; i--) { const x0 = t2x(a[i].t), x1 = t2x(a[i].t + a[i].d); if (px >= x0 - 3 && px <= x1 + 3) return { kind: 'sub', i, part: px < x0 + 5 ? 'l' : px > x1 - 5 ? 'r' : 'body' }; } }
    else { const a = SC.audio[l.i]; if (px >= t2x(a.t) && px <= t2x(a.t + a.dur)) return { kind: 'aud', i: l.i, part: 'body' }; }
    return { lane: l };
  }
  return null;
}
function addSub(t) { push(); SC.subs = SC.subs || []; const nx = SC.subs.filter(q => q.t > t).sort((a, b) => a.t - b.t)[0], d = Math.max(0.3, Math.min(2.5, nx ? nx.t - t : 9)); const q = { t: R3(t), d: R3(d), text: 'Реплика' }; SC.subs.push(q); SC.subs.sort((a, b) => a.t - b.t); selClip = { kind: 'sub', i: SC.subs.indexOf(q) }; changed(); setTimeout(() => { const e = $('cText'); if (e) { e.focus(); e.select(); } }, 30); }
// ---------- линейки и направляющие в кадре, как в Premiere и AE ----------
// SC.guides: [{ a: 'x' | 'y', p }] — p в пикселях кадра 1280×720. В рендер не попадают: это слой поверх окна.
const FW = 1280, FH0 = 720, RU = { on: false, guides: true, thirds: false, safe: false }; let GDR = null, RUM = null;
try { Object.assign(RU, JSON.parse(localStorage.getItem('anim_rulers') || '{}')); } catch (e) { }
const ruSave = () => { try { localStorage.setItem('anim_rulers', JSON.stringify(RU)); } catch (e) { } };
function ruApply() { $('viewWrap').classList.toggle('ru', RU.on); $('bRul').classList.toggle('on', RU.on); $('bGde').classList.toggle('on', RU.guides); $('bThr').classList.toggle('on', RU.thirds); $('bSaf').classList.toggle('on', RU.safe); drawGrid(); resize(); }
// трети и сейф-зоны — тоже слой поверх окна, в рендер не попадают. Зоны как в Premiere: 90% кадра — действие, 80% — титры
function drawGrid() {
  const W = FW, H = FH0, zone = (k, c) => `<rect class="${c}" x="${W * (1 - k) / 2}" y="${H * (1 - k) / 2}" width="${W * k}" height="${H * k}"/>`; let d = '';
  if (RU.thirds) d += `<path d="M${W / 3} 0V${H}M${W * 2 / 3} 0V${H}M0 ${H / 3}H${W}M0 ${H * 2 / 3}H${W}"/>`;
  if (RU.safe) d += zone(0.9, 'act') + zone(0.8, 'ttl') + `<path d="M${W / 2 - 18} ${H / 2}h36M${W / 2} ${H / 2 - 18}v36M${W / 2} 0v22M${W / 2} ${H}v-22M0 ${H / 2}h22M${W} ${H / 2}h-22"/>`;
  $('grid').innerHTML = d && `<g class="sh">${d}</g><g class="ln">${d}</g>`;
}
function drawRulers() {
  const box = $('gdl'), gs = RU.guides ? SC.guides || [] : [], sig = JSON.stringify(gs) + (GDR ? GDR.i : '');
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig; box.innerHTML = gs.map((g, i) => `<div class="gd ${g.a}${GDR && GDR.i === i ? ' on' : ''}" data-gi="${i}" style="${g.a === 'x' ? 'left' : 'top'}:${g.p / (g.a === 'x' ? FW : FH0) * 100}%" title="Тяни, чтобы сдвинуть. Утащи за край кадра или кликни дважды, чтобы убрать">${GDR && GDR.i === i ? `<b>${Math.round(g.p)}</b>` : ''}</div>`).join('');
  }
  if (!RU.on) return;
  for (const [id, hor] of [['ruX', 1], ['ruY', 0]]) {
    const c = $(id), r = c.getBoundingClientRect(), W = Math.round(r.width * DPR), H = Math.round(r.height * DPR); if (!W || !H) continue; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const x = c.getContext('2d'), L = hor ? r.width : r.height, D = hor ? r.height : r.width, full = hor ? FW : FH0, k = L / full, big = k * 50 >= 34 ? 50 : k * 100 >= 34 ? 100 : 200, sm = big / 10;
    x.setTransform(DPR, 0, 0, DPR, 0, 0); x.fillStyle = '#1b2025'; x.fillRect(0, 0, r.width, r.height); x.fillStyle = '#8a939c'; x.font = '9px sans-serif';
    for (let p = 0; p <= full; p += sm) {
      const q = Math.min(L - 1, Math.round(p * k)), m = p % big === 0, h = m ? D : p % (big / 2) === 0 ? 6 : 3;
      if (hor) x.fillRect(q, D - h, 1, h); else x.fillRect(D - h, q, h, 1);
      if (m && p < full) { if (hor) x.fillText(p, q + 3, 9); else { x.save(); x.translate(9, q + 3); x.rotate(-Math.PI / 2); x.textAlign = 'right'; x.fillText(p, 0, 0); x.restore(); } }
    }
    if (RUM) { const q = RUM[hor ? 0 : 1] * k; x.fillStyle = '#ff5a4a'; if (q >= 0 && q <= L) hor ? x.fillRect(q, 0, 1, D) : x.fillRect(0, q, D, 1); }
  }
}
const ruPos = e => { const r = $('viewBox').getBoundingClientRect(); return [(e.clientX - r.left) / r.width * FW, (e.clientY - r.top) / r.height * FH0]; };
function gdStart(i, fresh) { GDR = { i, fresh, before: JSON.stringify(SC) }; document.body.style.cursor = SC.guides[i].a === 'x' ? 'ew-resize' : 'ns-resize'; drawRulers(); }
for (const [id, a] of [['ruX', 'y'], ['ruY', 'x']]) $(id).addEventListener('mousedown', e => {
  if (e.button) return; e.preventDefault(); const before = JSON.stringify(SC); if (!RU.guides) { RU.guides = true; ruSave(); $('bGde').classList.add('on'); }
  SC.guides = SC.guides || []; SC.guides.push({ a, p: Math.round(ruPos(e)[a === 'x' ? 0 : 1]) }); gdStart(SC.guides.length - 1, true); GDR.before = before;
});
$('gdl').addEventListener('mousedown', e => { const el = e.target.closest('.gd'); if (!el || e.button) return; e.preventDefault(); e.stopPropagation();
  if (e.detail === 2) { const before = JSON.stringify(SC); SC.guides.splice(+el.dataset.gi, 1); gdCommit(before); return drawRulers(); }      // двойной клик — убрать
  gdStart(+el.dataset.gi);
});
function gdCommit(before) { const now = JSON.stringify(SC); if (now === before) return; undo.push(before); if (undo.length > 60) undo.shift(); redo.length = 0; saveLocal(); }
window.addEventListener('mousemove', e => {
  if (GDR) { const g = SC.guides[GDR.i]; g.p = Math.round(ruPos(e)[g.a === 'x' ? 0 : 1]); RUM = ruPos(e); return drawRulers(); }
  if (RU.on) { const inside = $('viewWrap').contains(e.target); if (inside || RUM) { RUM = inside ? ruPos(e) : null; drawRulers(); } }
});
window.addEventListener('mouseup', () => {
  if (!GDR) return; const { i, before } = GDR, g = SC.guides[i]; GDR = null; document.body.style.cursor = '';
  if (g.p < 0 || g.p > (g.a === 'x' ? FW : FH0)) SC.guides.splice(i, 1);          // утащили за край — направляющей больше нет
  gdCommit(before); drawRulers();
});
$('bRul').onclick = () => { RU.on = !RU.on; ruSave(); ruApply(); };
$('bGde').onclick = () => { RU.guides = !RU.guides; ruSave(); ruApply(); };
$('bThr').onclick = () => { RU.thirds = !RU.thirds; ruSave(); ruApply(); };
$('bSaf').onclick = () => { RU.safe = !RU.safe; ruSave(); ruApply(); };
// ---------- правка титра прямо в кадре ----------
let SUBED = null;                      // { q, old } — титр, который сейчас правят в кадре
const subEl = $('sub');
function subSelect() { const q = subAt(T); if (!q) return null; selClip = { kind: 'sub', i: SC.subs.indexOf(q) }; drawInsp(); frame(); return q; }
subEl.addEventListener('mousedown', e => { e.stopPropagation(); if (!SUBED) subSelect(); });
subEl.addEventListener('dblclick', e => {
  e.stopPropagation(); if (SUBED) return; playing = false; const q = subSelect(); if (!q) return;
  SUBED = { q, old: q.text }; subEl.contentEditable = 'true'; subEl.classList.add('ed'); subEl.focus();
  const r = document.createRange(); r.selectNodeContents(subEl); r.collapse(false); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r);
});
function subDone(ok) {
  if (!SUBED) return; const { q, old } = SUBED, txt = subEl.innerText.replace(/\n+$/, '').trim(); SUBED = null; subEl.contentEditable = 'false'; subEl.classList.remove('ed');
  if (ok && txt && txt !== old) { q.text = old; push(); q.text = txt; changed(); } else { subEl.textContent = old; frame(); }
}
subEl.addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); subEl.blur(); }
  else if (e.key === 'Escape') { e.preventDefault(); SUBED.cancel = true; subEl.blur(); }
});
subEl.addEventListener('blur', () => subDone(!(SUBED && SUBED.cancel)));
function splitSub() {                 // разрезать титр: время — по плейхеду, текст — по курсору в поле
  if (!selClip || selClip.kind !== 'sub') return; const q = SC.subs[selClip.i], ta = $('cText'); if (!q) return;
  let t = T > q.t + 0.15 && T < q.t + q.d - 0.15 ? R3(snap(T)) : R3(snap(q.t + q.d / 2)); if (q.d < 0.4) return toast('Титр слишком короткий, чтобы резать');
  const txt = q.text, pre = (txt.match(/^[A-ZА-ЯЁ0-9_ ]{1,24}:\s*/) || [''])[0];
  let c = ta && ta.selectionStart > pre.length && ta.selectionStart < txt.length ? ta.selectionStart : -1;
  if (c < 0) { const want = pre.length + (txt.length - pre.length) * (t - q.t) / q.d; let best = -1; for (let i = pre.length + 1; i < txt.length; i++) if (/\s/.test(txt[i]) && (best < 0 || Math.abs(i - want) < Math.abs(best - want))) best = i; c = best; }
  if (c < 0) return toast('В титре одно слово, резать нечего');
  push(); const a = txt.slice(0, c).trim(), b = pre + txt.slice(c).trim(), nq = { t, d: R3(q.t + q.d - t), text: b };
  q.text = a; q.d = R3(t - q.t); SC.subs.push(nq); SC.subs.sort((x, y) => x.t - y.t); selClip = { kind: 'sub', i: SC.subs.indexOf(nq) }; changed();
}
function delClip() { if (!selClip) return; push(); if (selClip.kind === 'sub') SC.subs.splice(selClip.i, 1); else { const a = SC.audio.splice(selClip.i, 1)[0]; if (a) { AUD.delete(a.id); idbDo('readwrite', st => st.delete(a.id)).catch(() => { }); } } selClip = null; changed(); }
function drawClipInsp() {
  const el = $('insp'), sub = selClip.kind === 'sub', c = (sub ? SC.subs : SC.audio)[selClip.i];
  el.innerHTML = sub ? `<h3>Титр</h3><textarea id="cText" rows="3">${esc(c.text)}</textarea>
<div class="row"><label>Начало</label><input type="number" id="cT" step="0.04" value="${c.t}"> с</div><div class="row"><label>Длина</label><input type="number" id="cD" step="0.04" min="0.2" value="${c.d}"> с</div>
<div class="row"><button id="cSplit" title="Время режется по плейхеду, текст — там, где стоит курсор в поле">Разрезать на два</button><button id="cDel">Удалить титр</button></div><div class="dim">Разрезать: поставь плейхед туда, где нужна граница, и курсор в тексте туда, где кончается первая часть. На таймлайне: тяни блок, края меняют длину. Двойной клик по пустому месту строки — новый титр.</div>`
    : `<h3>Звук</h3><div>${esc(c.name)}</div><div class="row"><label>Начало</label><input type="number" id="cT" step="0.04" value="${c.t}"> с</div>
<div class="row"><label>Громкость</label><input type="range" id="cG" min="0" max="1.5" step="0.05" value="${c.gain === undefined ? 1 : c.gain}" style="flex:1;padding:0"><span id="cGv">${Math.round((c.gain === undefined ? 1 : c.gain) * 100)}%</span></div>
<div class="row"><label><input type="checkbox" id="cM" ${c.mute ? 'checked' : ''}> заглушить</label></div>
<div class="row"><button id="cRe">Заменить файл</button><button id="cDel">Удалить дорожку</button></div><div class="dim">Длина ${c.dur} с. Тяни дорожку на таймлайне, чтобы сдвинуть по времени.</div>`;
  const on = (id, ev, fn) => { const e = $(id); if (e) e.addEventListener(ev, fn); };
  let typed = false; on('cText', 'input', e => { if (!typed) { typed = true; push(); } c.text = e.target.value; saveLocal(); frame(); });
  on('cText', 'blur', () => { typed = false; });
  on('cT', 'change', e => { push(); c.t = R3(+e.target.value || 0); saveLocal(); frame(); });
  on('cD', 'change', e => { push(); c.d = R3(Math.max(0.2, +e.target.value || 0.2)); saveLocal(); frame(); });
  on('cG', 'input', e => { c.gain = +e.target.value; $('cGv').textContent = Math.round(c.gain * 100) + '%'; saveLocal(); if (playing) startAudio(); frame(); });
  on('cM', 'change', e => { push(); c.mute = e.target.checked; saveLocal(); if (playing) startAudio(); frame(); });
  on('cRe', 'click', () => pickAudio(c.id));
  on('cDel', 'click', delClip);
  on('cSplit', 'mousedown', e => e.preventDefault());       // чтобы курсор в тексте не терялся
  on('cSplit', 'click', splitSub);
}
let LAY = { map: 0, side: 250, tl: 236 }; try { Object.assign(LAY, JSON.parse(localStorage.getItem('anim_layout') || '{}')); } catch (e) { }
function layoutTL() { const h = LAY.tl + 24 + 29 * (SC.audio || []).length, key = h + '/' + LAY.map + '/' + LAY.side; if (layoutTL.h !== key) { layoutTL.h = key; $('app').style.gridTemplateRows = `auto 1fr 5px ${h}px`; $('mid').style.gridTemplateColumns = `${LAY.map ? LAY.map + 'px' : 'minmax(280px,1fr)'} 5px minmax(240px,${LAY.map ? '1fr' : '1.25fr'}) 5px ${LAY.side}px`; resize(); } }
document.querySelectorAll('[data-split]').forEach(sp => sp.addEventListener('mousedown', e => {
  e.preventDefault(); const k = sp.dataset.split, x0 = e.clientX, y0 = e.clientY, v0 = k === 'map' ? $('mapWrap').getBoundingClientRect().width : LAY[k];
  const mv = ev => { const W = window.innerWidth, H = window.innerHeight; if (k === 'map') LAY.map = Math.round(clamp(v0 + ev.clientX - x0, 160, W - LAY.side - 260)); else if (k === 'side') LAY.side = Math.round(clamp(v0 - (ev.clientX - x0), 200, W - 420)); else LAY.tl = Math.round(clamp(v0 - (ev.clientY - y0), 110, H - 260)); layoutTL(); };
  const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); try { localStorage.setItem('anim_layout', JSON.stringify(LAY)); } catch (e) { } };
  window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
}));
document.querySelectorAll('[data-split]').forEach(sp => sp.addEventListener('dblclick', () => { const k = sp.dataset.split; LAY[k] = { map: 0, side: 250, tl: 236 }[k]; layoutTL(); try { localStorage.setItem('anim_layout', JSON.stringify(LAY)); } catch (e) { } }));

function keyNav(dir) {                // к предыдущему или следующему ключу выбранного объекта; без объекта — по склейкам
  const o = selObj(), sh = shotAt(T); let ts = [];           // [время плейхеда, время ключа внутри объекта]
  if (o) ts = sumTimes(o.tr, o.own.sw).map(t => [o.kind === 'cam' ? clamp(R3(t + o.off), sh.start, R3(sh.start + sh.s.dur - 1 / FPS)) : R3(t + o.off), t]);
  if (!ts.length) { let t = 0; for (const q of SC.shots) { ts.push([R3(t), null]); t += q.dur; } }
  ts.sort((a, b) => a[0] - b[0]); const nx = dir > 0 ? ts.find(q => q[0] > T + 1e-3) : [...ts].reverse().find(q => q[0] < T - 1e-3);
  if (!nx) return; playing = false; T = clamp(nx[0], 0, total() - 1 / FPS); multi.clear(); selKey = nx[1] === null ? null : { sum: nx[1], nav: T };      // ключ сразу выделен: правки пойдут в него
  drawInsp(); frame();
}
// ---------- граф-редактор: график скорости, ручки влияния, как Speed Graph в AE ----------
const GE = { on: false, n: null, w: 0.5 }, gcv = $('gcv'), gx = gcv.getContext('2d'), gpan = $('graph');
let GD = null, GH = [];                // перетаскивание и ручки текущего кадра
try { Object.assign(GE, JSON.parse(localStorage.getItem('anim_graph') || '{}')); } catch (e) { }
const geSave = () => { try { localStorage.setItem('anim_graph', JSON.stringify({ on: GE.on, w: GE.w })); } catch (e) { } };
function geTracks(o) { return o ? TRACKS[o.kind].filter(d => d[2] !== 'step' && (o.tr[d[0]] || []).length > 1) : []; }
function geKind(o, n) { return TRACKS[o.kind].find(d => d[0] === n)[2]; }
function gDist(kind, p, q) { if (kind === 'vec') return Math.hypot(...p.map((x, i) => x - q[i])); if (kind === 'ang') return Math.abs(((((q - p) % 360) + 540) % 360) - 180); return Math.abs(q - p); }
function segLen(keys, kind, a, b) { let L = 0, p = a.v; for (let i = 1; i <= 24; i++) { const q = val(keys, a.t + (b.t - a.t) * i / 24 - (i === 24 ? 1e-5 : 0), kind); L += gDist(kind, p, q); p = q; } return L; }
function placeGraph() {
  const r = tl.getBoundingClientRect(), b = $('bGraph'); b.style.left = (r.right - b.offsetWidth - 8) + 'px'; b.style.top = (r.bottom - b.offsetHeight - 8) + 'px'; b.classList.toggle('on', GE.on);
  gpan.style.display = GE.on ? '' : 'none'; if (!GE.on) return;
  const w = Math.round(clamp(GE.w, 0.25, 0.85) * (r.width - LBL)); gpan.style.left = (r.right - w) + 'px'; gpan.style.top = r.top + 'px'; gpan.style.width = w + 'px'; gpan.style.height = r.height + 'px';
  const cr = gcv.getBoundingClientRect(); if (cr.width && (gcv.width !== Math.round(cr.width * DPR) || gcv.height !== Math.round(cr.height * DPR))) { gcv.width = Math.round(cr.width * DPR); gcv.height = Math.round(cr.height * DPR); }
}
function drawGraph() {
  placeGraph(); if (!GE.on) return;
  const o = selObj(), tr = geTracks(o), tabs = $('gtabs');
  if (o && !tr.find(d => d[0] === GE.n)) GE.n = selKey && selKey.tr && tr.find(d => d[0] === selKey.tr) ? selKey.tr : tr[0] && tr[0][0];
  const sig = (o ? o.name : '') + '|' + tr.map(d => d[0]).join(',') + '|' + GE.n;
  if (tabs.dataset.sig !== sig) { tabs.dataset.sig = sig; tabs.innerHTML = tr.length ? tr.map(([n, lab]) => `<button data-gn="${n}" class="${n === GE.n ? 'on' : ''}">${lab}</button>`).join('') : '<span class="dim">Выбери объект с анимацией: здесь появится график скорости</span>'; tabs.querySelectorAll('[data-gn]').forEach(b => b.onclick = () => { GE.n = b.dataset.gn; tabs.dataset.sig = ''; drawGraph(); }); }
  const W = gcv.width / DPR, H = gcv.height / DPR; gx.setTransform(DPR, 0, 0, DPR, 0, 0); gx.fillStyle = '#101417'; gx.fillRect(0, 0, W, H); GH = [];
  if (!o || !GE.n) return; const keys = o.tr[GE.n], kind = geKind(o, GE.n); if (!keys || keys.length < 2) return;
  const t0 = keys[0].t, t1 = keys[keys.length - 1].t, pad = Math.max(0.2, (t1 - t0) * 0.06), A = t0 - pad, B = t1 + pad, PL = 44, PR = 12, PT = 14, PB = 20;
  const X = t => PL + (t - A) / (B - A) * (W - PL - PR);
  const segs = []; for (let i = 0; i + 1 < keys.length; i++) { const a = keys[i], b = keys[i + 1], dt = b.t - a.t; segs.push({ a, b, dt, avg: dt > 1e-6 ? gDist(kind, a.v, b.v) / dt : 0, e: a.e === undefined ? SMOOTH : a.e }); }
  const N = Math.max(80, Math.round(W)), sp = [];
  for (let i = 0; i <= N; i++) { const t = A + (B - A) * i / N, h = (B - A) / N / 2; sp.push([t, t < t0 || t > t1 ? 0 : gDist(kind, val(keys, t - h, kind), val(keys, t + h, kind)) / (2 * h)]); }
  const hs = []; for (const g of segs) if (Array.isArray(g.e) && g.avg > 1e-6) { let [x1, y1, x2, y2] = g.e; if (x1 < 1e-3 && y1 < 1e-3) { x1 = y1 = 1 / 3; } if (x2 > 1 - 1e-3 && y2 > 1 - 1e-3) { x2 = y2 = 2 / 3; }      // у линейного ключа ручки на трети отрезка, скорость = средняя
      hs.push({ g, side: 'out', t: g.a.t + x1 * g.dt, v: g.avg * y1 / Math.max(0.01, x1) }, { g, side: 'in', t: g.b.t - (1 - x2) * g.dt, v: g.avg * (1 - y2) / Math.max(0.01, 1 - x2) }); }
  let vmax = 1e-3; for (const [, v] of sp) vmax = Math.max(vmax, v); for (const h of hs) vmax = Math.max(vmax, h.v); if (GD && GD.vmax) vmax = GD.vmax; else vmax *= 1.18;
  const Y = v => H - PB - v / vmax * (H - PT - PB);
  GE.X = X; GE.Y = Y; GE.A = A; GE.B = B; GE.PL = PL; GE.PR = PR; GE.PT = PT; GE.PB = PB; GE.vmax = vmax; GE.W = W; GE.H = H;
  gx.strokeStyle = '#232a30'; gx.fillStyle = '#6c7680'; gx.font = '10px sans-serif'; gx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) { const v = vmax * i / 4, y = Y(v); gx.beginPath(); gx.moveTo(PL, y); gx.lineTo(W - PR, y); gx.stroke(); gx.fillText(v < 10 ? v.toFixed(2) : Math.round(v), PL - 4, y + 3); }
  gx.textAlign = 'left'; gx.fillText(kind === 'vec' ? 'м/с' : kind === 'ang' ? '°/с' : 'ед/с', 4, PT - 3);
  const step = (B - A) > 20 ? 5 : (B - A) > 6 ? 1 : 0.5; gx.textAlign = 'center';
  for (let t = Math.ceil((A + o.off) / step) * step; t <= B + o.off; t += step) { const x = X(t - o.off); gx.fillText(R3(t) + 'с', x, H - 6); }
  gx.strokeStyle = '#4f8df5'; gx.lineWidth = 1.8; gx.beginPath(); sp.forEach(([t, v], i) => i ? gx.lineTo(X(t), Y(v)) : gx.moveTo(X(t), Y(v))); gx.stroke(); gx.lineWidth = 1;
  for (const h of hs) {                // ручки: линия от точки ключа до ручки
    const k = h.side === 'out' ? h.g.a : h.g.b, kx = X(k.t), x = X(h.t), y = Y(h.v), on = GD && GD.h === h.key;
    gx.strokeStyle = '#d6dbe0'; gx.beginPath(); gx.moveTo(kx, y); gx.lineTo(x, y); gx.stroke();
    gx.beginPath(); gx.arc(x, y, on ? 5 : 4, 0, 7); gx.fillStyle = on ? '#31f1fc' : '#ffd23c'; gx.fill(); GH.push({ ...h, x, y, kx });
  }
  for (const k of keys) { const x = X(k.t), sel1 = multi.has(k); gx.fillStyle = sel1 ? '#31f1fc' : '#fff'; gx.beginPath(); gx.moveTo(x, H - PB - 5); gx.lineTo(x + 5, H - PB); gx.lineTo(x, H - PB + 5); gx.lineTo(x - 5, H - PB); gx.closePath(); gx.fill(); }
  const px = X(T - o.off); if (px >= PL && px <= W - PR) { gx.strokeStyle = '#ff5a4a'; gx.beginPath(); gx.moveTo(px, PT); gx.lineTo(px, H - PB); gx.stroke(); }
}
function gpos(e) { const r = gcv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
gcv.addEventListener('mousedown', e => {
  const [px, py] = gpos(e), o = selObj(); if (!o || !GE.n) return; e.preventDefault();
  let best = null, bd = 9; for (const h of GH) { const d = Math.hypot(h.x - px, h.y - py); if (d < bd) { bd = d; best = h; } }
  if (best) { push(); GD = { h: best, vmax: GE.vmax, alt: e.altKey }; return drawGraph(); }
  const keys = o.tr[GE.n]; for (const k of keys) if (Math.abs(GE.X(k.t) - px) < 7 && Math.abs(py - (GE.H - GE.PB)) < 12) { multi.clear(); multi.add(k); selKey = { tr: GE.n, i: keys.indexOf(k) }; drawInsp(); return frame(); }
  GD = { scrub: true }; T = clamp(GE.A + (px - GE.PL) / (GE.W - GE.PL - GE.PR) * (GE.B - GE.A) + o.off, 0, total() - 1 / FPS); frame();
});
window.addEventListener('mousemove', e => {
  if (!GD) return; const [px, py] = gpos(e), o = selObj(); if (!o) return;
  if (GD.scrub) { T = clamp(GE.A + (px - GE.PL) / (GE.W - GE.PL - GE.PR) * (GE.B - GE.A) + o.off, 0, total() - 1 / FPS); return frame(); }
  const h = GD.h, g = h.g, t = GE.A + (px - GE.PL) / (GE.W - GE.PL - GE.PR) * (GE.B - GE.A), v = Math.max(0, (GE.H - GE.PB - py) / (GE.H - GE.PT - GE.PB) * GE.vmax);
  const e0 = g.a.e === undefined ? SMOOTH.slice() : g.a.e.slice();
  const setSpeed = (seg, side, vv, inf) => {   // seg: { a, b, dt, avg }
    const ee = seg.a.e === undefined ? SMOOTH.slice() : Array.isArray(seg.a.e) ? seg.a.e.slice() : null; if (!ee || seg.avg < 1e-6) return; if (ee[0] < 1e-3 && ee[1] < 1e-3) ee[0] = ee[1] = 1 / 3; if (ee[2] > 1 - 1e-3 && ee[3] > 1 - 1e-3) ee[2] = ee[3] = 2 / 3;
    if (side === 'out') { if (inf !== undefined) ee[0] = inf; ee[1] = vv * ee[0] / seg.avg; } else { if (inf !== undefined) ee[2] = 1 - inf; ee[3] = 1 - vv * (1 - ee[2]) / seg.avg; }
    seg.a.e = ee.map(x => Math.round(x * 1000) / 1000);
  };
  if (h.side === 'out') setSpeed(g, 'out', v, clamp((t - g.a.t) / g.dt, 0.01, 1)); else setSpeed(g, 'in', v, clamp((g.b.t - t) / g.dt, 0.01, 1));
  if (!GD.alt) {                       // скорость в ключе одна с обеих сторон — движение идёт через ключ без рывка (Option — разорвать)
    const keys = o.tr[GE.n], kind = geKind(o, GE.n), k = h.side === 'out' ? g.a : g.b, i = keys.indexOf(k);
    const other = h.side === 'out' ? (i > 0 ? { a: keys[i - 1], b: k } : null) : (i + 1 < keys.length ? { a: k, b: keys[i + 1] } : null);
    if (other && other.a.e !== 'hold' && other.a.e !== 'auto') { other.dt = other.b.t - other.a.t; other.avg = other.dt > 1e-6 ? gDist(kind, other.a.v, other.b.v) / other.dt : 0; setSpeed(other, h.side === 'out' ? 'in' : 'out', v); }
  }
  saveLocal(); frame();
});
window.addEventListener('mouseup', () => { if (GD) { const was = !!GD.h; GD = null; if (was) changed(); else frame(); } });
$('bGraph').onclick = () => { GE.on = !GE.on; geSave(); frame(); };
$('gsplit').addEventListener('mousedown', e => {
  e.preventDefault(); const r = tl.getBoundingClientRect();
  const mv = ev => { GE.w = clamp((r.right - ev.clientX) / (r.width - LBL), 0.25, 0.85); frame(); }, up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); geSave(); };
  window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
});
// ---------- полоска значков интерполяции у выбранного ключа ----------
const KB = [['Линейно', LINEAR], ['Авто-Безье: без остановки в ключе', 'auto'], ...PRESETS.slice(1, 13).map(([n, e]) => ['вход / выход: ' + n, e]), ['Скачок', 'hold']];
function applyE(e) {
  const ck = curKey(); if (!ck) return; const o = ck.o, ok = new Set(); for (const d of TRACKS[o.kind]) if (d[2] !== 'step') for (const q of o.tr[d[0]] || []) ok.add(q);
  push(); for (const k of (multi.size > 1 ? [...multi] : [ck.k])) if (ok.has(k)) { if (JSON.stringify(e) === JSON.stringify(SMOOTH)) delete k.e; else k.e = Array.isArray(e) ? e.slice() : e; }
  saveLocal(); drawInsp(); frame();
}
const kbar = $('kbar');
kbar.innerHTML = KB.map(([n], i) => `<canvas width="52" height="44" data-kb="${i}" title="${n}"></canvas>`).join('');
kbar.querySelectorAll('canvas').forEach(c => {
  const e = KB[+c.dataset.kb][1];
  if (e === 'auto') { const x = c.getContext('2d'); x.strokeStyle = '#4f8df5'; x.lineWidth = 3; x.beginPath(); x.arc(26, 22, 11, 0, 7); x.stroke(); }
  else if (e === LINEAR) { const x = c.getContext('2d'); x.strokeStyle = '#4f8df5'; x.lineWidth = 3; x.beginPath(); x.moveTo(26, 9); x.lineTo(39, 22); x.lineTo(26, 35); x.lineTo(13, 22); x.closePath(); x.stroke(); }
  else drawSpeed(c, e, 3);
  c.onmousedown = ev => { ev.preventDefault(); ev.stopPropagation(); applyE(e); };
});
function placeKbar() {
  const ck = curKey(), row = ck && ck.def[2] !== 'step' && !drag && ROWS.find(r => r.n === selKey.tr);
  if (!row) { kbar.style.display = 'none'; return; }
  const r = tl.getBoundingClientRect(), x = t2x(ck.k.t + row.off), cur = JSON.stringify(ck.k.e === undefined ? SMOOTH : ck.k.e);
  if (x < LBL - 4 || x > r.width) { kbar.style.display = 'none'; return; }
  kbar.style.display = 'flex'; kbar.style.left = Math.min(r.left + x + 12, window.innerWidth - kbar.offsetWidth - 6) + 'px'; kbar.style.top = (r.top + row.y - 40) + 'px';
  kbar.querySelectorAll('canvas').forEach(c => c.classList.toggle('on', JSON.stringify(KB[+c.dataset.kb][1]) === cur));
}

// ---------- in / out: фрагмент для проигрывания по кругу и рендера ----------
// SC.io = { a, b } в секундах, b — сразу после последнего кадра фрагмента. Нет поля — работаем со всем роликом.
const F1 = 1 / 24, toF = t => Math.round(t * FPS) / FPS;
function ioNow() { const q = SC.io; if (!q) return null; const a = clamp(toF(q.a), 0, total()), b = clamp(toF(q.b), 0, total()); return b - a > F1 / 2 ? { a, b } : null; }
function ioPut(a, b) { push(); if (a === null) delete SC.io; else SC.io = { a: R6(a), b: R6(b) }; saveLocal(); frame(); }
const R6 = v => Math.round(v * 1e6) / 1e6;
function ioIn() { const q = ioNow(), t = toF(T); ioPut(t, q && q.b > t + F1 / 2 ? q.b : total()); }
function ioOut() { const q = ioNow(), t = toF(T) + F1; ioPut(q && q.a < t - F1 / 2 ? q.a : 0, t); }
function ioShot() { const s = shotAt(T); ioPut(s.start, s.start + s.s.dur); }
function ioClear() { if (SC.io) ioPut(null); }
function ioHit(px, py) { const q = ioNow(); if (!q || py > 17) return null; const da = Math.abs(px - t2x(q.a)), db = Math.abs(px - t2x(q.b)); return Math.min(da, db) > 6 ? null : da < db ? 'a' : 'b'; }
let RALL = false; const rIo = () => RALL ? null : ioNow();      // RALL — в окне рендера выбран весь ролик
function ioName() {                   // хвост имени файла: номер шота, если фрагмент — ровно шот, иначе секунды
  const q = rIo(); if (!q || (q.a < F1 / 2 && q.b > total() - F1 / 2)) return ''; const s = shotAt(q.a + F1 / 2);
  return Math.abs(s.start - q.a) < F1 / 2 && Math.abs(s.start + s.s.dur - q.b) < F1 / 2 ? '_шот ' + s.s.id : `_${q.a.toFixed(2)}-${q.b.toFixed(2)}`;
}
$('bIn').onclick = ioIn; $('bOut').onclick = ioOut; $('bIoS').onclick = ioShot; $('bIoX').onclick = ioClear;
function placeIo() {
  const q = ioNow(), g = $('bGraph').getBoundingClientRect(), el = $('io'); $('bIoX').style.display = q ? '' : 'none'; $('ioT').textContent = q ? `${(q.b - q.a).toFixed(2)} с` : '';
  $('bRec').textContent = rec ? '■ Стоп' : q ? 'Рендер фрагмента' : 'Рендер'; el.style.left = (g.left - el.offsetWidth - 8) + 'px'; el.style.top = g.top + 'px';
}
// ---------- таймлайн ----------
const tl = $('tl'), tx = tl.getContext('2d');
let TV = { pps: 12, off: 0 }, ROWS = [], BOX = null;
const multi = new Set();           // выделенные ключи (сами объекты ключей выбранного объекта)
const LBL = 96;                       // ширина колонки с названиями строк
const t2x = t => LBL + (t - TV.off) * TV.pps, x2t = px => (px - LBL) / TV.pps + TV.off;
function drawTL() {
  const W = tl.width / DPR, H = tl.height / DPR; tx.setTransform(DPR, 0, 0, DPR, 0, 0);
  { const vis = Math.max(1, (W - LBL) / TV.pps);          // сколько секунд видно
    if (playing) TV.off = T - vis / 2;                     // при проигрывании плейхед держится по центру
    TV.off = clamp(TV.off, 0, Math.max(0, total() - vis * 0.25)); }      // таймлайн нельзя увести за край
  tx.fillStyle = '#14181b'; tx.fillRect(0, 0, W, H); tx.font = '11px sans-serif'; tx.textBaseline = 'middle'; tx.textAlign = 'left';
  const yS = 18, hS = 22;
  tx.fillStyle = '#6f7a84';
  const stepS = TV.pps > 40 ? 1 : TV.pps > 12 ? 5 : 10;
  for (let s = 0; s <= total(); s += stepS) { const x = t2x(s); if (x < LBL) continue; tx.fillRect(x, 0, 1, 6); tx.fillText(s + 'с', x + 3, 9); }
  let a = 0; const cur = shotAt(T).i;
  SC.shots.forEach((s, i) => {
    const x = t2x(a), w = s.dur * TV.pps;
    tx.fillStyle = i === cur ? '#1f4c55' : (i % 2 ? '#242b31' : '#2b333a'); tx.fillRect(x, yS, w - 1, hS);
    tx.save(); tx.beginPath(); tx.rect(Math.max(x, LBL), yS, w - 2, hS); tx.clip(); tx.fillStyle = '#dfe5ea'; tx.fillText(`${s.id}`, x + 5, yS + hS / 2); tx.restore();
    a += s.dur;
  });
  const yK = drawLanes(yS + hS + 4, W); drawTL.yK = yK;
  ROWS = []; const o = selObj(); let y = yK;
  { const live = new Set(); if (o) for (const n in o.tr) for (const k of o.tr[n]) live.add(k); for (const k of [...multi]) if (!live.has(k)) multi.delete(k); }
  if (o) {
    const rows = [['sum', o.name, null]].concat(TRACKS[o.kind].filter(d => o.tr[d[0]] && o.tr[d[0]].length && (o.own.sw || {})[d[0]]));
    for (const [n, , kind] of rows) {
      tx.fillStyle = n === 'sum' ? '#1b2126' : '#171b1f'; tx.fillRect(0, y - 10, W, 20);
      const keys = n === 'sum' ? sumTimes(o.tr, o.own.sw).map(t => ({ t })) : o.tr[n];
      keys.forEach((k, j) => {
        const x = t2x(k.t + o.off); if (x < LBL - 4) return;
        const on = n !== 'sum' && multi.has(k) || selKey && (n === 'sum' ? selKey.sum !== undefined && Math.abs(selKey.sum - k.t) < 1e-4 : selKey.tr === n && selKey.i === j);
        const kt = q => n === 'sum' ? 'lin' : kind === 'step' ? 'hold' : ktype(q.e === undefined ? SMOOTH : q.e);
        const pin = j > 0 ? kt(keys[j - 1]) : null, me = kt(k), inn = pin === 'auto' ? 'bez' : pin;
        const tout = me === 'auto' ? 'auto' : j < keys.length - 1 || j === 0 ? me : inn, tin = me === 'auto' ? 'auto' : j > 0 ? inn : tout;
        diamond(x, y, on, n === 'sum', tin, tout);
      });
      ROWS.push({ y, n, keys, off: o.off });
      y += 22;
    }
  }
  tx.fillStyle = '#14181b'; tx.fillRect(0, yS + hS + 2, LBL - 6, H);
  for (const l of LANES) {
    tx.fillStyle = '#8a939c'; tx.fillText(l.label, 8, l.y + l.h / 2 + 1);
    if (l.kind === 'sub') {             // глаз: показывать титры в кадре и в рендере
      const on = $('cSub').checked, ex = LBL - 22, ey = l.y + l.h / 2; tx.strokeStyle = on ? '#e6e9ec' : '#55616b'; tx.fillStyle = tx.strokeStyle; tx.lineWidth = 1.4;
      tx.beginPath(); tx.moveTo(ex - 8, ey); tx.quadraticCurveTo(ex, ey - 7, ex + 8, ey); tx.quadraticCurveTo(ex, ey + 7, ex - 8, ey); tx.stroke();
      tx.beginPath(); tx.arc(ex, ey, 2.4, 0, 7); tx.fill();
      if (!on) { tx.beginPath(); tx.moveTo(ex - 7, ey + 6); tx.lineTo(ex + 7, ey - 6); tx.stroke(); }
      tx.lineWidth = 1;
    }
  }
  if (!o) { tx.fillStyle = '#8a939c'; tx.fillText('Выбери персонажа, предмет или камеру — здесь появятся ключи по параметрам', LBL + 6, yK + 2); }
  ROWS.forEach((r, i) => { tx.fillStyle = i ? '#aab3bb' : '#e6e9ec'; tx.fillText(i ? TRACKS[o.kind].find(d => d[0] === r.n)[1] : (o.name.length > 8 ? o.name.slice(0, 7) + '…' : o.name), 8, r.y); });
  if (ROWS.length) { const y = ROWS[0].y; tx.fillStyle = '#e6e9ec'; for (const [x, d] of [[LBL - 34, -1], [LBL - 16, 1]]) { tx.beginPath(); tx.moveTo(x - 4 * d, y - 5); tx.lineTo(x + 4 * d, y); tx.lineTo(x - 4 * d, y + 5); tx.closePath(); tx.fill(); tx.fillRect(x + 4 * d - (d > 0 ? 0 : 1.5), y - 5, 1.5, 10); } }
  const io = ioNow();
  if (io) {                             // фрагмент: полоса с ручками на линейке, остальное притушено
    const a = Math.max(LBL, t2x(io.a)), b = Math.max(LBL, t2x(io.b)); tx.fillStyle = 'rgba(10,12,14,.55)'; tx.fillRect(LBL, 0, a - LBL, yK - 6); tx.fillRect(b, 0, Math.max(0, W - b), yK - 6);
    tx.fillStyle = 'rgba(49,241,252,.22)'; tx.fillRect(a, 0, b - a, 16); tx.fillStyle = '#31f1fc';
    for (const [t, d] of [[io.a, 1], [io.b, -1]]) { const x = t2x(t); if (x < LBL) continue; tx.fillRect(d > 0 ? x : x - 2, 0, 2, 16); tx.fillRect(d > 0 ? x : x - 6, 0, 6, 2); tx.fillRect(d > 0 ? x : x - 6, 14, 6, 2); }
  }
  const px = t2x(T); if (px >= LBL) { tx.fillStyle = '#ff5a4d'; tx.fillRect(px - 1, 0, 2, H); }
  if (BOX) { const [a, b, c, d] = BOX; tx.fillStyle = 'rgba(49,241,252,.12)'; tx.strokeStyle = '#31f1fc'; tx.fillRect(a, b, c - a, d - b); tx.strokeRect(a, b, c - a, d - b); }
  function diamond(x, y, on, sum, tin, tout) {
    const r = sum ? 5 : 6; tx.beginPath();
    for (const [d, t] of [[-1, tin], [1, tout]]) {
      if (t === 'auto') { tx.moveTo(x, y - r); tx.arc(x, y, r, -Math.PI / 2, Math.PI / 2, d < 0); tx.closePath(); continue; }
      const P = t === 'hold' ? [[0, -r + 1], [r - 1, -r + 1], [r - 1, r - 1], [0, r - 1]] : t === 'bez' ? [[0, -r], [r - 1, -r], [r * 0.3, 0], [r - 1, r], [0, r]] : [[0, -r], [r, 0], [0, r]];
      P.forEach(([px, py], i) => i ? tx.lineTo(x + d * px, y + py) : tx.moveTo(x + d * px, y + py)); tx.closePath();
    }
    tx.fillStyle = on ? '#31f1fc' : (sum ? '#c9d0d6' : '#fff'); tx.fill();
  }
  if (HOVCUT >= 0 && HOVCUT < SC.shots.length) {          // кружок с плюсом на склейке: вставить шот
    let a = 0; for (let j = 0; j <= HOVCUT; j++) a += SC.shots[j].dur; const x = t2x(a), y = yS + hS / 2;
    if (x > LBL) { tx.beginPath(); tx.arc(x, y, 8, 0, 7); tx.fillStyle = '#31f1fc'; tx.fill(); tx.strokeStyle = '#04252a'; tx.lineWidth = 2; tx.beginPath(); tx.moveTo(x - 4, y); tx.lineTo(x + 4, y); tx.moveTo(x, y - 4); tx.lineTo(x, y + 4); tx.stroke(); tx.lineWidth = 1; }
  }
  drawTL.yS = yS; drawTL.hS = hS; placeKbar(); placeIo();
}
let HOVCUT = -1;                      // склейка под курсором: индекс шота слева от неё
let TLM = null;                       // где курсор на таймлайне
function cutAt(px, py) { if (py < drawTL.yS - 2 || py > drawTL.yS + drawTL.hS + 2 || px < LBL) return -1; let a = 0; for (let i = 0; i < SC.shots.length; i++) { a += SC.shots[i].dur; if (Math.abs(px - t2x(a)) < 9) return i; } return -1; }
function hovCut(cmd) { const hc = cmd && TLM && !drag ? cutAt(TLM[0], TLM[1]) : -1; if (hc !== HOVCUT) { HOVCUT = hc; tl.style.cursor = hc >= 0 ? 'copy' : ''; frame(); } }
for (const ev of ['keydown', 'keyup']) window.addEventListener(ev, e => { if (e.key === 'Meta' || e.key === 'Control') hovCut(ev === 'keydown'); });
function insertShot(i, dur = 3) {      // новый шот после шота i: камера как в конце соседа слева, всё правее сдвигается
  push(); let end = 0; for (let j = 0; j <= i; j++) end += SC.shots[j].dur; const s0 = SC.shots[i], c = CS(s0, s0.dur - 1 / FPS);
  ripple(end, dur); const base = String(s0.id).split('.')[0]; let n = 1; while (SC.shots.some(q => String(q.id) === base + '.' + n)) n++;
  SC.shots.splice(i + 1, 0, { id: base + '.' + n, dur, plan: '', act: '', tr: { pos: [{ t: 0, v: c.pos.map(R3) }], aim: [{ t: 0, v: c.aim.map(R3) }], lens: [{ t: 0, v: Math.round(c.lens) }] }, sw: { pos: 0, aim: 0, lens: 0 } });
  T = end + 1e-6; sel = { kind: 'cam' }; selKey = null; multi.clear(); drawList(); changed();
}
function tlHit(px, py) {
  for (const r of ROWS) if (Math.abs(py - r.y) < 10) for (let j = 0; j < r.keys.length; j++) if (Math.abs(px - t2x(r.keys[j].t + r.off)) < 8) return { row: r, j };
  if (py > drawTL.yS && py < drawTL.yS + drawTL.hS) {
    let a = 0;
    for (let i = 0; i < SC.shots.length; i++) { a += SC.shots[i].dur; if (Math.abs(px - t2x(a)) < 5) return { edge: i }; }
  }
  return null;
}

// ---------- кадр ----------
function frame() {
  if (selKey && selKey.nav !== undefined && Math.abs(T - selKey.nav) > 1e-6) { selKey = null; drawInsp(); }      // ушли с ключа, на который перешли стрелкой, — выделение снимается
  const st = apply(T);
  if (st.sh.i !== lastShot) { lastShot = st.sh.i; MV.cx = (st.c.pos[0] + st.c.aim[0]) / 2; MV.cy = (st.c.pos[1] + st.c.aim[1]) / 2; if (sel && sel.kind === 'cam') selKey = null; drawInsp(); }
  renderer.render(scene, cam); drawMap(st); drawSide(st); drawTL(); drawGraph(); drawRulers();
  { const ts = selTimes().filter(t => Math.abs(t - T) > 1e-3), e = $('kchip'); e.style.display = ts.length ? '' : 'none'; if (ts.length) e.textContent = 'Правка идёт в выделенный ключ: ' + ts.map(t => t.toFixed(2) + ' с').join(', ') + ' · Esc — снять выделение'; }
  const s = st.sh.s;
  layoutTL(); if (!SUBED) { const q = $('cSub').checked && subAt(T), e = $('sub'); e.style.display = q ? '' : 'none'; if (q) e.textContent = q.text; }
  $('plate').style.display = $('cPlate').checked ? '' : 'none';
  $('plate').innerHTML = `<b>${esc(s.id)} · ${s.dur.toFixed(1)} с · ${esc(s.plan)}</b><span>${esc(s.act)}</span>`;
  $('tc').textContent = `${T.toFixed(2)} / ${total().toFixed(2)} с`;
}
function resize() {
  for (const c of [map, sd, tl]) { const r = c.getBoundingClientRect(); if (!r.width) continue; c.width = Math.round(r.width * DPR); c.height = Math.round(r.height * DPR); }
  const r = $('viewBox').getBoundingClientRect(); renderer.setPixelRatio(DPR); renderer.setSize(r.width, r.height, false); frame();
}
let lastTS = 0;
function tick(ts) {
  if (playing && (!playRef || Math.abs(T - lastPlayT) > 1e-6)) startAudio();
  if (!playing && playRef) stopAudio();
  if (playing) { T = AC && AC.state === 'running' && playRef ? playRef.T0 + AC.currentTime - playRef.c0 : T + Math.min(0.1, (ts - lastTS) / 1000); if (!(AC && AC.state === 'running') && playRef) playRef.T0 = T; const was = lastPlayT, io = rec ? rIo() : ioNow(); if (io && !rec && was >= io.a - 1e-3 && was < io.b && T >= io.b) { T = io.a; startAudio(); } lastPlayT = T; if (T >= (rec && io ? io.b : total())) { T = 0; if (rec) stopRec(); else playing = false; $('bPlay').textContent = '▶ Играть'; } frame(); if (rec) recFrame(); }
  lastTS = ts; requestAnimationFrame(tick);
}

// ---------- мышь ----------
let drag = null;
const mpos = (e, c) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
map.addEventListener('contextmenu', e => e.preventDefault());
map.addEventListener('mousedown', e => {
  const [px, py] = mpos(e, map);
  if (e.button !== 0) { drag = { pan: [px, py, MV.cx, MV.cy] }; return; }
  if (e.altKey) { const k = pathKeyAt(px, py); if (k) { push(); if (k.sm) delete k.sm; else k.sm = 1; changed(); return; } }      // Option + клик по точке пути: угол ↔ плавная дуга
  const h = hit(px, py);
  if (h && h.kind === 'cam') { sel = { kind: 'cam', part: h.part }; selKey = null; drag = { cam: h.part, moved: false }; drawList(); drawInsp(); }
  else if (h && h.kind === 'look') drag = { look: h.id, moved: false };
  else if (h) { if (!sel || sel.kind !== h.kind || sel.id !== h.id) selKey = null; sel = { kind: h.kind, id: h.id }; drag = { obj: h, moved: false }; drawList(); drawInsp(); }
  else if (multi.size || selKey) { multi.clear(); selKey = null; drawInsp(); }      // клик в пустое место карты снимает выделение ключей
  else if (sel && sel.kind === 'hero') { const [wx, wy] = s2w(px, py); walk(hero(sel.id), wx, wy); }
  else if (sel && sel.kind === 'prop') { const [wx, wy] = s2w(px, py); push(); const p = prop(sel.id), q = val(p.tr.pos, T, 'vec', [0, 0, 0.8]); if (!step(p.tr.vis, T, 1)) setVal(p.tr.vis, T, 1, true); setVal(p.tr.pos, T, [R3(wx), R3(wy), q[2]]); changed(); }
  frame();
});
window.addEventListener('mousemove', e => {
  if (!drag) return;
  const once = () => { if (!drag.moved) { push(); drag.moved = true; } };
  if (drag.pan) { const [px, py] = mpos(e, map); MV.cx = drag.pan[2] - (px - drag.pan[0]) / MV.k; MV.cy = drag.pan[3] + (py - drag.pan[1]) / MV.k; return frame(); }
  if (drag.span) { const [px, py] = mpos(e, sd), d = drag.span; MV[SV.a ? 'cy' : 'cx'] = d[2] - (px - d[0]) / MV.k; SV.cz = d[3] + (py - d[1]) / MV.k; return frame(); }
  if (drag.scam) { if (!drag.moved && drag.scam === 'aim') { once(); aimManual(shotAt(T).s); } once(); const [hv, z] = s2v(...mpos(e, sd)), sh = shotAt(T), v = CS(sh.s, sh.ts)[drag.scam].slice(); v[SV.a] = R3(hv); v[2] = R3(Math.max(0.02, z)); camPut(sh.s, drag.scam, sh.ts, v); return frame(); }
  if (drag.sobj) {
    once(); const [hv, z] = s2v(...mpos(e, sd));
    if (drag.sobj.kind === 'hero') { const hh = hero(drag.sobj.id), v = val(hh.tr.pos, T, 'vec').slice(); v[SV.a] = R3(hv); setVal(hh.tr.pos, T, v); }
    else { const p = prop(drag.sobj.id), v = val(p.tr.pos, T, 'vec').slice(); v[SV.a] = R3(hv); v[2] = R3(Math.max(0, z)); setVal(p.tr.pos, T, v); }
    return frame();
  }
  if (drag.vobj) {
    const v = drag.vobj, p = planeHit(viewRay(e), v.y); if (!p) return; if (!drag.moved && Math.hypot(e.movementX, e.movementY) < 1) return; once();
    const x = R3(p[0] + v.off[0]), y = R3(p[1] + v.off[1]);
    if (v.kind === 'hero') setVal(hero(v.id).tr.pos, T, [x, y]); else setVal(prop(v.id).tr.pos, T, [x, y, v.z]);
    return frame();
  }
  if (drag.look) { once(); const [wx, wy] = s2w(...mpos(e, map)), h = hero(drag.look), cur = val(h.tr.look, T, 'vec', [0, 0, 1.5]); setVal(h.tr.look, T, [R3(wx), R3(wy), cur[2]]); return frame(); }
  if (drag.cam) { if (!drag.moved && drag.cam === 'aim') { once(); aimManual(shotAt(T).s); } once(); const [wx, wy] = s2w(...mpos(e, map)), sh = shotAt(T), cur = CS(sh.s, sh.ts)[drag.cam]; camPut(sh.s, drag.cam, sh.ts, [R3(wx), R3(wy), cur[2]]); return frame(); }
  if (drag.obj) {
    once(); const [wx, wy] = s2w(...mpos(e, map));
    if (drag.obj.kind === 'hero') setVal(hero(drag.obj.id).tr.pos, T, [R3(wx), R3(wy)]);
    else { const p = prop(drag.obj.id), q = val(p.tr.pos, T, 'vec'); setVal(p.tr.pos, T, [R3(wx), R3(wy), q[2]]); }
    return frame();
  }
  if (drag.clip) {
    const [px] = mpos(e, tl), c = drag.clip, dt = (px - c.x0) / TV.pps; if (Math.abs(px - c.x0) < 2 && !drag.moved) return; once();
    if (c.part === 'body') c.q.t = R3(snap(c.t0 + dt)); else if (c.part === 'r') c.q.d = R3(Math.max(0.2, snap(c.d0 + dt))); else { const t = Math.min(snap(c.t0 + dt), c.t0 + c.d0 - 0.2); c.q.d = R3(c.d0 + c.t0 - t); c.q.t = R3(t); }
    return frame();
  }
  if (drag.io) {
    const [px] = mpos(e, tl), t = clamp(toF(x2t(px)), 0, total()), q = SC.io; if (Math.abs(t - q[drag.io]) < 1e-4) return; once();
    if (drag.io === 'a') SC.io.a = R6(Math.min(t, q.b - F1)); else SC.io.b = R6(Math.max(t, q.a + F1)); T = drag.io === 'a' ? SC.io.a : SC.io.b - F1; return frame();
  }
  if (drag.box) { const [px, py] = mpos(e, tl), [x0, y0] = drag.box; BOX = [Math.min(x0, px), Math.min(y0, py), Math.max(x0, px), Math.max(y0, py)]; return drawTL(); }
  if (drag.tl) {
    const [px] = mpos(e, tl);
    if (drag.tl === 'scrub') { T = snap(clamp(x2t(px), 0, total() - 1 / FPS)); scrubAudio(); }
    else if (drag.tl.row) {
      const r = drag.tl.row, o = selObj(), lim = 1e9, lo = o.kind === 'cam' ? -600 : 0, t = clamp(R3(snap(x2t(px) - r.off)), lo, lim);
      if (drag.tl.dup && !drag.moved) {          // Option + тянуть: тянем копии, оригиналы остаются на месте
        if (Math.abs(t - drag.tl.t0) < 1e-6) return; once();
        const src = r.n === 'sum' ? keysAt(o, drag.tl.t0) : drag.tl.group.length > 1 ? drag.tl.group.map(q => q[0]) : [drag.tl.key], cl = dupKeys(o, src);
        multi.clear(); cl.forEach(c => multi.add(c)); drag.tl.group = cl.map(c => [c, c.t]); drag.tl.key = cl[0]; drag.tl.copied = true;
      }
      once();
      if (r.n === 'sum' && !drag.tl.copied) { const t0 = drag.tl.t0; for (const n in o.tr) for (const k of o.tr[n]) if (Math.abs(k.t - t0) < 1e-4) k.t = t; drag.tl.t0 = t; selKey = { sum: t }; }
      else if (drag.tl.group.length > 1 || drag.tl.copied) { const dt = t - drag.tl.t0; for (const [q, t0] of drag.tl.group) q.t = clamp(R3(snap(t0 + dt)), lo, lim); }
      else drag.tl.key.t = t;
    } else if (drag.tl.edge !== undefined) {
      const i = drag.tl.edge, s = SC.shots[i], st = shotStart(i), d = Math.max(0.5, snap(x2t(px) - st)); once();
      ripple(st + s.dur, d - s.dur); s.dur = R3(d);
    }
    frame();
  }
});
window.addEventListener('mouseup', () => {
  if (drag && drag.box) {
    const [x0, y0, x1, y1] = BOX, o = selObj(); BOX = null;
    if (o && (x1 - x0 > 3 || y1 - y0 > 3)) for (const r of ROWS) {
      if (r.y < y0 - 8 || r.y > y1 + 8) continue;
      for (const k of r.keys) { const x = t2x(k.t + r.off); if (x < x0 - 6 || x > x1 + 6) continue; if (r.n === 'sum') { for (const n in o.tr) if ((o.own.sw || {})[n]) for (const q of o.tr[n]) if (Math.abs(q.t - k.t) < 1e-4) multi.add(q); } else multi.add(k); }
    }
    if (multi.size === 1 && o) { const k = [...multi][0]; for (const n in o.tr) if (o.tr[n].includes(k)) selKey = { tr: n, i: o.tr[n].indexOf(k) }; }
    drag = null; drawInsp(); return frame();
  }
  if (drag && drag.clip) { const m = drag.moved, q = drag.clip.q; drag = null; if (m) { if (selClip && selClip.kind === 'sub') { SC.subs.sort((a, b) => a.t - b.t); selClip.i = SC.subs.indexOf(q); } changed(); } return; }
  if (drag && drag.moved) {
    const o = selObj();
    if (o) { const k = drag.tl && drag.tl.row && drag.tl.row.n !== 'sum' && drag.tl.key; for (const n in o.tr) sortT(o.tr[n]); if (k) selKey = { tr: drag.tl.row.n, i: o.tr[drag.tl.row.n].indexOf(k) }; }
    changed();
  }
  drag = null;
});
const ray = new THREE.Raycaster();
function viewRay(e) { const r = view.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height * 2 - 1)), cam); return ray.ray; }
function planeHit(R, y) { if (Math.abs(R.direction.y) < 1e-4) return null; const t = (y - R.origin.y) / R.direction.y; return t > 0 && t < 200 ? [R.origin.x + R.direction.x * t, -(R.origin.z + R.direction.z * t)] : null; }
view.addEventListener('mousedown', e => {
  if (e.button !== 0 || playing || rendering) return; const R = viewRay(e), list = [];
  for (const h of SC.heroes) { const o = M.heroes[h.id]; if (o && o.g.visible) list.push([o.g, 'hero', h.id]); }
  for (const p of SC.props) { const o = M.props[p.id]; if (o && o.visible) list.push([o, 'prop', p.id]); }
  const hits = ray.intersectObjects(list.map(q => q[0]), true); if (!hits.length) return;
  let ob = hits[0].object, it = null; while (ob && !(it = list.find(q => q[0] === ob))) ob = ob.parent; if (!it) return;
  const [, kind, id] = it, y = hits[0].point.y, p0 = planeHit(R, y), cur = kind === 'hero' ? val(hero(id).tr.pos, T, 'vec', [0, 0]) : val(prop(id).tr.pos, T, 'vec', [0, 0, 0.8]);
  if (!sel || sel.kind !== kind || sel.id !== id) selKey = null; sel = { kind, id };
  drag = { vobj: { kind, id, y, off: p0 ? [cur[0] - p0[0], cur[1] - p0[1]] : [0, 0], z: cur[2] }, moved: false }; drawList(); drawInsp(); frame(); e.preventDefault();
});
map.addEventListener('wheel', e => { e.preventDefault(); const [px, py] = mpos(e, map), [wx, wy] = s2w(px, py); MV.k = clamp(MV.k * (e.deltaY < 0 ? 1.15 : 0.87), 12, 400); const [nx, ny] = s2w(px, py); MV.cx += wx - nx; MV.cy += wy - ny; frame(); }, { passive: false });
tl.addEventListener('dblclick', e => {
  const [px, py] = mpos(e, tl), c = clipHit(px, py); if (!c) return;
  if (c.lane && c.lane.kind === 'sub') return addSub(snap(Math.max(0, x2t(px))));
  if (c.kind === 'aud' && !AUD.has(SC.audio[c.i].id)) pickAudio(SC.audio[c.i].id);
});
tl.addEventListener('mousedown', e => {
  const [px, py] = mpos(e, tl);
  if (e.metaKey || e.ctrlKey) { const hc = cutAt(px, py); if (hc >= 0) { HOVCUT = -1; tl.style.cursor = ''; return insertShot(hc); } }      // Cmd + клик по склейке: вставить шот
  if (px < LBL - 6 && px > LBL - 46 && ROWS.length && Math.abs(py - ROWS[0].y) < 10) return keyNav(px < LBL - 25 ? -1 : 1);
  if (px < LBL - 6) { const l = LANES.find(q => q.kind === 'sub' && py >= q.y - 2 && py <= q.y + q.h + 2); if (l) { $('cSub').checked = !$('cSub').checked; return frame(); } }
  const ih = px > LBL - 6 && ioHit(px, py); if (ih) { SC.io = ioNow(); drag = { io: ih, moved: false }; return; }
  const c = px > LBL - 6 ? clipHit(px, py) : null;
  if (c && c.kind) { const q = (c.kind === 'sub' ? SC.subs : SC.audio)[c.i]; selClip = { kind: c.kind, i: c.i }; multi.clear(); selKey = null; drag = { clip: { q, part: c.part, x0: px, t0: q.t, d0: q.d }, moved: false }; drawInsp(); return frame(); }
  if (selClip) { selClip = null; drawInsp(); }
  const h = tlHit(px, py);
  if (h && h.row) {
    const k = h.row.keys[h.j];
    if (h.row.n === 'sum') { multi.clear(); selKey = { sum: k.t }; }
    else if (e.metaKey || e.ctrlKey) {
      const o = selObj(), ok = new Set(); for (const d of TRACKS[o.kind]) if (d[2] !== 'step') for (const q of o.tr[d[0]] || []) ok.add(q);
      if (!multi.has(k)) { multi.clear(); multi.add(k); } selKey = { tr: h.row.n, i: h.j };
      if (ok.has(k)) { push(); const t = ktype(k.e === undefined ? SMOOTH : k.e), nx = t === 'lin' ? INF(33, 33) : t === 'bez' ? 'auto' : LINEAR; for (const q of multi) if (ok.has(q)) q.e = Array.isArray(nx) ? nx.slice() : nx; saveLocal(); }
      drawInsp(); frame(); return;
    }
    else {
      if (e.shiftKey) { const c = curKey(); if (c) multi.add(c.k); multi.has(k) ? multi.delete(k) : multi.add(k); }
      else if (!multi.has(k)) { multi.clear(); multi.add(k); }
      selKey = { tr: h.row.n, i: h.j };
    }
    drag = { tl: { row: h.row, key: k, t0: k.t, group: [...multi].map(q => [q, q.t]), shot: shotAt(T).s, dup: e.altKey }, moved: false };
  } else if (h) drag = { tl: h, moved: false };
  else if (py < drawTL.yK - 12) { drag = { tl: 'scrub' }; T = snap(clamp(x2t(Math.max(px, LBL)), 0, total() - 1 / FPS)); }
  else { if (!e.shiftKey) { multi.clear(); selKey = null; } drag = { box: [px, py] }; BOX = [px, py, px, py]; }       // рабочая область ключей: рамка выделения
  drawInsp(); frame();
});
tl.addEventListener('mouseleave', () => { TLM = null; if (HOVCUT >= 0) { HOVCUT = -1; frame(); } });
tl.addEventListener('mousemove', e => { const [px, py] = mpos(e, tl), h = tlHit(px, py); TLM = [px, py]; hovCut(e.metaKey || e.ctrlKey); if (HOVCUT >= 0) return; if (px > LBL - 6 && ioHit(px, py)) { tl.style.cursor = 'ew-resize'; return; } const c = clipHit(px, py); tl.style.cursor = px < LBL - 6 && LANES.some(q => q.kind === 'sub' && py >= q.y - 2 && py <= q.y + q.h + 2) ? 'pointer' : c && c.kind ? (c.part === 'body' ? 'grab' : 'ew-resize') : h ? (h.edge !== undefined ? 'ew-resize' : 'pointer') : 'default'; });
tl.addEventListener('wheel', e => { e.preventDefault(); const [px] = mpos(e, tl), t = x2t(px); if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) TV.off = Math.max(0, TV.off + (e.deltaX || e.deltaY) / TV.pps); else { TV.pps = clamp(TV.pps * (e.deltaY < 0 ? 1.2 : 0.83), 4, 240); TV.off = Math.max(0, t - (px - LBL) / TV.pps); } frame(); }, { passive: false });

window.addEventListener('mousedown', e => { if (selClip && e.target !== tl && !e.target.closest('#insp')) { selClip = null; drawInsp(); frame(); } }, true);
$('bAud').onclick = () => pickAudio();
$('bFit').onclick = () => { fitTL(); frame(); };
$('bSub').onclick = () => addSub(snap(T));

// ---------- кнопки ----------
function setScene(s) { SC = ensureSW(migrate(s)); SC.heroes = SC.heroes || []; SC.props = SC.props || []; SC.statics = SC.statics || []; SC.audio = SC.audio || []; SC.subs = SC.subs || []; selClip = null; loadAudioAll(); T = 0; sel = null; selKey = null; lastShot = -1; undo = []; rebuild(); fitTL(); drawInsp(); saveLocal(); frame(); }
function fitTL() { const w = tl.getBoundingClientRect().width || 1200; TV.pps = Math.max(4, (w - LBL - 20) / total()); TV.off = 0; }
const uniq = (base, arr) => { let n = base, i = 2; while (arr.some(o => o.id === n)) n = base + ' ' + i++; return n; };
$('bPlay').onclick = () => { if (!playing && T >= total() - 0.05) T = 0; playing = !playing; $('bPlay').textContent = playing ? '❚❚ Пауза' : '▶ Играть'; };
$('bHero').onclick = () => { const name = prompt('Имя персонажа', 'ГЕРОЙ'); if (!name) return; push(); const id = uniq(name, SC.heroes); const pal = [[0.85, 0.55, 0.12], [0.15, 0.3, 0.6], [0.35, 0.45, 0.35], [0.85, 0.12, 0.12], [0.5, 0.25, 0.6], [0.95, 0.82, 0.1], [0.9, 0.45, 0.6]]; const pose = T > 0.01 ? [{ t: 0, v: 'off' }, { t: R3(T), v: 'stand' }] : [{ t: 0, v: 'stand' }]; SC.heroes.push({ id, color: pal[SC.heroes.length % pal.length], kid: false, tr: { pos: [{ t: R3(T), v: [R3(MV.cx), R3(MV.cy)] }], rot: [], head: [], pose }, sw: { pos: 0, rot: 0, head: 0, pose: 1 } }); sel = { kind: 'hero', id }; selKey = null; changed(true); };
$('bProp').onclick = () => { const name = prompt('Название предмета', 'ПРЕДМЕТ'); if (!name) return; push(); const id = uniq(name, SC.props); SC.props.push({ id, shape: 'box', size: [0.3, 0.2, 0.12], color: [0.95, 0.93, 0.88], tr: { pos: [{ t: R3(T), v: [R3(MV.cx), R3(MV.cy), 0.84] }], rot: [], vis: T > 0.01 ? [{ t: 0, v: 0 }, { t: R3(T), v: 1 }] : [] } }); sel = { kind: 'prop', id }; selKey = null; changed(true); };
$('bShot').onclick = () => { push(); const sh = shotAt(T), c = CS(sh.s, sh.ts), end = sh.start + sh.s.dur; ripple(end, 3); const n = uniq(String(sh.s.id) + '_1', SC.shots); SC.shots.splice(sh.i + 1, 0, { id: n, dur: 3, plan: sh.s.plan, act: '', tr: { pos: [{ t: 0, v: c.pos.map(R3) }], aim: [{ t: 0, v: c.aim.map(R3) }], lens: [{ t: 0, v: Math.round(c.lens) }] } }); T = end; sel = { kind: 'cam' }; selKey = null; fitTL(); drawList(); changed(); };
const keysAt = (o, t) => { const out = []; for (const n in o.tr) if ((o.own.sw || {})[n]) for (const k of o.tr[n]) if (Math.abs(k.t - t) < 1e-4) out.push(k); return out; };
function dupKeys(o, src) { const out = []; for (const k of src) for (const n in o.tr) if (o.tr[n].includes(k)) { const c = JSON.parse(JSON.stringify(k)); o.tr[n].push(c); out.push(c); } return out; }
function pickedKeys(o) {               // что выделено на таймлайне: несколько ключей, общий ключ момента или один ключ
  if (multi.size) { const out = []; for (const n in o.tr) for (const k of o.tr[n]) if (multi.has(k)) out.push([n, k]); return out; }
  if (selKey && selKey.sum !== undefined) { const out = []; for (const n in o.tr) if ((o.own.sw || {})[n]) for (const k of o.tr[n]) if (Math.abs(k.t - selKey.sum) < 1e-4) out.push([n, k]); return out; }
  if (selKey && selKey.tr !== undefined && o.tr[selKey.tr] && o.tr[selKey.tr][selKey.i]) return [[selKey.tr, o.tr[selKey.tr][selKey.i]]];
  return [];
}
let KCLIP = null, CCLIP = null;        // скопированы ключи или положение камеры: Cmd+V вставляет то, что скопировали последним
function copyCam() {
  const sh = shotAt(T), c = CS(sh.s, sh.ts); CCLIP = { pos: c.pos.map(R3), aim: c.aim.map(R3), lens: c.lens, id: sh.s.id }; KCLIP = null;
  toast('Положение камеры шота ' + sh.s.id + ' скопировано. Перейди в другой шот и нажми Cmd+V'); drawInsp();
}
function pasteCam() {                  // тот же кадр в текущем шоте: место, цель, объектив; с включённым секундомером — ключом под плейхедом
  if (!CCLIP) return; const sh = shotAt(T), s = sh.s; push(); aimManual(s);
  camPut(s, 'pos', sh.ts, CCLIP.pos); camPut(s, 'aim', sh.ts, CCLIP.aim); setVal(s.tr.lens, sh.ts, CCLIP.lens);
  changed(); toast('Камера из шота ' + CCLIP.id + ' вставлена в шот ' + s.id);
}
function copyKeys() {
  const o = selObj(); if (!o) return; const ks = pickedKeys(o); if (!ks.length && o.kind === 'cam') return copyCam(); if (!ks.length) return toast('Выдели ключи на таймлайне, чтобы скопировать');
  const t0 = Math.min(...ks.map(([, k]) => k.t)); KCLIP = ks.map(([n, k]) => ({ n, dt: R3(k.t - t0), k: JSON.parse(JSON.stringify(k)) })); CCLIP = null; drawInsp();
  toast('Скопировано ключей: ' + ks.length + '. Cmd+V вставит их с места плейхеда');
}
function pasteKeys() {
  const o = selObj(); if (CCLIP && (!o || o.kind === 'cam')) return pasteCam(); if (!o || !KCLIP) return; const fit = KCLIP.filter(q => o.tr[q.n]); if (!fit.length) return toast('У этого объекта нет таких параметров');
  push(); const base = R3(T - o.off); multi.clear(); o.own.sw = o.own.sw || {};
  for (const q of fit) {
    const ks = o.tr[q.n], t = R3(base + q.dt), old = ks.findIndex(k => Math.abs(k.t - t) < 1e-4), c = { ...JSON.parse(JSON.stringify(q.k)), t };
    if (old >= 0) ks.splice(old, 1, c); else ks.push(c); sortT(ks); o.own.sw[q.n] = 1; multi.add(c);
  }
  selKey = null; changed(); toast('Вставлено ключей: ' + fit.length);
}
function delKey() {
  const o = selObj(); if (!o || (!selKey && !multi.size)) return; push(); if (!selKey) selKey = {};
  const drop = (n, k) => { const ks = o.tr[n]; if (ks.length < 2 && (o.kind === 'cam' || n === 'pos')) return; ks.splice(ks.indexOf(k), 1); };
  if (multi.size > 1) { for (const n in o.tr) for (const k of o.tr[n].filter(k => multi.has(k))) drop(n, k); multi.clear(); }
  else if (selKey.sum !== undefined) { for (const n in o.tr) for (const k of o.tr[n].filter(k => Math.abs(k.t - selKey.sum) < 1e-4)) drop(n, k); }
  else { const k = selKey.tr !== undefined ? o.tr[selKey.tr][selKey.i] : [...multi][0]; if (k) for (const n in o.tr) if (o.tr[n].includes(k)) drop(n, k); multi.clear(); }
  selKey = null; changed();
}
$('bDelKey').onclick = delKey;
function delSel() {                  // клавиша B: выбранный ключ, а если ключ не выбран — сам объект
  if (selClip) return delClip();
  if (selKey || multi.size) return delKey();
  if (!sel || sel.kind === 'cam') return;
  push(); if (sel.kind === 'hero') SC.heroes = SC.heroes.filter(h => h.id !== sel.id); else SC.props = SC.props.filter(p => p.id !== sel.id);
  sel = null; changed(true);
}
// ---------- G / R / S как в Blender: затем X, Y, Z — по одной оси; клик или Enter — принять, Esc — отменить ----------
let modal = null, mouse = [0, 0];
window.addEventListener('mousemove', e => { mouse = [e.clientX, e.clientY]; if (modal) modalMove(); });
function modalStart(type) {
  const o = selObj(); if (!o || playing) return;
  if (type === 'S' && o.kind !== 'prop') return;
  push(); REL.clear(); const sh = shotAt(T);
  if (o.kind === 'cam' && (type === 'R' || (sel && sel.part === 'aim'))) aimManual(sh.s);
  modal = { type, axis: null, start: mouse.slice(), kind: o.kind,
    pos: o.kind === 'hero' ? val(o.tr.pos, T, 'vec', [0, 0]).slice() : o.kind === 'prop' ? val(o.tr.pos, T, 'vec', [0, 0, 0.8]).slice() : CS(sh.s, sh.ts).pos.slice(),
    aim: o.kind === 'cam' ? CS(sh.s, sh.ts).aim.slice() : null,
    rot: o.kind === 'hero' ? HS(o.o, T) && HS(o.o, T).r || 0 : o.kind === 'prop' ? propRot(o.o, T).slice() : null,
    size: o.kind === 'prop' ? o.o.size.slice() : null };
  modalHint();
}
function modalHint() { const n = { G: 'Двигаю', R: 'Вращаю', S: 'Меняю размер' }[modal.type]; $('modal').style.display = 'block'; $('modal').textContent = `${n}${modal.axis ? ' по оси ' + modal.axis.toUpperCase() : ''} · X, Y, Z — ось · клик или Enter — принять · Esc — отменить`; }
function modalMove() {
  const m = modal, o = selObj(); if (!o) return;
  const dx = (mouse[0] - m.start[0]) / MV.k, dy = -(mouse[1] - m.start[1]) / MV.k, ax = m.axis, sh = shotAt(T);
  const d = [ax && ax !== 'x' ? 0 : dx, ax === 'y' ? dy : ax ? 0 : dy, ax === 'z' ? dy : 0];
  if (m.type === 'G') {
    if (o.kind === 'hero') setVal(o.tr.pos, T, [R3(m.pos[0] + d[0]), R3(m.pos[1] + d[1])]);
    else if (o.kind === 'prop') setVal(o.tr.pos, T, m.pos.map((v, i) => R3(v + d[i])));
    else if (sel && sel.part === 'aim') camPut(sh.s, 'aim', sh.ts, m.aim.map((v, i) => R3(v + d[i])));
    else camPut(sh.s, 'pos', sh.ts, m.pos.map((v, i) => R3(v + d[i])));
  } else if (m.type === 'R') {
    const deg = Math.round((mouse[0] - m.start[0]) * 0.5);
    if (o.kind === 'hero') setVal(o.tr.rot, T, Math.round(m.rot + deg));
    else if (o.kind === 'prop') { o.o.tr.rot = o.o.tr.rot || []; const r = m.rot.slice(); r[ax === 'x' ? 0 : ax === 'y' ? 1 : 2] += deg; setVal(o.o.tr.rot, T, r); }
    else if (ax === 'x' || ax === 'y') camPut(sh.s, 'aim', sh.ts, [m.aim[0], m.aim[1], R3(m.aim[2] + dy)]);        // наклон камеры
    else { const r = -deg * Math.PI / 180, vx = m.aim[0] - m.pos[0], vy = m.aim[1] - m.pos[1]; camPut(sh.s, 'aim', sh.ts, [R3(m.pos[0] + vx * Math.cos(r) - vy * Math.sin(r)), R3(m.pos[1] + vx * Math.sin(r) + vy * Math.cos(r)), m.aim[2]]); }
  } else {
    const k = Math.max(0.05, 1 + (mouse[0] - m.start[0]) / 150);
    o.o.size = m.size.map((v, i) => !ax || 'xyz'[i] === ax ? R3(Math.max(0.005, v * k)) : v); rebuild();
  }
  frame();
}
function modalEnd(ok) { if (!modal) return; modal = null; $('modal').style.display = 'none'; if (!ok) { doUndo(); redo.pop(); return; } changed(true); }
window.addEventListener('mousedown', () => REL.clear(), true);
window.addEventListener('mousedown', e => { if (!modal) return; e.stopPropagation(); e.preventDefault(); modalEnd(e.button === 0); }, true);
function restore(from, to) {
  if (!from.length) return; to.push(JSON.stringify(SC)); SC = JSON.parse(from.pop()); selKey = null; multi.clear(); selClip = null; loadAudioAll();
  if (sel && sel.kind === 'hero' && !hero(sel.id)) sel = null; if (sel && sel.kind === 'prop' && !prop(sel.id)) sel = null;
  T = Math.min(T, total() - 1 / FPS); rebuild(); saveLocal(); drawList(); drawInsp(); frame();
}
const doRedo = () => restore(redo, undo);
function doUndoOld() { if (!undo.length) return; SC = JSON.parse(undo.pop()); selKey = null; selClip = null; loadAudioAll(); if (sel && sel.kind === 'hero' && !hero(sel.id)) sel = null; if (sel && sel.kind === 'prop' && !prop(sel.id)) sel = null; T = Math.min(T, total() - 1 / FPS); rebuild(); saveLocal(); drawInsp(); frame(); }
function doUndo() { restore(undo, redo); }
$('bUndo').onclick = doUndo;
$('bRedo').onclick = doRedo;
$('bNew').onclick = () => { if (confirm('Начать новую сцену? Текущая останется только в сохранённом файле.')) { FH = null; fileLabel(''); setScene(demoScene()); } };
const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); };
$('bSave').onclick = async () => {
  if (FH) return fileWrite();
  if (window.showSaveFilePicker) { try { FH = await showSaveFilePicker({ suggestedName: (SC.name || 'сцена') + '.scene.json', types: [{ description: 'Сцена аниматика', accept: { 'application/json': ['.json'] } }] }); SC.name = FH.name.replace(/\.scene\.json$|\.json$/, ''); await fileWrite(); } catch (e) { } return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(SC)], { type: 'application/json' })); a.download = (SC.name || 'сцена').replace(/[^\wа-яА-ЯёЁ .-]+/g, '_') + '.scene.json'; a.click(); };
$('bOpen').onclick = async () => {
  if (!window.showOpenFilePicker) return $('file').click();
  try {
    const [h] = await showOpenFilePicker({ types: [{ description: 'Сцена аниматика', accept: { 'application/json': ['.json'] } }] });
    const f = await h.getFile(), sc = JSON.parse(await f.text()); if (!sc.shots || !sc.shots.length) throw 0;
    sc.name = h.name.replace(/\.scene\.json$|\.json$/, ''); FH = null; setScene(sc); FH = h; fhMod = f.lastModified; fileLabel('');
    if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') { FH = null; fileLabel(''); toast('Файл открыт без связи: запись не разрешена'); }
  } catch (e) { if (e && e.name !== 'AbortError') alert('Не удалось прочитать файл сцены.'); }
};
$('file').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const s = JSON.parse(await f.text()); if (!s.shots || !s.shots.length) throw 0; s.name = s.name || f.name.replace(/\.scene\.json$|\.json$/, ''); setScene(s); } catch (err) { alert('Не удалось прочитать файл сцены.'); } e.target.value = ''; };
$('cPlate').onchange = frame; $('cSub').onchange = frame;
window.addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
  if ($('rdlg').open || rendering) return;
  if (modal) { e.preventDefault(); if (e.code === 'Escape') modalEnd(false); else if (e.code === 'Enter') modalEnd(true); else if ('KeyX KeyY KeyZ'.includes(e.code)) { modal.axis = modal.axis === e.code[3].toLowerCase() ? null : e.code[3].toLowerCase(); modalHint(); modalMove(); } return; }
  if (e.ctrlKey || e.metaKey) { if (e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); } if (e.code === 'KeyS') { e.preventDefault(); $('bSave').click(); } if (e.code === 'KeyC') { e.preventDefault(); copyKeys(); } if (e.code === 'KeyV') { e.preventDefault(); pasteKeys(); } return; }
  if (e.code === 'KeyG' || e.code === 'KeyR' || e.code === 'KeyS') { e.preventDefault(); return modalStart(e.code[3]); }
  if (e.code === 'KeyB') { e.preventDefault(); return delSel(); }
  if (e.code === 'KeyL') return $('bRul').click();
  if (e.code === 'Semicolon') return $('bGde').click();
  if (e.code === 'KeyI') return ioIn();
  if (e.code === 'KeyO') return ioOut();
  if (e.code === 'KeyX') { e.preventDefault(); return e.altKey ? ioClear() : ioShot(); }
  if (e.code === 'KeyT') return $('bThr').click();
  if (e.code === 'KeyF') return $('bSaf').click();
  if (e.code === 'Digit0' || e.code === 'Home') return resetView();
  if (e.code === 'Backslash') { fitTL(); return frame(); }
  if (e.code === 'KeyJ') return keyNav(-1);
  if (e.code === 'KeyK') return keyNav(1);
  if (e.code === 'Escape' && (multi.size || selKey)) { multi.clear(); selKey = null; drawInsp(); return frame(); }
  if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') return setView(['top', 'front', 'side'][+e.code[5] - 1]);
  if (e.code === 'Space') { e.preventDefault(); $('bPlay').click(); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); delKey(); }
  if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') { T = clamp(T + (e.code === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 1 / FPS), 0, total() - 1 / FPS); frame(); }
});

// ---------- запись видео ----------
let rec = null, recCv = null, recCx = null;
function recFrame() {
  recCx.drawImage(view, 0, 0, 1280, 720);
  if ($('cPlate').checked) { const s = shotAt(T).s; recCx.fillStyle = 'rgba(15,15,18,.4)'; recCx.fillRect(0, 0, 1280, 76); recCx.fillStyle = '#fff'; recCx.font = 'bold 22px sans-serif'; recCx.fillText(`${s.id} · ${s.dur.toFixed(1)} с · ${s.plan || ''}`, 16, 30); recCx.font = '20px sans-serif'; recCx.fillStyle = '#e6e6e6'; recCx.fillText(s.act || '', 16, 60); }
  if ($('cSub').checked) {
    const q = subAt(T);
    if (q) { recCx.font = '30px sans-serif'; recCx.textAlign = 'center'; const ls = wrapText(recCx, q.text, 1100), w = Math.max(...ls.map(l => recCx.measureText(l).width)) + 36, h = ls.length * 38 + 14, y = 700 - h; recCx.fillStyle = 'rgba(15,15,18,.6)'; recCx.fillRect(640 - w / 2, y, w, h); recCx.fillStyle = '#fff'; ls.forEach((l, i) => recCx.fillText(l, 640, y + 36 + i * 38)); recCx.textAlign = 'left'; }
  }
}
function stopRec() { playing = false; rec.stop(); }
function recLive(plate) {
  if (rec) return stopRec(); $('cSub').checked = plate;
  recCv = document.createElement('canvas'); recCv.width = 1280; recCv.height = 720; recCx = recCv.getContext('2d');
  const type = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  if (!type) return alert('Этот браузер не умеет записывать видео со страницы.');
  const chunks = []; rec = new MediaRecorder(recCv.captureStream(FPS), { mimeType: type, videoBitsPerSecond: 8e6 });
  rec.ondataavailable = e => chunks.push(e.data);
  rec.onstop = () => { download(new Blob(chunks, { type }), (SC.name || 'аниматик') + ioName() + ($('cSub').checked ? '' : '_clean') + (type.includes('mp4') ? '.mp4' : '.webm')); rec = null; $('bRec').textContent = 'Рендер'; };
  T = (rIo() || { a: 0 }).a; frame(); recFrame(); rec.start(); playing = true; $('bRec').textContent = '■ Стоп'; $('bPlay').textContent = '❚❚ Пауза';
}
let rendering = false;
async function render(plate, mix) {       // каждый кадр ролика по очереди, ровно 24 к/с, 1280×720
  const cfg = { codec: 'avc1.640028', width: 1280, height: 720, bitrate: 8e6, framerate: FPS };
  if (!window.VideoEncoder || !(await VideoEncoder.isConfigSupported(cfg)).supported) return null;
  recCv = document.createElement('canvas'); recCv.width = 1280; recCv.height = 720; recCx = recCv.getContext('2d');
  const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width: 1280, height: 720 }, ...(mix ? { audio: { codec: mix.codec === 'opus' ? 'opus' : 'aac', sampleRate: 48000, numberOfChannels: 2 } } : {}), fastStart: 'in-memory' });
  let err = null; const enc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => err = e }); enc.configure(cfg);
  const io = rIo(), F0 = io ? Math.round(io.a * FPS) : 0, N = (io ? Math.round(io.b * FPS) : Math.round(total() * FPS)) - F0, was = [$('cPlate').checked, $('cSub').checked], t0 = T; if (plate) $('cSub').checked = true; else { $('cPlate').checked = false; $('cSub').checked = false; }
  renderer.setSize(1280, 720, false); renderer.setPixelRatio(1);
  for (let f = 0; f < N && rendering && !err; f++) {
    T = (F0 + f) / FPS; apply(T); renderer.render(scene, cam); recFrame();
    const vf = new VideoFrame(recCv, { timestamp: Math.round(f * 1e6 / FPS), duration: Math.round(1e6 / FPS) }); enc.encode(vf, { keyFrame: f % 48 === 0 }); vf.close();
    if (f % 12 === 0) { $('prog').textContent = `Рендер${plate ? ' с титрами' : ' чистой версии'}: ${Math.round(f / N * 100)}% · Esc — остановить`; await new Promise(r => setTimeout(r, 0)); }
    while (enc.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 4));
  }
  if (mix && rendering && !err) {
    const ae = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => err = e }); ae.configure({ codec: mix.codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 });
    const L0 = mix.getChannelData(0), R0 = mix.getChannelData(1), s0 = Math.round(F0 / FPS * 48000), n = Math.min(mix.length - s0, Math.round(N / FPS * 48000)), B = 4800;
    for (let i = 0; i < n && !err; i += B) { const m = Math.min(B, n - i), d = new Float32Array(m * 2); d.set(L0.subarray(s0 + i, s0 + i + m), 0); d.set(R0.subarray(s0 + i, s0 + i + m), m); const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: m, numberOfChannels: 2, timestamp: Math.round(i * 1e6 / 48000), data: d }); ae.encode(ad); ad.close(); }
    await ae.flush(); ae.close();
  }
  const ok = rendering && !err; if (ok) { await enc.flush(); muxer.finalize(); } enc.close();
  $('cPlate').checked = was[0]; $('cSub').checked = was[1]; T = t0; resize();
  return ok ? new Blob([muxer.target.buffer], { type: 'video/mp4' }) : false;
}
// окно перед рендером: какая версия нужна и весь ли ролик
$('bRec').onclick = () => {
  if (rec) return stopRec();
  if (rendering) { rendering = false; return; }
  const q = ioNow(), d = $('rdlg'); $('rRange').style.display = q ? '' : 'none'; $('rFrag').checked = !!q; $('rWhole').checked = !q; RALL = !q;
  if (q) { $('rFragT').textContent = `Фрагмент${ioName().startsWith('_шот') ? ' (' + ioName().slice(1) + ')' : ''}, ${(q.b - q.a).toFixed(2)} с`; $('rWholeT').textContent = `Весь ролик, ${total().toFixed(2)} с`; }
  playing = false; $('bPlay').textContent = '▶ Играть'; d.showModal(); let last = 'both'; try { last = localStorage.getItem('anim_rver') || last; } catch (e) { } (d.querySelector(`[data-v="${last}"]`) || d.querySelector('[data-v]')).focus();
};
$('rdlg').onclick = e => {
  if (e.target === $('rdlg') || e.target.id === 'rNo') return $('rdlg').close();
  const v = e.target.dataset.v; if (!v) return; RALL = !$('rFrag').checked; try { localStorage.setItem('anim_rver', v); } catch (e) { }
  $('rdlg').close(); doRender(v === 'both' ? [true, false] : [v === 'subs']);
};
async function doRender(vers) {
  rendering = true; playing = false; $('prog').style.display = 'flex'; $('bPlay').textContent = '▶ Играть';
  const name = (SC.name || 'аниматик') + ioName(); let fell = false;
  const mix = await mixForRender(); if (!mix && (SC.audio || []).length) toast('Этот браузер не кодирует звук: ролик будет без звука');
  for (const plate of vers) { const b = await render(plate, mix); if (b === null) { fell = true; break; } if (!b) break; download(b, name + (plate ? '' : '_clean') + '.mp4'); await new Promise(r => setTimeout(r, 400)); }
  rendering = false; $('prog').style.display = 'none'; frame();
  if (fell) recLive(vers[0]);
}
window.addEventListener('keydown', e => { if (rendering && e.code === 'Escape') rendering = false; });
// ---------- старт ----------
let init = null;
try { init = JSON.parse(localStorage.getItem('valpod_animatik')); } catch (e) { }
window.addEventListener('resize', resize);
SC = ensureSW(init && init.shots && init.shots.length ? migrate(init) : demoScene());
SC.audio = SC.audio || []; SC.subs = SC.subs || []; loadAudioAll();
rebuild(); ruApply(); fitTL(); drawInsp(); frame(); requestAnimationFrame(tick);
window.ANIM = { setScene, GE, splitSub, setLook, turnTo, HS, frameOn, setAngle, setBind, CS, subj, shotAt, setView, mixAudio, AUD, render: async p => { rendering = true; const b = await render(p, await mixForRender()); rendering = false; return b ? b.size : b; }, still: (t, w = 1280) => { renderer.setSize(w, w * 9 / 16, false); renderer.setPixelRatio(1); apply(t); renderer.render(scene, cam); return renderer.domElement.toDataURL('image/jpeg', 0.9); }, w2s: (x, y) => w2s(x, y).map(v => v / DPR), t2x, rows: () => ROWS.map(r => ({ n: r.n, y: r.y, t: r.keys.map(k => k.t + r.off) })), get sel() { return sel; }, get selKey() { return selKey; }, get multi() { return multi.size; }, get T() { return T; }, get scene() { return SC; }, seek: t => { T = t; frame(); } };
