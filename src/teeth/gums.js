// Gum (gingiva) tissue for one arch.
//
// The gum is a swept ridge along the arch centreline. Its cross-section is a rounded dome with
// skirts running down over the roots. The teeth poke through the top of the dome, so the visible
// gum line scallops around each crown without any boolean operations. The crest height along the
// arch is what changes with health: papillae between teeth, recession, and the dip where a tooth
// is missing. Colour carries the inflammation.

import { archFrame, SPACING } from './layout.js';
import { clamp, lerp, smoothstep, mix3, hex, mulberry32, valueNoise3, computeNormals } from './math.js';

export const GUM_PARAMS = {
  dome: 11,          // height of the dome cross-section (mm)
  bottom: 30,        // flat lower edge of the gum, measured from the occlusal plane (mm)
  crest: 1.9,        // crest sits this far above the crown's cervical line (mm)
  recession: [0, 0.9, 3.0],
  inflammation: [0, 0.5, 1.0],
  papilla: [2.3, 2.9, 1.2],
  resorb: 3.4,       // crest drop where a tooth is missing (mm)
};

const N_ARC = 40;
const N_SKIRT = 6;

const COLORS = {
  attached: hex('#eaa9ab'),
  mucosa: hex('#d97a80'),
  inflamed: hex('#d4454f'),
  severe: hex('#8f2f4a'),
};

/** Grid topology shared by every evaluation (depends only on the sample count). */
export function buildGumTopology(nS = 420) {
  const nRows = N_SKIRT + (N_ARC + 1) + N_SKIRT;
  const cols = nS + 1;
  const up = new Uint32Array(nS * (nRows - 1) * 6);
  const low = new Uint32Array(up.length);
  let k = 0;
  for (let r = 0; r < nRows - 1; r++) {
    for (let c = 0; c < nS; c++) {
      const q00 = r * cols + c, q01 = q00 + 1;
      const q10 = (r + 1) * cols + c, q11 = q10 + 1;
      up[k] = q00; up[k + 1] = q10; up[k + 2] = q01;
      up[k + 3] = q01; up[k + 4] = q10; up[k + 5] = q11;
      low[k] = q00; low[k + 1] = q01; low[k + 2] = q10;
      low[k + 3] = q01; low[k + 4] = q11; low[k + 5] = q10;
      k += 6;
    }
  }
  return { nS, cols, nRows, indices: { upper: up, lower: low } };
}

function papillaAmplitude(x) {
  const p = GUM_PARAMS.papilla;
  return x <= 1 ? lerp(p[0], p[1], x) : lerp(p[1], p[2], x - 1);
}

/**
 * Evaluate the gum surface.
 * @param topo     result of buildGumTopology
 * @param arch     'upper' | 'lower'
 * @param teeth    teeth of this arch sorted by signed arc position:
 *                 [{ fdi, s, W, D, crownLen, level, missing }]
 * @param seed     optional extra seed
 * @returns { positions, normals, colors, indices }
 */
export function evaluateGum(topo, arch, teeth, seed = 0) {
  const P = GUM_PARAMS;
  const sgn = arch === 'upper' ? 1 : -1;
  const { nS, cols, nRows } = topo;
  const K = teeth.length;

  const first = teeth[0], last = teeth[K - 1];
  const sMin = first.s - (first.W * SPACING) / 2 - 3.2;
  const sMax = last.s + (last.W * SPACING) / 2 + 3.2;

  const sig = teeth.map((t) => 0.7 * t.W * SPACING);
  const rec = teeth.map((t) => {
    const r = mulberry32(t.fdi * 104729 + seed)();
    return P.recession[t.level] * (0.7 + 0.6 * r);
  });
  const infl = teeth.map((t) => P.inflammation[t.level]);

  const contacts = [];
  for (let k = 0; k < K - 1; k++) {
    const a = teeth[k], b = teeth[k + 1];
    let amp = papillaAmplitude((a.level + b.level) / 2);
    if (a.missing || b.missing) amp *= 0.3;
    contacts.push({ s: a.s + (a.W * SPACING) / 2, amp });
  }

  const positions = new Float32Array(nRows * cols * 3);
  const colors = new Float32Array(nRows * cols * 3);
  const tmp = [0, 0, 0];
  const base = [0, 0, 0];
  const tint = [0, 0, 0];

  for (let c = 0; c < cols; c++) {
    const s = sMin + ((sMax - sMin) * c) / nS;

    let ws = 0, aB = 0, rc = 0, inf = 0, dd = 0;
    for (let k = 0; k < K; k++) {
      const w = Math.exp(-(((s - teeth[k].s) / sig[k]) ** 2));
      ws += w;
      aB += w * (teeth[k].crownLen - P.crest);
      rc += w * rec[k];
      inf += w * infl[k];
      dd += w * teeth[k].D;
    }
    ws = Math.max(ws, 1e-9);
    aB /= ws; rc /= ws; inf /= ws; dd /= ws;

    let pap = 0;
    for (const ct of contacts) pap += ct.amp * Math.exp(-(((s - ct.s) / 1.25) ** 2));
    let res = 0;
    for (let k = 0; k < K; k++) {
      if (teeth[k].missing) res += P.resorb * Math.exp(-(((s - teeth[k].s) / (0.5 * teeth[k].W * SPACING)) ** 2));
    }
    // crest height without the papillae; the papilla wedge fades out with depth so the dome stays smooth
    const aMid = Math.max(1.2, aB + rc + res);

    const endDist = Math.min(s - sMin, sMax - s);
    const tEnd = 1 - smoothstep(0, 4.5, endDist);
    const wScale = 1 - 0.7 * tEnd;
    const dome = P.dome * (1 - 0.55 * tEnd);
    const aBottom = Math.max(aMid + dome + 2.5, P.bottom - 8 * tEnd);
    const wb = (dd / 2 + 3.0) * wScale;
    const wl = (dd / 2 + 4.2) * wScale;
    const f = archFrame(arch, s);

    for (let r = 0; r < nRows; r++) {
      let n, aOff, a;
      if (r < N_SKIRT) {
        n = wb;
        aOff = dome + (aBottom - aMid - dome) * ((N_SKIRT - r) / N_SKIRT);
        a = aMid + aOff;
      } else if (r <= N_SKIRT + N_ARC) {
        const phi = (Math.PI * (r - N_SKIRT)) / N_ARC;
        const cp = Math.cos(phi);
        n = cp * (cp >= 0 ? wb : wl);
        aOff = dome * (1 - Math.sin(phi));
        a = aMid - pap * (1 - smoothstep(0, 0.5 * dome, aOff)) + aOff;
      } else {
        n = -wl;
        aOff = dome + (aBottom - aMid - dome) * ((r - N_SKIRT - N_ARC) / N_SKIRT);
        a = aMid + aOff;
      }
      const x = f.x + f.nx * n;
      const z = f.z + f.nz * n;
      const y = sgn * a;
      const vi = (r * cols + c) * 3;
      positions[vi] = x; positions[vi + 1] = y; positions[vi + 2] = z;

      // colour: attached gingiva -> alveolar mucosa further from the margin, tinted red when inflamed
      const mucosa = smoothstep(dome * 0.55, dome * 1.15, aOff);
      mix3(COLORS.attached, COLORS.mucosa, mucosa, base);
      const fl = clamp(inf * (0.35 + 0.95 * Math.exp(-((aOff / 3.4) ** 2))), 0, 1);
      mix3(COLORS.inflamed, COLORS.severe, clamp((inf - 0.5) * 2, 0, 1), tint);
      mix3(base, tint, fl, tmp);
      const light = 1 + 0.06 * (valueNoise3(x * 0.6, y * 0.6, z * 0.6) * 2 - 1);
      colors[vi] = tmp[0] * light; colors[vi + 1] = tmp[1] * light; colors[vi + 2] = tmp[2] * light;
    }
  }

  const indices = topo.indices[arch];
  return { positions, normals: computeNormals(positions, indices), colors, indices };
}
