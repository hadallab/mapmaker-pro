// Assets picker and reusable local symbol library dock panels.

import { LAYERS, TEXTURED_TYPES } from '../engine/layers.js';
import { intToHex } from '../engine/geometry.js';
import { icon } from './icons.js';
import { h, clear } from './dom.js';
import { host } from './host.js';
import * as dialogs from './dialogs.js';
import { toggleScatterAsset } from './scatter-tool.js';
import { LAYER_SWATCH } from './panel-shared.js';

export function assetsPanel(ed, el) {
  let kind = 'H';
  let query = '';
  const kinds = [{ id: 'H', label: 'Hide spaces' }, { id: 'A', label: 'Animals' }, { id: 'P', label: 'Props' }, { id: 'T', label: 'Textures' }];
  const seg = h('div', { class: 'seg' });
  const segButtons = {};
  for (const k of kinds) {
    const b = h('button', {}, k.label);
    b.addEventListener('click', () => setKind(k.id));
    segButtons[k.id] = b;
    seg.append(b);
  }
  const search = h('input', { placeholder: 'Search' });
  search.addEventListener('keydown', e => e.stopPropagation());
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); fill(); });
  const hint = h('div', { class: 'muted', style: { padding: '6px 12px 0' } });
  const grid = h('div', { class: 'assets-grid' });
  el.append(
    h('div', { class: 'asset-toolbar' }, seg),
    h('div', { class: 'asset-toolbar' }, h('div', { class: 'search' }, h('span', { html: icon('search') }), search)),
    hint, grid);

  const replaceTargets = () => {
    const sel = ed.selected();
    if (kind === 'T') return sel.filter(o => TEXTURED_TYPES.has(o.type));
    return sel.filter(o => o.type === kind);
  };

  const pick = id => {
    const b = ed.state.brush;
    const targets = replaceTargets();
    if (targets.length) {
      ed.edit('Replace asset', () => targets.forEach(o => {
        ed.doc.touch(o);
        if (kind === 'H') o.hSType = id;
        if (kind === 'A') o.fLevel = id;
        if (kind === 'P') {
          o.pType = id;
          const p = ed.catalog.propById.get(id);
          o.params = p?.params?.some(x => x.key === 'text') ? { text: o.params?.text ?? '' } : null;
        }
        if (kind === 'T') o.texture = id;
      }));
    }
    if (kind === 'H') b.hSType = id;
    if (kind === 'A') b.fLevel = id;
    if (kind === 'P') b.pType = id;
    if (kind === 'T') b.texture = id;
    if (!targets.length && kind !== 'T') ed.setTool({ H: 'hide', A: 'animal', P: 'prop' }[kind]);
    ed.emit('brush');
    fill();
  };

  function fill() {
    clear(grid);
    for (const [k, b] of Object.entries(segButtons)) b.classList.toggle('on', k === kind);
    const n = replaceTargets().length;
    hint.textContent = n
      ? `Click to replace the ${n} selected object${n > 1 ? 's' : ''}`
      : (kind === 'T' ? 'Click to set the texture for new shapes' : 'Click to choose, then click on the map to place');
    const b = ed.state.brush;
    const current = kind === 'H' ? b.hSType : kind === 'A' ? b.fLevel : kind === 'P' ? b.pType : b.texture;
    let items = [];
    if (kind === 'H') items = ed.catalog.hideSpaces.map(x => ({ id: x.id, name: x.name, group: x.packName }));
    if (kind === 'A') items = ed.catalog.animals.filter(a => a.file).map(a => ({ id: a.level, name: a.name, group: null }));
    if (kind === 'P') items = ed.catalog.props.map(p => ({ id: p.id, name: p.name, group: null }));
    if (kind === 'T') items = ed.catalog.textures.map(t => ({ id: t.id, name: t.name, group: null }));
    let group = null;
    for (const it of items) {
      if (query && !it.name.toLowerCase().includes(query) && String(it.id) !== query) continue;
      if (it.group && it.group !== group) { group = it.group; grid.append(h('div', { class: 'pack-title' }, group)); }
      const a = h('button', {
        class: 'asset' + (it.id === current ? ' on' : ''),
        title: `${it.name} (${kind === 'A' ? 'level' : 'id'} ${it.id})`
      },
        h('img', {
          src: ed.assets.thumbnail(kind, it.id, 64) || '',
          style: kind === 'T' ? { imageRendering: 'pixelated', borderRadius: '4px' } : {}
        }),
        h('span', { class: 'name' }, it.name));
      a.addEventListener('click', e => {
        if (kind === 'H' && e.shiftKey) {
          toggleScatterAsset(ed, it.id);
          if (ed.state.tool !== 'scatter') ed.setTool('scatter');
          return;
        }
        pick(it.id);
      });
      grid.append(a);
    }
  }

  function setKind(k) { if (k) kind = k; fill(); }
  ed.on('selection', () => { if (el.offsetParent) fill(); });
  setKind('H');
  return { setKind };
}

export function libraryPanel(ed, el) {
  const render = async () => {
    clear(el);
    const list = (await host.storeGet('symbols')) || [];
    const save = h('button', { class: 'btn small primary', disabled: !ed.state.selection.size }, h('span', { html: icon('plus') }), 'Save selection');
    save.addEventListener('click', () => ed.saveSymbol());
    el.append(h('div', { class: 'section' },
      h('div', { class: 'row' },
        h('span', { class: 'muted', style: { flex: 1 } }, 'Reusable object groups, stored on this computer.'),
        save)));
    if (!list.length) {
      el.append(h('div', { class: 'empty' },
        h('strong', {}, 'No symbols yet'),
        'Select objects and save them to reuse across maps.'));
      return;
    }
    for (const sym of list) {
      const c = h('canvas', { width: 112, height: 80 });
      drawSymbolThumb(c, sym);
      const place = h('button', { class: 'btn small' }, 'Place');
      place.addEventListener('click', () => ed.placeSymbol(sym));
      const ren = h('button', { class: 'btn icon flat small', html: icon('pen'), 'data-tip': 'Rename' });
      ren.addEventListener('click', async () => {
        const name = await dialogs.prompt('Rename symbol', 'Name', sym.name);
        if (!name) return;
        const all = (await host.storeGet('symbols')) || [];
        const s = all.find(x => x.id === sym.id); if (s) s.name = name;
        await host.storeSet('symbols', all); render();
      });
      const del = h('button', { class: 'btn icon flat small danger', html: icon('trash'), 'data-tip': 'Delete' });
      del.addEventListener('click', async () => {
        if (!(await dialogs.confirm('Delete symbol', `Delete "${sym.name}" from the library?`, 'Delete'))) return;
        const all = ((await host.storeGet('symbols')) || []).filter(x => x.id !== sym.id);
        await host.storeSet('symbols', all); render();
      });
      el.append(h('div', { class: 'symbol' },
        c,
        h('div', { class: 'info' },
          h('div', { class: 'name' }, sym.name),
          h('div', { class: 'meta' }, `${sym.objects.length} object${sym.objects.length > 1 ? 's' : ''}`)),
        place, ren, del));
    }
  };
  ed.on('symbols', render);
  ed.on('selection', () => { const b = el.querySelector('.btn.primary'); if (b) b.disabled = !ed.state.selection.size; });
  render();
}

function drawSymbolThumb(canvas, sym) {
  const g = canvas.getContext('2d');
  const b = sym.bounds || { x: 0, y: 0, width: 1, height: 1 };
  const k = Math.min((canvas.width - 8) / Math.max(b.width, 1), (canvas.height - 8) / Math.max(b.height, 1));
  g.fillStyle = '#11141a'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.translate((canvas.width - b.width * k) / 2 - b.x * k, (canvas.height - b.height * k) / 2 - b.y * k);
  g.scale(k, k);
  const order = LAYERS.slice().reverse();
  for (const layer of order) {
    for (const o of sym.objects.filter(x => x.layerId === layer.id)) {
      g.fillStyle = o.colors ? intToHex(o.colors[0]) : LAYER_SWATCH[o.layerId] || '#888';
      if (o.points?.length) {
        g.beginPath(); o.points.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); g.closePath(); g.fill();
      } else if (o.x != null) {
        g.beginPath(); g.arc(o.x, o.y, 3 / k, 0, Math.PI * 2); g.fill();
      }
    }
  }
}
