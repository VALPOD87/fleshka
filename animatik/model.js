// Модель сцены: дорожки ключей по параметрам, кривые, перевод старого формата.
// Ключ: { t, v, e }. e — кривая отрезка ОТ этого ключа до следующего:
// нет — плавно, 'hold' — скачок, [x1,y1,x2,y2] — кривая Безье как в After Effects.
export const SMOOTH = [0.42, 0, 0.58, 1], LINEAR = [0, 0, 1, 1];
// Шаблоны как в плагинах After Effects: влияние на выходе из ключа и на входе в следующий, в процентах.
export const INF = (o, i) => [Math.round(o * 10) / 1000, 0, Math.round((100 - i) * 10) / 1000, 1];
// подписи как в плагине: вход (в следующий ключ) / выход (из этого ключа)
export const PRESETS = [
  ['Линейно', LINEAR], ['33 / 75', INF(75, 33)], ['75 / 33', INF(33, 75)], ['29 / 100', INF(100, 29)], ['100 / 31', INF(31, 100)],
  ['100 / 100', INF(100, 100)], ['75 / 75', INF(75, 75)], ['50 / 50', INF(50, 50)], ['33 / 33', INF(33, 33)],
  ['25 / 25', INF(25, 25)], ['10 / 10', INF(10, 10)], ['5 / 100', INF(100, 5)], ['100 / 5', INF(5, 100)],
  ['С замахом', [0.36, 0, 0.66, -0.4]], ['С перелётом', [0.34, 1.4, 0.64, 1]], ['Скачок', 'hold']];
export const ktype = e => e === 'hold' ? 'hold' : e === 'auto' ? 'auto' : e && e[0] === e[1] && e[2] === e[3] ? 'lin' : 'bez';
export function bez(e, u) {
  const [x1, y1, x2, y2] = e;
  if (x1 === y1 && x2 === y2) return u;
  const f = (a, b, s) => ((1 - 3 * b + 3 * a) * s + (3 * b - 6 * a)) * s * s + 3 * a * s;
  let lo = 0, hi = 1, s = u;
  for (let i = 0; i < 24; i++) { const x = f(x1, x2, s); if (Math.abs(x - u) < 1e-5) break; if (x < u) lo = s; else hi = s; s = (lo + hi) / 2; }
  return f(y1, y2, s);
}
export const ez = (e, u) => e === 'hold' ? 0 : bez(Array.isArray(e) ? e : SMOOTH, u);
const lerp = (a, b, u) => a + (b - a) * u;
export const L = {
  num: lerp,
  vec: (a, b, u) => a.map((x, i) => lerp(x, b[i], u)),
  ang: (a, b, u) => a + ((((b - a) % 360) + 540) % 360 - 180) * u,
};
export function seg(keys, t) {
  if (!keys || !keys.length) return null;
  let i = -1;
  for (let k = 0; k < keys.length; k++) if (keys[k].t <= t + 1e-6) i = k;
  if (i < 0) return { a: keys[0], b: null, u: 0 };
  const a = keys[i], b = keys[i + 1];
  return { a, b: b || null, u: b ? Math.min(1, Math.max(0, (t - a.t) / Math.max(1e-6, b.t - a.t))) : 0 };
}
export function val(keys, t, kind, dflt) {
  const s = seg(keys, t); if (!s) return dflt;
  if (!s.b || s.a.e === 'hold') return s.a.v;
  if (kind === 'vec' && (s.a.sm || s.b.sm)) return spath(keys, s, s.a.e === 'auto' || s.b.e === 'auto' ? s.u : ez(s.a.e, s.u));
  if (s.a.e === 'auto' || s.b.e === 'auto') return herm(keys, s, kind);
  return L[kind](s.a.v, s.b.v, ez(s.a.e, s.u));
}
// Авто-Безье (круглый ключ): значение проходит через ключ без остановки, скорость берётся по соседним ключам.
// Сглаженный путь в пространстве (как «плавная» точка пути в AE): у ключа с sm траектория проходит через него дугой.
// Время по пути (разгон и торможение) задаёт обычная кривая скорости, форму пути — этот сплайн.
function spath(keys, s, u) {
  const i = keys.indexOf(s.a), A = s.a.v, B = s.b.v, P = i > 0 ? keys[i - 1].v : null, N = keys[i + 2] ? keys[i + 2].v : null;
  const d = (p, q) => Math.hypot(...p.map((x, j) => x - q[j])), dab = d(A, B), chord = B.map((x, j) => x - A[j]);
  const tan = (on, p, k, n) => { if (!on || !p || !n) return chord; const l = d(p, n); return l < 1e-6 ? chord : n.map((x, j) => (x - p[j]) * dab / l); };      // направление — по соседям, длина — как у хорды: скорость в ключе совпадает с обеих сторон
  const m0 = tan(s.a.sm, P, A, B), m1 = tan(s.b.sm, A, B, N), u2 = u * u, u3 = u2 * u;
  return A.map((a, j) => (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * m0[j] + (-2 * u3 + 3 * u2) * B[j] + (u3 - u2) * m1[j]);
}
function herm(keys, s, kind) {
  const { a, b, u } = s, i = keys.indexOf(a), p = keys[i - 1], n = keys[i + 2], dt = Math.max(1e-6, b.t - a.t);
  const arr = v => Array.isArray(v) ? v : [v], w = x => kind === 'ang' ? ((x % 360) + 540) % 360 - 180 : x;
  const A = arr(a.v), B = arr(b.v), P = p && arr(p.v), N = n && arr(n.v), lin = e => Array.isArray(e) && e[0] === e[1] && e[2] === e[3];
  const out = A.map((av, c) => {
    const d = w(B[c] - av);
    const m0 = a.e === 'auto' ? (P && p.e !== 'hold' ? (d + w(av - P[c])) / (b.t - p.t) : 0) : lin(a.e) ? d / dt : 0;
    const m1 = b.e === 'auto' ? (N ? (w(N[c] - B[c]) + d) / (n.t - a.t) : 0) : lin(a.e) ? d / dt : 0;
    const u2 = u * u, u3 = u2 * u;
    return av + (u3 - 2 * u2 + u) * dt * m0 + (3 * u2 - 2 * u3) * d + (u3 - u2) * dt * m1;
  });
  return Array.isArray(a.v) ? out : out[0];
}
export const step = (keys, t, dflt) => { const s = seg(keys, t); return s ? (s.a.t <= t + 1e-6 ? s.a.v : dflt) : dflt; };
export const HGT = (m, kid, sc = 1) => m === 'sit' ? [0.45, (kid ? 0.42 : 0.62) * sc] : m === 'lap' ? [0.62, 0.42 * sc] : [0, (kid ? 0.95 : 1.42) * sc];
export const heroH = h => h.h || (h.kid ? 1.15 : 1.68);                      // рост стоя, м
const hsc = h => h.h ? h.h / (h.kid ? 1.15 : 1.68) : 1;

// поворот корпуса: ручные ключи + автоповорот по ходу там, где ручных ключей на отрезке движения нет
export function rotKeys(h) {
  const pos = h.tr.pos, man = h.tr.rot || [];
  if (man.length === 1 && !(h.sw && h.sw.rot)) return man;          // поворот задан одним значением, без анимации
  const ev = man.map(k => ({ t: k.t, o: 0, k }));
  for (let i = 0; i + 1 < pos.length; i++) {
    const a = pos[i], b = pos[i + 1], dx = b.v[0] - a.v[0], dy = b.v[1] - a.v[1];
    if (a.e === 'hold' || Math.hypot(dx, dy) < 0.08) continue;
    if (man.some(k => k.t > a.t + 1e-6 && k.t <= b.t + 1e-6)) continue;
    ev.push({ t: a.t, o: 1, a, b, dir: Math.atan2(dy, dx) * 180 / Math.PI });
  }
  ev.sort((x, y) => x.t - y.t || x.o - y.o);
  const out = [];
  for (const e of ev) {
    if (!e.o) { out.push(e.k); continue; }
    const h0 = out.length ? out[out.length - 1].v : e.dir, d = e.b.t - e.a.t;
    out.push({ t: e.a.t, v: h0, auto: 1 }, { t: e.a.t + d * 0.3, v: e.dir, auto: 1 }, { t: e.b.t, v: e.dir, auto: 1 });
  }
  return out;
}
const wrap180 = x => ((x % 360) + 540) % 360 - 180;
function camAt(sc, t) { let t0 = 0; for (let i = 0; i < sc.shots.length; i++) { const q = sc.shots[i]; if (t < t0 + q.dur - 0.004 || i === sc.shots.length - 1) return camState(q, t - t0, sc, t0).pos; t0 += q.dur; } return null; }
// sc нужен только для взгляда: без него голова берётся из старой дорожки «Голова»
export function heroState(h, t, sc) {
  const pose = step(h.tr.pose, t, 'stand'); if (pose === 'off') return null;
  const p = val(h.tr.pos, t, 'vec', [0, 0]);
  const hk = hsc(h); let [base, hgt] = HGT(pose, h.kid, hk);
  const nx = (h.tr.pose || []).find(k => k.t > t + 1e-6);       // плавно садится и встаёт за 0,45 с до ключа позы
  if (nx && nx.v !== 'off' && nx.t - t < 0.45) { const u = bez(SMOOTH, 1 - (nx.t - t) / 0.45), n = HGT(nx.v, h.kid, hk); base = lerp(base, n[0], u); hgt = lerp(hgt, n[1], u); }
  const r = val(rotKeys(h), t, 'ang', 0), eyeZ = base + hgt + (h.kid ? 0.11 : 0.14); let head = val(h.tr.head, t, 'ang', 0), pitch = Math.max(-60, Math.min(60, val(h.tr.tilt, t, 'num', 0))), look = null;      // наклон головы вручную: + вверх, − вниз
  const lk = h.tr.lookTo;
  if (sc && lk && lk.length) {          // взгляд: ключи «на кого», голова поворачивается за 0,4 с после ключа
    const dirOf = m => {
      const q = !m || m === 'none' ? null : m === 'pt' ? val(h.tr.look, t, 'vec', null) : m === 'cam' ? camAt(sc, t) : refPos(sc, m, t, true);
      if (!q) return [r + val(h.tr.head, t, 'ang', 0), 0, null];
      const dx = q[0] - p[0], dy = q[1] - p[1], dz = (q[2] === undefined ? eyeZ : q[2]) - eyeZ, dh = Math.hypot(dx, dy);
      return dh < 0.03 ? [r, 0, q] : [Math.atan2(dy, dx) * 180 / Math.PI, Math.atan2(dz, dh) * 180 / Math.PI, q];
    };
    let i = -1; for (let j = 0; j < lk.length; j++) if (lk[j].t <= t + 1e-6) i = j;
    let [ya, pi, q] = dirOf(i < 0 ? 'none' : lk[i].v); look = q;
    if (i >= 0 && t - lk[i].t < 0.4) { const u = bez(SMOOTH, Math.max(0, (t - lk[i].t) / 0.4)), [y0, p0] = dirOf(i > 0 ? lk[i - 1].v : 'none'); ya = y0 + wrap180(ya - y0) * u; pi = p0 + (pi - p0) * u; }
    head = Math.max(-80, Math.min(80, wrap180(ya - r))); pitch = Math.max(-50, Math.min(50, pi));
  }
  return { x: p[0], y: p[1], r, head, pitch, look, base, hgt, m: pose, eye: base + hgt + (h.kid ? 0.11 : 0.14), top: base + hgt + (h.kid ? 0.21 : 0.27) };
}
export function propState(p, t) {
  if (!step(p.tr.vis, t, 1)) return null;
  return val(p.tr.pos, t, 'vec', null);
}
export const propRot = (p, t) => val(p.tr.rot, t, 'vec', [0, 0, 0]);
// привязка: 'hero:ИМЯ' или 'prop:ИМЯ' -> точка в мире (у героя для цели берутся глаза, для позиции — пол под ним)
export function refPos(sc, ref, t, eye) {
  if (!ref || !sc) return null; const i = ref.indexOf(':'), kind = ref.slice(0, i), id = ref.slice(i + 1);
  if (kind === 'hero') { const h = sc.heroes.find(q => q.id === id); if (!h) return null; const st = heroState(h, t); if (st) return [st.x, st.y, eye ? st.eye : 0]; const p = val(h.tr.pos, t, 'vec', [0, 0]); return [p[0], p[1], eye ? heroH(h) - 0.12 : 0]; }
  const p = sc.props.find(q => q.id === id); return p ? val(p.tr.pos, t, 'vec', [0, 0, 0.8]).slice(0, 3) : null;
}
export const bindOff = (s, n, ts, sc, t0) => (s.bind && s.bind[n] && refPos(sc, s.bind[n], (t0 || 0) + ts, n === 'aim')) || [0, 0, 0];
// камера шота в мире: ключи хранят либо точку, либо смещение от объекта, к которому привязаны
export function camState(s, ts, sc, t0) {
  const add = n => { const v = val(s.tr[n], ts, 'vec'), o = bindOff(s, n, ts, sc, t0); return v.map((x, i) => x + o[i]); };
  return { pos: add('pos'), aim: add('aim'), lens: val(s.tr.lens, ts, 'num') };
}
export function staticPos(keys, t, fallback) {      // анимация декораций из старого формата (дверь, стул)
  const s = seg(keys, t); if (!s || !s.a) return fallback;
  if (!s.b || Math.hypot(s.b.p[0] - s.a.p[0], s.b.p[1] - s.a.p[1]) > 5) return s.a.p;
  const u = bez(SMOOTH, s.u); return s.a.p.map((x, i) => lerp(x, s.b.p[i], u));
}

// ---------- перевод сцены из первого формата (один ключ на всё) ----------
const R3 = v => Math.round(v * 1000) / 1000;
export function migrate(sc) {
  if (sc.v === 2) return sc;
  for (const h of sc.heroes || []) {
    if (h.tr) continue;
    const tr = { pos: [], rot: [], head: [], pose: [] }; let last = null;
    for (const k of h.keys || []) {
      if (k.off) { tr.pose.push({ t: k.t, v: 'off' }); if (last) { tr.pos.push({ t: k.t, v: [last.x, last.y], e: 'hold' }); tr.rot.push({ t: k.t, v: last.r, e: 'hold' }); } continue; }
      tr.pos.push({ t: k.t, v: [k.x, k.y] }); tr.rot.push({ t: k.t, v: k.r }); last = k;
      const lp = tr.pose[tr.pose.length - 1]; if (!lp || lp.v !== k.m) tr.pose.push({ t: k.t, v: k.m });
    }
    for (const k of h.head || []) tr.head.push({ t: k.t, v: k.a });
    h.tr = tr; delete h.keys; delete h.head;
  }
  for (const p of sc.props || []) {
    if (p.tr) continue;
    const tr = { pos: [], vis: [] }; let last = null, on = null;
    for (const k of p.keys || []) {
      if (k.off) { if (on !== 0) tr.vis.push({ t: k.t, v: 0 }); on = 0; if (last) tr.pos.push({ t: k.t, v: last.slice(), e: 'hold' }); continue; }
      if (on !== 1) tr.vis.push({ t: k.t, v: 1 }); on = 1;
      const pk = tr.pos[tr.pos.length - 1];
      if (pk && pk.e !== 'hold' && Math.hypot(k.p[0] - pk.v[0], k.p[1] - pk.v[1]) > 5) pk.e = 'hold';
      tr.pos.push({ t: k.t, v: k.p.slice() }); last = k.p;
    }
    if (tr.vis.length && tr.vis[0].v === 1 && tr.vis[0].t > 0) tr.vis.unshift({ t: 0, v: 0 });
    p.tr = tr; delete p.keys;
  }
  for (const s of sc.shots || []) {
    if (s.tr) continue;
    const tr = { pos: [], aim: [], lens: [] }, one = s.cam.length === 1;
    for (const k of s.cam) { const t = one ? 0 : R3(k.t * s.dur); tr.pos.push({ t, v: k.pos.slice() }); tr.aim.push({ t, v: k.aim.slice() }); }
    tr.lens.push({ t: 0, v: s.cam[0].lens });
    if (s.cam.some(k => k.lens !== s.cam[0].lens)) tr.lens = s.cam.map(k => ({ t: R3(k.t * s.dur), v: k.lens }));
    s.tr = tr; delete s.cam;
  }
  sc.v = 2; return sc;
}
