// Edge Extrude tool (G): hover any polygon edge and drag outward/inward to pull out
// a new ledge directly inside the existing polygon. Hold Shift to toggle normal lock.

import { KIND_BY_TYPE } from '../engine/layers.js';
import { extrudePolygonEdge, pickExtrudeEdge } from '../engine/extrude.js';
import { h, toggle, fmt } from './dom.js';
import { getMonoFont } from './canvas-font.js';

export const EXTRUDE_TOOL_DEF = {
  title: 'Edge Extrude',
  key: 'G',
  icon: 'extrude',
  help: 'Hover any polygon edge and drag to extrude a ledge. Hold Shift to toggle normal lock. Esc cancels.'
};

export function ensureExtrudeState(ed) {
  if (!ed.state.extrude) {
    ed.state.extrude = { lockNormal: true };
  }
  return ed.state.extrude;
}

export function buildExtrudeControls(ed) {
  const s = ensureExtrudeState(ed);
  return [
    h('span', { class: 'cb-sep' }),
    toggle({
      checked: s.lockNormal,
      label: 'Lock normal',
      title: 'Pull perpendicular to the edge (hold Shift to temporarily toggle)',
      onChange: v => { s.lockNormal = v; ed.requestRender(); }
    })
  ];
}

function editablePolys(ed) {
  const preferred = [];
  const others = [];
  for (const o of ed.selected()) {
    if (KIND_BY_TYPE[o.type] === 'poly' && ed.isEditable(o)) preferred.push(o);
  }
  const prefSet = new Set(preferred.map(o => o.uid));
  for (const o of ed.doc.objects()) {
    if (prefSet.has(o.uid)) continue;
    if (KIND_BY_TYPE[o.type] === 'poly' && ed.isEditable(o)) others.push(o);
  }
  return { preferred, others };
}

export function createExtrudeTool(ed) {
  const s = ensureExtrudeState(ed);
  return {
    cursor: 'default',
    hover: null,
    drag: null,

    down(e) {
      const tol = 8 / ed.renderer.view.zoom;
      const { preferred, others } = editablePolys(ed);
      const hit = pickExtrudeEdge(preferred, others, e.w, tol);
      if (!hit) {
        const obj = ed.hitTest(e.w);
        if (obj) ed.select([obj]);
        else ed.deselect();
        return;
      }
      if (!ed.state.selection.has(hit.obj.uid)) ed.select([hit.obj]);
      const originalPoints = hit.obj.points.map(p => ({ x: p.x, y: p.y }));
      const tx = ed.doc.begin('Edge extrude');
      ed.doc.touch(hit.obj);
      this.drag = {
        obj: hit.obj,
        edgeIndex: hit.edgeIndex,
        startWorld: { x: e.w.x, y: e.w.y },
        originalPoints,
        tx,
        preview: null
      };
      this.hover = null;
      ed.requestRender();
    },

    move(e) {
      if (this.drag) {
        const d = this.drag;
        const lockNormal = e.shift ? !s.lockNormal : s.lockNormal;
        const delta = { x: e.w.x - d.startWorld.x, y: e.w.y - d.startWorld.y };
        const res = extrudePolygonEdge(d.originalPoints, d.edgeIndex, delta, { lockNormal });
        if (res) {
          d.obj.points = res.points;
          d.preview = res;
          const sign = res.offset.distance >= 0 ? '+' : '-';
          ed.state.cursorInfo = `Extrude ${sign}${fmt(res.offset.magnitude / 10, 2)} u`;
        } else {
          d.obj.points = d.originalPoints.map(p => ({ x: p.x, y: p.y }));
          d.preview = null;
          ed.state.cursorInfo = 'Extrude 0.00 u';
        }
        ed.requestRender();
        return;
      }
      const tol = 8 / ed.renderer.view.zoom;
      const { preferred, others } = editablePolys(ed);
      const hit = pickExtrudeEdge(preferred, others, e.w, tol);
      ed.viewport.style.cursor = hit ? 'crosshair' : 'default';
      if (hit?.obj !== this.hover?.obj || hit?.edgeIndex !== this.hover?.edgeIndex) {
        this.hover = hit;
        ed.requestRender();
      }
    },

    up() {
      if (!this.drag) return;
      const d = this.drag;
      this.drag = null;
      ed.state.cursorInfo = null;
      if (d.preview) {
        d.tx.commit();
        ed.emit('selection');
      } else {
        d.obj.points = d.originalPoints;
        d.tx.cancel();
      }
      ed.requestRender();
    },

    cancel() {
      if (!this.drag) return;
      const d = this.drag;
      this.drag = null;
      ed.state.cursorInfo = null;
      d.obj.points = d.originalPoints;
      d.tx.cancel();
      ed.requestRender();
    },

    deactivate() {
      this.cancel();
      this.hover = null;
    },

    overlay(ctx, r) {
      if (this.drag?.preview) {
        const p = this.drag.preview;
        const a = r.toScreen(p.a.x, p.a.y);
        const b = r.toScreen(p.b.x, p.b.y);
        const ap = r.toScreen(p.aPrime.x, p.aPrime.y);
        const bp = r.toScreen(p.bPrime.x, p.bPrime.y);
        const mid0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const mid1 = { x: (ap.x + bp.x) / 2, y: (ap.y + bp.y) / 2 };

        ctx.save();
        // Dashed original edge + side guides
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        ctx.moveTo(a.x, a.y); ctx.lineTo(ap.x, ap.y);
        ctx.moveTo(b.x, b.y); ctx.lineTo(bp.x, bp.y);
        ctx.stroke();

        // Active extruded edge in bright cyan
        ctx.setLineDash([]);
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(ap.x, ap.y); ctx.lineTo(bp.x, bp.y);
        ctx.stroke();

        // New corner handles
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.6;
        for (const pt of [ap, bp]) {
          ctx.fillRect(pt.x - 4, pt.y - 4, 8, 8);
          ctx.strokeRect(pt.x - 4, pt.y - 4, 8, 8);
        }

        // Amber drag direction arrow
        const adx = mid1.x - mid0.x, ady = mid1.y - mid0.y;
        const alen = Math.hypot(adx, ady);
        if (alen > 6) {
          const ux = adx / alen, uy = ady / alen;
          ctx.strokeStyle = '#f59e0b';
          ctx.fillStyle = '#f59e0b';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(mid0.x, mid0.y);
          ctx.lineTo(mid1.x, mid1.y);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(mid1.x, mid1.y);
          ctx.lineTo(mid1.x - ux * 8 - uy * 4.5, mid1.y - uy * 8 + ux * 4.5);
          ctx.lineTo(mid1.x - ux * 8 + uy * 4.5, mid1.y - uy * 8 - ux * 4.5);
          ctx.closePath();
          ctx.fill();
        }

        // Distance badge
        const sign = p.offset.distance >= 0 ? '+' : '-';
        const label = `${sign}${fmt(p.offset.magnitude / 10, 2)} u`;
        ctx.font = `600 11px ${getMonoFont()}`;
        const tw = ctx.measureText(label).width;
        const bx = mid1.x + 10, by = mid1.y - 10;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx - 5, by - 11, tw + 10, 18, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fef3c7';
        ctx.fillText(label, bx, by + 2);
        ctx.restore();
        return;
      }

      if (this.hover) {
        const a = r.toScreen(this.hover.a.x, this.hover.a.y);
        const b = r.toScreen(this.hover.b.x, this.hover.b.y);
        ctx.save();
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.6;
        for (const pt of [a, b]) {
          ctx.fillRect(pt.x - 3.5, pt.y - 3.5, 7, 7);
          ctx.strokeRect(pt.x - 3.5, pt.y - 3.5, 7, 7);
        }
        ctx.restore();
      }
    }
  };
}
