import './style.css';
import { defaultConfig, isMobileDevice, type Config } from './config';
import { Fluid } from './fluid';
import { createContext, type ContextOptions, type GLCaps } from './gl/context';
import { PointerInput } from './input';
import { Panel } from './ui/panel';
import { installTooltips } from './ui/tooltip';

const canvas = document.getElementById('fluid') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;

const params = new URLSearchParams(location.search);
const contextOptions: ContextOptions = {
  forceWebGL1: params.has('webgl1'),
  forceNoLinear: params.has('nolinear'),
  forceNoFloatTargets: params.has('nofloat'),
};
const mobile = isMobileDevice() || params.has('mobile');

const config: Config = defaultConfig();
let fluid: Fluid | null = null;
let caps: GLCaps | null = null;
let panel: Panel | null = null;
let raf = 0;
let lastTime = performance.now();
let colorTimer = 0;
let contextLost = false;
const splatQueue: number[] = [];
const input = new PointerInput(canvas);

const randomSplatCount = () => Math.floor(Math.random() * 20) + 5; // 5..24

function resizeCanvas(): boolean {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    return true;
  }
  return false;
}

function showUnsupported(title: string, detail: string): void {
  const box = document.createElement('div');
  box.className = 'unsupported';
  box.setAttribute('role', 'alert');
  box.innerHTML = `<div class="unsupported-card"><span class="brand-mark big" aria-hidden="true"></span><h1></h1><p></p></div>`;
  box.querySelector('h1')!.textContent = title;
  box.querySelector('p')!.textContent = detail;
  uiRoot.appendChild(box);
}

/** Create (or re-create after context restore) the GPU side. */
function startGPU(first: boolean): boolean {
  resizeCanvas();
  const ctx = createContext(canvas, contextOptions);
  if ('error' in ctx) {
    showUnsupported(ctx.error, ctx.detail);
    return false;
  }
  caps = ctx.caps;
  if (first) {
    if (mobile) config.dyeResolution = 512;
    if (!caps.supportLinearFiltering) {
      // Same startup fallback as the reference: lower dye resolution, effects off.
      config.dyeResolution = 512;
      config.shading = false;
      config.bloom = false;
      config.sunrays = false;
    }
  }
  try {
    fluid = new Fluid(ctx.gl, caps, config, canvas);
  } catch (err) {
    if (ctx.gl.isContextLost()) return false;
    showUnsupported('Could not start the renderer', String(err instanceof Error ? err.message : err));
    return false;
  }
  fluid.multipleSplats(randomSplatCount());
  lastTime = performance.now();
  return true;
}

function frame(): void {
  raf = 0;
  if (!fluid || contextLost) return;
  const now = performance.now();
  const dt = Math.min((now - lastTime) / 1000, 0.016666);
  lastTime = now;
  advance(dt);
  raf = requestAnimationFrame(frame);
}

/** One frame: resize, colour cycling, input, solver (unless paused), composite. */
function advance(dt: number): void {
  if (!fluid) return;
  if (resizeCanvas()) fluid.initFramebuffers();

  if (config.colorful) {
    colorTimer += dt * config.colorUpdateSpeed;
    if (colorTimer >= 1) {
      colorTimer %= 1;
      input.recolor();
    }
  }

  const batch = splatQueue.pop();
  if (batch !== undefined) fluid.multipleSplats(batch);
  for (const p of input.consume()) {
    fluid.splat(p.texX, p.texY, p.deltaX * config.splatForce, p.deltaY * config.splatForce, p.color);
  }

  if (!config.paused) fluid.step(dt);
  fluid.render(null);
}

function loop(): void {
  if (!raf) raf = requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ actions

function togglePause(): void {
  config.paused = !config.paused;
  panel?.refresh();
  panel?.toast(config.paused ? 'Solver paused. Drawing still works.' : 'Solver resumed');
}

function queueSplats(): void {
  splatQueue.push(randomSplatCount());
}

function capture(): void {
  if (!fluid || contextLost) return;
  const shot = fluid.capture();
  const c2 = document.createElement('canvas');
  c2.width = shot.width;
  c2.height = shot.height;
  const ctx = c2.getContext('2d');
  if (!ctx) return;
  ctx.putImageData(new ImageData(shot.data, shot.width, shot.height), 0, 0);
  c2.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'drift-fluid.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    panel?.toast(`Saved drift-fluid.png · ${shot.width}×${shot.height}${config.transparent ? ' · alpha' : ''}`);
  }, 'image/png');
}

function onConfigChange(key: keyof Config): void {
  if (!fluid) return;
  if (key === 'dyeResolution' || key === 'simResolution') fluid.initFramebuffers();
}

// ------------------------------------------------------------------ boot

const started = startGPU(true);
const bootCaps = caps as GLCaps | null; // assigned inside startGPU

if (started && bootCaps) {
  const notes: string[] = [];
  if (!bootCaps.isWebGL2) notes.push('Running on WebGL 1.');
  if (!bootCaps.supportLinearFiltering) notes.push('Float filtering unavailable: using manual bilinear sampling, effects start off.');
  panel = new Panel(
    uiRoot,
    config,
    { togglePause, randomSplats: queueSplats, capture, changed: onConfigChange },
    { collapsed: mobile, note: notes.join(' ') || undefined },
  );
  installTooltips(uiRoot);
  loop();
}

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target instanceof Element ? e.target : null;
  const typing = !!t?.closest('input[type=number], input[type=text], textarea, [contenteditable="true"]');
  if (typing) return;
  if (e.code === 'KeyP' && !e.repeat) {
    togglePause();
  } else if (e.key === ' ' || e.code === 'Space') {
    // A focused button or switch handles Space itself.
    if (t?.closest('button, [role=switch], [role=radio], input')) return;
    e.preventDefault();
    queueSplats();
  } else if (e.code === 'KeyH' && !e.repeat) {
    panel?.toggleHidden();
  }
});

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault(); // signals that we will handle restoration
  contextLost = true;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  fluid = null; // GL objects died with the context
  panel?.toast('Graphics context lost. Waiting to restore…');
});

canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  if (startGPU(false)) {
    panel?.toast('Graphics context restored');
    loop();
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) lastTime = performance.now();
});

// Testing hooks (dev builds only).
if (import.meta.env.DEV) {
  (window as unknown as { __drift: unknown }).__drift = {
    config,
    get caps() {
      return caps;
    },
    get fluid() {
      return fluid;
    },
    get pointers() {
      return input.pointers.size;
    },
    capture: () => fluid?.capture(),
    /** Advance n frames synchronously at a fixed dt (for verification when rAF is throttled). */
    tick: (n = 1, dt = 0.016666) => {
      for (let i = 0; i < n; i++) advance(dt);
    },
    refreshPanel: () => panel?.refresh(),
  };
}
