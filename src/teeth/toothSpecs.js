// Anatomical data for the 32 permanent teeth (FDI numbering).
// Dimensions are average adult values in millimetres:
// [mesiodistal width, buccolingual depth, crown height, root length].

export const TYPE_ORDER = ['central', 'lateral', 'canine', 'pm1', 'pm2', 'm1', 'm2', 'm3'];

/** Quadrant -> side of the midline. Viewed from the front, patient's right is on screen-left (-x). */
export const SIGMA = { 1: -1, 2: 1, 3: 1, 4: -1 };

const DIMS = {
  upper: {
    central: [8.6, 7.1, 10.5, 13.0],
    lateral: [6.6, 6.1, 9.0, 13.0],
    canine: [7.6, 8.0, 10.2, 17.0],
    pm1: [7.0, 9.0, 8.6, 14.0],
    pm2: [6.8, 9.0, 8.2, 14.5],
    m1: [10.0, 11.0, 7.6, 12.5],
    m2: [9.2, 11.0, 7.0, 11.5],
    m3: [8.6, 10.4, 6.6, 10.0],
  },
  lower: {
    central: [5.2, 5.9, 9.0, 12.5],
    lateral: [5.8, 6.1, 9.5, 14.0],
    canine: [6.9, 7.6, 10.8, 16.0],
    pm1: [7.0, 7.6, 8.5, 14.0],
    pm2: [7.1, 8.2, 8.0, 14.5],
    m1: [11.0, 10.4, 7.6, 14.0],
    m2: [10.6, 10.0, 7.2, 13.0],
    m3: [10.2, 9.6, 7.0, 11.5],
  },
};

const TYPE_NAMES = {
  central: 'central incisor',
  lateral: 'lateral incisor',
  canine: 'canine',
  pm1: 'first premolar',
  pm2: 'second premolar',
  m1: 'first molar',
  m2: 'second molar',
  m3: 'third molar (wisdom tooth)',
};

const QUADRANT_NAMES = {
  1: 'Upper right',
  2: 'Upper left',
  3: 'Lower left',
  4: 'Lower right',
};

function kindOf(type) {
  if (type === 'central' || type === 'lateral') return 'incisor';
  if (type === 'canine') return 'canine';
  if (type === 'pm1' || type === 'pm2') return 'premolar';
  return 'molar';
}

// Cusp tips on the chewing surface. x/z are normalised to the crown half-width/half-depth,
// x > 0 points distally, z > 0 points buccally. h = cusp height (mm), r = radius (normalised).
function cuspsFor(arch, type) {
  if (type === 'pm1' || type === 'pm2') {
    if (arch === 'upper') {
      return [
        { x: 0, z: 0.52, h: 1.7, r: 0.4 },
        { x: 0, z: -0.5, h: 1.3, r: 0.38 },
      ];
    }
    if (type === 'pm1') {
      return [
        { x: 0, z: 0.2, h: 1.9, r: 0.45 },
        { x: 0, z: -0.62, h: 0.6, r: 0.26 },
      ];
    }
    return [
      { x: 0, z: 0.45, h: 1.5, r: 0.38 },
      { x: -0.45, z: -0.45, h: 1.1, r: 0.3 },
      { x: 0.45, z: -0.45, h: 1.1, r: 0.3 },
    ];
  }
  if (type === 'm1' || type === 'm2' || type === 'm3') {
    const k = type === 'm3' ? 0.85 : 1;
    if (arch === 'upper') {
      return [
        { x: 0.5, z: 0.5, h: 2.1 * k, r: 0.38 },
        { x: -0.5, z: 0.5, h: 2.0 * k, r: 0.36 },
        { x: 0.5, z: -0.5, h: 2.1 * k, r: 0.4 },
        { x: -0.5, z: -0.5, h: 1.4 * k, r: 0.32 },
      ];
    }
    return [
      { x: -0.6, z: 0.5, h: 1.9 * k, r: 0.3 },
      { x: 0.0, z: 0.58, h: 1.8 * k, r: 0.3 },
      { x: 0.6, z: 0.48, h: 1.4 * k, r: 0.28 },
      { x: -0.4, z: -0.5, h: 2.1 * k, r: 0.32 },
      { x: 0.4, z: -0.5, h: 2.0 * k, r: 0.32 },
    ];
  }
  return [];
}

// Separate roots for multi-rooted teeth (null = one continuous root lofted from the crown).
// Offsets/radii in mm, x = mesiodistal, z = buccolingual. `len` is a fraction of the root length.
function rootsFor(arch, type, W, D) {
  if (arch === 'upper' && type === 'pm1') {
    return [
      { cx: 0, cz: D * 0.21, rx: W * 0.3, rz: D * 0.16, len: 0.92, bendX: 0, bendZ: D * 0.07 },
      { cx: 0, cz: -D * 0.21, rx: W * 0.3, rz: D * 0.16, len: 0.88, bendX: 0, bendZ: -D * 0.07 },
    ];
  }
  if (arch === 'upper' && (type === 'm1' || type === 'm2' || type === 'm3')) {
    const spread = type === 'm3' ? 0.6 : 1;
    return [
      { cx: W * 0.22 * spread, cz: D * 0.22, rx: W * 0.15, rz: D * 0.13, len: 0.9, bendX: W * 0.12 * spread, bendZ: D * 0.06 },
      { cx: -W * 0.22 * spread, cz: D * 0.22, rx: W * 0.15, rz: D * 0.13, len: 0.86, bendX: -W * 0.12 * spread, bendZ: D * 0.06 },
      { cx: 0, cz: -D * 0.24, rx: W * 0.17, rz: D * 0.16, len: 1.0, bendX: 0, bendZ: -D * 0.1 },
    ];
  }
  if (arch === 'lower' && (type === 'm1' || type === 'm2' || type === 'm3')) {
    const spread = type === 'm3' ? 0.7 : 1;
    return [
      { cx: W * 0.22 * spread, cz: 0, rx: W * 0.13, rz: D * 0.34, len: 0.92, bendX: W * 0.07 * spread, bendZ: 0 },
      { cx: -W * 0.22 * spread, cz: 0, rx: W * 0.13, rz: D * 0.34, len: 1.0, bendX: -W * 0.06 * spread, bendZ: 0 },
    ];
  }
  return null;
}

/** All FDI numbers in anatomical chart order. */
export function allFdi() {
  const out = [];
  for (const q of [1, 2, 3, 4]) for (let i = 1; i <= 8; i++) out.push(q * 10 + i);
  return out;
}

/** Rows of the printed chart (viewed from the front): upper row then lower row. */
export const CHART_ROWS = {
  upper: [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28],
  lower: [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38],
};

export function toothSpec(fdi) {
  const quadrant = Math.floor(fdi / 10);
  const index = fdi % 10;
  const arch = quadrant <= 2 ? 'upper' : 'lower';
  const type = TYPE_ORDER[index - 1];
  const [W, D, crownH, rootH] = DIMS[arch][type];
  return {
    fdi,
    quadrant,
    index,
    arch,
    type,
    kind: kindOf(type),
    sigma: SIGMA[quadrant],
    W,
    D,
    crownH,
    rootH,
    cusps: cuspsFor(arch, type),
    roots: rootsFor(arch, type, W, D),
  };
}

export function toothName(fdi) {
  const q = Math.floor(fdi / 10);
  const type = TYPE_ORDER[(fdi % 10) - 1];
  return `${QUADRANT_NAMES[q]} ${TYPE_NAMES[type]}`;
}
