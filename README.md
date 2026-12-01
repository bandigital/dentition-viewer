# Dentition viewer

Interactive 3D permanent dentition (32 teeth) with gums and three health states, built with Three.js and Vite.
Everything is generated in code, so there are no model files to download or license.

**Live demo:** https://bandigital.github.io/dentition-viewer/

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
npm test           # geometry / shading / gum sanity checks (pure Node)
npm run build:standalone   # regenerate standalone.html
```

`standalone.html` is a single-file build of the same app, generated from `src/` by `npm run build:standalone`.
On every push to `main`, GitHub Actions runs the tests, builds the site with Vite, publishes it to GitHub Pages,
and regenerates `standalone.html` if `src/` changed. Edit `src/`, never the generated file. Open `standalone.html` in a browser; it loads Three.js from
jsDelivr, so it needs internet access.

## What you can do in the UI

- **Overall health**: healthy, a bit unhealthy, very unhealthy.
- **Per tooth**: click a tooth in the chart or in the 3D view, then set its own health or remove it.
  Shift-click toggles a tooth missing. The gum reshapes around the gap.
- **Gums**: show or hide, follow the teeth or force a state, opacity slider to see the roots.
- **Jaws**: show upper/lower, jaw opening slider.
- **Appearance**: enamel shade (Bleached, A1, A2, A3, A3.5), FDI tooth numbers, auto-rotate, light background.
- **View**: front, left, right, upper arch from below, lower arch from above. Save PNG.

## Embedding in your own page

```js
import { TeethViewer } from './src/viewer/TeethViewer.js';

const viewer = new TeethViewer(document.getElementById('viewer'), { theme: 'dark' });

viewer.setLevel(2);              // 0 healthy, 1 a bit unhealthy, 2 very unhealthy
viewer.setToothLevel(11, 0);     // override one tooth (FDI number); null = follow the overall level
viewer.setMissing(36, true);     // missing tooth
viewer.setGumLevel(null);        // null = follow the teeth, or 0 / 1 / 2
viewer.setGumOpacity(0.4);       // x-ray the roots
viewer.setJawOpen(12);           // degrees
viewer.setShade('A2');
viewer.setView('upper');
viewer.select(26);

viewer.on('change', (state) => console.log(state));
viewer.on('select', (tooth) => console.log(tooth)); // { fdi, name, missing, level, levelName } or null
```

The container needs a size (for example `height: 100vh`). The panel in `src/ui/panel.js` is optional;
it only calls the methods above, so you can replace it with your own controls.

## Code map

| File | Purpose |
| --- | --- |
| `src/teeth/toothSpecs.js` | Dimensions, cusps and root layout of all 32 teeth, FDI numbering |
| `src/teeth/geometry.js` | Tooth mesh: lofted cross-sections, cusps, roots |
| `src/teeth/layout.js` | Dental arch curves and tooth placement |
| `src/teeth/shading.js` | Health states: colours, stains, plaque/calculus, cavities, chips, material feel |
| `src/teeth/gums.js` | Gum surface, papillae, recession, inflammation colour, gap where a tooth is missing |
| `src/viewer/TeethViewer.js` | Three.js scene, camera, picking, labels, public API |
| `src/ui/panel.js`, `src/style.css` | Control panel |

`src/teeth/*` has no dependencies, so it also runs in Node (that is what `npm test` uses).

## Tuning

- Tooth sizes and cusp shapes: `toothSpecs.js`.
- Health look (colours, number of cavities, how yellow): `shading.js`, constants at the top and the `level` branches.
- Gum shape and colours: `GUM_PARAMS` and `COLORS` in `gums.js`.
- Lighting and camera: `_initScene` and `VIEWS` in `TeethViewer.js`.

## Limitations

- Anatomy is average and symmetric, built for clear visualisation rather than clinical accuracy.
  Do not use it for diagnosis.
- Health states are procedural (per-vertex colour and small geometric defects), not photographic textures.
- The gum is a single-sided surface without a palate or tongue.

---

Made by [BAN Digital](https://www.bandigital.xyz) · Breaking All Norms
