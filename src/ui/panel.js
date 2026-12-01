// Control panel for the viewer: plain DOM, no UI framework. Everything here goes through the public
// TeethViewer API, so the same calls work from your own UI.

import { CHART_ROWS } from '../teeth/toothSpecs.js';
import { LEVEL_NAMES, SHADES } from '../viewer/TeethViewer.js';

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined) el.append(c);
  return el;
}

function section(title, ...body) {
  return h('section', { class: 'sec' }, h('h2', {}, title), ...body);
}

function segmented(options, onPick) {
  const wrap = h('div', { class: 'seg' });
  const buttons = options.map((o) => {
    const b = h('button', { type: 'button', 'data-value': String(o.value), onclick: () => onPick(o.value) }, o.label);
    if (o.cls) b.classList.add(o.cls);
    wrap.append(b);
    return b;
  });
  wrap.setActive = (value) => {
    for (const b of buttons) b.classList.toggle('active', b.dataset.value === String(value));
  };
  return wrap;
}

function toggle(label, onChange) {
  const input = h('input', { type: 'checkbox' });
  input.addEventListener('change', () => onChange(input.checked));
  const el = h('label', { class: 'toggle' }, input, h('span', {}, label));
  el.input = input;
  return el;
}

function slider(label, { min, max, step, unit = '' }, onInput) {
  const out = h('output', {});
  const input = h('input', { type: 'range', min, max, step });
  input.addEventListener('input', () => {
    out.textContent = input.value + unit;
    onInput(Number(input.value));
  });
  const el = h('label', { class: 'slider' }, h('span', { class: 'lbl' }, label), input, out);
  el.set = (v) => {
    input.value = v;
    out.textContent = v + unit;
  };
  return el;
}

export function createPanel(root, viewer) {
  root.classList.add('panel');

  // ---- overall health ----------------------------------------------------------------------
  const overall = segmented(
    [
      { value: 0, label: 'Healthy', cls: 'lv0' },
      { value: 1, label: 'A bit unhealthy', cls: 'lv1' },
      { value: 2, label: 'Very unhealthy', cls: 'lv2' },
    ],
    (v) => viewer.setLevel(v),
  );

  // ---- tooth chart ----------------------------------------------------------------------------
  const cells = new Map();
  const chartRow = (arch) =>
    h(
      'div',
      { class: 'chart-row' },
      CHART_ROWS[arch].map((fdi, i) => {
        const cell = h('button', { type: 'button', class: 'cell', title: viewer.toothInfo(fdi).name, onclick: (e) => {
          if (e.shiftKey) viewer.toggleMissing(fdi);
          else viewer.select(viewer.state.selected === fdi ? null : fdi);
        } }, String(fdi));
        if (i === 8) cell.classList.add('gap');
        cells.set(fdi, cell);
        return cell;
      }),
    );
  const chart = h('div', { class: 'chart' }, chartRow('upper'), chartRow('lower'));

  const selTitle = h('div', { class: 'sel-title' });
  const selLevel = segmented(
    [
      { value: 'auto', label: 'Auto' },
      { value: 0, label: 'Healthy', cls: 'lv0' },
      { value: 1, label: 'Mild', cls: 'lv1' },
      { value: 2, label: 'Severe', cls: 'lv2' },
    ],
    (v) => {
      const f = viewer.state.selected;
      if (f !== null) viewer.setToothLevel(f, v === 'auto' ? null : v);
    },
  );
  const missingBtn = h('button', { type: 'button', class: 'btn', onclick: () => {
    const f = viewer.state.selected;
    if (f !== null) viewer.toggleMissing(f);
  } }, 'Remove tooth');
  const restoreBtn = h('button', { type: 'button', class: 'btn ghost', onclick: () => viewer.restoreAllTeeth() }, 'Restore all teeth');
  const selBox = h('div', { class: 'selbox' }, selTitle, selLevel, h('div', { class: 'row' }, missingBtn, restoreBtn));

  // ---- gums -------------------------------------------------------------------------------------
  const showGums = toggle('Show gums', (v) => viewer.setShowGums(v));
  const gumLevel = segmented(
    [
      { value: 'auto', label: 'Follow teeth' },
      { value: 0, label: 'Healthy', cls: 'lv0' },
      { value: 1, label: 'Mild', cls: 'lv1' },
      { value: 2, label: 'Severe', cls: 'lv2' },
    ],
    (v) => viewer.setGumLevel(v === 'auto' ? null : v),
  );
  const gumOpacity = slider('Gum opacity (x-ray roots)', { min: 0.1, max: 1, step: 0.05 }, (v) => viewer.setGumOpacity(v));

  // ---- jaws ----------------------------------------------------------------------------------------
  const showUpper = toggle('Upper jaw', (v) => viewer.setArchVisible('upper', v));
  const showLower = toggle('Lower jaw', (v) => viewer.setArchVisible('lower', v));
  const jaw = slider('Jaw opening', { min: 0, max: 30, step: 1, unit: '°' }, (v) => viewer.setJawOpen(v));

  // ---- appearance ---------------------------------------------------------------------------------
  const shade = h(
    'select',
    { onchange: (e) => viewer.setShade(e.target.value) },
    Object.keys(SHADES).map((k) => h('option', { value: k }, k)),
  );
  const labels = toggle('Tooth numbers (FDI)', (v) => viewer.setLabels(v));
  const rotate = toggle('Auto-rotate', (v) => viewer.setAutoRotate(v));
  const theme = toggle('Light background', (v) => viewer.setTheme(v ? 'light' : 'dark'));

  // ---- view ---------------------------------------------------------------------------------------
  const views = h(
    'div',
    { class: 'row wrap' },
    [
      ['Front', 'front'],
      ['Left', 'left'],
      ['Right', 'right'],
      ['Upper arch', 'upper'],
      ['Lower arch', 'lower'],
    ].map(([label, name]) => h('button', { type: 'button', class: 'btn', onclick: () => viewer.setView(name) }, label)),
  );
  const shot = h('button', { type: 'button', class: 'btn', onclick: () => {
    const a = h('a', { href: viewer.screenshot(), download: 'dentition.png' });
    a.click();
  } }, 'Save PNG');

  root.append(
    h('header', {}, h('h1', {}, 'Dentition viewer'), h('p', { class: 'sub' }, 'Procedural permanent dentition with gums and health states')),
    section('Overall health', overall),
    section(
      'Teeth',
      chart,
      h('p', { class: 'hint' }, 'Click a tooth in the chart or in the 3D view to select it. Shift-click removes or restores it.'),
      selBox,
    ),
    section('Gums', showGums, gumLevel, gumOpacity),
    section('Jaws', h('div', { class: 'row' }, showUpper, showLower), jaw),
    section('Appearance', h('label', { class: 'field' }, h('span', {}, 'Enamel shade'), shade), labels, rotate, theme),
    section('View', views, h('div', { class: 'row' }, shot)),
  );

  // ---- sync UI with viewer state -------------------------------------------------------------
  const refresh = () => {
    const s = viewer.getState();
    overall.setActive(s.level);
    gumLevel.setActive(s.gumLevel === null ? 'auto' : s.gumLevel);
    showGums.input.checked = s.showGums;
    showUpper.input.checked = s.showUpper;
    showLower.input.checked = s.showLower;
    labels.input.checked = s.labels;
    rotate.input.checked = s.autoRotate;
    theme.input.checked = s.theme === 'light';
    shade.value = s.shade;
    gumOpacity.set(s.gumOpacity);
    jaw.set(s.jawOpen);

    for (const [fdi, cell] of cells) {
      const lv = s.toothLevel[fdi] ?? s.level;
      cell.dataset.level = String(lv);
      cell.classList.toggle('missing', s.missing.includes(fdi));
      cell.classList.toggle('selected', s.selected === fdi);
      cell.classList.toggle('override', s.toothLevel[fdi] !== undefined);
    }

    if (s.selected === null) {
      selBox.classList.add('disabled');
      selTitle.textContent = 'No tooth selected';
      selLevel.setActive('');
      missingBtn.textContent = 'Remove tooth';
    } else {
      const info = viewer.toothInfo(s.selected);
      selBox.classList.remove('disabled');
      selTitle.textContent = `${info.fdi} · ${info.name}`;
      selLevel.setActive(info.override === null ? 'auto' : info.override);
      missingBtn.textContent = info.missing ? 'Restore tooth' : 'Remove tooth';
    }
  };
  viewer.on('change', refresh);
  refresh();
  return { refresh, levelNames: LEVEL_NAMES };
}
