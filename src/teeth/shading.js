// Health states for a single tooth: vertex colours, small geometric defects and material feel.
//
// Level 0 = healthy, 1 = a bit unhealthy, 2 = very unhealthy.
// Everything is deterministic (seeded by tooth number and level) so a tooth always looks the same
// for the same state, and everything is derived from the untouched base mesh, so switching states
// back and forth never accumulates damage.

import { clamp, lerp, smoothstep, mix3, hex, mulberry32, valueNoise3 } from './math.js';

export const LEVEL_NAMES = ['Healthy', 'A bit unhealthy', 'Very unhealthy'];

/** Enamel shade guide (sRGB). */
export const SHADES = {
  Bleached: '#f7f3e8',
  A1: '#f1e9d3',
  A2: '#ece1c7',
  A3: '#e5d5b3',
  'A3.5': '#ddcaa2',
};

const C = {
  incisal: hex('#dde5e8'),
  dentin: hex('#e3cf9b'),
  cementum: hex('#d4c096'),
  yellow1: hex('#cfae5a'),
  yellow2: hex('#a8742b'),
  plaque: hex('#e9dfae'),
  calculus: hex('#9a8256'),
  chalk: hex('#f7f4ea'),
  brownMid: hex('#8a6430'),
  brownDark: hex('#4b2f15'),
  cavRim: hex('#8a5a22'),
  cavMid: hex('#4a2c12'),
  cavDark: hex('#17100a'),
  chip: hex('#e6cc8a'),
};

const ROUGHNESS = [0.26, 0.4, 0.6];
const CLEARCOAT = [0.75, 0.45, 0.1];

/**
 * @param base  { positions, normals, region, meta } of the undamaged tooth (local coordinates)
 * @param spec  tooth spec (see toothSpecs.js)
 * @param level 0 | 1 | 2
 * @param opts  { shade: key of SHADES, seed: number }
 * @returns { positions, colors, roughness, clearcoat }
 */
export function shadeTooth(base, spec, level, opts = {}) {
  const enamel = hex(SHADES[opts.shade] || SHADES.A1);
  const { positions: p0, normals: n0, region, meta } = base;
  const n = p0.length / 3;
  const pos = new Float32Array(p0);
  const col = new Float32Array(n * 3);
  const rng = mulberry32((spec.fdi * 7919 + level * 131 + (opts.seed || 0)) >>> 0);
  const apical = meta.invert ? -1 : 1;
  const crownLen = meta.crownLen;
  const W = spec.W, D = spec.D;
  const off = spec.fdi * 3.17;
  const posterior = spec.kind === 'premolar' || spec.kind === 'molar';

  const vv = new Float32Array(n);
  const rootW = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = (p0[i * 3 + 1] * apical) / crownLen;
    vv[i] = v;
    rootW[i] = Math.max(region[i], smoothstep(0.985, 1.12, v));
  }

  // ---- base colour ------------------------------------------------------------------------
  const tmp = [0, 0, 0];
  const c = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const x = p0[i * 3], y = p0[i * 3 + 1], z = p0[i * 3 + 2];
    const v = vv[i];
    const rw = rootW[i];
    c[0] = enamel[0]; c[1] = enamel[1]; c[2] = enamel[2];

    if (spec.kind === 'incisor' || spec.kind === 'canine') {
      mix3(c, C.incisal, (1 - smoothstep(0, 0.3, v)) * 0.55, c);
    }
    mix3(c, C.dentin, smoothstep(0.55, 1.0, v) * 0.45, c);
    mix3(c, C.cementum, rw, c);

    let light = 1 + 0.05 * (valueNoise3(x * 0.5 + off, y * 0.5, z * 0.5) * 2 - 1);

    // cheap ambient occlusion: proximal edges, neck and the grooves of the chewing surface
    const edge = smoothstep(0.62, 1.0, Math.abs(x) / (W / 2));
    light *= 1 - 0.16 * edge * (1 - rw);
    light *= 1 - 0.12 * smoothstep(0.82, 1.0, v) * (1 - rw);

    if (level > 0) {
      const stainN = valueNoise3(x * 0.35 + off, y * 0.35 + 7, z * 0.35);
      const amount = (level === 1 ? 0.22 : 0.5) * (0.65 + 0.7 * stainN) * (1 - rw * 0.5);
      mix3(c, level === 1 ? C.yellow1 : C.yellow2, clamp(amount, 0, 1), c);

      const noise2 = valueNoise3(x * 0.9 + off, y * 0.9, z * 0.9 + 3);
      const band = smoothstep(0.5, 0.92, v) * (1 - rw) * (0.55 + 0.45 * noise2);
      if (level === 1) {
        mix3(c, C.plaque, band * 0.45, c);
      } else {
        mix3(c, C.calculus, clamp(band * 0.95, 0, 1), c);
        const bump = 0.35 * band * (0.5 + noise2);
        pos[i * 3] += n0[i * 3] * bump;
        pos[i * 3 + 1] += n0[i * 3 + 1] * bump;
        pos[i * 3 + 2] += n0[i * 3 + 2] * bump;
      }
    }
    col[i * 3] = c[0] * light;
    col[i * 3 + 1] = c[1] * light;
    col[i * 3 + 2] = c[2] * light;
  }

  // ---- spots, pits and cavities --------------------------------------------------------------
  if (level > 0) {
    const occl = [], buccal = [], any = [];
    for (let i = 0; i < n; i++) {
      if (region[i] > 0.5) continue;
      const v = vv[i];
      if (v < 0.04 || v > 0.9) continue;
      any.push(i);
      if (v < 0.25) occl.push(i);
      else if (v < 0.8 && p0[i * 3 + 2] > 0) buccal.push(i);
    }
    const pick = (arr) => {
      const a = arr.length ? arr : any;
      return a[Math.floor(rng() * a.length)];
    };
    const small = Math.min(W, D) / 8;
    const spots = [];

    const nWhite = 1 + Math.floor(rng() * 2);
    for (let k = 0; k < nWhite; k++) {
      spots.push({ i: pick(buccal), r: (0.9 + rng() * 0.9) * small, depth: 0, kind: 'white' });
    }
    if (level === 1 && rng() < 0.45) {
      spots.push({ i: pick(posterior ? occl : any), r: (0.6 + rng() * 0.4) * small, depth: 0.12 * small, kind: 'brown' });
    }
    if (level === 2) {
      let nCav;
      if (posterior) nCav = 1 + Math.floor(rng() * 3);
      else nCav = rng() < 0.7 ? 1 + (rng() < 0.35 ? 1 : 0) : 0;
      for (let k = 0; k < nCav; k++) {
        const useOcc = posterior && rng() < 0.65;
        const r = (1.1 + rng() * 1.1) * small;
        spots.push({ i: pick(useOcc ? occl : any), r, depth: r * (0.45 + rng() * 0.25), kind: 'cavity' });
      }
    }

    for (const s of spots) {
      const cx = p0[s.i * 3], cy = p0[s.i * 3 + 1], cz = p0[s.i * 3 + 2];
      for (let i = 0; i < n; i++) {
        if (region[i] > 0.5) continue;
        const d = Math.hypot(p0[i * 3] - cx, p0[i * 3 + 1] - cy, p0[i * 3 + 2] - cz);
        if (d >= s.r) continue;
        const g = 1 - d / s.r;
        const f = g * g * (3 - 2 * g);
        const r = col[i * 3], gg = col[i * 3 + 1], b = col[i * 3 + 2];
        const cur = [r, gg, b];
        if (s.kind === 'white') {
          mix3(cur, C.chalk, f * 0.8, cur);
        } else if (s.kind === 'brown') {
          mix3(cur, f > 0.5 ? C.brownDark : C.brownMid, f * 0.9, cur);
        } else {
          const target = f > 0.55 ? mix3(C.cavMid, C.cavDark, (f - 0.55) / 0.45, tmp) : mix3(C.cavRim, C.cavMid, f / 0.55, tmp);
          mix3(cur, target, smoothstep(0, 0.25, f), cur);
        }
        col[i * 3] = cur[0]; col[i * 3 + 1] = cur[1]; col[i * 3 + 2] = cur[2];
        if (s.depth > 0) {
          const dd = s.depth * Math.pow(f, 1.3);
          pos[i * 3] -= n0[i * 3] * dd;
          pos[i * 3 + 1] -= n0[i * 3 + 1] * dd;
          pos[i * 3 + 2] -= n0[i * 3 + 2] * dd;
        }
      }
    }
  }

  // ---- chipped edge (very unhealthy only) ------------------------------------------------------
  if (level === 2) {
    const chance = spec.kind === 'incisor' ? 0.55 : spec.kind === 'canine' ? 0.4 : 0.15;
    if (rng() < chance) {
      const side = rng() < 0.5 ? -1 : 1;
      const rc = (posterior ? 0.3 : 0.28) * W;
      const cx = side * W * 0.32;
      const depth = 0.12 * crownLen * (0.6 + rng() * 0.4);
      for (let i = 0; i < n; i++) {
        if (region[i] > 0.5 || vv[i] > 0.4) continue;
        const d = Math.hypot(p0[i * 3] - cx, p0[i * 3 + 1] * apical);
        if (d >= rc) continue;
        const g = 1 - d / rc;
        const f = g * g * (3 - 2 * g);
        pos[i * 3 + 1] += apical * depth * f;
        const cur = [col[i * 3], col[i * 3 + 1], col[i * 3 + 2]];
        mix3(cur, C.chip, f * 0.6, cur);
        col[i * 3] = cur[0]; col[i * 3 + 1] = cur[1]; col[i * 3 + 2] = cur[2];
      }
    }
  }

  return { positions: pos, colors: col, roughness: ROUGHNESS[level], clearcoat: CLEARCOAT[level] };
}

export { lerp };
