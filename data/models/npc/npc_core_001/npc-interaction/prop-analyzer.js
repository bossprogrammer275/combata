// Prop identification + measurement from raw GLB geometry. Pure three.js (works in the browser and in Node tools).
// Everything is measured in MODEL units; callers multiply by worldScale (see props.js). Y is up.
import * as THREE from 'three';

const PROXY_RE = /^(col_|collision|collider|proxy|ucx_|ubx_)|collision_proxies/i;
const JUNK_RE = /^(lamp|camera|light)/i;

export function collectTriangles(root) {
  root.updateMatrixWorld(true); const tris = [], proxies = []; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const path = o => { let s = ''; for (let p = o; p; p = p.parent) s = p.name + '/' + s; return s; };
  root.traverse(o => {
    if (!o.isMesh || !o.geometry.attributes.position) return;
    const isProxy = PROXY_RE.test(path(o)); if (JUNK_RE.test(o.name)) return;
    const pos = o.geometry.attributes.position, idx = o.geometry.index, n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i += 3) {
      const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld); b.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld); c.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
      const nrm = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)); const area = nrm.length() / 2; if (area < 1e-12) continue; nrm.normalize();
      const t = { a: a.clone(), b: b.clone(), c: c.clone(), n: nrm, area, cx: (a.x + b.x + c.x) / 3, cy: (a.y + b.y + c.y) / 3, cz: (a.z + b.z + c.z) / 3, mesh: o.name };
      (isProxy ? proxies : tris).push(t);
    }
  });
  return { tris, proxies };
}
const bbox = ts => { const bb = new THREE.Box3(); ts.forEach(t => { bb.expandByPoint(t.a); bb.expandByPoint(t.b); bb.expandByPoint(t.c); }); return bb; };
export function cluster1D(items, key, w, tol) {
  const s = [...items].sort((p, q) => key(p) - key(q)); const out = []; let cur = null;
  for (const it of s) { const k = key(it); if (cur && k - cur.last > tol) { out.push(cur); cur = null; } if (!cur) cur = { items: [], sumW: 0, sumKW: 0, last: k }; cur.items.push(it); cur.sumW += w(it); cur.sumKW += k * w(it); cur.last = k; }
  if (cur) out.push(cur); return out.map(c => ({ value: c.sumKW / c.sumW, area: c.sumW, items: c.items }));
}
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

function detectStairs(tris, bb, H) {
  const ups = tris.filter(t => t.n.y > 0.95); if (ups.length < 8) return null;
  const footprint = (bb.max.x - bb.min.x) * (bb.max.z - bb.min.z);
  const cl = cluster1D(ups, t => t.cy, t => t.area, 0.004 * H).filter(c => c.area > 0.0015 * footprint);
  if (cl.length < 4) return null;
  const medArea = median(cl.map(c => c.area)); const clKeep = cl.filter(c => c.area >= 0.5 * medArea);   // drop posts / stringer caps that share a tread height
  const treads = clKeep.map(c => {
    const maxA = Math.max(...c.items.map(t => t.area)); const big = c.items.filter(t => t.area >= 0.2 * maxA); const b = bbox(big);
    let cx = 0, cz = 0, w = 0; big.forEach(t => { cx += t.cx * t.area; cz += t.cz * t.area; w += t.area; });
    return { y: c.value, area: c.area, min: b.min.toArray(), max: b.max.toArray(), center: [cx / w, c.value, cz / w], cx: cx / w, cz: cz / w };
  }).sort((p, q) => p.y - q.y);
  const diffs = treads.slice(1).map((t, i) => t.y - treads[i].y); const rise = median(diffs);
  const regular = diffs.filter(d => Math.abs(d - rise) < 0.15 * rise || Math.abs(d - 2 * rise) < 0.15 * rise).length / diffs.length;
  if (regular < 0.6 || rise <= 0) return null;
  // flights = chains of treads, each one rise above the previous and a short, consistent horizontal step away (extra clusters such as posts or stringers never chain)
  const maxStep = 0.2 * Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z); const used = new Set(); const flights = [];
  for (let i = 0; i < treads.length; i++) {
    if (used.has(i)) continue; used.add(i); const chain = [treads[i]]; let dir = null, dirSum = new THREE.Vector2();
    for (;;) {
      const last = chain.at(-1); let best = -1, bestL = 1e9;
      for (let j = 0; j < treads.length; j++) {
        if (used.has(j)) continue; const t = treads[j]; const dy = t.y - last.y; if (dy < 0.8 * rise || dy > 3.2 * rise) continue;
        const step = new THREE.Vector2(t.cx - last.cx, t.cz - last.cz), L = step.length(); if (L < 1e-6 || L > maxStep * Math.max(1, Math.round(dy / rise))) continue;
        if (dir && step.clone().normalize().dot(dir) < 0.5) continue; const key = Math.round(dy / rise) * 1e6 + L; if (key < bestL) { bestL = key; best = j; }   // nearest rise first, then shortest step
      }
      if (best < 0) break; used.add(best); const t = treads[best]; dirSum.add(new THREE.Vector2(t.cx - last.cx, t.cz - last.cz).normalize()); dir = dirSum.clone().normalize(); chain.push(t);
    }
    flights.push({ treads: chain, dir });
  }
  const real = flights.filter(f => f.treads.length >= 3 && f.dir).map((f, i) => {
    const d = f.dir, T = f.treads; const count = Math.round((T.at(-1).y - T[0].y) / rise) + 1;
    const runs = T.slice(1).map((t, j) => { const n = Math.max(1, Math.round((t.y - T[j].y) / rise)); return Math.abs((t.cx - T[j].cx) * d.x + (t.cz - T[j].cz) * d.y) / n; });
    const run = median(runs); const width = median(T.map(t => Math.abs((t.max[0] - t.min[0]) * d.y) + Math.abs((t.max[2] - t.min[2]) * d.x)));
    return { id: 'flight_' + i, dir: [d.x, d.y], count, rise, run, width, treads: T.map(t => ({ y: t.y, center: t.center, min: t.min, max: t.max })) };
  });
  if (!real.length) return null;
  return { rise, regular, flights: real, confidence: Math.min(1, 0.5 + 0.5 * regular) };
}
function detectSeat(tris, bb, H, hint) {
  const footprint = (bb.max.x - bb.min.x) * (bb.max.z - bb.min.z);
  const band = tris.filter(t => t.n.y > 0.9 && t.cy > bb.min.y + 0.22 * H && t.cy < bb.min.y + 0.62 * H && t.area > 1e-9);
  const area = band.reduce((s, t) => s + t.area, 0); if (area < 0.25 * footprint) return null;
  const top = cluster1D(band, t => t.cy, t => t.area, 0.01 * H).sort((p, q) => q.area - p.area)[0];
  const sb = bbox(top.items.length > 40 ? band.filter(t => Math.abs(t.cy - top.value) < 0.03 * H) : top.items);
  // backrest: tall faces above the seat plane; which side (+z / -z / +x / -x) carries them?
  const above = tris.filter(t => t.cy > top.value + 0.12 * H && t.area > 1e-9); const mean = new THREE.Vector3(); let w = 0; above.forEach(t => { mean.x += t.cx * t.area; mean.z += t.cz * t.area; w += t.area; });
  const sc = sb.getCenter(new THREE.Vector3()); let facing = null, backrest = null;
  if (w > 0) { mean.divideScalar(w); const off = new THREE.Vector2(mean.x - sc.x, mean.z - sc.z); const seatDepthAxis = (sb.max.x - sb.min.x) > (sb.max.z - sb.min.z) ? 'z' : 'x';
    const back = seatDepthAxis === 'z' ? new THREE.Vector2(0, Math.sign(off.y) || 1) : new THREE.Vector2(Math.sign(off.x) || 1, 0); if (off.length() > 0.02 * H) { facing = [-back.x, -back.y]; const ab = bbox(above); backrest = { top: ab.max.y, hasBackrest: true }; } }
  const nameHit = /bench|seat|chair|sofa|stool|couch/i.test(hint);
  return { seatTop: top.value, bounds: { min: sb.min.toArray(), max: sb.max.toArray() }, center: [sc.x, top.value, sc.z], facing, backrest, confidence: Math.min(1, 0.55 + (facing ? 0.25 : 0) + (nameHit ? 0.2 : 0)) };
}
function detectLadder(tris, bb, H, hint) {
  const w = bb.max.x - bb.min.x, d = bb.max.z - bb.min.z; const nameHit = /ladder|rung/i.test(hint);
  const thin = Math.min(w, d), wide = Math.max(w, d); if (!(H / wide > 2.2 && thin / wide < 0.9 && (nameHit || true))) return nameHit ? { confidence: 0.5, rungs: [] } : null;
  const ups = tris.filter(t => t.n.y > 0.8 && t.area > 1e-9); const cl = cluster1D(ups, t => t.cy, t => t.area, 0.006 * H).filter(c => c.area > 1e-6);
  if (cl.length < 4) return nameHit ? { confidence: 0.5, rungs: [] } : null;
  const ys = cl.map(c => c.value), diffs = ys.slice(1).map((y, i) => y - ys[i]), sp = median(diffs); const reg = diffs.filter(x => Math.abs(x - sp) < 0.15 * sp).length / diffs.length;
  const depthSpread = Math.max(...cl.map(c => bbox(c.items).getSize(new THREE.Vector3()).z)); const stairsLike = depthSpread > 0.25 * wide;
  if (reg < 0.7 || (stairsLike && !nameHit)) return nameHit ? { confidence: 0.5, rungs: [] } : null;
  return { rungs: ys, spacing: sp, regular: reg, bottom: ys[0], top: ys[ys.length - 1], confidence: Math.min(1, 0.5 + 0.4 * reg + (nameHit ? 0.1 : 0)) };
}
function measureObstacle(tris, bb, H) {
  const sx = bb.max.x - bb.min.x, sz = bb.max.z - bb.min.z; const depthAxis = sx < sz ? 'x' : 'z', lenAxis = depthAxis === 'x' ? 'z' : 'x';
  // top surface height profile across the depth (from near edge to far edge), taken at mid-length: a flat wall vs a rounded hedge
  const L0 = (bb.min[lenAxis] + bb.max[lenAxis]) / 2, Lw = (bb.max[lenAxis] - bb.min[lenAxis]) * 0.12, D0 = bb.min[depthAxis], D1 = bb.max[depthAxis];
  const pts = []; for (const t of tris) for (const v of [t.a, t.b, t.c]) if (Math.abs(v[lenAxis] - L0) < Lw) pts.push(v);
  const prof = []; const N = 9; for (let i = 0; i < N; i++) { const lo = D0 + (D1 - D0) * i / N, hi = D0 + (D1 - D0) * (i + 1) / N; let m = -1e9; pts.forEach(v => { if (v[depthAxis] >= lo && v[depthAxis] <= hi) m = Math.max(m, v.y); }); prof.push([+(((lo + hi) / 2) - D0).toFixed(4), +m.toFixed(4)]); }
  const flatTop = prof.every(p => Math.abs(p[1] - prof[Math.floor(N / 2)][1]) < 0.02 * H);
  return { top: bb.max.y, base: bb.min.y, depthAxis, lengthAxis: lenAxis, depth: depthAxis === 'x' ? sx : sz, length: depthAxis === 'x' ? sz : sx, topProfileAcrossDepth: prof, flatTop, bounds: { min: bb.min.toArray(), max: bb.max.toArray() } };
}

/** Identify and measure a prop. @returns {{type, confidence, reasons, units:'model', metrics, proxies}} */
export function analyzeProp(root, { hint = '' } = {}) {
  const { tris, proxies } = collectTriangles(root); const bb = bbox(tris); const H = bb.max.y - bb.min.y; const reasons = [];
  const res = { type: 'obstacle', confidence: 0.4, reasons, units: 'model', bounds: { min: bb.min.toArray(), max: bb.max.toArray() }, height: H, triangles: tris.length, proxyCount: proxies.length };
  const stairs = detectStairs(tris, bb, H), seat = detectSeat(tris, bb, H, hint), ladder = detectLadder(tris, bb, H, hint);
  const cands = [];
  if (stairs) cands.push(['stairs', stairs.confidence, stairs]); if (ladder && ladder.rungs?.length) cands.push(['ladder', ladder.confidence, ladder]);
  if (seat) cands.push(['seat', seat.confidence + (stairs ? -0.3 : 0), seat]);
  if (/hedge|bush|fence|wall|barrier|crate|box|rail/i.test(hint)) cands.push(['obstacle', 0.6, null]);
  cands.sort((a, b) => b[1] - a[1]);
  if (cands.length && cands[0][2]) { res.type = cands[0][0]; res.confidence = cands[0][1]; res[res.type] = cands[0][2]; reasons.push(`best geometric match: ${res.type} (${cands[0][1].toFixed(2)})`); cands.slice(1).forEach(c => reasons.push(`also considered ${c[0]} (${c[1].toFixed(2)})`)); }
  else reasons.push('no stair/seat/ladder pattern in the geometry - treated as an obstacle (wall/hedge/fence/crate)');
  if (res.type === 'obstacle') { res.obstacle = measureObstacle(tris, bb, H);
    // separate pieces (e.g. fence panels) are measured one by one: union meshes whose boxes touch
    const byMesh = new Map(); tris.forEach(t => { (byMesh.get(t.mesh) ?? byMesh.set(t.mesh, []).get(t.mesh)).push(t); });
    let groups = [...byMesh.entries()].map(([name, ts]) => ({ names: [name], tris: ts, box: bbox(ts) })); const pad = 0;   // strict overlap only: touching corner panels stay separate pieces
    for (let merged = true; merged;) { merged = false; outer: for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) { if (groups[i].box.clone().expandByScalar(pad).intersectsBox(groups[j].box)) { groups[i].names.push(...groups[j].names); groups[i].tris.push(...groups[j].tris); groups[i].box = bbox(groups[i].tris); groups.splice(j, 1); merged = true; break outer; } } }
    if (groups.length > 1) res.parts = groups.map(g => ({ names: g.names, obstacle: measureObstacle(g.tris, g.box, g.box.max.y - g.box.min.y) })); res.confidence = Math.max(res.confidence, cands[0]?.[1] ?? 0.5); }
  return res;
}
