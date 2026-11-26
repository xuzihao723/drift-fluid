# Drift: a WebGL fluid playground

Drift is a full-screen GPU fluid simulation. Drag anywhere to push swirling, glowing dye. Everything runs in the browser, with no server, network calls or analytics. It is built with Vite, TypeScript and native WebGL with GLSL kernels.

![Drift over a bright, busy scene](docs/screenshots/desktop-bright-scene.jpg)

## Run it

Requires Node.js 18 or later.

```bash
npm install
npm run dev        # http://127.0.0.1:5173
```

Production build (static files in `dist/`):

```bash
npm run build      # typecheck + bundle
npm run preview    # serve dist/ at http://127.0.0.1:4173
```

### Deploying

`dist/` is a self-contained static site. Upload its contents to any static host, such as Netlify, Vercel, GitHub Pages, Cloudflare Pages, S3 or nginx. Asset paths are relative (`base: './'`), so it also works from a sub-path.

## Using it

| Input | Effect |
| --- | --- |
| Drag (mouse, pen, one or more fingers) | Injects velocity and dye along the stroke. A stationary click or tap leaves the dye unchanged. |
| <kbd>Space</kbd> / ✦ button | Random splats (5–24). |
| <kbd>P</kbd> / ❚❚ button | Pause the solver. Drawing and rendering continue, and paint added while paused starts moving on resume. |
| <kbd>H</kbd> | Hide or show the whole panel. |
| 📷 button / Save PNG | Download `drift-fluid.png` with a 512 px short edge. It contains the fluid only, never the UI or the checkerboard. |

### Controls

- **Quality**: dye short edge, 1024 / 512 / 256 / 128. Defaults to 1024 on desktop and 512 on phones.
- **Sim resolution**: velocity grid short edge, 32 / 64 / 128 / 256. Default 128.
- **Shading, Bloom, Sunrays**: independent toggles. Shading runs in the final composite. Bloom and Sunrays each render in their own offscreen passes.
- **Fluid**: dye dissipation (0–4, default 1), velocity dissipation (0–4, default 0.2), pressure retention (0–1, default 0.8), vorticity (0–50, default 30).
- **Brush**: splat radius (0.01–1, default 0.25), Colorful hue cycling.
- **Lighting**: Bloom intensity (0.1–2, default 0.8), Bloom threshold (0–1, default 0.6), Sunrays weight (0.3–1, default 1). The Bloom soft knee is fixed at 0.7.
- **Capture**: background colour, Transparent preview (checkerboard on screen, real alpha in the PNG), Save PNG.

On phones the panel starts collapsed to its header bar of quick actions.

## How it works

The solver follows the reference build (WebGL-Fluid-Simulation, gh-pages `ab2a1ec`) pass for pass. Each frame does the following:

1. Resizes the canvas if needed, cycles colours, and applies queued random splats and pointer movement. Each splat is a Gaussian added to velocity, then to dye.
2. Runs the solver unless paused: **curl**, then **vorticity confinement**, then **divergence**, then pressure × 0.8 as the seed, then **20 Jacobi iterations**, then **gradient subtraction**, then **semi-Lagrangian advection** of velocity and then of dye, each divided by `1 + dissipation·dt`.
3. Runs **Bloom** (prefilter, then a downsample and upsample pyramid) and **Sunrays** (mask, then 16-step radial scattering, then a separable blur).
4. Composites the image: Shading, Sunrays modulation, then dithered and gamma-encoded Bloom. Alpha is `max(rgb)`, blended with `ONE, ONE_MINUS_SRC_ALPHA`.

`dt` is capped at 1/60 s. Velocity, pressure and dye all live in half-float ping-pong render targets.

| Area | Implementation |
| --- | --- |
| Context | WebGL 2 first (`RGBA16F` / `RG16F` / `R16F`, falling back R → RG → RGBA), then WebGL 1 with `OES_texture_half_float`. |
| No float linear filtering | `NEAREST` targets plus a 4-tap manual bilinear in the advection shader. Dye starts at 512 and the effects start off, as in the reference. |
| Unsupported GPU | A full-screen message explains which capability is missing. |
| Resize / quality change | Velocity and dye are resampled in UV space. Every replaced texture and framebuffer is deleted. |
| Context loss | `webglcontextlost` stops the loop. `webglcontextrestored` rebuilds all GPU state, keeps your settings, and seeds a new composition. |
| Export | Renders into an RGBA8 target at a 512 px short edge, flips rows to top-down, and converts premultiplied colour to straight alpha so the PNG composites the same as the screen. |
| Input | Pointer Events keyed by `pointerId`, with pointer capture and `pointercancel`. `touch-action: none` applies only to the canvas, so the panel scrolls and taps normally. |

### Source layout

```
index.html
src/
  main.ts          boot, frame loop, keyboard, export download, context loss
  config.ts        parameters and defaults
  fluid.ts         solver, effects, render targets, capture
  input.ts         Pointer Events (mouse, pen, multi-touch)
  gl/context.ts    WebGL 2/1 context, format probes, fallbacks
  gl/targets.ts    framebuffer / ping-pong helpers with disposal
  gl/program.ts    shader compile, programs, #define-variant material cache
  gl/shaders.ts    GLSL kernels (adapted from upstream, MIT)
  ui/panel.ts      control panel
  ui/tooltip.ts    viewport-positioned tooltips
  ui/icons.ts      original line icons
  style.css        panel material and controls
```

### Test switches (URL parameters)

| Parameter | Effect |
| --- | --- |
| `?webgl1` | Skip WebGL 2. |
| `?nolinear` | Behave as if float linear filtering is unavailable (manual bilinear path). |
| `?nofloat` | Behave as if half-float render targets are unavailable (shows the unsupported message). |
| `?mobile` | Use the mobile defaults on a desktop browser. |

Dev builds also expose `window.__drift` (config, `tick(n)`, `capture()`) for automated checks. It is stripped from production builds.

## Panel design

The panel uses a frosted "slate" surface with its own violet accent and droplet mark. It aims for the tactile feel of a macOS utility while keeping the canvas dominant.

- **Apple HIG, [Materials](https://developer.apple.com/design/human-interface-guidelines/materials)**: thicker material behind small text. The surface uses blur and saturation plus `brightness(0.58)` with 74% tint, so white dye can't wash it out while dark scenes still show through.
- **HIG, [Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons), [Toggles](https://developer.apple.com/design/human-interface-guidelines/toggles), [Sliders](https://developer.apple.com/design/human-interface-guidelines/sliders)**: every control has hover, pressed, selected and focus-visible states. Switches show state by knob position as well as colour. Sliders fill the track up to the thumb and pair with an editable numeric field.
- **[Leva](https://github.com/pmndrs/leva)**: dense rows (about 28 px at 11.5–12 px type), a fixed label column, and right-aligned tabular numbers.
- **[Tweakpane](https://tweakpane.github.io/docs/quick-tour/)**: detail in collapsible folders (Fluid, Brush, Lighting, Capture). Collapsed folders show a one-line summary, and their open state is remembered.
- **[Figma UI3 write-up](https://www.figma.com/blog/our-approach-to-designing-ui3/)**: floating panels that cover the canvas annoy people in long sessions. So the panel collapses to a single header bar that keeps Pause, Random and Capture, <kbd>H</kbd> hides it entirely, and slider values are always visible rather than tooltip-only.

## Verification performed

Run in Chromium (Claude desktop browser pane, Windows) at 1000×650 and 1280×800 desktop sizes, plus Android emulation at 375×812 and DPR 2.

- Render targets at 1000×650 and DPR 1 are velocity 197×128, dye 1575×1024, Bloom 394×256 and Sunrays 302×196. These match the reference measurements exactly.
- Pause semantics: idle frames stay identical. A stationary click leaves the image unchanged. A drag changes it. Paint added while paused holds still, then evolves on resume.
- Space queues batches that are consumed one per frame. P works, but not while you type in a value field. Space on a focused button does not also splat. H hides the panel (`inert`).
- Shading, Bloom and Sunrays each change the composite on their own, and toggling one back restores the exact frame.
- Two simultaneous touch pointers and a pen both inject. Right-drag is ignored. Pointer state is released after up or cancel.
- Export produces 788×512 PNGs (the same as the reference). Opaque alpha is 255 throughout. Transparent alpha spans 0–255. A test blob placed at the top-left lands at the top-left of the PNG.
- Five resizes across landscape and portrait, plus quality and sim changes, keep the aspect ratio within rounding (≤ 0.1%) and leave zero leaked textures or framebuffers.
- After `WEBGL_lose_context` loss and restore, the renderer rebuilds with settings kept and GL error 0.
- `?webgl1&nolinear` runs on WebGL 1 with manual bilinear sampling, dye at 512 and effects off by default. They can be enabled, and export works. `?nofloat` shows the unsupported message.
- Dye decay with dissipation 1 measured 0.604 per 30 frames, against 0.609 expected.
- Matching mouse strokes in Drift and the live reference produce the same mushroom curls, filament edges, glow and trail length.

## Known limitations

- Not tested on physical iOS or Android devices, and sustained frame rate on real phones has not been measured. Mobile was checked under emulation only.
- Context restoration rebuilds the GPU state, but the dye and velocity that existed before the loss are gone (GPU memory is not recoverable). A new random composition is seeded instead.
- The fallback paths were exercised by forcing them with URL switches on a capable GPU, not on hardware that genuinely lacks those features.
- Very high-DPI, very large screens at High quality use a lot of GPU memory, roughly 28 MiB for the dye ping-pong alone at 1920×1080. Choose Med or Low quality on weaker GPUs.
- The Bloom dither is procedural white noise (an original asset), not the reference's blue-noise texture. The ±1/255 difference isn't visible.

## Credits and license

The GLSL solver and effect kernels in `src/gl/shaders.ts` are adapted from [WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) by Pavel Dobryakov, under the MIT License. The notice is kept in that file and in [`LICENSE-UPSTREAM.txt`](LICENSE-UPSTREAM.txt). The name, branding, icons, panel and the rest of the application are original to this project.
