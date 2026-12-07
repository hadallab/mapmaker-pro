// Dock panels: Properties, Assets, Library (top) and Layers, Checks (bottom).

import {
  LAYER_BY_ID, KIND_BY_TYPE, HABITAT_AREAS, HABITAT_GROUPS,
  NPC_TYPES, TRIGGER_WHEN, TRIGGER_ACTIONS, MAX_CURRENT, TEXTURED_TYPES
} from '../engine/layers.js';
import { intToHex, hexToInt, signedArea, perimeter } from '../engine/geometry.js';
import { foodBoxCap, foodBudget, npcBudget, totalFood, totalNpc } from '../engine/dpm.js';
import { habitatColor } from '../engine/render.js';
import { NPC_HIDDEN_LEVELS } from '../engine/validate.js';
import { clone } from '../engine/document.js';
import * as ops from '../engine/ops.js';
import { icon } from './icons.js';
import { h, clear, fmt, numberField, colorField, select, toggle, nextFrame } from './dom.js';
import * as dialogs from './dialogs.js';
import { contourPropertiesSection } from './contour-snap.js';
import { buildSelectionColorsSection, buildBgDepthSection } from './palette-studio.js';
import { buildBevelSection } from './knife-tool.js';
import { buildScatterPropertiesSection } from './scatter-tool.js';
import { SINGULAR } from './panel-shared.js';
import { assetsPanel, libraryPanel } from './panel-assets.js';
import { layersPanel, parseLayerQuery, matchesLayerFilter } from './panel-layers.js';
import { checksPanel, historyPanel } from './panel-checks.js';

export { parseLayerQuery, matchesLayerFilter };

export function buildPanels(ed) {
  const top = tabbed(document.getElementById('dock-top'), [
    { id: 'props', title: 'Properties' },
    { id: 'assets', title: 'Assets' },
    { id: 'library', title: 'Library' }
  ]);
  const bottom = tabbed(document.getElementById('dock-bottom'), [
    { id: 'layers', title: 'Layers' },
    { id: 'checks', title: 'Checks' },
    { id: 'history', title: 'History' }
  ]);
  propertiesPanel(ed, top.body('props'));
  const assets = assetsPanel(ed, top.body('assets'));
  libraryPanel(ed, top.body('library'));
  layersPanel(ed, bottom.body('layers'));
  checksPanel(ed, bottom.body('checks'), bottom.tab('checks'));
  historyPanel(ed, bottom.body('history'));
  ed.on('show-checks', () => bottom.show('checks'));
  ed.on('show-assets', kind => { top.show('assets'); assets.setKind(kind); });
}

function tabbed(root, tabs) {
  const head = h('div', { class: 'tabs' });
  const bodies = {}, buttons = {};
  for (const t of tabs) {
    const b = h('button', { class: 'tab' }, t.title);
    b.addEventListener('click', () => show(t.id));
    buttons[t.id] = b;
    head.append(b);
    bodies[t.id] = h('div', { class: 'pane-body', style: { display: 'none' } });
  }
  root.append(head, ...Object.values(bodies));
  const show = id => {
    for (const t of tabs) {
      buttons[t.id].classList.toggle('active', t.id === id);
      bodies[t.id].style.display = t.id === id ? '' : 'none';
    }
  };
  show(tabs[0].id);
  return { body: id => bodies[id], tab: id => buttons[id], show };
}

function section(title, aside, ...content) {
  const head = h('div', { class: 'section-title' },
    h('span', {}, title),
    aside ? h('span', { class: 'aside' }, aside) : null);
  return h('div', { class: 'section' }, head, ...content);
}

function row(label, ...content) {
  return h('div', { class: 'row' }, label ? h('span', { class: 'k' }, label) : null, ...content);
}

// ------------------------------------------------------------------ properties

export function collectMapPalette(doc) {
  const counts = new Map();
  const add = c => {
    if (c == null) return;
    const hex = intToHex(hexToInt(c));
    counts.set(hex, (counts.get(hex) || 0) + 1);
  };
  for (const o of doc.objects()) {
    if (o.type === 'Sky' || o.type === 'Wat') {
      for (const c of o.colors || []) add(c);
    } else if (o.type === 'Air') {
      add(o.borderColor ?? 0);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([hex, count]) => ({ hex, count }));
}

function mapPaletteSection(ed, target, uiState) {
  const colors = collectMapPalette(ed.doc);
  if (!colors.length && !target) return null;
  const labelText = () => target ? 'apply to ' + target.label() : `${colors.length} colour${colors.length === 1 ? '' : 's'}`;
  const sec = section('Map palette', labelText());
  const aside = sec.querySelector('.aside');
  uiState.onStopChange = () => { if (aside) aside.textContent = labelText(); };
  if (!colors.length) {
    sec.append(h('p', { class: 'muted', style: { margin: 0 } }, 'No sky, water or air pocket colours in this map yet.'));
    return sec;
  }
  const strip = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px', maxHeight: '88px', overflowY: 'auto' } });
  for (const { hex, count } of colors) {
    const tip = target ? `Apply ${hex} (${count}x in map)` : `Copy ${hex} (${count}x in map)`;
    const sw = h('button', {
      type: 'button',
      title: tip,
      style: {
        width: '18px', height: '18px', padding: '0', borderRadius: '3px',
        border: '1px solid rgba(255,255,255,0.18)', background: hex, flex: 'none'
      }
    });
    sw.addEventListener('click', () => {
      if (target) target.apply(hex);
      else {
        navigator.clipboard?.writeText(hex).catch(() => {});
        ed.toast(`Copied ${hex}`);
      }
    });
    strip.append(sw);
  }
  sec.append(strip);
  return sec;
}

function propertiesPanel(ed, el) {
  let stale = false;
  const uiState = {
    stop: 0,
    onStopChange: null,
    setStop(i) {
      this.stop = i;
      this.onStopChange?.();
    }
  };
  const render = () => {
    stale = false;
    uiState.onStopChange = null;
    const scroll = el.scrollTop;
    clear(el);
    const sel = ed.selected();
    if (!sel.length) renderDocument(ed, el, uiState);
    else renderSelection(ed, el, sel, uiState);
    el.scrollTop = scroll;
  };
  const maybe = () => { if (el.contains(document.activeElement)) stale = true; else render(); };
  el.addEventListener('focusout', () => setTimeout(() => { if (stale && !el.contains(document.activeElement)) render(); }, 0));
  ed.on('selection', render);
  ed.on('meta', maybe);
  ed.on('tool', () => { if (!ed.state.selection.size || ed.selected().some(o => KIND_BY_TYPE[o.type] === 'poly')) maybe(); });
  ed.on('doc', maybe);
  ed.on('layer', () => { if (!ed.state.selection.size) render(); });
  ed.on('brush', () => { if (!ed.state.selection.size) render(); });
  ed.on('scatter', () => { if (!ed.state.selection.size && ed.state.tool === 'scatter') maybe(); });
  render();
}

function renderDocument(ed, el, uiState) {
  const d = ed.doc;
  const q = ed.quotaInfo();
  el.append(section('Map', null,
    h('div', { class: 'grid2' },
      numberField({
        label: 'W', value: d.worldSize.width, digits: 2, min: 1, title: 'World width (units)',
        onCommit: v => ed.edit('World width', () => d.setWorld({ width: v, height: d.worldSize.height }))
      }),
      numberField({
        label: 'H', value: d.worldSize.height, digits: 2, min: 1, title: 'World height (units)',
        onCommit: v => ed.edit('World height', () => d.setWorld({ width: d.worldSize.width, height: v }))
      })),
    h('div', { class: 'grid2' },
      numberField({
        label: 'Gravity', value: Number(d.settings.gravity), digits: 2, step: 0.1,
        onCommit: v => ed.edit('Gravity', () => d.setWorld(null, { gravity: v }))
      }),
      h('div', { class: 'v', style: { alignSelf: 'center', textAlign: 'right' } }, `${fmt(d.pixelWidth, 0)} x ${fmt(d.pixelHeight, 0)} px`)),
    row('Objects', h('span', { class: 'v' }, String(d.count()))),
    row('Food budget', h('span', { class: 'v' }, `${q.food} / ${q.foodMax}`)),
    row('NPC budget', h('span', { class: 'v' }, `${q.npc} / ${q.npcMax}`))));

  const layer = LAYER_BY_ID[ed.state.activeLayer];
  const b = ed.state.brush;
  const brush = [];
  let paletteTarget = null;
  if (TEXTURED_TYPES.has(layer.type)) brush.push(row('Texture'), texturePicker(ed, b.texture, id => { b.texture = id; ed.emit('brush'); }));
  if (layer.type === 'Bg') brush.push(opacityRow(b.opacity, v => { b.opacity = v; ed.emit('brush'); }));
  if (layer.type === 'Air') {
    brush.push(row('Border', colorField({ value: b.borderColor, onCommit: v => { b.borderColor = v; ed.emit('brush'); } })));
    paletteTarget = { label: () => 'brush border', apply: hex => { b.borderColor = hex; ed.emit('brush'); } };
  }
  if (layer.type === 'Sky' || layer.type === 'Wat') {
    const key = layer.type === 'Sky' ? 'skyColors' : 'waterColors';
    uiState.stop = Math.max(0, Math.min(uiState.stop, 1));
    brush.push(row('Gradient',
      colorField({ value: b[key][0], onFocusField: () => uiState.setStop(0), onCommit: v => { b[key] = [v, b[key][1]]; ed.emit('brush'); } }),
      colorField({ value: b[key][1], onFocusField: () => uiState.setStop(1), onCommit: v => { b[key] = [b[key][0], v]; ed.emit('brush'); } })));
    if (layer.type === 'Wat') brush.push(row('', toggle({ checked: b.hasBorder, label: 'Surface border', onChange: v => { b.hasBorder = v; } })));
    paletteTarget = {
      label: () => 'brush stop ' + (Math.max(0, Math.min(uiState.stop, 1)) + 1),
      apply: hex => {
        const idx = Math.max(0, Math.min(uiState.stop, 1));
        b[key] = idx === 0 ? [hex, b[key][1]] : [b[key][0], hex];
        ed.emit('brush');
      }
    };
  }
  el.append(section('Active layer', layer.title,
    h('p', { class: 'muted', style: { margin: '0 0 8px' } }, layer.description || layerHint(layer)),
    ...brush,
    brush.length ? h('p', { class: 'muted', style: { margin: '8px 0 0' } }, 'These settings apply to new shapes drawn on this layer.') : null));

  const pal = mapPaletteSection(ed, paletteTarget, uiState);
  if (pal) el.append(pal);
  el.append(referenceSection(ed));
  const scatterSec = buildScatterPropertiesSection(ed);
  if (scatterSec) el.append(scatterSec);
  el.append(h('div', { class: 'empty' }, h('strong', {}, 'Nothing selected'), 'Click an object, drag a marquee, or choose a drawing tool. Press F1 for shortcuts.'));
}

function layerHint(layer) {
  if (layer.id === 'water') return 'Gradient water bodies. Colour does not set habitat; use the Habitats layer for that.';
  if (layer.id === 'sky') return 'Gradient background shapes drawn behind everything.';
  if (layer.id === 'hide-spaces') return 'Decor and hiding sprites from the official asset packs.';
  if (layer.id === 'props') return 'Parametric objects such as message boards.';
  if (layer.id === 'background-terrains') return 'Textured background rock with opacity.';
  if (layer.id === 'npc-spawns') return 'Areas that spawn NPC animals.';
  if (layer.id === 'food-spawns') return 'Areas that spawn food.';
  return '';
}

function opacityRow(value, commit) {
  const range = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value });
  const num = numberField({ label: '', value, step: 0.05, min: 0, max: 1, digits: 2, onCommit: commit });
  num.style.flex = '0 0 72px';
  range.addEventListener('change', () => commit(Number(range.value)));
  return row('Opacity', range, num);
}

function texturePicker(ed, current, onPick, mixed = false) {
  const grid = h('div', { class: 'swatches' });
  for (const t of ed.catalog.textures) {
    const sw = h('button', {
      class: 'swatch' + (!mixed && t.id === current ? ' on' : ''),
      title: `${t.name} (${t.id})`,
      style: { backgroundImage: `url(${ed.assets.thumbnail('T', t.id, 44) || ''})` }
    }, h('span', { class: 'cap' }, t.name));
    sw.addEventListener('click', () => onPick(t.id));
    grid.append(sw);
  }
  return grid;
}

function common(objs, get) {
  const v0 = JSON.stringify(get(objs[0]));
  return objs.every(o => JSON.stringify(get(o)) === v0) ? get(objs[0]) : undefined;
}

function renderSelection(ed, el, sel, uiState) {
  const apply = (label, fn) => ed.edit(label, () => sel.forEach(o => { ed.doc.touch(o); fn(o); }));
  const types = new Set(sel.map(o => o.type));
  const layers = new Set(sel.map(o => o.layerId));
  const one = sel.length === 1 ? sel[0] : null;
  const title = one
    ? (ed.meta.name(one) || `${SINGULAR[one.layerId]} ${ed.doc.layers[one.layerId].indexOf(one) + 1}`)
    : `${sel.length} objects`;
  const subtitle = layers.size === 1 ? LAYER_BY_ID[sel[0].layerId].title : 'Mixed layers';

  // header + terrain layer switch
  const head = section(title, subtitle);
  if (types.size === 1 && sel[0].type === 'Ter') {
    const seg = h('div', { class: 'seg' });
    for (const id of ['terrains', 'islands', 'platforms']) {
      const b = h('button', { class: layers.size === 1 && layers.has(id) ? 'on' : '' }, LAYER_BY_ID[id].title);
      b.addEventListener('click', () => ed.edit('Move to ' + LAYER_BY_ID[id].title, () => sel.forEach(o => ops.moveTerrainLayer(ed.doc, o, id))));
      seg.append(b);
    }
    head.append(row('Layer', seg));
  }
  el.append(head);

  // transform
  const b = ops.selectionBounds(sel, ed.catalog);
  const spritesOnly = sel.every(o => KIND_BY_TYPE[o.type] === 'sprite');
  const moveTo = (x, y) => ed.edit('Move', () => ops.translate(ed.doc, sel, x - b.x, y - b.y));
  const resize = (w, hh) => ed.edit('Resize', () => ops.scale(ed.doc, sel, b.width ? w / b.width : 1, b.height ? hh / b.height : 1, { x: b.x, y: b.y }));
  const tr = section('Transform', 'units');
  tr.append(h('div', { class: 'grid2' },
    numberField({ label: 'X', value: b.x / 10, digits: 3, step: 0.1, onCommit: v => moveTo(v * 10, b.y) }),
    numberField({ label: 'Y', value: b.y / 10, digits: 3, step: 0.1, onCommit: v => moveTo(b.x, v * 10) })));
  if (!(spritesOnly && sel.length === 1)) {
    tr.append(h('div', { class: 'grid2' },
      numberField({ label: 'W', value: b.width / 10, digits: 3, step: 0.1, min: 0.001, onCommit: v => resize(v * 10, b.height) }),
      numberField({ label: 'H', value: b.height / 10, digits: 3, step: 0.1, min: 0.001, onCommit: v => resize(b.width, v * 10) })));
  }
  if (one && KIND_BY_TYPE[one.type] === 'sprite') {
    tr.append(h('div', { class: 'grid2' },
      numberField({
        label: 'Angle', value: one.rotation || 0, digits: 2, step: 1, suffix: 'deg',
        onCommit: v => apply('Rotate', o => { o.rotation = ops.normalizeAngle(v); })
      }),
      numberField({
        label: 'Origin', value: one.x / 10, digits: 3, step: 0.1, title: 'Sprite anchor X',
        onCommit: v => apply('Move', o => { o.x = v * 10; })
      })));
  } else if (sel.some(o => KIND_BY_TYPE[o.type] !== 'rect')) {
    tr.append(h('div', { class: 'row' }, numberField({
      label: 'Rotate by', value: 0, digits: 2, step: 15, suffix: 'deg',
      onCommit: v => { if (v) ed.edit('Rotate', () => ops.rotate(ed.doc, sel, v, ops.pivotOf(sel, ed.catalog))); }
    })));
  }
  const btn = (ic, tip, id) => {
    const x = h('button', { class: 'btn icon flat', html: icon(ic), 'data-tip': tip });
    x.addEventListener('click', () => ed.commands.run(id));
    return x;
  };
  tr.append(h('div', { class: 'btn-row' },
    btn('rotCCW', 'Rotate 90 deg counter-clockwise', 'obj.rotCCW'), btn('rotCW', 'Rotate 90 deg clockwise', 'obj.rotCW'),
    btn('flipH', 'Flip horizontal (Shift+H)', 'obj.flipH'), btn('flipV', 'Flip vertical (Shift+V)', 'obj.flipV'),
    btn('front', 'Bring to front', 'obj.front'), btn('back', 'Send to back', 'obj.back')));
  if (sel.length > 1) {
    tr.append(h('div', { class: 'btn-row', style: { marginTop: '6px' } },
      btn('alignL', 'Align left', 'obj.alignL'), btn('alignHC', 'Align centres', 'obj.alignHC'),
      btn('alignR', 'Align right', 'obj.alignR'), btn('alignT', 'Align top', 'obj.alignT'),
      btn('alignVC', 'Align middles', 'obj.alignVC'), btn('alignB', 'Align bottom', 'obj.alignB'),
      btn('distH', 'Distribute horizontally', 'obj.distH'), btn('distV', 'Distribute vertically', 'obj.distV')));
  }
  el.append(tr);

  // geometry
  const polys = sel.filter(o => KIND_BY_TYPE[o.type] === 'poly');
  if (polys.length) {
    const pts = polys.reduce((s, o) => s + o.points.length, 0);
    const area = polys.reduce((s, o) => s + Math.abs(signedArea(o.points)), 0) / 100;
    const per = polys.reduce((s, o) => s + perimeter(o.points), 0) / 10;
    const simp = h('button', { class: 'btn small' }, h('span', { html: icon('simplify') }), 'Simplify...');
    simp.addEventListener('click', () => ed.commands.run('obj.simplify'));
    el.append(section('Geometry', null,
      row('Points', h('span', { class: 'v' }, String(pts)), h('span', { style: { flex: 1 } }), simp),
      row('Area', h('span', { class: 'v' }, fmt(area, 2) + ' u2')),
      row('Perimeter', h('span', { class: 'v' }, fmt(per, 2) + ' u'))));
  }

  const contourSec = contourPropertiesSection(ed, sel);
  if (contourSec) el.append(contourSec);
  const bevelSec = buildBevelSection(ed);
  if (bevelSec) el.append(bevelSec);
  const selColors = buildSelectionColorsSection(ed, sel);
  if (selColors) el.append(selColors);
  const scatterSec = buildScatterPropertiesSection(ed);
  if (scatterSec) el.append(scatterSec);

  if (types.size !== 1) {
    el.append(h('div', { class: 'empty' }, 'Select objects of one type to edit their settings together.'));
    return;
  }
  const type = sel[0].type;
  const content = typeSections(ed, type, sel, apply, uiState);
  for (const s of content) if (s) el.append(s);
}

function typeSections(ed, type, sel, apply, uiState) {
  const out = [];
  if (TEXTURED_TYPES.has(type)) {
    const t = common(sel, o => o.texture);
    out.push(section('Texture', t != null ? ed.catalog.textureById.get(t)?.name : 'mixed',
      texturePicker(ed, t, id => { apply('Texture', o => { o.texture = id; }); ed.state.brush.texture = id; }, t == null)));
  }
  if (type === 'Bg') {
    const v = common(sel, o => o.opacity);
    out.push(section('Appearance', null,
      opacityRow(v ?? 0.9, val => apply('Opacity', o => { o.opacity = val; })),
      h('p', { class: 'muted', style: { margin: '6px 0 0' } },
        'Higher opacity draws on top inside this layer (the engine sorts background terrain by opacity).')));
    const bgDepth = buildBgDepthSection(ed, sel);
    if (bgDepth) out.push(bgDepth);
  }
  if (type === 'Air') {
    const v = common(sel, o => o.borderColor);
    out.push(section('Appearance', null, row('Border', colorField({
      value: intToHex(v ?? 0x003a62),
      onCommit: c => apply('Border colour', o => { o.borderColor = hexToInt(c); })
    }))));
    out.push(mapPaletteSection(ed, {
      label: () => 'border',
      apply: hex => apply('Border colour', o => { o.borderColor = hexToInt(hex); })
    }, uiState));
  }
  if (type === 'Sky' || type === 'Wat') {
    out.push(gradientSection(ed, sel, apply, type, uiState));
    const colors = common(sel, o => o.colors);
    if (colors?.length) {
      out.push(mapPaletteSection(ed, {
        label: () => 'stop ' + (Math.max(0, Math.min(uiState.stop, colors.length - 1)) + 1),
        apply: hex => {
          const c = hexToInt(hex);
          apply('Gradient colour', o => {
            if (!o.colors?.length) return;
            const idx = Math.max(0, Math.min(uiState.stop, o.colors.length - 1));
            o.colors = o.colors.map((x, j) => j === idx ? c : x);
          });
        }
      }, uiState));
    }
  }
  if (type === 'Ter' && sel.every(o => o.layerId === 'terrains')) out.push(terrainFoodSection(ed, sel, apply));
  if (type === 'Cu') out.push(currentSection(sel, apply));
  if (type === 'Hab') out.push(habitatSection(ed, sel, apply));
  if (type === 'Food') out.push(foodSection(ed, sel, apply));
  if (type === 'NPC') out.push(npcSection(ed, sel, apply));
  if (type === 'Tr' && sel.length === 1) out.push(triggerSection(ed, sel[0], apply));
  if (type === 'H') {
    const v = common(sel, o => o.hSType);
    const hs = v != null ? ed.catalog.hideSpaceById.get(v) : null;
    const o = common(sel, x => x.opacity);
    const flags = hs ? [
      hs.canHide ? 'Can hide' : null,
      hs.collidable ? 'Collidable' : null,
      hs.climbable ? 'Climbable' : null,
      hs.above ? 'Drawn above animals' : null
    ].filter(Boolean).join(' / ') || 'Decor only' : null;
    out.push(section('Hide space', hs ? hs.packName : 'mixed',
      assetChip(ed, 'H', v, hs?.name || 'Mixed types'),
      opacityRow(o ?? 1, val => apply('Opacity', x => { x.opacity = val; })),
      flags ? h('p', { class: 'muted', style: { margin: '6px 0 0' } }, flags) : null));
  }
  if (type === 'A') {
    const v = common(sel, o => o.fLevel);
    const a = v != null ? ed.catalog.animalByLevel.get(v) : null;
    out.push(section('Preview animal', 'editor only', assetChip(ed, 'A', v, a ? `${a.name} (level ${a.level})` : 'Mixed'),
      h('p', { class: 'muted', style: { margin: '6px 0 0' } }, 'Preview animals are never visible in game; use them to judge scale.')));
  }
  if (type === 'P') {
    const v = common(sel, o => o.pType);
    const p = v != null ? ed.catalog.propById.get(v) : null;
    const s = section('Prop', null, assetChip(ed, 'P', v, p?.name || 'Mixed'));
    if (p?.params?.some(x => x.key === 'text') && sel.length === 1) {
      const ta = h('textarea', {}, sel[0].params?.text ?? '');
      ta.addEventListener('change', () => apply('Prop text', o => { o.params = { ...(o.params || {}), text: ta.value }; }));
      ta.addEventListener('keydown', e => e.stopPropagation());
      s.append(row('Text'), ta);
    }
    out.push(s);
  }
  return out;
}

function assetChip(ed, kind, id, name) {
  const b = h('button', { class: 'chip', style: { width: '100%', height: '34px', marginBottom: '8px' }, title: 'Pick a replacement in Assets' },
    h('img', { src: (id != null && ed.assets.thumbnail(kind, id, 32)) || '', style: { width: '26px', height: '26px' } }),
    h('span', { style: { flex: 1, textAlign: 'left' } }, name),
    h('span', { class: 'muted' }, 'Replace...'));
  b.addEventListener('click', () => ed.emit('show-assets', kind));
  return b;
}

function gradientSection(ed, sel, apply, type, uiState) {
  const colors = common(sel, o => o.colors);
  const s = section(type === 'Sky' ? 'Sky gradient' : 'Water gradient', colors ? `${colors.length} stops` : 'mixed');
  if (!colors) {
    const b = h('button', { class: 'btn small' }, 'Use first object\'s gradient for all');
    b.addEventListener('click', () => { const c = [...sel[0].colors]; apply('Gradient', o => { o.colors = [...c]; }); });
    s.append(b);
    return s;
  }
  uiState.stop = Math.max(0, Math.min(uiState.stop, Math.max(0, colors.length - 1)));
  const hexes = colors.map(intToHex);
  s.append(h('div', { class: 'gradient-preview', style: { background: `linear-gradient(${hexes.join(', ')})` } }));
  const stops = h('div', { class: 'stops' });
  hexes.forEach((hex, i) => {
    const text = h('input', { type: 'text', class: 'text hex', value: hex, spellcheck: 'false' });
    text.addEventListener('keydown', e => e.stopPropagation());
    text.addEventListener('focus', () => uiState.setStop(i));
    const set = v => { const c = hexToInt(v); apply('Gradient colour', o => { o.colors = o.colors.map((x, j) => j === i ? c : x); }); };
    text.addEventListener('change', () => {
      if (/^#?[0-9a-f]{6}$/i.test(text.value.trim())) set(text.value.trim().replace(/^#?/, '#'));
    });
    const rm = h('button', { class: 'btn icon flat small', html: icon('minus'), 'data-tip': 'Remove stop', disabled: colors.length <= 2 });
    rm.addEventListener('click', () => apply('Remove stop', o => { o.colors = o.colors.filter((_, j) => j !== i); }));
    stops.append(h('div', { class: 'stop' },
      h('span', { class: 'muted', style: { width: '18px' } }, String(i + 1)),
      colorField({ value: hex, onFocusField: () => uiState.setStop(i), onCommit: set }),
      text, rm));
  });
  s.append(stops);
  const add = h('button', { class: 'btn small' }, h('span', { html: icon('plus') }), 'Add stop');
  add.addEventListener('click', () => apply('Add stop', o => { o.colors = [...o.colors, o.colors.at(-1)]; }));
  const rev = h('button', { class: 'btn small' }, h('span', { html: icon('swap') }), 'Reverse');
  rev.addEventListener('click', () => apply('Reverse gradient', o => { o.colors = [...o.colors].reverse(); }));
  const solid = h('button', { class: 'btn small', 'data-tip': 'Use the first colour twice' }, 'Solid');
  solid.addEventListener('click', () => apply('Solid colour', o => { o.colors = [o.colors[0], o.colors[0]]; }));
  s.append(h('div', { class: 'btn-row', style: { marginTop: '8px' } }, add, rev, solid));
  if (type === 'Sky') {
    const bake = h('button', { class: 'btn small', 'data-tip': 'Slice Sky gradient into tester-safe 2-stop bands' }, 'Bake to 2-stop bands...');
    bake.addEventListener('click', async () => {
      const opts = await dialogs.bakeGradientDialog(sel);
      if (!opts) return;
      const res = ed.edit('Bake Sky gradient', () => ops.bakeSkySelection(ed.doc, sel, opts));
      if (res?.created?.length) {
        ed.select(res.created);
        if (res.created.length > 1) ed.meta.group(res.created);
        ed.toast(`Baked into ${res.created.length} Sky bands`, 'ok');
      } else if (res?.errors?.length) {
        ed.toast(res.errors[0], 'err');
      }
    });
    s.append(h('div', { class: 'btn-row', style: { marginTop: '6px' } }, bake));
  }
  if (colors.length > 2) {
    s.append(h('p', { class: 'muted', style: { margin: '8px 0 0', color: 'var(--warn)' } },
      'The community map tester draws only the first two stops.'));
  }
  if (type === 'Wat') {
    const hb = common(sel, o => o.hasBorder);
    s.append(h('div', { class: 'row', style: { marginTop: '8px' } }, toggle({
      checked: !!hb,
      label: 'Surface border (lighter line on top edges)',
      onChange: v => apply('Water border', o => { o.hasBorder = v; })
    })));
  }
  return s;
}

function foodPicker(ed, ids, onChange) {
  const grid = h('div', { class: 'swatches' });
  for (const f of ed.catalog.foods) {
    const on = ids.map(Number).includes(f.id);
    const sw = h('button', {
      class: 'swatch' + (on ? ' on' : ''),
      title: `${f.name} (${f.xp} xp, id ${f.id})`,
      style: { backgroundImage: `url(${ed.assets.thumbnail('F', f.id, 44) || ''})`, backgroundSize: '70%', imageRendering: 'auto' }
    }, h('span', { class: 'cap' }, f.name));
    sw.addEventListener('click', () => onChange(on ? ids.filter(x => Number(x) !== f.id) : [...ids, f.id]));
    grid.append(sw);
  }
  return grid;
}

function spawnTimingRows(s, apply, key) {
  return h('div', { class: 'grid2' },
    numberField({
      label: 'First', value: Number(s.firstSpawnMs) || 0, digits: 0, step: 100, min: 0, suffix: 'ms',
      title: 'Delay before the first spawn',
      onCommit: v => apply('Spawn timing', o => { o[key].firstSpawnMs = v; })
    }),
    numberField({
      label: 'Respawn', value: Number(s.reSpawnMs) || 0, digits: 0, step: 100, min: 0, suffix: 'ms',
      title: 'Delay before respawning',
      onCommit: v => apply('Spawn timing', o => { o[key].reSpawnMs = v; })
    }));
}

function terrainFoodSection(ed, sel, apply) {
  const one = sel[0];
  const fs = one.foodSpawnSettings || { foodIds: [], count: 0, firstSpawnMs: 0, reSpawnMs: 1000 };
  return section('Food on terrain', 'not in budget',
    foodPicker(ed, fs.foodIds || [], ids => apply('Terrain food', o => { o.foodSpawnSettings = { ...(o.foodSpawnSettings || {}), foodIds: ids }; })),
    h('div', { style: { height: '8px' } }),
    numberField({
      label: 'Count', value: Number(fs.count) || 0, digits: 0, min: 0,
      onCommit: v => apply('Terrain food', o => { o.foodSpawnSettings = { ...(o.foodSpawnSettings || {}), count: v }; })
    }),
    h('div', { style: { height: '6px' } }),
    spawnTimingRows(fs, apply, 'foodSpawnSettings'),
    h('p', { class: 'muted', style: { margin: '4px 0 0' } }, 'The editor\'s food budget counts only Food Spawn areas, not terrain food.'));
}

function currentSection(sel, apply) {
  const s = sel[0].settings;
  const initAngle = Number(s.angle) || 0;
  const dial = h('div', { class: 'dial', 'data-tip': 'Drag to set the angle (Shift: 15 deg steps)' },
    h('div', { class: 'needle', style: { transform: `rotate(${initAngle}deg)` } }),
    h('div', { class: 'hub' }));
  dial.addEventListener('pointerdown', e => {
    dial.setPointerCapture(e.pointerId);
    const r = dial.getBoundingClientRect();
    let last = initAngle;
    const move = ev => {
      let a = Math.atan2(ev.clientY - (r.top + r.height / 2), ev.clientX - (r.left + r.width / 2)) * 180 / Math.PI;
      if (ev.shiftKey) a = Math.round(a / 15) * 15;
      last = Math.round(a);
      dial.firstChild.style.transform = `rotate(${last}deg)`;
    };
    const up = () => {
      dial.removeEventListener('pointermove', move);
      dial.removeEventListener('pointerup', up);
      apply('Current angle', o => { o.settings.angle = last; });
    };
    dial.addEventListener('pointermove', move);
    dial.addEventListener('pointerup', up);
    move(e);
  });
  const angleVal = common(sel, o => o.settings.angle);
  const strengthVal = common(sel, o => o.settings.strength);
  return section('Current', null,
    h('div', { class: 'row' }, dial, h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', gap: '6px' } },
      numberField({
        label: 'Angle', value: angleVal ?? 0, mixed: angleVal == null, digits: 0, min: -180, max: 180, suffix: 'deg',
        onCommit: v => apply('Current angle', o => { o.settings.angle = v; })
      }),
      numberField({
        label: 'Strength', value: strengthVal ?? 0, mixed: strengthVal == null, digits: 0, min: 0, max: MAX_CURRENT,
        onCommit: v => apply('Current strength', o => { o.settings.strength = v; })
      }))));
}

let habPreviewOpen = true;

export function habitatCompatibility(animals, area) {
  const list = (animals || []).filter(a => !NPC_HIDDEN_LEVELS.has(a.level) && a.file);
  const bits = (area != null && Number.isFinite(area) && area > 0) ? (area & 63) : 0;
  if (bits <= 0) {
    return { animals: [], partial: false, missingAxes: ['temperature', 'depth', 'salinity'] };
  }
  const axisNames = ['temperature', 'depth', 'salinity'];
  const missingAxes = [];
  HABITAT_GROUPS.forEach((group, gi) => {
    const mask = group[0] | group[1];
    if ((bits & mask) === 0) missingAxes.push(axisNames[gi]);
  });
  const matched = list.filter(a => {
    const h = a.habitat | 0;
    return HABITAT_GROUPS.every(([b0, b1]) => {
      const zoneBits = bits & (b0 | b1);
      return zoneBits === 0 || (h & zoneBits) !== 0;
    });
  });
  return { animals: matched, partial: missingAxes.length > 0, missingAxes };
}

export function compatibleAnimalsForHabitat(animals, area) {
  return habitatCompatibility(animals, area).animals;
}

function habitatSection(ed, sel, apply) {
  const area = common(sel, o => o.settings.area);
  const s = section('Habitat', area != null ? `code ${area}` : 'mixed');
  if (area != null) {
    s.append(h('div', { class: 'row' },
      h('span', { class: 'dot', style: { width: '12px', height: '12px', background: intToHex(habitatColor(area)) } }),
      h('span', {}, habitatLabel(area) || 'No conditions')));
  }
  const grid = h('div', { class: 'habitat-grid' });
  for (const group of HABITAT_GROUPS) {
    for (const bit of group) {
      const a = HABITAT_AREAS.find(x => x.bit === bit);
      const on = area != null && (area & bit) === bit;
      const dotColor = a.color > 2 ? intToHex(a.color) : a.color === 0 ? '#8b93a5' : a.color > 1 ? '#9ecbff' : '#ffb27a';
      const opt = h('button', { class: 'hab-opt' + (on ? ' on' : '') },
        h('span', { class: 'dot', style: { background: dotColor } }),
        a.title,
        h('span', { class: 'muted', style: { marginLeft: 'auto' } }, String(bit)));
      opt.addEventListener('click', () => apply('Habitat', o => { o.settings.area = on ? (o.settings.area & ~bit) : (o.settings.area | bit); }));
      grid.append(opt);
    }
  }
  s.append(grid, h('div', { style: { height: '8px' } }),
    numberField({
      label: 'Code', value: area ?? 0, mixed: area == null, digits: 0, min: 0, max: 63,
      title: 'Bit field: 1 cold, 2 warm, 4 shallow, 8 deep, 16 fresh, 32 salt',
      onCommit: v => apply('Habitat', o => { o.settings.area = Math.round(v); })
    }));

  if (area == null) {
    s.append(h('p', { class: 'muted', style: { margin: '8px 0 0' } }, 'Select habitats with matching code to preview compatible animals.'));
    return s;
  }
  const compat = habitatCompatibility(ed.catalog.animals, area);
  const previewWrap = h('div', { style: { marginTop: '8px' } });
  const head = h('button', {
    type: 'button',
    class: 'btn small flat',
    style: { width: '100%', justifyContent: 'space-between', padding: '0 4px' }
  },
    h('span', {}, `Compatible animals (${compat.animals.length})`),
    h('span', { html: icon(habPreviewOpen ? 'chevronDown' : 'chevron') }));
  const body = h('div', { style: { display: habPreviewOpen ? '' : 'none', marginTop: '6px' } });
  head.addEventListener('click', () => {
    habPreviewOpen = !habPreviewOpen;
    body.style.display = habPreviewOpen ? '' : 'none';
    head.lastChild.innerHTML = icon(habPreviewOpen ? 'chevronDown' : 'chevron');
  });

  if (area === 0) {
    body.append(h('p', { class: 'muted', style: { margin: '2px 0 0' } }, 'Set habitat bits above to preview animals without biome penalties.'));
  } else {
    if (compat.partial) {
      body.append(h('p', { class: 'muted', style: { margin: '0 0 6px', color: 'var(--warn)' } },
        `Partial zone (missing ${compat.missingAxes.join(', ')}): showing animals matching active bits.`));
    }
    const list = h('div', { class: 'pick-list', style: { maxHeight: '160px' } });
    for (const a of compat.animals) {
      list.append(h('div', { class: 'pick', style: { height: '26px', cursor: 'default' } },
        h('img', { src: ed.assets.thumbnail('A', a.level, 24) || '' }),
        h('span', { class: 'name' }, a.name),
        h('span', { class: 'meta' }, `lv ${a.level}`)));
    }
    body.append(list);
  }
  previewWrap.append(head, body);
  s.append(previewWrap);
  return s;
}

function foodSection(ed, sel, apply) {
  const one = sel[0];
  const s = one.settings;
  const others = totalFood(ed.doc) - sel.reduce((t, o) => t + Number(o.settings.count || 0), 0);
  const worldLeft = Math.floor(foodBudget(ed.doc.worldSize)) - others;
  const cap = sel.length === 1 ? Math.min(foodBoxCap(one), Math.max(0, worldLeft)) : Math.max(0, worldLeft);
  const sec = section('Food spawn', `${sel.length === 1 ? 'box cap ' + foodBoxCap(one) + ' / ' : ''}world left ${worldLeft}`);
  const foodCount = common(sel, o => Number(o.settings.count));
  sec.append(
    foodPicker(ed, common(sel, o => o.settings.foodIds) || [], ids => apply('Foods', o => { o.settings.foodIds = ids; })),
    h('div', { style: { height: '8px' } }),
    numberField({
      label: 'Count', value: foodCount ?? 0, mixed: foodCount == null, digits: 0, min: 0, max: cap,
      title: 'Simultaneous food count; limited per box and by the world budget',
      onCommit: v => apply('Food count', o => { o.settings.count = Math.min(v, foodBoxCap(o)); })
    }),
    h('div', { style: { height: '6px' } }),
    spawnTimingRows(s, apply, 'settings'),
    row('', toggle({
      checked: !!common(sel, o => !!o.settings.onlyOnWater),
      label: 'Only on water',
      onChange: v => apply('Only on water', o => { o.settings.onlyOnWater = v; })
    })));
  return sec;
}

function npcSection(ed, sel, apply) {
  const s = sel[0].settings;
  const others = totalNpc(ed.doc) - sel.reduce((t, o) => t + Number(o.settings.animalCount || 0), 0);
  const left = Math.floor(npcBudget(ed.doc.worldSize)) - others;
  const levels = common(sel, o => o.settings.fishLevels) || [];
  const sec = section('NPC spawn', `world left ${left}`);
  const chips = h('div', { class: 'chips', style: { marginBottom: '6px' } });
  for (const lvl of levels) {
    const a = ed.catalog.animalByLevel.get(Number(lvl));
    const x = h('button', { html: icon('close') });
    x.addEventListener('click', () => apply('NPC animals', o => { o.settings.fishLevels = o.settings.fishLevels.filter(v => Number(v) !== Number(lvl)); }));
    chips.append(h('span', { class: 'chip' }, a?.name || 'level ' + lvl, x));
  }
  const search = h('input', { placeholder: 'Search animals' });
  search.addEventListener('keydown', e => e.stopPropagation());
  const list = h('div', { class: 'pick-list' });
  const fill = () => {
    clear(list);
    const q = search.value.trim().toLowerCase();
    for (const a of ed.catalog.animals) {
      if (NPC_HIDDEN_LEVELS.has(a.level)) continue;
      if (q && !a.name.includes(q) && String(a.level) !== q) continue;
      const on = levels.map(Number).includes(a.level);
      const r = h('div', { class: 'pick' + (on ? ' on' : '') },
        h('img', { src: ed.assets.thumbnail('A', a.level, 24) || '' }),
        h('span', { class: 'name' }, a.name),
        h('span', { class: 'meta' }, String(a.level)));
      r.addEventListener('click', () => apply('NPC animals', o => {
        o.settings.fishLevels = on ? o.settings.fishLevels.filter(v => Number(v) !== a.level) : [...o.settings.fishLevels, a.level];
      }));
      list.append(r);
    }
  };
  search.addEventListener('input', fill);
  fill();
  const type = common(sel, o => Number(o.settings.npcType));
  const npcCount = common(sel, o => Number(o.settings.animalCount));
  sec.append(chips, h('div', { class: 'search', style: { marginBottom: '6px' } }, h('span', { html: icon('search') }), search), list,
    h('div', { style: { height: '8px' } }),
    numberField({
      label: 'Count', value: npcCount ?? 0, mixed: npcCount == null, digits: 0, min: 0, max: Math.min(100, Math.max(0, left)),
      title: 'Per spawn at most 100, and within the world budget',
      onCommit: v => apply('NPC count', o => { o.settings.animalCount = v; })
    }),
    h('div', { style: { height: '6px' } }),
    spawnTimingRows(s, apply, 'settings'),
    row('Behaviour', select({
      value: type ?? '',
      options: NPC_TYPES.map(t => ({ value: t.id, label: t.name })),
      onChange: v => apply('NPC behaviour', o => { o.settings.npcType = Number(v); })
    })),
    type ? h('p', { class: 'muted', style: { margin: '0 0 6px' } }, NPC_TYPES.find(t => t.id === type)?.description || '') : null,
    row('', toggle({
      checked: !!common(sel, o => !!o.settings.restrictMovement),
      label: 'Restrict movement to the spawn box',
      onChange: v => apply('Restrict movement', o => { o.settings.restrictMovement = v; })
    })));
  return sec;
}

function triggerSection(ed, obj, apply) {
  const sec = section('Triggers', `${obj.triggers.length}`);
  const edit = (label, fn) => apply(label, o => { o.triggers = clone(o.triggers); fn(o.triggers); });
  obj.triggers.forEach((t, ti) => {
    const card = h('div', { class: 'trigger-card' });
    const rm = h('button', { class: 'btn icon flat small', html: icon('trash'), 'data-tip': 'Remove trigger' });
    rm.addEventListener('click', () => edit('Remove trigger', list => list.splice(ti, 1)));
    card.append(h('div', { class: 'row' },
      select({
        value: t.when,
        options: TRIGGER_WHEN.map(w => ({ value: w.value, label: w.title })),
        onChange: v => edit('Trigger event', list => { list[ti].when = Number(v); })
      }),
      select({ value: t.delay ?? 0, options: [{ value: 0, label: 'immediately' }], onChange: () => {} }),
      rm));
    (t.actions || []).forEach((a, ai) => {
      const delA = h('button', { class: 'btn icon flat small', html: icon('close'), 'data-tip': 'Remove action' });
      delA.addEventListener('click', () => edit('Remove action', list => list[ti].actions.splice(ai, 1)));
      const actionTitle = TRIGGER_ACTIONS.find(x => x.value === a.type)?.title || 'Action ' + a.type;
      const r = h('div', { class: 'row' },
        h('span', { class: 'k', style: { width: '64px' } }, actionTitle),
        h('span', { style: { flex: 1 } }),
        delA);
      card.append(r);
      if (a.type === 1) {
        const pos = a.data?.pos;
        const pick = h('button', { class: 'btn small', html: icon('target'), 'data-tip': 'Click a point on the map' });
        pick.addEventListener('click', () => {
          ed.toast('Click the teleport target on the map (Esc cancels)');
          ed.pickPoint = w => edit('Teleport target', list => {
            list[ti].actions[ai].data = { ...(list[ti].actions[ai].data || {}), pos: { x: w.x, y: w.y } };
          });
        });
        card.append(h('div', { class: 'row' },
          numberField({
            label: 'X', value: pos ? pos.x / 10 : 0, mixed: !pos, digits: 3,
            onCommit: v => edit('Teleport target', list => {
              const d = list[ti].actions[ai];
              d.data = { ...(d.data || {}), pos: { x: v * 10, y: d.data?.pos?.y ?? 0 } };
            })
          }),
          numberField({
            label: 'Y', value: pos ? pos.y / 10 : 0, mixed: !pos, digits: 3,
            onCommit: v => edit('Teleport target', list => {
              const d = list[ti].actions[ai];
              d.data = { ...(d.data || {}), pos: { x: d.data?.pos?.x ?? 0, y: v * 10 } };
            })
          }),
          pick));
      }
    });
    const addA = select({
      value: '',
      options: [{ value: '', label: 'Add action...' }, ...TRIGGER_ACTIONS.map(x => ({ value: x.value, label: x.title }))],
      onChange: v => {
        if (!v) return;
        edit('Add action', list => {
          list[ti].actions = [...(list[ti].actions || []), Number(v) === 1 ? { type: 1, data: {} } : { type: Number(v) }];
        });
      }
    });
    card.append(h('div', { class: 'row' }, addA));
    sec.append(card);
  });
  const add = h('button', { class: 'btn small' }, h('span', { html: icon('plus') }), 'Add trigger');
  add.addEventListener('click', () => edit('Add trigger', list => list.push({ actions: [], delay: 0, when: 1 })));
  sec.append(add);
  return sec;
}

// ------------------------------------------------------------------ reference image

function pickImage(ed) {
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp' });
  input.addEventListener('change', () => ed.meta.loadReferenceFile(input.files[0]));
  input.click();
}

async function pasteImage(ed) {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find(t => t.startsWith('image/'));
      if (type) { const blob = await item.getType(type); ed.meta.loadReferenceFile(new File([blob], 'pasted image', { type })); return; }
    }
    ed.toast('There is no image on the clipboard');
  } catch (e) { ed.toast('Clipboard unavailable: ' + e.message, 'err'); }
}

function referenceSection(ed) {
  const ref = ed.meta.reference;
  const sec = section('Reference image', 'editor only, not exported');
  const load = h('button', { class: 'btn small' }, ref ? 'Replace...' : 'Load image...');
  load.addEventListener('click', () => pickImage(ed));
  const paste = h('button', { class: 'btn small' }, 'Paste');
  paste.addEventListener('click', () => pasteImage(ed));
  if (!ref) {
    sec.append(
      h('p', { class: 'muted', style: { margin: '0 0 8px' } },
        'Trace over a sketch, screenshot or photo. Load a file, paste an image, or drop an image file on the map. ' +
        'Saved beside the map in its .mmp.json file, never in the DPM.'),
      h('div', { class: 'btn-row' }, load, paste));
    return sec;
  }
  const set = (patch, silent) => ed.meta.updateReference(patch, silent);
  const editing = ed.state.tool === 'reference';
  const edit = h('button', { class: 'btn small' + (editing ? ' on' : ''), disabled: !!ref.locked }, editing ? 'Done' : 'Move / resize on map');
  edit.addEventListener('click', () => ed.setTool(editing ? 'select' : 'reference'));
  const remove = h('button', { class: 'btn small danger' }, 'Remove');
  remove.addEventListener('click', () => { if (ed.state.tool === 'reference') ed.setTool('select'); ed.meta.setReference(null); });
  const W = ed.doc.pixelWidth, H = ed.doc.pixelHeight;
  const fitMap = h('button', { class: 'btn small' }, 'Fit map');
  fitMap.addEventListener('click', () => {
    const k = Math.min(W / ref.aspect, H);
    set({ width: ref.aspect * k, height: k, x: (W - ref.aspect * k) / 2, y: (H - k) / 2 });
  });
  const fillMap = h('button', { class: 'btn small', 'data-tip': 'Stretch to the whole world (ignores the aspect ratio)' }, 'Stretch to map');
  fillMap.addEventListener('click', () => set({ x: 0, y: 0, width: W, height: H }));
  const fitView = h('button', { class: 'btn small' }, 'Fit view');
  fitView.addEventListener('click', () => {
    const r = ed.renderer, a = r.toWorld(40, 40), b = r.toWorld(r.width - 40, r.height - 40);
    const k = Math.min((b.x - a.x) / ref.aspect, b.y - a.y);
    set({ width: ref.aspect * k, height: k, x: (a.x + b.x) / 2 - ref.aspect * k / 2, y: (a.y + b.y) / 2 - k / 2 });
  });
  const range = h('input', { type: 'range', min: 0.05, max: 1, step: 0.01, value: ref.opacity });
  range.addEventListener('input', () => set({ opacity: Number(range.value) }, true));
  range.addEventListener('change', () => set({ opacity: Number(range.value) }));
  sec.append(
    h('div', { class: 'row' },
      h('span', { class: 'v', style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: ref.name || '' }, ref.name || 'image'),
      load, paste, remove),
    h('div', { class: 'row' }, edit),
    h('div', { class: 'grid2' },
      numberField({ label: 'X', value: ref.x / 10, digits: 2, step: 0.5, onCommit: v => set({ x: v * 10 }), disabled: !!ref.locked }),
      numberField({ label: 'Y', value: ref.y / 10, digits: 2, step: 0.5, onCommit: v => set({ y: v * 10 }), disabled: !!ref.locked })),
    h('div', { class: 'grid2' },
      numberField({
        label: 'W', value: ref.width / 10, digits: 2, min: 0.1, step: 0.5, disabled: !!ref.locked,
        onCommit: v => set(ref.keepAspect === false ? { width: v * 10 } : { width: v * 10, height: v * 10 / ref.aspect })
      }),
      numberField({
        label: 'H', value: ref.height / 10, digits: 2, min: 0.1, step: 0.5, disabled: !!ref.locked,
        onCommit: v => set(ref.keepAspect === false ? { height: v * 10 } : { height: v * 10, width: v * 10 * ref.aspect })
      })),
    row('Opacity', range),
    h('div', { class: 'btn-row', style: { marginBottom: '8px' } }, fitMap, fillMap, fitView),
    h('div', { class: 'row' },
      toggle({ checked: ref.visible, label: 'Show', onChange: v => set({ visible: v }) }),
      toggle({ checked: ref.above, label: 'Above the map', onChange: v => set({ above: v }) })),
    h('div', { class: 'row' },
      toggle({ checked: ref.keepAspect !== false, label: 'Keep proportions', onChange: v => set({ keepAspect: v }) }),
      toggle({
        checked: !!ref.locked, label: 'Lock',
        onChange: v => { if (v && ed.state.tool === 'reference') ed.setTool('select'); set({ locked: v }); }
      })),
    ref.naturalWidth
      ? h('p', { class: 'muted', style: { margin: '4px 0 0' } },
        `Image ${ref.naturalWidth} x ${ref.naturalHeight} px, shown at ${(ref.width / ref.naturalWidth * 10).toFixed(2)} image px per map unit.`)
      : null);
  return sec;
}

