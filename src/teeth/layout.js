// Dental arch layout: places the 32 teeth along two arch curves.
//
// World axes (millimetres): +x = screen right, +y = up, +z = towards the viewer (the front of the face).
// The occlusal plane is y = 0. The upper arch hangs above it, the lower arch below it.

import { smoothstep, lerp } from './math.js';
import { allFdi, toothSpec } from './toothSpecs.js';

/** Contact spacing factor: slightly < 1 so neighbouring crowns touch on the inner side of the curve. */
export const SPACING = 0.95;

const LOWER = { scaleX: 0.94, z0: -1.5, kappa0: 0.0505 };

/**
 * Arch centreline parametrised by arc length from the midline.
 * The heading turns from "sideways" at the incisors to "backwards" at the molars.
 */
function makeArchCurve({ kappa0 = 0.048, s1 = 14, s2 = 40, ds = 0.1, length = 100 } = {}) {
  const N = Math.ceil(length / ds);
  const xs = new Float64Array(N + 1);
  const zs = new Float64Array(N + 1);
  const th = new Float64Array(N + 1);
  let x = 0, z = 0, theta = 0;
  for (let i = 0; i <= N; i++) {
    xs[i] = x; zs[i] = z; th[i] = theta;
    const s = i * ds;
    const k = kappa0 * (1 - smoothstep(s1, s2, s));
    theta += k * ds;
    x += Math.cos(theta) * ds;
    z -= Math.sin(theta) * ds;
  }
  return {
    /** Signed arc length: negative values are on the patient's right (screen-left). */
    frame(s) {
      const sigma = s < 0 ? -1 : 1;
      const f = Math.min(Math.abs(s), length - ds) / ds;
      const i = Math.floor(f), t = f - i;
      const px = lerp(xs[i], xs[i + 1], t);
      const pz = lerp(zs[i], zs[i + 1], t);
      const theta = lerp(th[i], th[i + 1], t);
      return {
        x: sigma * px,
        z: pz,
        theta,
        sigma,
        // outward (buccal) normal in the xz plane
        nx: sigma * Math.sin(theta),
        nz: Math.cos(theta),
      };
    },
  };
}

const CURVES = {
  upper: makeArchCurve(),
  lower: makeArchCurve({ kappa0: LOWER.kappa0 }),
};

/** Frame of the arch centreline at signed arc length s (includes the lower-jaw offset). */
export function archFrame(arch, s) {
  const f = CURVES[arch].frame(s);
  if (arch === 'lower') {
    f.x *= LOWER.scaleX;
    f.z += LOWER.z0;
  }
  return f;
}

let cached = null;

/** Position and orientation of every tooth. Cached; do not mutate. */
export function buildLayout() {
  if (cached) return cached;
  const byFdi = new Map();
  for (const quadrant of [1, 2, 3, 4]) {
    let s = 0;
    for (let index = 1; index <= 8; index++) {
      const fdi = quadrant * 10 + index;
      const spec = toothSpec(fdi);
      const centre = s + (spec.W * SPACING) / 2;
      s += spec.W * SPACING;
      const signed = spec.sigma * centre;
      const f = archFrame(spec.arch, signed);
      byFdi.set(fdi, {
        ...spec,
        s: signed,
        x: f.x,
        z: f.z,
        psi: Math.atan2(f.nx, f.nz), // rotation about Y that turns local +z towards the outward normal
      });
    }
  }
  const archTeeth = (arch) =>
    allFdi().map((f) => byFdi.get(f)).filter((t) => t.arch === arch).sort((a, b) => a.s - b.s);
  cached = { byFdi, upper: archTeeth('upper'), lower: archTeeth('lower') };
  return cached;
}
