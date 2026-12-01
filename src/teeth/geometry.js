// Procedural tooth geometry.
//
// A tooth is a loft of super-elliptical cross-sections along its long axis.
// Canonical orientation: occlusal tip at y = 0, root apex towards +y (an upper tooth).
// Lower teeth are produced by mirroring y and reversing the triangle winding.
// Local axes: x = mesiodistal, z = buccolingual (+z is the cheek/lip side).

import { clamp, lerp, smoothstep, makeInterpolator } from './math.js';

const TAU = Math.PI * 2;
const N_THETA = 32;
const N_CROWN = 44;
const N_ROOT = 22;
const N_ROOT_SEPARATE = 18;
const N_THETA_ROOT = 16;

const PROFILES = {
  incisor: {
    fx: [[0, 0.8], [0.04, 0.9], [0.2, 1.0], [0.45, 0.97], [0.75, 0.82], [1, 0.64]],
    fz: [[0, 0.22], [0.05, 0.38], [0.2, 0.62], [0.5, 0.88], [0.8, 1.0], [1, 0.92]],
    n0: 2.5, face: 0.9, vCap: 0,
  },
  canine: {
    fx: [[0, 0.0], [0.06, 0.28], [0.2, 0.62], [0.4, 0.92], [0.55, 1.0], [0.8, 0.85], [1, 0.66]],
    fz: [[0, 0.0], [0.08, 0.25], [0.25, 0.6], [0.5, 0.9], [0.8, 1.0], [1, 0.95]],
    n0: 2.3, face: 0.75, vCap: 0,
  },
  premolar: {
    fx: [[0, 0], [0.012, 0.36], [0.03, 0.64], [0.06, 0.86], [0.14, 0.97], [0.5, 1.0], [0.8, 0.9], [1, 0.72]],
    fz: [[0, 0], [0.012, 0.36], [0.03, 0.64], [0.06, 0.86], [0.14, 0.98], [0.5, 1.0], [0.85, 0.92], [1, 0.78]],
    n0: 2.6, face: 0, vCap: 0.3,
  },
  molar: {
    fx: [[0, 0], [0.012, 0.36], [0.03, 0.64], [0.06, 0.86], [0.15, 0.98], [0.5, 1.0], [0.85, 0.9], [1, 0.78]],
    fz: [[0, 0], [0.012, 0.36], [0.03, 0.64], [0.06, 0.86], [0.15, 0.98], [0.5, 1.0], [0.85, 0.92], [1, 0.8]],
    n0: 3.0, face: 0, vCap: 0.3,
  },
};
for (const p of Object.values(PROFILES)) {
  p.fxI = makeInterpolator(p.fx);
  p.fzI = makeInterpolator(p.fz);
}

/**
 * Loft closed super-ellipses. Each ring: { y, cx, cz, rx, rz, n, region }.
 * Triangles are wound so normals point outwards for rings ordered with increasing y.
 */
function loft(rings, nTheta) {
  const nR = rings.length;
  const vertCount = nR * nTheta + 2;
  const positions = new Float32Array(vertCount * 3);
  const region = new Float32Array(vertCount);
  const cosT = new Float64Array(nTheta);
  const sinT = new Float64Array(nTheta);
  for (let j = 0; j < nTheta; j++) {
    cosT[j] = Math.cos((j / nTheta) * TAU);
    sinT[j] = Math.sin((j / nTheta) * TAU);
  }
  let p = 0;
  for (let i = 0; i < nR; i++) {
    const r = rings[i];
    const e = 2 / r.n;
    for (let j = 0; j < nTheta; j++) {
      const c = cosT[j], s = sinT[j];
      positions[p++] = r.cx + r.rx * Math.sign(c) * Math.pow(Math.abs(c), e);
      positions[p++] = r.y;
      positions[p++] = r.cz + r.rz * Math.sign(s) * Math.pow(Math.abs(s), e);
      region[i * nTheta + j] = r.region || 0;
    }
  }
  const topIdx = nR * nTheta;
  const botIdx = topIdx + 1;
  const first = rings[0], last = rings[nR - 1];
  positions.set([first.cx, first.y, first.cz], topIdx * 3);
  positions.set([last.cx, last.y, last.cz], botIdx * 3);
  region[topIdx] = first.region || 0;
  region[botIdx] = last.region || 0;

  const tris = [];
  for (let i = 0; i < nR - 1; i++) {
    for (let j = 0; j < nTheta; j++) {
      const j2 = (j + 1) % nTheta;
      const A = i * nTheta + j, B = i * nTheta + j2;
      const C = (i + 1) * nTheta + j, D = (i + 1) * nTheta + j2;
      tris.push(A, C, B, B, C, D);
    }
  }
  const lastBase = (nR - 1) * nTheta;
  for (let j = 0; j < nTheta; j++) {
    const j2 = (j + 1) % nTheta;
    tris.push(topIdx, j, j2);
    tris.push(botIdx, lastBase + j2, lastBase + j);
  }
  return { positions, region, indices: Uint32Array.from(tris), nTheta, topIdx, nRings: nR };
}

function merge(parts) {
  let v = 0, t = 0;
  for (const p of parts) { v += p.positions.length / 3; t += p.indices.length; }
  const positions = new Float32Array(v * 3);
  const region = new Float32Array(v);
  const indices = new Uint32Array(t);
  let vo = 0, to = 0;
  for (const p of parts) {
    positions.set(p.positions, vo * 3);
    region.set(p.region, vo);
    for (let i = 0; i < p.indices.length; i++) indices[to + i] = p.indices[i] + vo;
    vo += p.positions.length / 3;
    to += p.indices.length;
  }
  return { positions, region, indices };
}

function applyCusps(loftData, spec, prof, crownRingCount) {
  if (!spec.cusps.length) return;
  const { positions, nTheta, topIdx } = loftData;
  const hw = spec.W / 2, hd = spec.D / 2;
  const disp = (x, z) => {
    let d = 0;
    const nx = x / hw, nz = z / hd;
    for (const c of spec.cusps) {
      const dx = nx - c.x * spec.sigma, dz = nz - c.z;
      d += c.h * Math.exp(-(dx * dx + dz * dz) / (2 * c.r * c.r));
    }
    return d;
  };
  for (let i = 0; i < crownRingCount; i++) {
    const v = loftData.ringV[i];
    if (v > prof.vCap) break;
    const w = 1 - smoothstep(0, prof.vCap, v);
    for (let j = 0; j < nTheta; j++) {
      const idx = (i * nTheta + j) * 3;
      positions[idx + 1] -= disp(positions[idx], positions[idx + 2]) * w;
    }
  }
  const t = topIdx * 3;
  positions[t + 1] -= disp(positions[t], positions[t + 2]);
}

function rootLoft(def, yStart, rootLen) {
  const rings = [];
  const len = rootLen * def.len;
  for (let i = 0; i <= N_ROOT_SEPARATE; i++) {
    const t = i / N_ROOT_SEPARATE;
    const g = Math.pow(1 - Math.pow(t, 2.0), 0.55);
    rings.push({
      y: yStart + len * t,
      cx: def.cx + def.bendX * t * t,
      cz: def.cz + def.bendZ * t * t,
      rx: def.rx * g,
      rz: def.rz * g,
      n: 2.2,
      region: 1,
    });
  }
  return loft(rings, N_THETA_ROOT);
}

/**
 * Build one tooth. Returns { positions, indices, region, meta }.
 * region[i] is 0 for crown and 1 for root vertices.
 */
export function buildToothGeometry(spec) {
  const prof = PROFILES[spec.kind];
  const separateRoots = !!spec.roots;
  const W2 = spec.W / 2, D2 = spec.D / 2;

  // Crown rings (v = 0 at the chewing edge, 1 at the cervical line).
  const rings = [];
  for (let i = 0; i <= N_CROWN; i++) {
    const v = Math.pow(i / N_CROWN, 1.4);
    const fx = prof.fxI(v), fz = prof.fzI(v);
    rings.push({
      y: v * spec.crownH,
      cx: 0,
      cz: Math.max(0, prof.face - fz) * D2,
      rx: W2 * fx,
      rz: D2 * fz,
      n: lerp(prof.n0, 2.2, smoothstep(0.7, 1, v)),
      region: 0,
      v,
    });
  }
  const crownRingCount = rings.length;
  const neck = rings[rings.length - 1];

  if (!separateRoots) {
    // One continuous root grown out of the cervical ring.
    const bendX = spec.sigma * 0.12 * spec.W;
    for (let i = 1; i <= N_ROOT; i++) {
      const t = i / N_ROOT;
      const g = Math.pow(1 - Math.pow(t, 2.2), 0.5);
      rings.push({
        y: spec.crownH + spec.rootH * t,
        cx: bendX * t * t,
        cz: 0,
        rx: neck.rx * g,
        rz: neck.rz * g,
        n: 2.2,
        region: 1,
        v: 1 + t,
      });
    }
  }

  const crown = loft(rings, N_THETA);
  crown.ringV = rings.map((r) => r.v);
  applyCusps(crown, spec, prof, crownRingCount);

  // Shift so the highest cusp tip sits at y = 0.
  let minY = Infinity;
  for (let i = 0; i < crown.positions.length; i += 3) minY = Math.min(minY, crown.positions[i + 1]);
  const shift = -minY;
  for (let i = 1; i < crown.positions.length; i += 3) crown.positions[i] += shift;
  const crownLen = spec.crownH + shift;

  const parts = [crown];
  if (separateRoots) {
    for (const def of spec.roots) parts.push(rootLoft(def, crownLen - 1.2, spec.rootH));
  }

  const merged = merge(parts);
  let totalLen = 0;
  for (let i = 1; i < merged.positions.length; i += 3) totalLen = Math.max(totalLen, merged.positions[i]);

  const invert = spec.arch === 'lower';
  if (invert) {
    for (let i = 1; i < merged.positions.length; i += 3) merged.positions[i] *= -1;
    for (let i = 0; i < merged.indices.length; i += 3) {
      const t = merged.indices[i + 1];
      merged.indices[i + 1] = merged.indices[i + 2];
      merged.indices[i + 2] = t;
    }
  }

  return {
    positions: merged.positions,
    indices: merged.indices,
    region: merged.region,
    meta: { crownLen, totalLen, invert, W: spec.W, D: spec.D },
  };
}

export { clamp };
