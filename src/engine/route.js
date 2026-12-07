// Route & Bottleneck Compare engine:
// Computes a 2D clearance field over playable water using an exact O(W*H)
// Euclidean Distance Transform, then runs body-width-aware A* pathfinding
// (with widest-path bottleneck fallback when blocked) to compare swim routes.

import { buildPlayableWaterQuery } from './readability.js';
import { clamp } from './geometry.js';

const INF = 1e12;
const SQRT2 = Math.SQRT2;
const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [-1, 1, SQRT2], [1, -1, SQRT2], [-1, -1, SQRT2]
];

export const BODY_PRESETS = [
  { id: 'small', label: 'Small (Clownfish)', widthPx: 22 },
  { id: 'medium', label: 'Medium (Shark)', widthPx: 44 },
  { id: 'large', label: 'Large (Orca)', widthPx: 56 },
  { id: 'xl', label: 'XL (Whale)', widthPx: 72 }
];

// Felzenszwalb & Huttenlocher 1D squared Euclidean distance transform in O(n).
function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

/**
 * Samples playable water onto a uniform grid and computes exact Euclidean clearance
 * (distance in px from each water cell center to the nearest solid/air/world wall).
 */
export function buildRouteGrid(doc, { maxDim = 240, hiddenUids = null } = {}) {
  const W = Math.max(10, Number(doc?.pixelWidth) || 2000);
  const H = Math.max(10, Number(doc?.pixelHeight) || 2000);
  const cell = Math.max(4, Math.max(W, H) / Math.max(32, maxDim));
  const cols = Math.max(4, Math.ceil(W / cell));
  const rows = Math.max(4, Math.ceil(H / cell));
  const total = cols * rows;

  const query = buildPlayableWaterQuery(doc, { hiddenUids });
  const water = new Uint8Array(total);
  const dt = new Float64Array(total);

  for (let r = 0; r < rows; r++) {
    const wy = (r + 0.5) * cell;
    const rowOff = r * cols;
    for (let c = 0; c < cols; c++) {
      const wx = (c + 0.5) * cell;
      const ok = wx > 0 && wx < W && wy > 0 && wy < H && query.inPlayableWater(wx, wy);
      water[rowOff + c] = ok ? 1 : 0;
      dt[rowOff + c] = ok ? INF : 0;
    }
  }

  // 2-pass exact 2D EDT (columns then rows)
  const maxN = Math.max(cols, rows);
  const f = new Float64Array(maxN);
  const d = new Float64Array(maxN);
  const v = new Int32Array(maxN);
  const z = new Float64Array(maxN + 1);

  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) f[r] = dt[r * cols + c];
    edt1d(f, rows, d, v, z);
    for (let r = 0; r < rows; r++) dt[r * cols + c] = d[r];
  }
  for (let r = 0; r < rows; r++) {
    const rowOff = r * cols;
    for (let c = 0; c < cols; c++) f[c] = dt[rowOff + c];
    edt1d(f, cols, d, v, z);
    for (let c = 0; c < cols; c++) dt[rowOff + c] = d[c];
  }

  const clearancePx = new Float32Array(total);
  for (let r = 0; r < rows; r++) {
    const wy = (r + 0.5) * cell;
    const rowOff = r * cols;
    for (let c = 0; c < cols; c++) {
      const i = rowOff + c;
      if (!water[i]) { clearancePx[i] = 0; continue; }
      const wx = (c + 0.5) * cell;
      const worldWall = Math.min(wx, W - wx, wy, H - wy);
      clearancePx[i] = Math.min(Math.sqrt(dt[i]) * cell, worldWall);
    }
  }

  return { cols, rows, cell, width: W, height: H, water, clearancePx };
}

function worldToCell(grid, p) {
  const c = clamp(Math.floor(p.x / grid.cell), 0, grid.cols - 1);
  const r = clamp(Math.floor(p.y / grid.cell), 0, grid.rows - 1);
  return { c, r };
}

function cellToWorld(grid, c, r) {
  return { x: (c + 0.5) * grid.cell, y: (r + 0.5) * grid.cell };
}

function nearestWaterCell(grid, p, minClearance = 0, maxRadius = 6) {
  const { c: sc, r: sr } = worldToCell(grid, p);
  const startIdx = sr * grid.cols + sc;
  if (grid.water[startIdx] && grid.clearancePx[startIdx] >= minClearance) {
    return { c: sc, r: sr, idx: startIdx };
  }
  let best = null;
  let bestDistSq = Infinity;
  for (let rad = 1; rad <= maxRadius; rad++) {
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        if (Math.abs(dr) !== rad && Math.abs(dc) !== rad) continue;
        const nr = sr + dr;
        const nc = sc + dc;
        if (nr < 0 || nr >= grid.rows || nc < 0 || nc >= grid.cols) continue;
        const idx = nr * grid.cols + nc;
        if (!grid.water[idx] || grid.clearancePx[idx] < minClearance) continue;
        const dSq = dr * dr + dc * dc;
        if (dSq < bestDistSq) { bestDistSq = dSq; best = { c: nc, r: nr, idx }; }
      }
    }
    if (best) return best;
  }
  // Fallback to any nearby water cell regardless of clearance
  if (minClearance > 0) return nearestWaterCell(grid, p, 0, maxRadius);
  return null;
}

class MinHeap {
  constructor() { this.items = []; }
  get size() { return this.items.length; }
  push(key, val) {
    const a = this.items;
    a.push({ key, val });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].key <= a[i].key) break;
      const t = a[p]; a[p] = a[i]; a[i] = t;
      i = p;
    }
  }
  pop() {
    const a = this.items;
    if (!a.length) return null;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      const n = a.length;
      while (true) {
        let m = i;
        const l = i * 2 + 1, r = l + 1;
        if (l < n && a[l].key < a[m].key) m = l;
        if (r < n && a[r].key < a[m].key) m = r;
        if (m === i) break;
        const t = a[m]; a[m] = a[i]; a[i] = t;
        i = m;
      }
    }
    return top;
  }
}

function segmentClear(grid, a, b, minClearance) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(2, Math.ceil(dist / (grid.cell * 0.5)));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const c = clamp(Math.floor((a.x + dx * t) / grid.cell), 0, grid.cols - 1);
    const r = clamp(Math.floor((a.y + dy * t) / grid.cell), 0, grid.rows - 1);
    const idx = r * grid.cols + c;
    if (!grid.water[idx] || grid.clearancePx[idx] < minClearance) return false;
  }
  return true;
}

function smoothPoints(grid, rawPts, minClearance) {
  if (rawPts.length <= 2) return rawPts;
  const out = [rawPts[0]];
  let i = 0;
  while (i < rawPts.length - 1) {
    let next = i + 1;
    for (let j = rawPts.length - 1; j > i + 1; j--) {
      if (segmentClear(grid, rawPts[i], rawPts[j], minClearance)) {
        next = j;
        break;
      }
    }
    out.push(rawPts[next]);
    i = next;
  }
  return out;
}

function analyzePath(grid, cellIndices, startWorld, goalWorld, minClearance, smooth) {
  const pts = [startWorld];
  let minClear = Infinity;
  let bottleIdx = cellIndices[0];

  // Skip immediate start/goal edge cell when measuring corridor bottleneck if path has interior cells
  const trim = cellIndices.length > 4 ? 1 : 0;
  for (let i = 0; i < cellIndices.length; i++) {
    const idx = cellIndices[i];
    const r = Math.floor(idx / grid.cols);
    const c = idx - r * grid.cols;
    pts.push(cellToWorld(grid, c, r));
    if (i >= trim && i < cellIndices.length - trim) {
      const cl = grid.clearancePx[idx];
      if (cl < minClear) { minClear = cl; bottleIdx = idx; }
    }
  }
  pts.push(goalWorld);

  if (!Number.isFinite(minClear)) {
    minClear = grid.clearancePx[bottleIdx] || 0;
  }
  const br = Math.floor(bottleIdx / grid.cols);
  const bc = bottleIdx - br * grid.cols;
  const bottleneckPos = cellToWorld(grid, bc, br);

  const finalPts = smooth ? smoothPoints(grid, pts, minClearance) : pts;
  let lengthPx = 0;
  for (let i = 1; i < finalPts.length; i++) {
    lengthPx += Math.hypot(finalPts[i].x - finalPts[i - 1].x, finalPts[i].y - finalPts[i - 1].y);
  }

  return {
    points: finalPts,
    lengthPx,
    lengthUnits: lengthPx / 10,
    minClearancePx: minClear,
    minWidthPx: minClear * 2,
    minWidthUnits: (minClear * 2) / 10,
    bottleneck: {
      x: bottleneckPos.x,
      y: bottleneckPos.y,
      radiusPx: minClear,
      widthPx: minClear * 2,
      widthUnits: (minClear * 2) / 10
    }
  };
}

/**
 * Finds the shortest swim route between `start` and `goal` for a creature of `bodyWidthPx`.
 * If the passage is too narrow, runs a widest-path fallback to report the exact pinch
 * location and maximum passable body width.
 */
export function findSwimRoute(grid, start, goal, { bodyWidthPx = 44 } = {}) {
  if (!grid || !start || !goal) return null;
  const bodyRadius = Math.max(2, Number(bodyWidthPx) / 2);
  const sCell = nearestWaterCell(grid, start, bodyRadius);
  const gCell = nearestWaterCell(grid, goal, bodyRadius);
  if (!sCell || !gCell) {
    return { status: 'no-water', blocked: true, points: [start, goal], lengthPx: 0, lengthUnits: 0, bottleneck: null };
  }

  const total = grid.cols * grid.rows;
  const gScore = new Float64Array(total);
  gScore.fill(INF);
  const prev = new Int32Array(total);
  prev.fill(-1);
  const closed = new Uint8Array(total);
  const heap = new MinHeap();

  const heur = (c, r) => {
    const dx = Math.abs(c - gCell.c);
    const dy = Math.abs(r - gCell.r);
    return (Math.max(dx, dy) + (SQRT2 - 1) * Math.min(dx, dy));
  };

  gScore[sCell.idx] = 0;
  heap.push(heur(sCell.c, sCell.r), sCell.idx);

  let found = false;
  while (heap.size) {
    const cur = heap.pop();
    const u = cur.val;
    if (closed[u]) continue;
    closed[u] = 1;
    if (u === gCell.idx) { found = true; break; }

    const ur = Math.floor(u / grid.cols);
    const uc = u - ur * grid.cols;
    const baseG = gScore[u];

    for (let d = 0; d < 8; d++) {
      const nc = uc + DIRS[d][0];
      const nr = ur + DIRS[d][1];
      if (nc < 0 || nc >= grid.cols || nr < 0 || nr >= grid.rows) continue;
      const v = nr * grid.cols + nc;
      if (closed[v] || !grid.water[v]) continue;

      // Allow stepping out of start / into goal cell even if user clicked close to a wall
      const nearEnd = (Math.abs(nc - sCell.c) <= 1 && Math.abs(nr - sCell.r) <= 1) ||
                      (Math.abs(nc - gCell.c) <= 1 && Math.abs(nr - gCell.r) <= 1);
      if (!nearEnd && grid.clearancePx[v] < bodyRadius) continue;

      // Prevent diagonal corner cutting through solid cells
      if (d >= 4 && (!grid.water[ur * grid.cols + nc] || !grid.water[nr * grid.cols + uc])) continue;

      const ng = baseG + DIRS[d][2];
      if (ng < gScore[v]) {
        gScore[v] = ng;
        prev[v] = u;
        heap.push(ng + heur(nc, nr), v);
      }
    }
  }

  if (found) {
    const chain = [];
    for (let u = gCell.idx; u !== -1; u = prev[u]) chain.push(u);
    chain.reverse();
    const info = analyzePath(grid, chain, start, goal, bodyRadius, true);
    return {
      status: 'ok',
      blocked: false,
      tight: info.minWidthPx < bodyWidthPx * 1.18,
      bodyWidthPx,
      ...info
    };
  }

  // Fallback: Widest-Path (Max-Min bottleneck Dijkstra) to show where the route pinches
  const bestCap = new Float32Array(total);
  const wPrev = new Int32Array(total);
  wPrev.fill(-1);
  const wClosed = new Uint8Array(total);
  const maxHeap = new MinHeap(); // store negative capacity for max-heap

  bestCap[sCell.idx] = grid.clearancePx[sCell.idx];
  maxHeap.push(-bestCap[sCell.idx], sCell.idx);

  let wFound = false;
  while (maxHeap.size) {
    const cur = maxHeap.pop();
    const u = cur.val;
    if (wClosed[u]) continue;
    wClosed[u] = 1;
    if (u === gCell.idx) { wFound = true; break; }

    const ur = Math.floor(u / grid.cols);
    const uc = u - ur * grid.cols;
    const capU = bestCap[u];

    for (let d = 0; d < 8; d++) {
      const nc = uc + DIRS[d][0];
      const nr = ur + DIRS[d][1];
      if (nc < 0 || nc >= grid.cols || nr < 0 || nr >= grid.rows) continue;
      const v = nr * grid.cols + nc;
      if (wClosed[v] || !grid.water[v]) continue;
      if (d >= 4 && (!grid.water[ur * grid.cols + nc] || !grid.water[nr * grid.cols + uc])) continue;

      const cand = Math.min(capU, grid.clearancePx[v]);
      if (cand > bestCap[v]) {
        bestCap[v] = cand;
        wPrev[v] = u;
        maxHeap.push(-cand, v);
      }
    }
  }

  if (!wFound) {
    return { status: 'disconnected', blocked: true, bodyWidthPx, points: [start, goal], lengthPx: 0, lengthUnits: 0, bottleneck: null };
  }

  const chain = [];
  for (let u = gCell.idx; u !== -1; u = wPrev[u]) chain.push(u);
  chain.reverse();
  const info = analyzePath(grid, chain, start, goal, 0, false);
  return {
    status: 'blocked',
    blocked: true,
    tight: true,
    bodyWidthPx,
    ...info
  };
}

/**
 * Computes and compares two routes (A and B) on the same clearance grid.
 */
export function compareRoutes(grid, routeA, routeB, { bodyWidthPx = 44 } = {}) {
  const a = routeA?.start && routeA?.goal ? findSwimRoute(grid, routeA.start, routeA.goal, { bodyWidthPx }) : null;
  const b = routeB?.start && routeB?.goal ? findSwimRoute(grid, routeB.start, routeB.goal, { bodyWidthPx }) : null;

  let summary = null;
  if (a && b && a.status === 'ok' && b.status === 'ok') {
    const deltaUnits = b.lengthUnits - a.lengthUnits;
    const base = Math.max(0.01, Math.min(a.lengthUnits, b.lengthUnits));
    const deltaPercent = (Math.abs(deltaUnits) / base) * 100;
    const shorter = Math.abs(deltaUnits) < 0.25 ? 'equal' : (deltaUnits > 0 ? 'A' : 'B');
    const narrower = Math.abs(a.minWidthUnits - b.minWidthUnits) < 0.15
      ? 'equal'
      : (a.minWidthUnits < b.minWidthUnits ? 'A' : 'B');
    summary = { deltaUnits, deltaPercent, shorter, narrower };
  }
  return { a, b, summary };
}
