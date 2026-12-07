// Pure geometry helpers for Edge Extrude: pulling any polygon edge outward/inward
// to create a clean new ledge directly inside the existing polygon (100% DPM-compatible).

import { distanceToSegment, signedArea } from './geometry.js';

const MIN_EDGE_LEN = 1e-4;
const MIN_EXTRUDE_DIST = 0.5;

/**
 * Returns the outward-pointing unit normal of edge (i -> (i+1)%n) for a polygon.
 * Screen/map coordinates have +Y downward:
 * - Positive signedArea (clockwise in screen space) has outward normal (dy, -dx) / len.
 * - Negative signedArea (CCW in screen space) has outward normal (-dy, dx) / len.
 */
export function edgeOutwardNormal(points, edgeIndex) {
  if (!Array.isArray(points) || points.length < 3) return { x: 0, y: -1 };
  const n = points.length;
  const i = ((edgeIndex % n) + n) % n;
  const a = points[i];
  const b = points[(i + 1) % n];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < MIN_EDGE_LEN) return { x: 0, y: -1 };
  const area = signedArea(points);
  // In Y-down coordinates, clockwise (area > 0) has interior to the right of A->B,
  // so outward normal is to the left of A->B: (dy, -dx).
  const sign = area >= 0 ? 1 : -1;
  return { x: (sign * dy) / len, y: (-sign * dx) / len };
}

/**
 * Computes the extruded offset vector { dx, dy, distance, normal } for a raw pointer drag delta.
 * When `lockNormal` is true, projects delta onto the edge's outward normal.
 */
export function computeExtrudeOffset(points, edgeIndex, delta, { lockNormal = true } = {}) {
  const normal = edgeOutwardNormal(points, edgeIndex);
  const rawDx = Number(delta?.x) || 0;
  const rawDy = Number(delta?.y) || 0;
  if (lockNormal) {
    const signedDist = rawDx * normal.x + rawDy * normal.y;
    return {
      dx: normal.x * signedDist,
      dy: normal.y * signedDist,
      distance: signedDist,
      magnitude: Math.abs(signedDist),
      normal
    };
  }
  const signedDist = rawDx * normal.x + rawDy * normal.y;
  return {
    dx: rawDx,
    dy: rawDy,
    distance: signedDist,
    magnitude: Math.hypot(rawDx, rawDy),
    normal
  };
}

/**
 * Returns a new point array with edge (edgeIndex -> edgeIndex+1) extruded by `delta`.
 * Inserts two new vertices [A', B'] between A and B so the polygon remains a single
 * closed DPM polygon. Returns null if the drag distance is below `minDistance`.
 */
export function extrudePolygonEdge(points, edgeIndex, delta, {
  lockNormal = true,
  minDistance = MIN_EXTRUDE_DIST
} = {}) {
  if (!Array.isArray(points) || points.length < 3) return null;
  const n = points.length;
  const i = ((edgeIndex % n) + n) % n;
  const next = (i + 1) % n;
  const a = points[i];
  const b = points[next];
  if (Math.hypot(b.x - a.x, b.y - a.y) < MIN_EDGE_LEN) return null;

  const off = computeExtrudeOffset(points, i, delta, { lockNormal });
  if (off.magnitude < minDistance) return null;

  const aPrime = { x: a.x + off.dx, y: a.y + off.dy };
  const bPrime = { x: b.x + off.dx, y: b.y + off.dy };

  const out = [];
  for (let k = 0; k < n; k++) {
    out.push({ x: points[k].x, y: points[k].y });
    if (k === i) {
      out.push(aPrime, bPrime);
    }
  }
  return {
    points: out,
    newIndices: [i + 1, i + 2],
    a,
    b,
    aPrime,
    bPrime,
    offset: off
  };
}

/**
 * Finds the nearest polygon edge to world point `w` within `tolerance` px.
 * Prioritizes `preferred` objects (e.g. current selection) before falling back to `others`.
 */
export function pickExtrudeEdge(preferred, others, w, tolerance) {
  const search = list => {
    let best = null;
    for (let oi = 0; oi < list.length; oi++) {
      const o = list[oi];
      if (!o || !Array.isArray(o.points) || o.points.length < 3) continue;
      const pts = o.points;
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        if (Math.hypot(b.x - a.x, b.y - a.y) < MIN_EDGE_LEN) continue;
        const d = distanceToSegment(w, a, b);
        if (d.distance <= tolerance && (!best || d.distance < best.distance)) {
          best = { obj: o, edgeIndex: i, a, b, at: { x: d.x, y: d.y }, distance: d.distance };
        }
      }
    }
    return best;
  };
  return search(preferred) || search(others);
}
