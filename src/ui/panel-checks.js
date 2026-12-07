// Compatibility checks and undo/redo history dock panels.

import * as ops from '../engine/ops.js';
import { icon } from './icons.js';
import { h, clear, nextFrame } from './dom.js';
import { SINGULAR } from './panel-shared.js';

const GROUP_TEXT = {
  'layer-type': 'objects on a layer that does not accept their type',
  points: 'polygons with fewer than 3 points',
  nan: 'objects with non-numeric coordinates',
  bounds: 'objects extending outside the world',
  flat: 'polygons with zero width or height',
  'off-world': 'objects completely outside the world',
  'self-intersection': 'outlines that cross themselves',
  texture: 'objects using a texture missing from the catalog',
  colors: 'gradients with fewer than two colours',
  'tester-colors': 'gradients with more than two stops (the map tester draws two)',
  'tester-thin-sky': 'two-colour Sky shapes under 1.5 px tall (black in the map tester)',
  'tester-hide-order': 'semi-transparent hide spaces that draw above opaque ones in-game/tester',
  'nested-water': 'water polygons nested inside another water polygon',
  opacity: 'background terrains without opacity',
  'hide-space': 'hide spaces missing from the catalog',
  prop: 'props missing from the catalog',
  animal: 'preview animals missing from the catalog',
  'animal-asset': 'preview animals without an official sprite',
  'food-id': 'food spawns with unknown food ids',
  'food-empty': 'food spawns with no food selected',
  'food-box': 'food spawns over their box cap',
  'npc-level': 'NPC spawns with unknown animals',
  'npc-empty': 'NPC spawns with no animal selected',
  'npc-state': 'NPC spawns using animal states the official picker hides',
  'npc-count': 'NPC spawns above 100 animals',
  teleport: 'teleport actions without a target',
  'teleport-bounds': 'teleport targets outside the world',
  'teleport-solid': 'teleports whose target lands inside solid terrain',
  'teleport-dry': 'teleports whose target lands outside water',
  'teleport-loop': 'teleports that send players straight back (A to B to A)',
  'duplicate-contour': 'solid terrains duplicating another terrain contour',
  'micro-terrain': 'tiny terrains (< 0.25 u2) on the terrains layer (move to platforms)',
  'edge-reversal': 'polygons with 180-degree backtracking edges'
};

export function checksPanel(ed, el, tabButton) {
  const badge = h('span', { class: 'badge' }, '0');
  tabButton.append(badge);
  const expanded = new Set();

  const render = () => {
    clear(el);
    const issues = ed.issues;
    const s = ed.issueSummary();
    badge.textContent = String(s.error + s.warning);
    badge.className = 'badge ' + (s.error ? 'err' : s.warning ? 'warn' : 'ok');
    const fixable = issues.filter(i => i.fix);
    const fixAll = h('button', { class: 'btn small', disabled: !fixable.length }, `Fix ${fixable.length}`);
    fixAll.addEventListener('click', () => {
      ed.edit('Fix compatibility', () => { for (const i of fixable) ops.applyFix(ed.doc, ed.catalog, i); });
      ed.toast(`Applied ${fixable.length} fix${fixable.length === 1 ? '' : 'es'}`, 'ok');
    });
    const verdict = s.error
      ? 'Will not open cleanly in Mapmaker'
      : s.warning ? 'Opens in Mapmaker, review warnings' : 'Local checks passed';
    el.append(h('div', { class: 'check-summary' },
      h('span', { class: 'dot ' + (s.error ? 'err' : s.warning ? 'warn' : 'ok') }), h('span', { class: 'verdict' }, verdict),
      h('span', { class: 'badge err' }, String(s.error)), h('span', { class: 'badge warn' }, String(s.warning)), h('span', { class: 'badge' }, String(s.info)), fixAll));
    if (!issues.length) {
      el.append(h('div', { class: 'empty' },
        h('strong', {}, 'No issues found'),
        'Passed all local Mapmaker and tester compatibility checks.'));
      return;
    }
    const groups = new Map();
    for (const i of issues) {
      const k = i.severity + ':' + i.code;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    }
    for (const [k, list] of groups) {
      const first = list[0];
      const objs = list.map(i => i.uid != null ? ed.doc.get(i.uid) : null).filter(Boolean);
      const acts = h('div', { class: 'acts' });
      if (objs.length) {
        const show = h('button', { class: 'btn small flat' }, objs.length > 1 ? 'Select' : 'Show');
        show.addEventListener('click', () => {
          for (const o of objs) ed.state.visible.add(o.layerId);
          ed.select(objs);
          if (objs.length === 1) ed.focusObject(objs[0]); else ed.zoomSelection();
        });
        acts.append(show);
      }
      const groupFixable = list.filter(i => i.fix);
      if (groupFixable.length) {
        const kind = groupFixable[0].fix;
        const fixLabel = kind === 'bakeSky'
          ? (groupFixable.length > 1 ? `Bake ${groupFixable.length}` : 'Bake gradient')
          : kind === 'moveToPlatforms'
            ? (groupFixable.length > 1 ? `Move ${groupFixable.length} to Platforms` : 'Move to Platforms')
            : kind === 'deleteDuplicate'
              ? (groupFixable.length > 1 ? `Delete ${groupFixable.length} duplicates` : 'Delete duplicate')
              : kind === 'deleteObject'
                ? (groupFixable.length > 1 ? `Delete ${groupFixable.length}` : 'Delete')
                : kind === 'moveTeleports'
                  ? (groupFixable.length > 1 ? `Move ${groupFixable.length} targets` : 'Move target')
                  : kind === 'sortHideSpacesByOpacity'
                    ? 'Sort hide spaces by opacity'
                    : (groupFixable.length > 1 ? `Fix ${groupFixable.length}` : 'Fix');
        const fix = h('button', { class: 'btn small' }, fixLabel);
        fix.addEventListener('click', () => ed.edit('Fix ' + first.code, () => groupFixable.forEach(i => ops.applyFix(ed.doc, ed.catalog, i))));
        acts.append(fix);
      }
      const ic = h('span', { class: 'ic', html: icon(first.severity === 'error' ? 'error' : first.severity === 'warning' ? 'warn' : 'info') });
      const msg = h('div', { class: 'msg' }, list.length > 1 ? `${list.length} x ${GROUP_TEXT[first.code] || first.message}` : first.message);
      if (list.length === 1) {
        const o = objs[0];
        const src = o ? `${SINGULAR[o.layerId]} ${ed.doc.layers[o.layerId].indexOf(o) + 1}` : 'Map';
        msg.append(h('div', { class: 'src' }, src + '  ' + first.code));
      } else {
        const more = h('button', { class: 'btn small flat', style: { padding: 0, height: '18px' } }, expanded.has(k) ? 'Hide list' : 'List objects');
        more.addEventListener('click', () => { expanded.has(k) ? expanded.delete(k) : expanded.add(k); render(); });
        msg.append(h('div', { class: 'src' }, first.code + '  ', more));
      }
      el.append(h('div', { class: 'check ' + first.severity }, ic, msg, acts));
      if (expanded.has(k)) {
        for (const i of list.slice(0, 150)) {
          const o = i.uid != null ? ed.doc.get(i.uid) : null;
          if (!o) continue;
          const r = h('div', { class: 'obj-row' },
            h('span', { class: 'oname' }, `${SINGULAR[o.layerId]} ${ed.doc.layers[o.layerId].indexOf(o) + 1}`),
            h('span', { class: 'meta' }, i.message.slice(0, 48)));
          r.addEventListener('click', () => { ed.state.visible.add(o.layerId); ed.select([o]); ed.focusObject(o); });
          el.append(r);
        }
        if (list.length > 150) el.append(h('div', { class: 'obj-more muted' }, `${list.length - 150} more`));
      }
    }
  };
  ed.on('issues', render);
  render();
}

export function historyPanel(ed, el) {
  let scheduled = 0;
  const render = () => {
    scheduled = 0;
    clear(el);
    const hist = ed.doc.history;
    const undo = hist.undoStack, redo = hist.redoStack;
    const goTo = target => {
      while (hist.undoStack.length > target && hist.canUndo) hist.undo();
      while (hist.undoStack.length < target && hist.canRedo) hist.redo();
    };
    const top = h('div', { class: 'obj-row' + (undo.length === 0 ? ' sel' : ''), style: { paddingLeft: '12px' } }, h('span', { class: 'oname' }, 'Opened / new map'));
    top.addEventListener('click', () => goTo(0));
    el.append(top);
    undo.forEach((entry, i) => {
      const r = h('div', { class: 'obj-row' + (i === undo.length - 1 ? ' sel' : ''), style: { paddingLeft: '12px' } },
        h('span', { class: 'oname' }, entry.label || 'Edit'),
        h('span', { class: 'meta' }, `${entry.before.size} obj`));
      r.addEventListener('click', () => goTo(i + 1));
      el.append(r);
    });
    for (let i = redo.length - 1; i >= 0; i--) {
      const entry = redo[i];
      const r = h('div', { class: 'obj-row', style: { paddingLeft: '12px', opacity: 0.45 } },
        h('span', { class: 'oname' }, entry.label || 'Edit'),
        h('span', { class: 'meta' }, 'undone'));
      r.addEventListener('click', () => goTo(undo.length + (redo.length - i)));
      el.append(r);
    }
    el.scrollTop = el.scrollHeight;
  };
  const schedule = () => { if (!scheduled) scheduled = nextFrame(render); };
  ed.on('doc', schedule);
  render();
}
