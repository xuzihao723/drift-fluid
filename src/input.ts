import { generateColor, type Color } from './fluid';

export interface PointerState {
  id: number;
  texX: number;
  texY: number;
  prevX: number;
  prevY: number;
  deltaX: number;
  deltaY: number;
  down: boolean;
  moved: boolean;
  color: Color;
}

/**
 * Pointer Events for mouse, pen and multi-touch. Each pointer is tracked by its stable
 * pointerId (fixing the reference's touch-array re-association). Only movement injects:
 * a press records position and colour, and a stationary click leaves the dye unchanged.
 */
export class PointerInput {
  readonly pointers = new Map<number, PointerState>();

  constructor(private canvas: HTMLCanvasElement) {
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('lostpointercapture', this.onUp);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private toTex(e: PointerEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const px = Math.floor((e.clientX - rect.left) * dpr);
    const py = Math.floor((e.clientY - rect.top) * dpr);
    return [px / this.canvas.width, 1 - py / this.canvas.height];
  }

  private onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    // Return keyboard focus to the page so Space / P act on the canvas, not a panel button.
    (document.activeElement as HTMLElement | null)?.blur?.();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best-effort */
    }
    const [x, y] = this.toTex(e);
    this.pointers.set(e.pointerId, {
      id: e.pointerId,
      texX: x,
      texY: y,
      prevX: x,
      prevY: y,
      deltaX: 0,
      deltaY: 0,
      down: true,
      moved: false,
      color: generateColor(),
    });
  };

  private onMove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p || !p.down) return;
    const [x, y] = this.toTex(e);
    p.prevX = p.texX;
    p.prevY = p.texY;
    p.texX = x;
    p.texY = y;
    const aspect = this.canvas.width / this.canvas.height;
    let dx = p.texX - p.prevX;
    let dy = p.texY - p.prevY;
    // Normalise both axes to displacement / long edge.
    if (aspect < 1) dx *= aspect;
    if (aspect > 1) dy /= aspect;
    p.deltaX = dx;
    p.deltaY = dy;
    // Latest qualifying movement wins; it is consumed once per frame.
    if (Math.abs(dx) > 0 || Math.abs(dy) > 0) p.moved = true;
  };

  private onUp = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    p.down = false;
    if (!p.moved) this.pointers.delete(e.pointerId);
  };

  /** Called once per frame: returns pointers with a pending movement, then clears it. */
  consume(): PointerState[] {
    const out: PointerState[] = [];
    for (const [id, p] of this.pointers) {
      if (p.moved) {
        p.moved = false;
        out.push(p);
      }
      if (!p.down && !p.moved) this.pointers.delete(id);
    }
    return out;
  }

  recolor(): void {
    for (const p of this.pointers.values()) p.color = generateColor();
  }

  get activeCount(): number {
    let n = 0;
    for (const p of this.pointers.values()) if (p.down) n++;
    return n;
  }
}
