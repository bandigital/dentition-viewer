// Three.js viewer for the procedural dentition.
//
//   const viewer = new TeethViewer(document.getElementById('viewer'));
//   viewer.setLevel(2);              // 0 healthy, 1 a bit unhealthy, 2 very unhealthy
//   viewer.setMissing(36, true);     // remove a tooth (FDI number)
//   viewer.setToothLevel(11, 2);     // override one tooth, null = follow the overall level
//
// All state changes are batched and applied on the next animation frame.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { buildLayout } from '../teeth/layout.js';
import { allFdi, toothName } from '../teeth/toothSpecs.js';
import { buildToothGeometry } from '../teeth/geometry.js';
import { shadeTooth, SHADES, LEVEL_NAMES } from '../teeth/shading.js';
import { buildGumTopology, evaluateGum } from '../teeth/gums.js';
import { buildWeld, smoothNormals } from '../teeth/math.js';

const OCCLUSAL_Y = 0.8; // the lower tips sit slightly above the upper tips when the jaw is closed
const PIVOT_Z = -62;    // the lower jaw hinges about an axis behind the molars
const TARGET = new THREE.Vector3(0, -1, -22);

// Same colours as #viewer[data-theme] in style.css: [centre, edge, where the edge colour is reached].
const BACKDROPS = {
  dark: ['#2a303c', '#12151b', 0.75],
  light: ['#ffffff', '#cfd6e0', 0.85],
};

export const VIEWS = {
  front: { dir: [0, 0.08, 1], dist: 122 },
  left: { dir: [1, 0.06, 0.0], dist: 128 },
  right: { dir: [-1, 0.06, 0.0], dist: 128 },
  upper: { dir: [0, -1, 0.1], dist: 118 }, // looking up at the upper arch from below
  lower: { dir: [0, 1, 0.1], dist: 118 },  // looking down at the lower arch
};

export { LEVEL_NAMES, SHADES };

export class TeethViewer {
  /**
   * @param {HTMLElement} container
   * @param {{theme?: 'dark'|'light', tooltip?: boolean}} [options]
   */
  constructor(container, options = {}) {
    this.container = container;
    this.options = { theme: 'dark', tooltip: true, ...options };
    this._listeners = {};
    this._disposed = false;

    this.state = {
      level: 0,
      toothLevel: {},
      missing: new Set(),
      gumLevel: null,
      showGums: true,
      gumOpacity: 1,
      showUpper: true,
      showLower: true,
      jawOpen: 6,
      shade: 'A1',
      selected: null,
      hovered: null,
      labels: false,
      autoRotate: false,
      theme: this.options.theme,
    };

    this.layout = buildLayout();
    this.gumTopo = buildGumTopology(420);
    this._dirtyTeeth = new Set();
    this._dirtyGums = new Set();

    this._initRenderer();
    this._initScene();
    this._buildTeeth();
    this._buildGums();
    this._initLabels();
    this._initTooltip();
    this._initInput();
    this._applyTheme();
    this.setView('front', false);

    this._ro = new ResizeObserver(() => this._resize());
    this._ro.observe(container);
    this._resize();

    this._tick = this._tick.bind(this);
    this._raf = requestAnimationFrame(this._tick);
  }

  // ------------------------------------------------------------------ events
  on(event, fn) {
    (this._listeners[event] ||= new Set()).add(fn);
    return () => this._listeners[event].delete(fn);
  }
  _emit(event, payload) {
    for (const fn of this._listeners[event] || []) fn(payload);
  }
  _changed() {
    this._emit('change', this.getState());
  }

  // ------------------------------------------------------------------ public API
  getState() {
    const s = this.state;
    return {
      level: s.level,
      toothLevel: { ...s.toothLevel },
      missing: [...s.missing].sort((a, b) => a - b),
      gumLevel: s.gumLevel,
      showGums: s.showGums,
      gumOpacity: s.gumOpacity,
      showUpper: s.showUpper,
      showLower: s.showLower,
      jawOpen: s.jawOpen,
      shade: s.shade,
      selected: s.selected,
      labels: s.labels,
      autoRotate: s.autoRotate,
      theme: s.theme,
    };
  }

  effectiveLevel(fdi) {
    const o = this.state.toothLevel[fdi];
    return o === undefined || o === null ? this.state.level : o;
  }

  toothInfo(fdi) {
    return {
      fdi,
      name: toothName(fdi),
      missing: this.state.missing.has(fdi),
      override: this.state.toothLevel[fdi] ?? null,
      level: this.effectiveLevel(fdi),
      levelName: LEVEL_NAMES[this.effectiveLevel(fdi)],
    };
  }

  /** Overall health of all teeth. By default this also clears per-tooth overrides. */
  setLevel(level, { clearOverrides = true } = {}) {
    this.state.level = level;
    if (clearOverrides) this.state.toothLevel = {};
    for (const f of allFdi()) this._dirtyTeeth.add(f);
    this._dirtyGums.add('upper').add('lower');
    this._changed();
  }

  /** Health of one tooth; pass null to make it follow the overall level again. */
  setToothLevel(fdi, level) {
    if (!this.layout.byFdi.has(fdi)) return; // unknown FDI number: ignore instead of corrupting state
    if (level === null || level === undefined) delete this.state.toothLevel[fdi];
    else this.state.toothLevel[fdi] = level;
    this._dirtyTeeth.add(fdi);
    this._dirtyGums.add(this.layout.byFdi.get(fdi).arch);
    this._changed();
  }

  setMissing(fdi, missing) {
    if (!this.layout.byFdi.has(fdi)) return;
    if (missing) this.state.missing.add(fdi);
    else this.state.missing.delete(fdi);
    this._syncToothVisibility(fdi);
    this._dirtyGums.add(this.layout.byFdi.get(fdi).arch);
    this._changed();
  }

  toggleMissing(fdi) {
    this.setMissing(fdi, !this.state.missing.has(fdi));
  }

  restoreAllTeeth() {
    const had = [...this.state.missing];
    this.state.missing.clear();
    for (const f of had) this._syncToothVisibility(f);
    this._dirtyGums.add('upper').add('lower');
    this._changed();
  }

  /** Gum health: null = follows the teeth around it, or 0/1/2 to force one state. */
  setGumLevel(level) {
    this.state.gumLevel = level;
    this._dirtyGums.add('upper').add('lower');
    this._changed();
  }

  setShowGums(show) {
    this.state.showGums = show;
    for (const a of ['upper', 'lower']) this.gums[a].visible = show;
    this._changed();
  }

  /** 1 = solid, lower values make the gum see-through so the roots show (x-ray). */
  setGumOpacity(opacity) {
    this.state.gumOpacity = opacity;
    const m = this.gumMaterial;
    m.opacity = opacity;
    m.transparent = opacity < 0.999;
    m.depthWrite = opacity >= 0.999;
    m.needsUpdate = true;
    this._changed();
  }

  setArchVisible(arch, visible) {
    if (arch === 'upper') this.state.showUpper = visible;
    else this.state.showLower = visible;
    (arch === 'upper' ? this.upperGroup : this.lowerPivot).visible = visible;
    for (const t of this.layout[arch]) this._syncToothVisibility(t.fdi);
    this._changed();
  }

  /** Jaw opening in degrees (0 = closed). */
  setJawOpen(deg) {
    this.state.jawOpen = deg;
    this.lowerPivot.rotation.x = THREE.MathUtils.degToRad(deg);
    this._changed();
  }

  setShade(key) {
    if (!SHADES[key]) return;
    this.state.shade = key;
    for (const f of allFdi()) this._dirtyTeeth.add(f);
    this._changed();
  }

  select(fdi) {
    this.state.selected = fdi;
    this._applyHighlights();
    this._emit('select', fdi === null ? null : this.toothInfo(fdi));
    this._changed();
  }

  setLabels(show) {
    this.state.labels = show;
    this.labelLayer.style.display = show ? 'block' : 'none';
    this._changed();
  }

  setAutoRotate(on) {
    this.state.autoRotate = on;
    this.controls.autoRotate = on;
    this._changed();
  }

  setTheme(theme) {
    this.state.theme = theme;
    this._applyTheme();
    this._changed();
  }

  /** Smoothly move the camera to a preset: 'front' | 'left' | 'right' | 'upper' | 'lower'. */
  setView(name, animate = true) {
    const v = VIEWS[name];
    if (!v) return;
    const dir = new THREE.Vector3(...v.dir).normalize();
    const pos = TARGET.clone().addScaledVector(dir, v.dist);
    if (!animate) {
      this.camera.position.copy(pos);
      this.controls.target.copy(TARGET);
      this.controls.update();
      return;
    }
    this._tween = {
      t0: performance.now(),
      dur: 550,
      fromPos: this.camera.position.clone(),
      toPos: pos,
      fromTarget: this.controls.target.clone(),
      toTarget: TARGET.clone(),
    };
  }

  /** PNG data URL of the current view. */
  screenshot() {
    this.flush();
    this.renderer.render(this.scene, this.camera);
    // The background is a CSS gradient behind a transparent canvas, so paint the same gradient
    // under the render; otherwise the PNG has no background.
    const src = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d');
    const [inner, outer, stop] = BACKDROPS[this.state.theme] || BACKDROPS.dark;
    const cx = out.width / 2, cy = out.height * 0.35;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(out.width, out.height) * 0.5 * stop);
    g.addColorStop(0, inner);
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
    return out.toDataURL('image/png');
  }

  /** Apply any pending state changes immediately. */
  flush() {
    for (const f of this._dirtyTeeth) this._updateTooth(f);
    this._dirtyTeeth.clear();
    for (const a of this._dirtyGums) this._updateGum(a);
    this._dirtyGums.clear();
  }

  dispose() {
    this._disposed = true;
    cancelAnimationFrame(this._raf);
    this._ro.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this._onDown);
    el.removeEventListener('pointerup', this._onUp);
    el.removeEventListener('pointermove', this._onMove);
    el.removeEventListener('pointerleave', this._onLeave);
    this.controls.dispose();
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    this.envTexture?.dispose();
    this.renderer.dispose();
    el.remove();
    this.labelLayer.remove();
    this.tooltip?.remove();
  }

  // ------------------------------------------------------------------ setup
  _initRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.setClearColor(0x000000, 0);
    this.container.appendChild(r.domElement);
    r.domElement.style.display = 'block';
    r.domElement.style.touchAction = 'none';
    this.renderer = r;
  }

  _initScene() {
    this.scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.85;

    const key = new THREE.DirectionalLight(0xfff3e2, 1.7);
    key.position.set(60, 90, 120);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.55);
    fill.position.set(-80, 20, 60);
    const rim = new THREE.DirectionalLight(0xffffff, 0.5);
    rim.position.set(0, 60, -120);
    this.scene.add(key, fill, rim);

    this.camera = new THREE.PerspectiveCamera(34, 1, 1, 1000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 25;
    this.controls.maxDistance = 260;
    this.controls.autoRotateSpeed = 1.4;
    this.controls.target.copy(TARGET);

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.upperGroup = new THREE.Group();
    this.lowerPivot = new THREE.Group();
    this.lowerPivot.position.set(0, 0, PIVOT_Z);
    this.lowerGroup = new THREE.Group();
    this.lowerGroup.position.set(0, OCCLUSAL_Y, -PIVOT_Z);
    this.lowerPivot.add(this.lowerGroup);
    this.root.add(this.upperGroup, this.lowerPivot);
    this.lowerPivot.rotation.x = THREE.MathUtils.degToRad(this.state.jawOpen);
  }

  _archGroup(arch) {
    return arch === 'upper' ? this.upperGroup : this.lowerGroup;
  }

  _buildTeeth() {
    this.teeth = new Map();
    this.toothMeshes = [];
    for (const [fdi, spec] of this.layout.byFdi) {
      const g = buildToothGeometry(spec);
      const weld = buildWeld(g.positions);
      const normals = smoothNormals(g.positions, g.indices, weld);
      const base = { ...g, weld, normals };

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(g.positions), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.positions.length), 3));
      geo.setIndex(new THREE.BufferAttribute(g.indices, 1));

      const mat = new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.28,
        metalness: 0,
        clearcoat: 0.7,
        clearcoatRoughness: 0.25,
        sheen: 0.2,
        sheenColor: new THREE.Color(0xfff2d8),
        sheenRoughness: 0.6,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(spec.x, 0, spec.z);
      mesh.rotation.y = spec.psi;
      mesh.userData.fdi = fdi;
      this._archGroup(spec.arch).add(mesh);
      this.toothMeshes.push(mesh);
      this.teeth.set(fdi, { spec, base, mesh });
      this._updateTooth(fdi);
    }
  }

  _buildGums() {
    this.gumMaterial = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.5,
      metalness: 0,
      clearcoat: 0.45,
      clearcoatRoughness: 0.4,
      side: THREE.DoubleSide,
    });
    this.gums = {};
    for (const arch of ['upper', 'lower']) {
      const geo = new THREE.BufferGeometry();
      const mesh = new THREE.Mesh(geo, this.gumMaterial);
      mesh.raycast = () => {};
      mesh.renderOrder = 1;
      this._archGroup(arch).add(mesh);
      this.gums[arch] = mesh;
      this._updateGum(arch, true);
    }
  }

  // ------------------------------------------------------------------ updates
  _updateTooth(fdi) {
    const rec = this.teeth.get(fdi);
    const level = this.effectiveLevel(fdi);
    const out = shadeTooth(rec.base, rec.spec, level, { shade: this.state.shade });
    const normals = smoothNormals(out.positions, rec.base.indices, rec.base.weld);
    const geo = rec.mesh.geometry;
    geo.attributes.position.array.set(out.positions);
    geo.attributes.normal.array.set(normals);
    geo.attributes.color.array.set(out.colors);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.computeBoundingSphere();
    const m = rec.mesh.material;
    m.roughness = out.roughness;
    m.clearcoat = out.clearcoat;
    m.clearcoatRoughness = 0.25 + level * 0.15;
    this._syncToothVisibility(fdi);
  }

  _syncToothVisibility(fdi) {
    const rec = this.teeth.get(fdi);
    const archVisible = rec.spec.arch === 'upper' ? this.state.showUpper : this.state.showLower;
    rec.mesh.visible = archVisible && !this.state.missing.has(fdi);
  }

  _updateGum(arch, first = false) {
    const list = this.layout[arch].map((t) => ({
      fdi: t.fdi,
      s: t.s,
      W: t.W,
      D: t.D,
      crownLen: this.teeth.get(t.fdi).base.meta.crownLen,
      level: this.state.gumLevel ?? this.effectiveLevel(t.fdi),
      missing: this.state.missing.has(t.fdi),
    }));
    const out = evaluateGum(this.gumTopo, arch, list);
    const geo = this.gums[arch].geometry;
    if (first || !geo.attributes.position) {
      geo.setAttribute('position', new THREE.BufferAttribute(out.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(out.normals, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(out.colors, 3));
      geo.setIndex(new THREE.BufferAttribute(out.indices, 1));
    } else {
      geo.attributes.position.array.set(out.positions);
      geo.attributes.normal.array.set(out.normals);
      geo.attributes.color.array.set(out.colors);
      geo.attributes.position.needsUpdate = true;
      geo.attributes.normal.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    }
    geo.computeBoundingSphere();
  }

  _applyHighlights() {
    const { selected, hovered } = this.state;
    for (const [fdi, rec] of this.teeth) {
      const m = rec.mesh.material;
      if (fdi === selected) {
        m.emissive.setHex(0x2f6bff);
        m.emissiveIntensity = 0.5;
      } else if (fdi === hovered) {
        m.emissive.setHex(0x5b9bff);
        m.emissiveIntensity = 0.22;
      } else {
        m.emissive.setHex(0x000000);
        m.emissiveIntensity = 0;
      }
    }
  }

  _applyTheme() {
    this.container.dataset.theme = this.state.theme;
  }

  // ------------------------------------------------------------------ labels and tooltip
  _initLabels() {
    const layer = document.createElement('div');
    layer.className = 'tv-labels';
    layer.style.display = 'none';
    this.container.appendChild(layer);
    this.labelLayer = layer;
    this.labelEls = new Map();
    for (const fdi of allFdi()) {
      const el = document.createElement('div');
      el.className = 'tv-label';
      el.textContent = String(fdi);
      layer.appendChild(el);
      this.labelEls.set(fdi, el);
    }
    this._labelVec = new THREE.Vector3();
  }

  _updateLabels() {
    if (!this.state.labels) return;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const v = this._labelVec;
    for (const [fdi, rec] of this.teeth) {
      const el = this.labelEls.get(fdi);
      const upper = rec.spec.arch === 'upper';
      const crown = rec.base.meta.crownLen;
      v.set(0, (upper ? 1 : -1) * crown * 0.5, rec.spec.D / 2 + 1.2);
      rec.mesh.localToWorld(v);
      v.project(this.camera);
      const visible = v.z < 1 && rec.mesh.parent.visible !== false && (upper ? this.state.showUpper : this.state.showLower);
      el.style.display = visible ? 'block' : 'none';
      el.classList.toggle('missing', this.state.missing.has(fdi));
      el.classList.toggle('selected', this.state.selected === fdi);
      el.style.transform = `translate(-50%,-50%) translate(${(v.x * 0.5 + 0.5) * w}px,${(-v.y * 0.5 + 0.5) * h}px)`;
    }
  }

  _initTooltip() {
    if (!this.options.tooltip) return;
    const el = document.createElement('div');
    el.className = 'tv-tooltip';
    el.style.display = 'none';
    this.container.appendChild(el);
    this.tooltip = el;
  }

  // ------------------------------------------------------------------ input
  _initInput() {
    const el = this.renderer.domElement;
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._down = null;
    this._moveQueued = false;
    this._lastMove = null;

    this._onDown = (e) => {
      this._down = { x: e.clientX, y: e.clientY, t: performance.now() };
    };
    this._onUp = (e) => {
      const d = this._down;
      this._down = null;
      if (!d) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || performance.now() - d.t > 600) return;
      const fdi = this._pick(e.clientX, e.clientY);
      if (fdi !== null && e.shiftKey) this.toggleMissing(fdi);
      else this.select(fdi);
    };
    this._onMove = (e) => {
      this._lastMove = e;
      if (this._moveQueued) return;
      this._moveQueued = true;
      requestAnimationFrame(() => {
        this._moveQueued = false;
        if (this._disposed || !this._lastMove || this._down) return;
        const ev = this._lastMove;
        const fdi = this._pick(ev.clientX, ev.clientY);
        if (fdi !== this.state.hovered) {
          this.state.hovered = fdi;
          this._applyHighlights();
          el.style.cursor = fdi === null ? '' : 'pointer';
        }
        this._updateTooltip(ev, fdi);
      });
    };
    this._onLeave = () => {
      this._lastMove = null;
      if (this.state.hovered !== null) {
        this.state.hovered = null;
        this._applyHighlights();
      }
      if (this.tooltip) this.tooltip.style.display = 'none';
    };
    el.addEventListener('pointerdown', this._onDown);
    el.addEventListener('pointerup', this._onUp);
    el.addEventListener('pointermove', this._onMove);
    el.addEventListener('pointerleave', this._onLeave);
  }

  _pick(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this._ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hits = this._raycaster.intersectObjects(
      this.toothMeshes.filter((m) => m.visible),
      false,
    );
    return hits.length ? hits[0].object.userData.fdi : null;
  }

  _updateTooltip(e, fdi) {
    if (!this.tooltip) return;
    if (fdi === null) {
      this.tooltip.style.display = 'none';
      return;
    }
    const info = this.toothInfo(fdi);
    const rect = this.container.getBoundingClientRect();
    this.tooltip.textContent = `${info.fdi} · ${info.name} · ${info.levelName}`;
    this.tooltip.style.display = 'block';
    this.tooltip.style.transform = `translate(${e.clientX - rect.left + 14}px,${e.clientY - rect.top + 14}px)`;
  }

  // ------------------------------------------------------------------ loop
  _resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _tick() {
    if (this._disposed) return;
    this._raf = requestAnimationFrame(this._tick);
    this.flush();

    if (this._tween) {
      const t = Math.min(1, (performance.now() - this._tween.t0) / this._tween.dur);
      const e = t * t * (3 - 2 * t);
      this.camera.position.lerpVectors(this._tween.fromPos, this._tween.toPos, e);
      this.controls.target.lerpVectors(this._tween.fromTarget, this._tween.toTarget, e);
      if (t >= 1) this._tween = null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this._updateLabels();
  }
}

export default TeethViewer;
