// Sanity checks for the procedural geometry, shading and gums. Pure Node, no dependencies:
//   npm test

import assert from 'node:assert/strict';
import { buildLayout } from '../src/teeth/layout.js';
import { buildToothGeometry } from '../src/teeth/geometry.js';
import { shadeTooth } from '../src/teeth/shading.js';
import { buildGumTopology, evaluateGum } from '../src/teeth/gums.js';
import { buildWeld, smoothNormals } from '../src/teeth/math.js';
import { allFdi, toothName } from '../src/teeth/toothSpecs.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ', name);
  } catch (e) {
    console.error('  FAIL', name, '\n      ', e.message);
    process.exitCode = 1;
  }
}
const finite = (arr) => arr.every(Number.isFinite);

const layout = buildLayout();
const base = new Map();
for (const fdi of allFdi()) {
  const spec = layout.byFdi.get(fdi);
  const g = buildToothGeometry(spec);
  const weld = buildWeld(g.positions);
  base.set(fdi, { ...g, weld, normals: smoothNormals(g.positions, g.indices, weld) });
}

test('32 teeth with names', () => {
  assert.equal(allFdi().length, 32);
  assert.equal(layout.byFdi.size, 32);
  assert.equal(toothName(36), 'Lower left first molar');
  assert.equal(toothName(11), 'Upper right central incisor');
});

test('tooth meshes are finite and indexed correctly', () => {
  for (const [fdi, g] of base) {
    assert.ok(finite(g.positions), `positions of ${fdi}`);
    const n = g.positions.length / 3;
    assert.ok(g.indices.length % 3 === 0 && g.indices.length > 0);
    for (const i of g.indices) assert.ok(i < n, `index out of range in ${fdi}`);
  }
});

test('tooth dimensions are anatomically plausible', () => {
  for (const [fdi, g] of base) {
    assert.ok(g.meta.totalLen > 17 && g.meta.totalLen < 32, `${fdi} total length ${g.meta.totalLen}`);
    assert.ok(g.meta.crownLen > 6 && g.meta.crownLen < 13, `${fdi} crown length ${g.meta.crownLen}`);
  }
});

test('normals point outwards on the crown wall', () => {
  for (const [fdi, g] of base) {
    let bad = 0, total = 0;
    for (let i = 0; i < g.positions.length / 3; i++) {
      const y = Math.abs(g.positions[i * 3 + 1]);
      if (g.region[i] === 0 && y > g.meta.crownLen * 0.3 && y < g.meta.crownLen * 0.8) {
        total++;
        if (g.positions[i * 3] * g.normals[i * 3] + g.positions[i * 3 + 2] * g.normals[i * 3 + 2] < 0) bad++;
      }
    }
    assert.ok(total > 0 && bad === 0, `${fdi}: ${bad}/${total} inward normals`);
  }
});

test('upper roots point up, lower roots point down', () => {
  for (const [fdi, g] of base) {
    let maxY = -Infinity, minY = Infinity;
    for (let i = 1; i < g.positions.length; i += 3) {
      maxY = Math.max(maxY, g.positions[i]);
      minY = Math.min(minY, g.positions[i]);
    }
    if (fdi < 30) assert.ok(minY > -0.01 && maxY > 15, `${fdi} upper y range ${minY}..${maxY}`);
    else assert.ok(maxY < 0.01 && minY < -15, `${fdi} lower y range ${minY}..${maxY}`);
  }
});

test('arch layout: symmetric and neighbours touch', () => {
  for (let i = 1; i <= 8; i++) {
    const a = layout.byFdi.get(10 + i), b = layout.byFdi.get(20 + i);
    assert.ok(Math.abs(a.x + b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6, `tooth ${i} mirrored`);
  }
  const xs = [...layout.byFdi.values()].filter((t) => t.arch === 'upper').map((t) => Math.abs(t.x));
  assert.ok(Math.max(...xs) > 25 && Math.max(...xs) < 33, 'upper arch width');
  for (const arch of ['upper', 'lower']) {
    const list = layout[arch];
    for (let i = 0; i < list.length - 1; i++) {
      const d = Math.hypot(list[i].x - list[i + 1].x, list[i].z - list[i + 1].z);
      const nominal = (list[i].W + list[i + 1].W) / 2;
      assert.ok(d > nominal * 0.75 && d < nominal * 1.05, `${list[i].fdi}-${list[i + 1].fdi} spacing ${d.toFixed(2)} vs ${nominal.toFixed(2)}`);
    }
  }
});

test('health states: finite, deterministic and visibly different', () => {
  for (const fdi of allFdi()) {
    const spec = layout.byFdi.get(fdi), b = base.get(fdi);
    const outs = [0, 1, 2].map((lv) => shadeTooth(b, spec, lv));
    for (const o of outs) {
      assert.ok(finite(o.positions) && finite(o.colors), `${fdi} finite`);
      assert.equal(o.positions.length, b.positions.length);
    }
    const again = shadeTooth(b, spec, 2);
    assert.deepEqual(Array.from(again.colors.slice(0, 300)), Array.from(outs[2].colors.slice(0, 300)), `${fdi} deterministic`);
    const diff = (a, c) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - c[i]); return s / a.length; };
    assert.ok(diff(outs[0].colors, outs[1].colors) > 0.004, `${fdi}: mild differs from healthy`);
    assert.ok(diff(outs[1].colors, outs[2].colors) > 0.004, `${fdi}: severe differs from mild`);
    // the base mesh must never be modified in place
    assert.notEqual(outs[2].positions, b.positions);
  }
});

test('severe teeth have cavities (geometry moved inwards somewhere)', () => {
  let teethWithDefects = 0;
  for (const fdi of allFdi()) {
    const spec = layout.byFdi.get(fdi), b = base.get(fdi);
    const o = shadeTooth(b, spec, 2);
    let moved = 0;
    for (let i = 0; i < o.positions.length; i++) if (Math.abs(o.positions[i] - b.positions[i]) > 0.3) moved++;
    if (moved > 5) teethWithDefects++;
  }
  assert.ok(teethWithDefects >= 20, `only ${teethWithDefects}/32 teeth show geometric damage`);
});

test('gums: finite, correct orientation, react to missing teeth and severity', () => {
  const topo = buildGumTopology(420);
  const tooth = (arch, level, missing = []) =>
    layout[arch].map((t) => ({ fdi: t.fdi, s: t.s, W: t.W, D: t.D, crownLen: base.get(t.fdi).meta.crownLen, level, missing: missing.includes(t.fdi) }));
  for (const arch of ['upper', 'lower']) {
    const sets = [0, 1, 2].map((lv) => evaluateGum(topo, arch, tooth(arch, lv)));
    for (const g of sets) {
      assert.ok(finite(g.positions) && finite(g.colors) && finite(g.normals), `${arch} finite`);
      assert.equal(g.positions.length, topo.nRows * topo.cols * 3);
    }
    // the crest row (middle of the cross-section) should face the biting surface
    const crestRow = Math.floor(topo.nRows / 2);
    let sum = 0;
    for (let c = 0; c < topo.cols; c++) sum += sets[0].normals[(crestRow * topo.cols + c) * 3 + 1];
    const avg = sum / topo.cols;
    if (arch === 'upper') assert.ok(avg < -0.3, `upper crest normal y ${avg}`);
    else assert.ok(avg > 0.3, `lower crest normal y ${avg}`);

    // severe disease pushes the crest away from the biting surface (recession)
    const crestY = (g, c) => Math.abs(g.positions[(crestRow * topo.cols + c) * 3 + 1]);
    const mid = Math.floor(topo.cols / 2) + 30;
    assert.ok(crestY(sets[2], mid) > crestY(sets[0], mid) + 0.3, `${arch} recession`);

    // a missing tooth lowers the crest around it
    const missingTooth = layout[arch][Math.floor(layout[arch].length / 2)].fdi;
    const withHole = evaluateGum(topo, arch, tooth(arch, 0, [missingTooth]));
    let maxDrop = 0;
    for (let c = 0; c < topo.cols; c++) maxDrop = Math.max(maxDrop, crestY(withHole, c) - crestY(sets[0], c));
    assert.ok(maxDrop > 1.5, `${arch} missing-tooth drop ${maxDrop}`);
  }
});

console.log(`\n${passed} tests passed${process.exitCode ? ' (with failures)' : ''}`);
