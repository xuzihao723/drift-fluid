import type { Config } from '../config';
import { icons } from './icons';

export interface PanelActions {
  togglePause(): void;
  randomSplats(): void;
  capture(): void;
  /** Called after the panel writes a config value. */
  changed(key: keyof Config): void;
}

type NumKey = {
  [K in keyof Config]: Config[K] extends number ? K : never;
}[keyof Config];
type BoolKey = {
  [K in keyof Config]: Config[K] extends boolean ? K : never;
}[keyof Config];

interface SliderDef {
  key: NumKey;
  label: string;
  min: number;
  max: number;
  step: number;
  hint: string;
  /** Effect that must be on for the slider to matter (dims it otherwise). */
  requires?: BoolKey;
}

const QUALITY = [
  { value: 1024, label: 'High' },
  { value: 512, label: 'Med' },
  { value: 256, label: 'Low' },
  { value: 128, label: 'Min' },
];
const SIM = [32, 64, 128, 256];

const FLUID: SliderDef[] = [
  { key: 'densityDissipation', label: 'Dye dissipation', min: 0, max: 4, step: 0.01, hint: 'How quickly colour fades' },
  { key: 'velocityDissipation', label: 'Velocity dissipation', min: 0, max: 4, step: 0.01, hint: 'How quickly motion settles' },
  { key: 'pressure', label: 'Pressure', min: 0, max: 1, step: 0.01, hint: 'Share of last frame’s pressure kept as the solver’s starting guess' },
  { key: 'curl', label: 'Vorticity', min: 0, max: 50, step: 1, hint: 'Strength of small swirls' },
];
const BRUSH: SliderDef[] = [
  { key: 'splatRadius', label: 'Splat radius', min: 0.01, max: 1, step: 0.01, hint: 'Size of each brush stroke' },
];
const LIGHT: SliderDef[] = [
  { key: 'bloomIntensity', label: 'Bloom intensity', min: 0.1, max: 2, step: 0.01, hint: 'Brightness of the glow', requires: 'bloom' },
  { key: 'bloomThreshold', label: 'Bloom threshold', min: 0, max: 1, step: 0.01, hint: 'Brightness where glow begins', requires: 'bloom' },
  { key: 'sunraysWeight', label: 'Sunrays weight', min: 0.3, max: 1, step: 0.01, hint: 'Strength of the light shafts', requires: 'sunrays' },
];
const EFFECTS: { key: BoolKey; label: string; icon: string; hint: string }[] = [
  { key: 'shading', label: 'Shading', icon: icons.shading, hint: 'Relief lighting on dye ridges' },
  { key: 'bloom', label: 'Bloom', icon: icons.bloom, hint: 'Soft glow around bright dye' },
  { key: 'sunrays', label: 'Sunrays', icon: icons.sunrays, hint: 'Light shafts toward the centre' },
];

const STORE_KEY = 'drift.panel.v1';

interface Stored {
  sections?: Record<string, boolean>;
}

function load(): Stored {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Stored;
  } catch {
    return {};
  }
}
function save(s: Stored): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: preferences just won't persist */
  }
}

const decimals = (step: number) => (step >= 1 ? 0 : Math.max(0, Math.ceil(-Math.log10(step))));
const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, '0');

export class Panel {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private collapsed: boolean;
  private hidden = false;
  private stored = load();
  private syncers: (() => void)[] = [];
  private toastEl: HTMLElement;
  private toastTimer = 0;
  private uid = 0;

  constructor(
    host: HTMLElement,
    private config: Config,
    private actions: PanelActions,
    opts: { collapsed: boolean; note?: string },
  ) {
    this.collapsed = opts.collapsed;
    this.el = document.createElement('aside');
    this.el.className = 'panel';
    this.el.setAttribute('aria-label', 'Fluid controls');
    this.el.innerHTML = this.template(opts.note);
    host.appendChild(this.el);
    this.body = this.el.querySelector('.panel-body')!;

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast';
    this.toastEl.setAttribute('role', 'status');
    this.toastEl.setAttribute('aria-live', 'polite');
    host.appendChild(this.toastEl);

    this.bindHeader();
    this.bindSegmented('quality', 'dyeResolution');
    this.bindSegmented('sim', 'simResolution');
    this.bindEffects();
    [...FLUID, ...BRUSH, ...LIGHT].forEach((d) => this.bindSlider(d));
    this.bindSwitch('colorful');
    this.bindSwitch('transparent');
    this.bindBackground();
    this.bindSections();
    this.el.querySelector<HTMLButtonElement>('[data-act="save"]')!.addEventListener('click', () => actions.capture());

    this.applyCollapsed();
    this.refresh();
  }

  // ------------------------------------------------------------ markup

  private template(note?: string): string {
    const seg = (name: string, label: string, items: { value: number; label: string }[], hint: string) => `
      <div class="row row-seg">
        <span class="label" id="lbl-${name}" data-tip="${hint}">${label}</span>
        <div class="segmented" role="radiogroup" aria-labelledby="lbl-${name}" data-seg="${name}">
          ${items
            .map((i) => `<button type="button" role="radio" data-value="${i.value}" aria-label="${label} ${i.label}${i.label === String(i.value) ? '' : ` (${i.value} px)`}">${i.label}</button>`)
            .join('')}
        </div>
      </div>`;

    const section = (id: string, title: string, inner: string, open: boolean) => `
      <section class="section" data-section="${id}">
        <h3><button type="button" class="section-toggle" aria-expanded="${open}" aria-controls="sec-${id}">
          <span class="chev">${icons.chevronRight}</span><span>${title}</span><span class="section-summary" data-summary="${id}"></span>
        </button></h3>
        <div class="section-body" id="sec-${id}" ${open ? '' : 'hidden'}>${inner}</div>
      </section>`;

    const open = (id: string, dflt: boolean) => this.stored.sections?.[id] ?? dflt;

    return `
      <header class="panel-head">
        <div class="brand" aria-hidden="true">
          <span class="brand-mark"></span><span class="brand-name">Drift</span>
          <span class="badge" data-badge>Paused</span>
        </div>
        <div class="tools" role="toolbar" aria-label="Quick actions">
          <button type="button" class="icon-btn" data-act="pause" aria-pressed="false" aria-keyshortcuts="P" aria-label="Pause simulation" data-tip="Pause  ·  P">${icons.pause}</button>
          <button type="button" class="icon-btn" data-act="random" aria-keyshortcuts="Space" aria-label="Random splats" data-tip="Random splats  ·  Space">${icons.sparkle}</button>
          <button type="button" class="icon-btn" data-act="capture" aria-label="Save PNG" data-tip="Save PNG">${icons.camera}</button>
          <span class="divider" aria-hidden="true"></span>
          <button type="button" class="icon-btn" data-act="collapse" aria-expanded="true" aria-controls="panel-body" aria-label="Collapse controls" data-tip="Collapse">${icons.chevronDown}</button>
        </div>
      </header>
      <div class="panel-body" id="panel-body">
        <div class="group">
          ${seg('quality', 'Quality', QUALITY, 'Dye resolution (short edge)')}
          ${seg('sim', 'Sim resolution', SIM.map((v) => ({ value: v, label: String(v) })), 'Velocity grid resolution (short edge)')}
        </div>
        <div class="effects" role="group" aria-label="Lighting effects">
          ${EFFECTS.map(
            (e) => `<button type="button" class="chip" data-effect="${e.key}" role="switch" aria-checked="false" data-tip="${e.hint}">
              <span class="chip-icon">${e.icon}</span><span class="chip-label">${e.label}</span><span class="chip-state" aria-hidden="true"></span>
            </button>`,
          ).join('')}
        </div>
        ${section('fluid', 'Fluid', FLUID.map((d) => this.sliderMarkup(d)).join(''), open('fluid', true))}
        ${section(
          'brush',
          'Brush',
          BRUSH.map((d) => this.sliderMarkup(d)).join('') + this.switchMarkup('colorful', 'Colorful', 'Cycle hue while drawing'),
          open('brush', true),
        )}
        ${section('light', 'Lighting', LIGHT.map((d) => this.sliderMarkup(d)).join(''), open('light', false))}
        ${section(
          'capture',
          'Capture',
          `<div class="row row-color">
             <label class="label" for="bg-color">Background</label>
             <div class="color-field">
               <input type="color" id="bg-color" data-bg aria-label="Background colour" />
               <span class="color-hex" data-bg-hex></span>
             </div>
           </div>
           ${this.switchMarkup('transparent', 'Transparent', 'Preview and export with alpha')}
           <button type="button" class="btn-primary" data-act="save">${icons.download}<span>Save PNG</span><span class="btn-meta">512 px</span></button>`,
          open('capture', false),
        )}
        ${note ? `<p class="note" role="note">${note}</p>` : ''}
        <footer class="panel-foot" aria-label="Keyboard shortcuts">
          <span><kbd>Space</kbd> splats</span><span><kbd>P</kbd> pause</span><span><kbd>H</kbd> hide</span>
        </footer>
      </div>`;
  }

  private sliderMarkup(d: SliderDef): string {
    const id = `s-${d.key}-${this.uid++}`;
    return `
      <div class="row row-slider" data-slider="${d.key}" ${d.requires ? `data-requires="${d.requires}"` : ''}>
        <label class="label" for="${id}" data-tip="${d.hint}">${d.label}</label>
        <input type="range" id="${id}" min="${d.min}" max="${d.max}" step="${d.step}" />
        <input type="number" class="num" min="${d.min}" max="${d.max}" step="${d.step}" aria-label="${d.label} value" inputmode="decimal" />
      </div>`;
  }

  private switchMarkup(key: BoolKey, label: string, hint: string): string {
    return `
      <div class="row row-switch">
        <span class="label" id="lbl-${key}" data-tip="${hint}">${label}</span>
        <button type="button" class="switch" role="switch" aria-checked="false" aria-labelledby="lbl-${key}" data-switch="${key}"><span class="knob"></span></button>
      </div>`;
  }

  // ------------------------------------------------------------ bindings

  private bindHeader(): void {
    const q = (a: string) => this.el.querySelector<HTMLButtonElement>(`[data-act="${a}"]`)!;
    q('pause').addEventListener('click', () => this.actions.togglePause());
    q('random').addEventListener('click', () => this.actions.randomSplats());
    q('capture').addEventListener('click', () => this.actions.capture());
    q('collapse').addEventListener('click', () => {
      this.collapsed = !this.collapsed;
      this.applyCollapsed();
    });

    const pause = q('pause');
    const badge = this.el.querySelector<HTMLElement>('[data-badge]')!;
    this.syncers.push(() => {
      const p = this.config.paused;
      pause.setAttribute('aria-pressed', String(p));
      pause.setAttribute('aria-label', p ? 'Resume simulation' : 'Pause simulation');
      pause.dataset.tip = p ? 'Resume  ·  P' : 'Pause  ·  P';
      pause.innerHTML = p ? icons.play : icons.pause;
      badge.classList.toggle('on', p);
    });
  }

  private bindSegmented(name: string, key: 'dyeResolution' | 'simResolution'): void {
    const group = this.el.querySelector<HTMLElement>(`[data-seg="${name}"]`)!;
    const buttons = [...group.querySelectorAll<HTMLButtonElement>('button')];
    const select = (b: HTMLButtonElement) => {
      const v = Number(b.dataset.value);
      if (this.config[key] !== v) {
        this.config[key] = v;
        this.actions.changed(key);
      }
      this.refresh();
    };
    buttons.forEach((b, i) => {
      b.addEventListener('click', () => select(b));
      b.addEventListener('keydown', (e) => {
        const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        const next = buttons[(i + dir + buttons.length) % buttons.length];
        next.focus();
        select(next);
      });
    });
    this.syncers.push(() => {
      buttons.forEach((b) => {
        const on = Number(b.dataset.value) === this.config[key];
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      });
    });
  }

  private bindEffects(): void {
    this.el.querySelectorAll<HTMLButtonElement>('[data-effect]').forEach((b) => {
      const key = b.dataset.effect as BoolKey;
      b.addEventListener('click', () => {
        (this.config[key] as boolean) = !this.config[key];
        this.actions.changed(key);
        this.refresh();
      });
      this.syncers.push(() => b.setAttribute('aria-checked', String(this.config[key])));
    });
  }

  private bindSlider(d: SliderDef): void {
    const row = this.el.querySelector<HTMLElement>(`[data-slider="${d.key}"]`)!;
    const range = row.querySelector<HTMLInputElement>('input[type=range]')!;
    const num = row.querySelector<HTMLInputElement>('input.num')!;
    const dp = decimals(d.step);
    const set = (raw: number) => {
      if (!isFinite(raw)) return;
      const v = Math.min(d.max, Math.max(d.min, raw));
      (this.config[d.key] as number) = v;
      this.actions.changed(d.key);
      this.refresh();
    };
    range.addEventListener('input', () => set(Number(range.value)));
    num.addEventListener('change', () => set(Number(num.value)));
    num.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') num.blur();
      if (e.key === 'Escape') {
        num.value = (this.config[d.key] as number).toFixed(dp);
        num.blur();
      }
    });
    this.syncers.push(() => {
      const v = this.config[d.key] as number;
      range.value = String(v);
      range.style.setProperty('--fill', `${((v - d.min) / (d.max - d.min)) * 100}%`);
      if (document.activeElement !== num) num.value = v.toFixed(dp);
      if (d.requires) {
        const active = this.config[d.requires] as boolean;
        row.classList.toggle('inactive', !active);
        row.title = active ? '' : `Turn on ${d.requires === 'bloom' ? 'Bloom' : 'Sunrays'} to see this`;
      }
    });
  }

  private bindSwitch(key: BoolKey): void {
    const b = this.el.querySelector<HTMLButtonElement>(`[data-switch="${key}"]`)!;
    b.addEventListener('click', () => {
      (this.config[key] as boolean) = !this.config[key];
      this.actions.changed(key);
      this.refresh();
    });
    this.syncers.push(() => b.setAttribute('aria-checked', String(this.config[key])));
  }

  private bindBackground(): void {
    const input = this.el.querySelector<HTMLInputElement>('[data-bg]')!;
    const hex = this.el.querySelector<HTMLElement>('[data-bg-hex]')!;
    input.addEventListener('input', () => {
      const v = input.value;
      this.config.backColor = {
        r: parseInt(v.slice(1, 3), 16),
        g: parseInt(v.slice(3, 5), 16),
        b: parseInt(v.slice(5, 7), 16),
      };
      this.actions.changed('backColor');
      this.refresh();
    });
    this.syncers.push(() => {
      const c = this.config.backColor;
      const v = `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
      if (input.value !== v) input.value = v;
      hex.textContent = this.config.transparent ? 'Transparent' : v.toUpperCase();
      input.disabled = this.config.transparent;
    });
  }

  private bindSections(): void {
    this.el.querySelectorAll<HTMLElement>('[data-section]').forEach((sec) => {
      const id = sec.dataset.section!;
      const btn = sec.querySelector<HTMLButtonElement>('.section-toggle')!;
      const body = sec.querySelector<HTMLElement>('.section-body')!;
      btn.addEventListener('click', () => {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', String(open));
        body.hidden = !open;
        this.stored.sections = { ...this.stored.sections, [id]: open };
        save(this.stored);
      });
    });
    // Collapsed sections still summarise their state in the header.
    const sum = (id: string) => this.el.querySelector<HTMLElement>(`[data-summary="${id}"]`)!;
    this.syncers.push(() => {
      const c = this.config;
      sum('fluid').textContent = `vort ${c.curl.toFixed(0)}`;
      sum('brush').textContent = `${c.splatRadius.toFixed(2)}${c.colorful ? ' · colorful' : ''}`;
      sum('light').textContent = c.bloom || c.sunrays ? `bloom ${c.bloomIntensity.toFixed(2)}` : 'off';
      sum('capture').textContent = c.transparent ? 'alpha' : 'opaque';
    });
  }

  // ------------------------------------------------------------ state

  private applyCollapsed(): void {
    const btn = this.el.querySelector<HTMLButtonElement>('[data-act="collapse"]')!;
    this.el.classList.toggle('collapsed', this.collapsed);
    this.body.hidden = this.collapsed;
    btn.setAttribute('aria-expanded', String(!this.collapsed));
    btn.setAttribute('aria-label', this.collapsed ? 'Expand controls' : 'Collapse controls');
    btn.dataset.tip = this.collapsed ? 'Expand' : 'Collapse';
  }

  refresh(): void {
    this.syncers.forEach((s) => s());
  }

  toggleHidden(): void {
    this.hidden = !this.hidden;
    this.el.classList.toggle('is-hidden', this.hidden);
    this.el.inert = this.hidden;
    this.toast(this.hidden ? 'Controls hidden. Press H to show them.' : 'Controls shown');
  }

  toast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), 2200);
  }
}
