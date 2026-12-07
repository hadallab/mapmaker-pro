// Layers dock panel and structured object filter query parser.

import { LAYERS, LAYER_BY_ID, KIND_BY_TYPE, TEXTURED_TYPES } from '../engine/layers.js';
import { intToHex, signedArea } from '../engine/geometry.js';
import { habitatColor, habitatLabel } from '../engine/render.js';
import { icon } from './icons.js';
import { h, clear, fmt, nextFrame } from './dom.js';
import { createLayerScrubber, syncLayerVisibility } from './inspector.js';
import { SINGULAR, LAYER_SWATCH } from './panel-shared.js';

export function parseLayerQuery(query) {
  const normalized = String(query || '').trim().replace(/\s*(<=|>=|<|>|=)\s*/g, '$1');
  if (!normalized) return { empty: true, ops: [], terms: [] };
  const opsList = [];
  const terms = [];
  for (const tok of normalized.split(/\s+/)) {
    const m = tok.match(/^(area|pts|points|opacity|op)(<=|>=|<|>|=)(-?\d+(?:\.\d+)?)(%?)$/i);
    if (m) {
      const rawField = m[1].toLowerCase();
      const field = rawField === 'area' ? 'area' : (rawField === 'opacity' || rawField === 'op') ? 'opacity' : 'pts';
      let value = Number(m[3]);
      if (field === 'opacity' && (m[4] === '%' || value > 1)) value = value / 100;
      opsList.push({ field, op: m[2], value });
    } else {
      terms.push(tok.toLowerCase());
    }
  }
  return { empty: opsList.length === 0 && terms.length === 0, ops: opsList, terms };
}

function compareOp(actual, op, target) {
  if (actual == null || !Number.isFinite(actual) || !Number.isFinite(target)) return false;
  switch (op) {
    case '<': return actual < target;
    case '<=': return actual <= target;
    case '>': return actual > target;
    case '>=': return actual >= target;
    case '=': return Math.abs(actual - target) < 1e-9;
    default: return false;
  }
}

function objectAreaUnits(o) {
  const k = KIND_BY_TYPE[o.type];
  if (k === 'poly') return o.points?.length >= 3 ? Math.abs(signedArea(o.points)) / 100 : 0;
  if (k === 'rect') return (Number(o.size?.width || 0) * Number(o.size?.height || 0)) / 100;
  return null;
}

function objectPointCount(o) {
  const k = KIND_BY_TYPE[o.type];
  if (k === 'poly' || k === 'rect') return (o.points || []).length;
  return null;
}

function objectOpacityValue(o) {
  if (o.type === 'Bg' || o.type === 'H') return o.opacity ?? 1;
  return null;
}

function objectSearchText(o, { catalog, name, index } = {}) {
  const parts = [];
  if (name) parts.push(name);
  if (index != null) parts.push(`${SINGULAR[o.layerId] || o.type} ${index + 1}`);
  const layer = LAYER_BY_ID[o.layerId];
  if (layer) parts.push(layer.title, layer.id);
  parts.push(o.type);
  if (TEXTURED_TYPES.has(o.type) && o.texture != null) {
    const t = catalog?.textureById?.get(o.texture);
    if (t?.name) parts.push(t.name);
    parts.push('#' + o.texture);
  }
  if (o.type === 'H') {
    const hs = catalog?.hideSpaceById?.get(o.hSType);
    if (hs) parts.push(hs.name, hs.packName || '');
    parts.push('#' + o.hSType);
  }
  if (o.type === 'A') {
    const a = catalog?.animalByLevel?.get(o.fLevel);
    if (a) parts.push(a.name);
    parts.push('#' + o.fLevel);
  }
  if (o.type === 'P') {
    const p = catalog?.propById?.get(o.pType);
    if (p) parts.push(p.name);
    if (o.params?.text) parts.push(String(o.params.text));
    parts.push('#' + o.pType);
  }
  if (o.type === 'Sky' || o.type === 'Wat') {
    for (const c of o.colors || []) parts.push(intToHex(c));
  }
  if (o.type === 'Air') parts.push(intToHex(o.borderColor ?? 0));
  if (o.type === 'Hab') {
    const area = o.settings?.area | 0;
    parts.push(habitatLabel(area), intToHex(habitatColor(area)));
  }
  if (o.type === 'Food') {
    for (const id of o.settings?.foodIds || []) {
      const f = catalog?.foodById?.get(Number(id));
      if (f?.name) parts.push(f.name);
    }
  }
  if (o.type === 'NPC') {
    for (const lvl of o.settings?.fishLevels || []) {
      const a = catalog?.animalByLevel?.get(Number(lvl));
      if (a?.name) parts.push(a.name);
    }
  }
  return parts.join(' ').toLowerCase();
}

export function matchesLayerFilter(o, queryOrParsed, ctx = {}) {
  const parsed = typeof queryOrParsed === 'string' ? parseLayerQuery(queryOrParsed) : queryOrParsed;
  if (!parsed || parsed.empty) return true;
  for (const cond of parsed.ops) {
    const actual = cond.field === 'area'
      ? objectAreaUnits(o)
      : cond.field === 'opacity'
        ? objectOpacityValue(o)
        : objectPointCount(o);
    if (!compareOp(actual, cond.op, cond.value)) return false;
  }
  if (parsed.terms.length) {
    const text = objectSearchText(o, ctx);
    for (const t of parsed.terms) if (!text.includes(t)) return false;
  }
  return true;
}

export function layersPanel(ed, el) {
  const open = new Set();
  const limits = new Map();
  let query = '';
  let scheduled = 0;

  const searchInput = h('input', { placeholder: 'Filter: name, texture, #hex, area<0.1, pts>40, op<1' });
  const clearBtn = h('button', {
    type: 'button',
    class: 'btn icon flat small',
    html: icon('close'),
    'data-tip': 'Clear filter',
    style: { display: 'none', width: '20px', height: '20px' }
  });
  searchInput.addEventListener('keydown', e => {
    if (e.key === 'Escape' && searchInput.value) {
      searchInput.value = '';
      query = '';
      clearBtn.style.display = 'none';
      render();
    }
    e.stopPropagation();
  });
  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    clearBtn.style.display = query.trim() ? '' : 'none';
    schedule();
  });
  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    query = '';
    clearBtn.style.display = 'none';
    render();
    searchInput.focus();
  });

  const focusStatus = h('span', { class: 'layer-focus-status' }, 'All layers');
  const viewAllBtn = h('button', {
    type: 'button',
    class: 'btn small layer-view-all',
    'data-action': 'view-all',
    'data-tip': 'Show all layers and objects at full opacity',
    'data-key': 'Ctrl+Shift+I',
    disabled: !ed.state.isolate
  }, 'View all');
  viewAllBtn.addEventListener('click', () => ed.setIsolate(false));
  const focusBar = h('div', { class: 'layer-focus-bar' }, focusStatus, viewAllBtn);

  const toolbar = h('div', {
    style: {
      position: 'sticky', top: '0', zIndex: '2', background: 'var(--bg2)',
      padding: '6px 8px', borderBottom: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: '6px'
    }
  },
    h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } },
      h('div', { class: 'search' }, h('span', { html: icon('search') }), searchInput, clearBtn)),
    createLayerScrubber(ed),
    focusBar);
  const listEl = h('div');
  el.append(toolbar, listEl);

  const renderObjectRow = (layer, o, i) => {
    const rowEl = h('div', { class: 'obj-row' + (ed.state.selection.has(o.uid) ? ' sel' : '') },
      h('span', { class: 'oname' }, ed.meta.name(o) || `${SINGULAR[layer.id]} ${i + 1}`),
      ed.meta.groupOf.has(o.uid) ? h('span', { class: 'badge', title: 'Group' }, 'G' + ed.meta.groupOf.get(o.uid)) : null,
      ed.meta.twins.has(o.uid) ? h('span', { class: 'badge', title: 'Symmetry twin', style: { color: '#ff8fe6' } }, 'S') : null,
      h('span', { class: 'meta' }, objectMeta(ed, o)));
    rowEl.addEventListener('click', e => { ed.setActiveLayer(layer.id); ed.select([o], e.shiftKey || e.ctrlKey ? 'toggle' : 'replace'); });
    rowEl.addEventListener('dblclick', () => ed.focusObject(o));
    return rowEl;
  };

  const render = () => {
    scheduled = 0;
    const scroll = el.scrollTop;
    clear(listEl);
    const isolated = !!ed.state.isolate;
    const sel = isolated ? ed.selected() : [];
    const activeTitle = LAYER_BY_ID[ed.state.activeLayer]?.title || '';
    let focusLabel = 'All layers';
    if (isolated) {
      if (sel.length === 1) {
        const o = sel[0];
        const name = ed.meta.name(o) || `${SINGULAR[o.layerId] || o.type} ${ed.doc.layers[o.layerId].indexOf(o) + 1}`;
        focusLabel = `Focused: ${name}`;
      } else if (sel.length > 1) {
        focusLabel = `Focused: ${sel.length} selected`;
      } else {
        focusLabel = `Focused: ${activeTitle}`;
      }
    }
    focusBar.classList.toggle('active', isolated);
    focusStatus.textContent = focusLabel;
    focusStatus.title = focusLabel;
    viewAllBtn.disabled = !isolated;
    viewAllBtn.classList.toggle('primary', isolated);

    const frag = document.createDocumentFragment();
    const parsed = parseLayerQuery(query);
    const filtering = !parsed.empty;
    let totalMatches = 0;

    for (const layer of LAYERS) {
      const list = ed.doc.layers[layer.id];
      let matched = null;
      if (filtering) {
        matched = [];
        for (let i = 0; i < list.length; i++) {
          const o = list[i];
          if (matchesLayerFilter(o, parsed, { catalog: ed.catalog, name: ed.meta.name(o), index: i })) {
            matched.push({ o, i });
          }
        }
        if (!matched.length) continue;
        totalMatches += matched.length;
      }

      const vis = ed.state.visible.has(layer.id), locked = ed.state.locked.has(layer.id);
      const expanded = filtering ? true : open.has(layer.id);
      const twist = h('button', { class: 'twist' + (expanded ? ' open' : ''), html: icon('chevron'), disabled: !list.length || filtering });
      if (!filtering) {
        twist.addEventListener('click', e => { e.stopPropagation(); open.has(layer.id) ? open.delete(layer.id) : open.add(layer.id); render(); });
      }
      const eye = h('button', {
        class: 'lbtn' + (vis ? '' : ' off'),
        html: icon(vis ? 'eye' : 'eyeOff'),
        'data-tip': vis ? 'Hide layer (editor only)' : 'Show layer'
      });
      eye.addEventListener('click', e => {
        e.stopPropagation();
        if (e.altKey) {
          const only = !(ed.state.visible.size === 1 && vis);
          ed.state.visible = new Set(only ? [layer.id] : LAYERS.map(l => l.id));
        } else {
          vis ? ed.state.visible.delete(layer.id) : ed.state.visible.add(layer.id);
        }
        syncLayerVisibility(ed, layer.id, e.altKey);
        if (!ed.state.visible.has(layer.id)) for (const o of list) ed.state.selection.delete(o.uid);
        ed.emit('selection'); ed.emit('view-options'); ed.requestRender(); render();
      });
      const lock = h('button', {
        class: 'lbtn' + (locked ? ' locked' : ''),
        html: icon(locked ? 'lock' : 'unlock'),
        'data-tip': locked ? 'Unlock layer' : 'Lock layer'
      });
      lock.addEventListener('click', e => {
        e.stopPropagation();
        locked ? ed.state.locked.delete(layer.id) : ed.state.locked.add(layer.id);
        if (!locked) { for (const o of list) ed.state.selection.delete(o.uid); ed.emit('selection'); }
        ed.requestRender(); render();
      });
      const countText = filtering ? `${matched.length}/${list.length}` : String(list.length);
      const isActive = ed.state.activeLayer === layer.id;
      const rowCls = 'layer-row'
        + (isActive ? ' active' : '')
        + (isolated ? (isActive ? ' focused' : ' dimmed') : '');
      const r = h('div', { class: rowCls, 'data-layer-id': layer.id, title: layer.description || '' },
        twist, h('span', { class: 'sw', style: { background: LAYER_SWATCH[layer.id] } }),
        h('span', { class: 'lname' }, layer.title, layer.helper ? h('small', {}, 'helper') : null),
        h('span', { class: 'count' }, countText), eye, lock);
      r.addEventListener('click', () => ed.focusLayer(layer.id));
      r.addEventListener('dblclick', () => ed.select(filtering ? matched.map(m => m.o) : list));
      frag.append(r);

      if (filtering) {
        for (let k = matched.length - 1; k >= 0; k--) {
          frag.append(renderObjectRow(layer, matched[k].o, matched[k].i));
        }
      } else if (open.has(layer.id) && list.length) {
        const limit = limits.get(layer.id) || 200;
        const start = Math.max(0, list.length - limit);
        for (let i = list.length - 1; i >= start; i--) {
          frag.append(renderObjectRow(layer, list[i], i));
        }
        if (start > 0) {
          const more = h('button', { class: 'btn small flat' }, `Show ${Math.min(500, start)} more of ${start}`);
          more.addEventListener('click', () => { limits.set(layer.id, limit + 500); render(); });
          frag.append(h('div', { class: 'obj-more' }, more));
        }
      }
    }
    if (filtering && totalMatches === 0) {
      frag.append(h('div', { class: 'empty' },
        h('strong', {}, 'No matching objects'),
        'Try a name, texture, asset, #hex colour, area<0.1 or pts>40.'));
    }
    listEl.append(frag);
    el.scrollTop = scroll;
  };
  const schedule = () => { if (!scheduled) scheduled = nextFrame(render); };
  ed.on('doc', schedule);
  ed.on('selection', schedule);
  ed.on('layer', schedule);
  ed.on('meta', schedule);
  ed.on('view-options', schedule);
  render();
}

function objectMeta(ed, o) {
  switch (o.type) {
    case 'Ter': case 'C': return `${ed.catalog.textureById.get(o.texture)?.name || '?'}  ${o.points.length}p`;
    case 'Bg': return `${ed.catalog.textureById.get(o.texture)?.name || '?'}  ${fmt(o.opacity ?? 0, 2)}`;
    case 'Air': return `${o.points.length}p`;
    case 'Sky': case 'Wat': return (o.colors || []).map(intToHex).join(' ');
    case 'Cu': return `${o.settings.angle} deg  ${o.settings.strength}`;
    case 'Hab': return habitatLabel(o.settings.area | 0) || 'none';
    case 'Food': return 'x' + o.settings.count;
    case 'NPC': return 'x' + o.settings.animalCount;
    case 'Tr': return `${o.triggers.length} trigger${o.triggers.length === 1 ? '' : 's'}`;
    case 'H': {
      const name = ed.catalog.hideSpaceById.get(o.hSType)?.name || '#' + o.hSType;
      const op = o.opacity ?? 1;
      return op < 1 ? `${name}  ${Math.round(op * 100)}%` : name;
    }
    case 'A': return ed.catalog.animalByLevel.get(o.fLevel)?.name || '#' + o.fLevel;
    case 'P': return ed.catalog.propById.get(o.pType)?.name || '#' + o.pType;
  }
  return '';
}
