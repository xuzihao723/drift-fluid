# Drift Fluid

Drag a curved stroke across the canvas and watch the dye curl back on itself. Draw through it again to push the first trail in a new direction. Drift runs a full-screen fluid simulation on your GPU using TypeScript, WebGL and GLSL.

**[Open the live playground](https://drift-fluid.pages.dev/)** · [Controls](#controls) · [Run locally](#run-it) · [How it works](#how-it-works)

[![Yellow and violet dye curling across the desktop canvas, with the lighting and brush controls open on the right](docs/screenshots/desktop-bright-scene.jpg)](https://drift-fluid.pages.dev/)

## Using it

1. **Draw a stroke.** Drag with a mouse, a pen or one or more fingers. Your movement adds both dye and velocity. Try a slow arc, then cut across its wake.
2. **Freeze the flow.** Press <kbd>P</kbd> or select **Pause**. Draw a second stroke into the still frame, then resume to see how the two strokes interact.
3. **Save a frame.** Use the camera button to download `drift-fluid.png`. For a transparent background, open **Capture**, turn on **Transparent** and select **Save PNG**. The export contains the fluid, with a 512 px short edge and the canvas aspect ratio.

On a phone the panel opens as a compact toolbar. Tap the chevron to reach the brush, lighting and capture settings.

<details>
<summary>See the phone layout</summary>

<img src="docs/screenshots/mobile-collapsed.jpg" width="250" alt="Drift in portrait orientation with the quick-action toolbar collapsed above the fluid">

</details>

### Controls

| To do this | Use |
| --- | --- |
| Add colour in several places at once | Press <kbd>Space</kbd> or select **Random splats** to add 5–24 splats. |
| Make strokes wider or curls stronger | Increase **Brush → Splat radius** for width, or **Fluid → Vorticity** for more swirl. |
| Change the light | **Shading** brings out the ridges, **Bloom** adds glow and **Sunrays** adds shafts of light. Toggle each effect independently. |
| Give the canvas more room | Press <kbd>H</kbd> to hide or show the panel. The chevron collapses it to a toolbar. |
| Adjust rendering cost | **Quality** changes the dye resolution. **Sim resolution** changes the grid used to solve the motion. |

<details>
<summary>Parameter ranges and defaults</summary>

| Setting | Range | Default |
| --- | --- | --- |
| Dye resolution, short edge | 128, 256, 512 or 1024 | 1024 on desktop, 512 on phones |
| Simulation resolution, short edge | 32, 64, 128 or 256 | 128 |
| Dye dissipation / velocity dissipation | 0–4 / 0–4 | 1 / 0.2 |
| Pressure retention / vorticity | 0–1 / 0–50 | 0.8 / 30 |
| Splat radius | 0.01–1 | 0.25 |
| Bloom intensity / threshold | 0.1–2 / 0–1 | 0.8 / 0.6 |
| Sunrays weight | 0.3–1 | 1 |

**Colorful** cycles the brush hue. **Capture → Background** sets the solid colour for an opaque export. The checkerboard previews transparency on screen.

</details>

## Run it

Use Node.js 18.x or 20 and later, with npm. From a terminal, clone the repository and start the Vite development server.

```sh
git clone https://github.com/xuzihao723/drift-fluid.git
cd drift-fluid
npm ci
npm run dev
```

Open [the local playground](http://127.0.0.1:5173/). The simulation, rendering and PNG export all run in the browser.

### Deploying

`npm run build` runs the TypeScript check and writes the static site to `dist/`. Run `npm run preview` to open the [local production preview](http://127.0.0.1:4173/). Relative asset paths also support hosting under a subdirectory.

To publish the official Cloudflare Pages site, use Node.js 22.12 or later and a clean checkout of a commit on `origin/main`. Sign in to Wrangler locally with an account that can deploy `drift-fluid`, then run the following command.

```sh
npm run deploy
```

The command builds the site, uploads `dist/` to the production branch and checks the live homepage, portfolio manifest and its screenshots against the build. Once the files match, it pushes `portfolio-published/<full-commit-sha>` to this repository. Git push access is required. The command uses Wrangler 4.168.0 through npm. You can point `WRANGLER_JS` at an installed Wrangler CLI entry point.

The **Notify portfolio** workflow compares the published manifest with the tagged commit and calls the portfolio's production deploy hook. The hook URL belongs in the repository Actions secret `PORTFOLIO_DEPLOY_HOOK`. To resend a notification, run the workflow manually from `main` when its manifest is live. The portfolio also checks the public manifest hourly, including releases uploaded directly through the Cloudflare dashboard.

## How it works

Each drag deposits dye and velocity into textures on the GPU. A frame computes curl and divergence, solves for pressure with 20 Jacobi iterations, then advects velocity and dye. Bloom and Sunrays run in separate render passes before the final composite. Pausing skips the solver step, so drawing, lighting controls and capture still work on the paused frame.

Drift tries WebGL 2 first and can use WebGL 1 with half-float render targets. On a GPU without float linear filtering, the advection shader performs its own bilinear sampling. That path starts with 512 px dye resolution and the lighting effects switched off. A restored WebGL context starts a fresh composition with the current settings.

<details>
<summary>Solver and render passes</summary>

Velocity, pressure and dye use pairs of half-float render targets. The time step is capped at 1/60 s. The pressure solve starts from the previous pressure field multiplied by 0.8 by default. Gradient subtraction corrects the velocity field before semi-Lagrangian advection carries velocity and dye forward.

Bloom uses a downsample and upsample pyramid. Sunrays uses a mask, a 16-step radial scatter and a separable blur. At capture time the renderer flips the pixel rows and converts premultiplied colour to straight alpha so the PNG can be composited over another background. The implementation follows upstream revision `ab2a1ec` and uses procedural white noise for Bloom dithering.

</details>

### Source layout

| File | What to look for |
| --- | --- |
| [Main loop](src/main.ts) and [pointer input](src/input.ts) | How a drag becomes a splat, how pause works and how the browser saves a frame. |
| [Fluid solver](src/fluid.ts) and [GLSL kernels](src/gl/shaders.ts) | Pressure iterations, dye advection, bloom, sunrays and export into an RGBA target. |
| [WebGL context](src/gl/context.ts) and [render targets](src/gl/targets.ts) | Format checks, half-float texture allocation and resizing. |
| [Control panel](src/ui/panel.ts) and [defaults](src/config.ts) | The settings behind the brush, lighting and capture controls. |

### Test switches (URL parameters)

Append a switch to the playground URL to exercise a particular rendering path.

| Switch | Behaviour |
| --- | --- |
| `?webgl1` | Requests the WebGL 1 path. |
| `?nolinear` | Exercises manual bilinear sampling. Combine with `?webgl1&nolinear` to try both paths together. |
| `?nofloat` | Displays the message for unsupported half-float render targets. |
| `?mobile` | Starts with phone defaults and the compact toolbar. |

Development builds expose `window.__drift` with `tick(n)` and `capture()` for repeatable frame checks.

## Panel design

The frosted panel keeps controls readable against bright dye. Its collapsible sections show the current values in their headers, and the toolbar keeps pause, splats and capture within reach on a narrow screen. Design references included Apple’s guidance on materials, Leva’s compact rows, Tweakpane’s folders and Figma’s work on floating panels. [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/materials) · [Leva](https://github.com/pmndrs/leva) · [Tweakpane](https://tweakpane.github.io/docs/quick-tour/) · [Figma UI3](https://www.figma.com/blog/our-approach-to-designing-ui3/)

## Verification performed

Chromium checks covered mouse, pen and two-finger input, pause and resume, lighting toggles, PNG orientation and transparency, resizing and WebGL context restoration. Desktop checks used 1000 × 650 and 1280 × 800 viewports. The phone checks used Android emulation at 375 × 812 and device pixel ratio 2.

<details>
<summary>Selected rendering checks</summary>

- At 1000 × 650 and device pixel ratio 1, the velocity target measured 197 × 128 and the dye target 1575 × 1024. The PNG export measured 788 × 512.
- The opaque export had alpha 255 throughout. Transparent export spanned the full 0–255 range, and a test mark in the top-left stayed in the top-left.
- A paused frame held still until new input arrived. Resuming moved the newly drawn dye. Toggling each lighting effect twice restored the same paused image.
- Five changes of size, orientation and quality preserved the aspect ratio within 0.1%. The instrumented check found zero leaked textures or framebuffers after those changes.
- Restoring a lost WebGL context rebuilt the renderer with the selected settings and returned GL error 0. Forcing the WebGL 1 and manual filtering paths still allowed PNG capture.
- With dye dissipation at 1, the measured intensity after 30 frames was 0.604 of its starting value. The expected fraction was 0.609.

</details>

### Known limitations

Physical-phone frame rates still need measurement. On large, high-DPI canvases, **Med** or **Low** quality reduces GPU memory use. The compatibility switches simulate missing capabilities on a working GPU. A context loss clears the previous dye and velocity textures.

## Credits and license

Drift’s name, branding, icons, control panel and application code were created for this project. The GLSL solver and effect kernels adapt Pavel Dobryakov’s WebGL Fluid Simulation under its MIT license. [Upstream project](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) · [Adapted shaders](src/gl/shaders.ts) · [Upstream MIT license](LICENSE-UPSTREAM.txt)
