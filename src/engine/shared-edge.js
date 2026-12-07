// Shared Edge Edit engine: detects coincident polygon vertices and shared edges
// across adjacent polygons so moving vertices or inserting edge points keeps
// seams flush with zero gaps while writing normal DPM polygons.

import { KIND_BY_TYPE } from './layers.js';

export const DEFAULT_SHARED_EDGE_TOL = 0.5;

function samePt(a, b, tolSq) {
  if (!a || !b) return false;
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy <= tolSq;
}

function iterPolys(doc, filter) {
  const out = [];
  if (!doc) return out;
  for (const o of doc.objects()) {
    if (!o || KIND_BY_TYPE[o.type] !== 'poly' || !Array.isArray(o.points) || o.points.length < 3) continue;
    if (filter && !filter(o)) continue;
    out.push(o);
  }
  return out;
}

/**
 * Given a list of seed vertex references `[{ obj, index }]`, finds all coincident
 * vertices on other eligible polygons within `tolerance` px.
 * Returns `{ map: Map<uid, Set<index>>, objects: Object[] }` containing ONLY
 * the peer vertices (excluding the exact `(obj.uid, index)` pairs already in seeds).
 */
export function findCoincidentVertices(doc, seeds, {
  tolerance = DEFAULT_SHARED_EDGE_TOL,
  filter = null
} = {}) {
  const map = new Map();
  const objByUid = new Map();
  if (!doc || !seeds?.length) return { map, objects: [] };

  const tol = Math.max(0, Number(tolerance) || 0);
  const tolSq = tol * tol;
  const seedKey = new Set();
  const seedPts = [];

  for (const s of seeds) {
    if (!s?.obj?.points || s.index < 0 || s.index >= s.obj.points.length) continue;
    seedKey.add(`${s.obj.uid}:${s.index}`);
    seedPts.push(s.obj.points[s.index]);
  }
  if (!seedPts.length) return { map, objects: [] };

  const polys = iterPolys(doc, filter);
  for (let pi = 0; pi < polys.length; pi++) {
    const o = polys[pi];
    const pts = o.points;
    for (let i = 0; i < pts.length; i++) {
      if (seedKey.has(`${o.uid}:${i}`)) continue;
      const p = pts[i];
      let hit = false;
      for (let si = 0; si < seedPts.length; si++) {
        if (samePt(p, seedPts[si], tolSq)) { hit = true; break; }
      }
      if (!hit) continue;
      let set = map.get(o.uid);
      if (!set) { set = new Set(); map.set(o.uid, set); objByUid.set(o.uid, o); }
      set.add(i);
    }
  }

  return { map, objects: [...objByUid.values()] };
}

/**
 * Finds all edges on other eligible polygons that share both endpoints (in either
 * direction) with edge `edgeIndex -> (edgeIndex + 1) % n` of `obj`.
 * Returns `[{ obj, edgeIndex, insertIndex }]`.
 */
export function findCoincidentEdges(doc, obj, edgeIndex, {
  tolerance = DEFAULT_SHARED_EDGE_TOL,
  filter = null
} = {}) {
  const matches = [];
  if (!doc || !obj || KIND_BY_TYPE[obj.type] !== 'poly' || !obj.points?.length) return matches;
  const n = obj.points.length;
  const i = ((edgeIndex % n) + n) % n;
  const a = obj.points[i];
  const b = obj.points[(i + 1) % n];
  const tol = Math.max(0, Number(tolerance) || 0);
  const tolSq = tol * tol;

  const polys = iterPolys(doc, filter);
  for (let pi = 0; pi < polys.length; pi++) {
    const peer = polys[pi];
    if (peer.uid === obj.uid) continue;
    const pts = peer.points;
    const m = pts.length;
    for (let k = 0; k < m; k++) {
      const p0 = pts[k];
      const p1 = pts[(k + 1) % m];
      const sameDir = samePt(p0, a, tolSq) && samePt(p1, b, tolSq);
      const revDir = samePt(p0, b, tolSq) && samePt(p1, a, tolSq);
      if (sameDir || revDir) {
        matches.push({ obj: peer, edgeIndex: k, insertIndex: k + 1 });
        break;
      }
    }
  }
  return matches;
}

/**
 * Returns all edges of `selectedObjs` that are shared with at least one other
 * eligible polygon in `doc` — used to highlight live seams on the canvas.
 */
export function findSharedEdgesForObjects(doc, selectedObjs, {
  tolerance = DEFAULT_SHARED_EDGE_TOL,
  filter = null
} = {}) {
  const seams = [];
  if (!doc || !selectedObjs?.length) return seams;
  const tol = Math.max(0, Number(tolerance) || 0);
  const tolSq = tol * tol;
  const polys = iterPolys(doc, filter);
  if (polys.length < 2) return seams;

  const seenPair = new Set();
  for (const obj of selectedObjs) {
    if (!obj || KIND_BY_TYPE[obj.type] !== 'poly' || !obj.points?.length) continue;
    const pts = obj.points;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      for (let pi = 0; pi < polys.length; pi++) {
        const peer = polys[pi];
        if (peer.uid === obj.uid) continue;
        const pPts = peer.points;
        const m = pPts.length;
        let found = false;
        for (let k = 0; k < m; k++) {
          const p0 = pPts[k];
          const p1 = pPts[(k + 1) % m];
          if ((samePt(p0, a, tolSq) && samePt(p1, b, tolSq)) || (samePt(p0, b, tolSq) && samePt(p1, a, tolSq))) {
            const pairKey = obj.uid < peer.uid ? `${obj.uid}:${i}-${peer.uid}:${k}` : `${peer.uid}:${k}-${obj.uid}:${i}`;
            if (!seenPair.has(pairKey)) {
              seenPair.add(pairKey);
              seams.push({ obj, edgeIndex: i, a, b, peer, peerEdgeIndex: k });
            }
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }
  }
  return seams;
}
