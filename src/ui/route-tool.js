// Route & Bottleneck Compare tool (Q):
// Place start/goal pins for Route A (green) and Route B (amber), choose a creature body width,
// and compare swim distance and narrowest pinch points live on the canvas.

import { buildRouteGrid, compareRoutes, BODY_PRESETS } from '../engine/route.js';
import { clamp } from '../engine/geometry.js';
import { h, numberField, fmt } from './dom.js';
import { getMonoFont } from './canvas-font.js';

export const ROUTE_TOOL_DEF = {
  title: 'Route Compare',
  key: 'Q',
  icon: 'route',
  help: 'Click start and goal for Route A (green), then Route B (amber). Drag any pin to move it. Esc clears.'
};

export function ensureRouteState(ed) {
  if (!ed.state.routeCompare) {
    ed.state.routeCompare = {
      activeSlot: 'a',
      bodyWidthPx: 44,
      a: { start: null, goal: null },
      b: { start: null, goal: null },
      result: { a: null, b: null, summary: null },
      grid: null,
      gridRev: -1
    };
  }
  return ed.state.routeCompare;
}

function hiddenUidsFor(ed) {
  const hidden = new Set();
  for (const o of ed.doc.objects()) {
    if (!ed.state.visible.has(o.layerId) || ed.meta.isHidden(o.uid)) hidden.add(o.uid);
  }
  return hidden;
}

export function recomputeRoutes(ed, { forceGrid = false } = {}) {
  const s = ensureRouteState(ed);
  const rev = ed.doc.revision ?? 0;
  if (forceGrid || !s.grid || s.gridRev !== rev) {
    s.grid = buildRouteGrid(ed.doc, { maxDim: 240, hiddenUids: hiddenUidsFor(ed) });
    s.gridRev = rev;
  }
  s.result = compareRoutes(s.grid, s.a, s.b, { bodyWidthPx: s.bodyWidthPx });
  ed.requestRender();
}

export function clearRoutes(ed) {
  const s = ensureRouteState(ed);
  s.a = { start: null, goal: null };
  s.b = { start: null, goal: null };
  s.activeSlot = 'a';
  s.result = { a: null, b: null, summary: null };
  ed.requestRender();
}

export function buildRouteControls(ed) {
  const s = ensureRouteState(ed);

  const slotA = h('button', {
    type: 'button',
    class: 'btn small' + (s.activeSlot === 'a' ? ' on' : ''),
    title: 'Place Route A pins (green)'
  }, 'Route A');
  const slotB = h('button', {
    type: 'button',
    class: 'btn small' + (s.activeSlot === 'b' ? ' on' : ''),
    title: 'Place Route B pins (amber)'
  }, 'Route B');
  slotA.addEventListener('click', () => { s.activeSlot = 'a'; ed.emit('tool'); });
  slotB.addEventListener('click', () => { s.activeSlot = 'b'; ed.emit('tool'); });

  const presetSel = h('select', { class: 'cb-select', title: 'Creature body width preset' });
  for (const p of BODY_PRESETS) {
    const opt = h('option', { value: String(p.widthPx) }, p.label);
    if (Math.abs(s.bodyWidthPx - p.widthPx) < 1) opt.selected = true;
    presetSel.append(opt);
  }
  presetSel.addEventListener('change', () => {
    s.bodyWidthPx = Number(presetSel.value) || 44;
    recomputeRoutes(ed);
    ed.emit('tool');
  });

  const widthField = numberField({
    label: 'Width',
    value: s.bodyWidthPx / 10,
    step: 0.4,
    min: 0.8,
    max: 24,
    digits: 1,
    suffix: 'u',
    title: 'Body width in map units (1 u = 10 px)',
    onCommit: v => {
      s.bodyWidthPx = clamp(v * 10, 8, 240);
      recomputeRoutes(ed);
      ed.emit('tool');
    }
  });
  widthField.style.flex = '0 0 112px';

  const clearBtn = h('button', {
    type: 'button',
    class: 'btn small',
    title: 'Clear both routes'
  }, 'Clear');
  clearBtn.addEventListener('click', () => clearRoutes(ed));

  return [
    h('span', { class: 'cb-sep' }),
    slotA,
    slotB,
    h('span', { class: 'cb-sep' }),
    presetSel,
    widthField,
    clearBtn
  ];
}

function pinAt(ed, sx, sy) {
  const s = ensureRouteState(ed);
  const r = ed.renderer;
  const list = [
    { slot: 'a', end: 'start', pt: s.a.start },
    { slot: 'a', end: 'goal', pt: s.a.goal },
    { slot: 'b', end: 'start', pt: s.b.start },
    { slot: 'b', end: 'goal', pt: s.b.goal }
  ];
  for (const item of list) {
    if (!item.pt) continue;
    const p = r.toScreen(item.pt.x, item.pt.y);
    if (Math.hypot(p.x - sx, p.y - sy) <= 10) return item;
  }
  return null;
}

function drawBadge(ctx, x, y, text, borderColor, textColor = '#f8fafc') {
  ctx.font = `600 11px ${getMonoFont()}`;
  const tw = ctx.measureText(text).width;
  const padX = 7, hBox = 20;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.roundRect(x - tw / 2 - padX, y - hBox / 2, tw + padX * 2, hBox, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
}

function drawPin(ctx, r, pt, label, color) {
  if (!pt) return;
  const p = r.toScreen(pt.x, pt.y);
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.font = `700 10px ${getMonoFont()}`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, p.x, p.y + 0.5);
  ctx.restore();
}

function drawSingleRoute(ctx, r, slotLabel, route, res, color) {
  if (res?.points?.length >= 2) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const isBlocked = res.status !== 'ok';

    // Glow / halo
    ctx.strokeStyle = isBlocked ? 'rgba(239, 68, 68, 0.25)' : (color === '#22c55e' ? 'rgba(34, 197, 94, 0.25)' : 'rgba(245, 158, 11, 0.25)');
    ctx.lineWidth = 8;
    ctx.beginPath();
    res.points.forEach((pt, idx) => {
      const s = r.toScreen(pt.x, pt.y);
      idx === 0 ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y);
    });
    ctx.stroke();

    // Main route line
    ctx.strokeStyle = isBlocked ? '#ef4444' : color;
    ctx.lineWidth = 2.8;
    if (isBlocked) ctx.setLineDash([7, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Bottleneck marker
    if (res.bottleneck) {
      const b = res.bottleneck;
      const bs = r.toScreen(b.x, b.y);
      const radPx = Math.max(8, b.radiusPx * r.view.zoom);
      const warn = isBlocked || res.tight;
      ctx.beginPath();
      ctx.arc(bs.x, bs.y, radPx, 0, Math.PI * 2);
      ctx.strokeStyle = warn ? '#ef4444' : 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = warn ? 2 : 1.4;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      const pinText = isBlocked
        ? `Blocked · max ${fmt(b.widthUnits, 1)} u`
        : `Pinch ${fmt(b.widthUnits, 1)} u`;
      drawBadge(ctx, bs.x, bs.y - radPx - 12, pinText, warn ? '#ef4444' : '#38bdf8', warn ? '#fecaca' : '#e0f2fe');
    }

    // Midpoint route summary badge
    const mid = res.points[Math.floor(res.points.length / 2)];
    const ms = r.toScreen(mid.x, mid.y);
    const label = res.status === 'ok'
      ? `${slotLabel}: ${fmt(res.lengthUnits, 1)} u · Min ${fmt(res.minWidthUnits, 1)} u`
      : res.status === 'blocked'
        ? `${slotLabel}: Blocked (max ${fmt(res.minWidthUnits, 1)} u)`
        : `${slotLabel}: No route`;
    drawBadge(ctx, ms.x, ms.y - 16, label, isBlocked ? '#ef4444' : color);
    ctx.restore();
  }

  drawPin(ctx, r, route.start, `${slotLabel}1`, color);
  drawPin(ctx, r, route.goal, `${slotLabel}2`, color);
}

export function createRouteTool(ed) {
  const s = ensureRouteState(ed);
  return {
    cursor: 'crosshair',
    drag: null,

    activate() {
      recomputeRoutes(ed);
    },

    down(e) {
      const hit = pinAt(ed, e.sx, e.sy);
      if (hit) {
        this.drag = hit;
        ed.viewport.style.cursor = 'grabbing';
        return;
      }
      const p = {
        x: clamp(e.w.x, 0, ed.doc.pixelWidth),
        y: clamp(e.w.y, 0, ed.doc.pixelHeight)
      };
      const cur = s[s.activeSlot];
      if (!cur.start || (cur.start && cur.goal)) {
        cur.start = p;
        cur.goal = null;
      } else {
        cur.goal = p;
        // Auto-advance from Route A to Route B when Route A completes and B is empty
        if (s.activeSlot === 'a' && !s.b.start) {
          s.activeSlot = 'b';
          ed.emit('tool');
        }
      }
      recomputeRoutes(ed);
    },

    move(e) {
      if (this.drag) {
        s[this.drag.slot][this.drag.end] = {
          x: clamp(e.w.x, 0, ed.doc.pixelWidth),
          y: clamp(e.w.y, 0, ed.doc.pixelHeight)
        };
        recomputeRoutes(ed);
        return;
      }
      const hit = pinAt(ed, e.sx, e.sy);
      ed.viewport.style.cursor = hit ? 'grab' : 'crosshair';
    },

    up() {
      if (this.drag) {
        this.drag = null;
        ed.viewport.style.cursor = 'crosshair';
      }
    },

    cancel() {
      if (this.drag) { this.drag = null; return; }
      clearRoutes(ed);
    },

    overlay(ctx, r) {
      if (s.gridRev !== (ed.doc.revision ?? 0) && (s.a.goal || s.b.goal)) {
        recomputeRoutes(ed);
      }
      drawSingleRoute(ctx, r, 'A', s.a, s.result.a, '#22c55e');
      drawSingleRoute(ctx, r, 'B', s.b, s.result.b, '#f59e0b');

      // Top comparison banner when both routes are valid
      if (s.result.summary) {
        const sm = s.result.summary;
        const sign = sm.deltaUnits >= 0 ? '+' : '-';
        const diffTxt = sm.shorter === 'equal'
          ? 'Routes equal length'
          : `B vs A: ${sign}${fmt(Math.abs(sm.deltaUnits), 1)} u (${fmt(sm.deltaPercent, 0)}%) · ${sm.shorter} shorter`;
        const pinchTxt = sm.narrower === 'equal' ? '' : ` · ${sm.narrower} tighter`;
        ctx.save();
        drawBadge(ctx, r.width / 2, 24, `${diffTxt}${pinchTxt}`, '#38bdf8', '#f8fafc');
        ctx.restore();
      }
    }
  };
}
