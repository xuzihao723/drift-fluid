import type { Config } from './config';
import type { GL, GLCaps } from './gl/context';
import { compileShader, Material, Program } from './gl/program';
import * as S from './gl/shaders';
import {
  createDoubleFBO,
  createFBO,
  disposeDoubleFBO,
  disposeFBO,
  type DoubleFBO,
  type FBO,
  type TargetSpec,
} from './gl/targets';

export interface Color {
  r: number;
  g: number;
  b: number;
}

export interface Capture {
  width: number;
  height: number;
  /** Straight (non-premultiplied) RGBA, top row first. */
  data: Uint8ClampedArray;
}

const DITHER_SIZE = 64;

/**
 * GPU fluid solver and renderer. Owns every GL object it creates and releases them in
 * dispose() or when a target is replaced (resize / quality change).
 */
export class Fluid {
  private shaders: WebGLShader[] = [];
  private programs: Program[] = [];
  private buffers: WebGLBuffer[] = [];

  private blurP: Program;
  private copyP: Program;
  private clearP: Program;
  private colorP: Program;
  private checkerP: Program;
  private bloomPrefilterP: Program;
  private bloomBlurP: Program;
  private bloomFinalP: Program;
  private sunraysMaskP: Program;
  private sunraysP: Program;
  private splatP: Program;
  private advectionP: Program;
  private divergenceP: Program;
  private curlP: Program;
  private vorticityP: Program;
  private pressureP: Program;
  private gradientP: Program;
  private displayM: Material;

  dye!: DoubleFBO;
  velocity!: DoubleFBO;
  private divergence!: FBO;
  private curl!: FBO;
  private pressure!: DoubleFBO;
  private bloom!: FBO;
  private bloomChain: FBO[] = [];
  private sunrays!: FBO;
  private sunraysTemp!: FBO;
  private dither: { texture: WebGLTexture; width: number; height: number };

  constructor(
    readonly gl: GL,
    readonly caps: GLCaps,
    readonly config: Config,
    private canvas: HTMLCanvasElement,
  ) {
    const vs = this.shader(gl.VERTEX_SHADER, S.baseVertex);
    const blurVs = this.shader(gl.VERTEX_SHADER, S.blurVertex);
    const fs = (src: string, defines: string[] = []) => this.shader(gl.FRAGMENT_SHADER, src, defines);
    const prog = (v: WebGLShader, f: WebGLShader) => {
      const p = new Program(gl, v, f);
      this.programs.push(p);
      return p;
    };

    this.blurP = prog(blurVs, fs(S.blur));
    this.copyP = prog(vs, fs(S.copy));
    this.clearP = prog(vs, fs(S.clear));
    this.colorP = prog(vs, fs(S.color));
    this.checkerP = prog(vs, fs(S.checkerboard));
    this.bloomPrefilterP = prog(vs, fs(S.bloomPrefilter));
    this.bloomBlurP = prog(vs, fs(S.bloomBlur));
    this.bloomFinalP = prog(vs, fs(S.bloomFinal));
    this.sunraysMaskP = prog(vs, fs(S.sunraysMask));
    this.sunraysP = prog(vs, fs(S.sunrays));
    this.splatP = prog(vs, fs(S.splat));
    this.advectionP = prog(vs, fs(S.advection, caps.supportLinearFiltering ? [] : ['MANUAL_FILTERING']));
    this.divergenceP = prog(vs, fs(S.divergence));
    this.curlP = prog(vs, fs(S.curl));
    this.vorticityP = prog(vs, fs(S.vorticity));
    this.pressureP = prog(vs, fs(S.pressure));
    this.gradientP = prog(vs, fs(S.gradientSubtract));
    this.displayM = new Material(gl, vs, S.display);

    this.initQuad();
    this.dither = this.createDitherTexture();
    this.initFramebuffers();
  }

  // ---------------------------------------------------------------- setup

  private shader(type: number, src: string, defines: string[] = []): WebGLShader {
    const s = compileShader(this.gl, type, src, defines);
    this.shaders.push(s);
    return s;
  }

  private initQuad(): void {
    const gl = this.gl;
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    this.buffers.push(vbo, ibo);
  }

  /** Tiled 64x64 noise used to dither the Bloom term by about +/-1/255. */
  private createDitherTexture() {
    const gl = this.gl;
    const n = DITHER_SIZE;
    const px = new Uint8Array(n * n * 3);
    let seed = 0x9e3779b9;
    for (let i = 0; i < n * n; i++) {
      // xorshift32: deterministic, cheap, and good enough for dithering.
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const v = (seed >>> 0) & 0xff;
      px[i * 3] = px[i * 3 + 1] = px[i * 3 + 2] = v;
    }
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, n, n, 0, gl.RGB, gl.UNSIGNED_BYTE, px);
    return { texture, width: n, height: n };
  }

  private spec(kind: 'rgba' | 'rg' | 'r', linear: boolean): TargetSpec {
    const f = kind === 'rgba' ? this.caps.formatRGBA : kind === 'rg' ? this.caps.formatRG : this.caps.formatR;
    const filter = linear && this.caps.supportLinearFiltering ? this.gl.LINEAR : this.gl.NEAREST;
    return { internalFormat: f.internalFormat, format: f.format, type: this.caps.halfFloatTexType, filter };
  }

  /** Short-edge resolution -> target size that keeps the drawing buffer's aspect ratio. */
  resolution(shortEdge: number): { width: number; height: number } {
    const gl = this.gl;
    let aspect = gl.drawingBufferWidth / gl.drawingBufferHeight;
    if (!isFinite(aspect) || aspect <= 0) aspect = 1;
    if (aspect < 1) aspect = 1 / aspect;
    const min = Math.round(shortEdge);
    const max = Math.round(shortEdge * aspect);
    return gl.drawingBufferWidth > gl.drawingBufferHeight ? { width: max, height: min } : { width: min, height: max };
  }

  /**
   * (Re)allocate render targets for the current canvas size and config.
   * Velocity and dye content is carried across in UV space; everything else is fresh.
   */
  initFramebuffers(): void {
    const gl = this.gl;
    const sim = this.resolution(this.config.simResolution);
    const dyeRes = this.resolution(this.config.dyeResolution);
    const rgba = this.spec('rgba', true);
    const rg = this.spec('rg', true);
    const r = this.spec('r', false);

    this.dye = this.dye ? this.resizeDouble(this.dye, dyeRes.width, dyeRes.height, rgba) : createDoubleFBO(gl, dyeRes.width, dyeRes.height, rgba);
    this.velocity = this.velocity ? this.resizeDouble(this.velocity, sim.width, sim.height, rg) : createDoubleFBO(gl, sim.width, sim.height, rg);

    disposeFBO(gl, this.divergence);
    disposeFBO(gl, this.curl);
    disposeDoubleFBO(gl, this.pressure);
    this.divergence = createFBO(gl, sim.width, sim.height, r);
    this.curl = createFBO(gl, sim.width, sim.height, r);
    this.pressure = createDoubleFBO(gl, sim.width, sim.height, r);

    this.initBloom();
    this.initSunrays();
  }

  private initBloom(): void {
    const gl = this.gl;
    const res = this.resolution(this.config.bloomResolution);
    const spec = this.spec('rgba', true);
    disposeFBO(gl, this.bloom);
    this.bloomChain.forEach((f) => disposeFBO(gl, f));
    this.bloom = createFBO(gl, res.width, res.height, spec);
    this.bloomChain = [];
    for (let i = 0; i < this.config.bloomIterations; i++) {
      const w = res.width >> (i + 1);
      const h = res.height >> (i + 1);
      if (w < 2 || h < 2) break;
      this.bloomChain.push(createFBO(gl, w, h, spec));
    }
  }

  private initSunrays(): void {
    const gl = this.gl;
    const res = this.resolution(this.config.sunraysResolution);
    const spec = this.spec('r', true);
    disposeFBO(gl, this.sunrays);
    disposeFBO(gl, this.sunraysTemp);
    this.sunrays = createFBO(gl, res.width, res.height, spec);
    this.sunraysTemp = createFBO(gl, res.width, res.height, spec);
  }

  private resizeDouble(target: DoubleFBO, w: number, h: number, spec: TargetSpec): DoubleFBO {
    if (target.width === w && target.height === h) return target;
    const gl = this.gl;
    const read = createFBO(gl, w, h, spec);
    gl.disable(gl.BLEND);
    this.copyP.bind();
    gl.uniform2f(this.copyP.uniforms.texelSize ?? null, 1 / w, 1 / h);
    gl.uniform1i(this.copyP.uniforms.uTexture, target.read.attach(0));
    gl.viewport(0, 0, w, h);
    this.blit(read.fbo);
    disposeDoubleFBO(gl, target);
    let a = read;
    let b = createFBO(gl, w, h, spec);
    return {
      width: w,
      height: h,
      texelSizeX: 1 / w,
      texelSizeY: 1 / h,
      get read() { return a; },
      set read(v: FBO) { a = v; },
      get write() { return b; },
      set write(v: FBO) { b = v; },
      swap() { const t = a; a = b; b = t; },
    };
  }

  // ---------------------------------------------------------------- frame

  private blit(target: WebGLFramebuffer | null): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  }

  /** One solver step, in the reference's exact pass order. */
  step(dt: number): void {
    const gl = this.gl;
    const c = this.config;
    const v = this.velocity;
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, v.width, v.height);

    // 1. curl
    this.curlP.bind();
    gl.uniform2f(this.curlP.uniforms.texelSize, v.texelSizeX, v.texelSizeY);
    gl.uniform1i(this.curlP.uniforms.uVelocity, v.read.attach(0));
    this.blit(this.curl.fbo);

    // 2. vorticity confinement
    this.vorticityP.bind();
    gl.uniform2f(this.vorticityP.uniforms.texelSize, v.texelSizeX, v.texelSizeY);
    gl.uniform1i(this.vorticityP.uniforms.uVelocity, v.read.attach(0));
    gl.uniform1i(this.vorticityP.uniforms.uCurl, this.curl.attach(1));
    gl.uniform1f(this.vorticityP.uniforms.curl, c.curl);
    gl.uniform1f(this.vorticityP.uniforms.dt, dt);
    this.blit(v.write.fbo);
    v.swap();

    // 3. divergence
    this.divergenceP.bind();
    gl.uniform2f(this.divergenceP.uniforms.texelSize, v.texelSizeX, v.texelSizeY);
    gl.uniform1i(this.divergenceP.uniforms.uVelocity, v.read.attach(0));
    this.blit(this.divergence.fbo);

    // 4. retain a fraction of last frame's pressure as the Jacobi seed
    this.clearP.bind();
    gl.uniform1i(this.clearP.uniforms.uTexture, this.pressure.read.attach(0));
    gl.uniform1f(this.clearP.uniforms.value, c.pressure);
    this.blit(this.pressure.write.fbo);
    this.pressure.swap();

    // 5. Jacobi pressure solve
    this.pressureP.bind();
    gl.uniform2f(this.pressureP.uniforms.texelSize, v.texelSizeX, v.texelSizeY);
    gl.uniform1i(this.pressureP.uniforms.uDivergence, this.divergence.attach(0));
    for (let i = 0; i < c.pressureIterations; i++) {
      gl.uniform1i(this.pressureP.uniforms.uPressure, this.pressure.read.attach(1));
      this.blit(this.pressure.write.fbo);
      this.pressure.swap();
    }

    // 6. projection: subtract pressure gradient
    this.gradientP.bind();
    gl.uniform2f(this.gradientP.uniforms.texelSize, v.texelSizeX, v.texelSizeY);
    gl.uniform1i(this.gradientP.uniforms.uPressure, this.pressure.read.attach(0));
    gl.uniform1i(this.gradientP.uniforms.uVelocity, v.read.attach(1));
    this.blit(v.write.fbo);
    v.swap();

    // 7. advect velocity, then dye with the updated velocity
    const a = this.advectionP;
    a.bind();
    gl.uniform2f(a.uniforms.texelSize, v.texelSizeX, v.texelSizeY);
    if (!this.caps.supportLinearFiltering) gl.uniform2f(a.uniforms.dyeTexelSize, v.texelSizeX, v.texelSizeY);
    const velId = v.read.attach(0);
    gl.uniform1i(a.uniforms.uVelocity, velId);
    gl.uniform1i(a.uniforms.uSource, velId);
    gl.uniform1f(a.uniforms.dt, dt);
    gl.uniform1f(a.uniforms.dissipation, c.velocityDissipation);
    this.blit(v.write.fbo);
    v.swap();

    gl.viewport(0, 0, this.dye.width, this.dye.height);
    if (!this.caps.supportLinearFiltering) gl.uniform2f(a.uniforms.dyeTexelSize, this.dye.texelSizeX, this.dye.texelSizeY);
    gl.uniform1i(a.uniforms.uVelocity, v.read.attach(0));
    gl.uniform1i(a.uniforms.uSource, this.dye.read.attach(1));
    gl.uniform1f(a.uniforms.dissipation, c.densityDissipation);
    this.blit(this.dye.write.fbo);
    this.dye.swap();
  }

  /** Composite to the screen (target = null) or into an offscreen target for export. */
  render(target: FBO | null): void {
    const gl = this.gl;
    const c = this.config;
    if (c.bloom) this.applyBloom(this.dye.read, this.bloom);
    if (c.sunrays) {
      this.applySunrays(this.dye.read, this.dye.write, this.sunrays);
      this.blurPass(this.sunrays, this.sunraysTemp, 1);
    }

    if (target === null || !c.transparent) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.BLEND);
    } else {
      gl.disable(gl.BLEND);
    }

    const width = target === null ? gl.drawingBufferWidth : target.width;
    const height = target === null ? gl.drawingBufferHeight : target.height;
    gl.viewport(0, 0, width, height);
    const fbo = target === null ? null : target.fbo;

    if (!c.transparent) {
      this.colorP.bind();
      gl.uniform4f(this.colorP.uniforms.color, c.backColor.r / 255, c.backColor.g / 255, c.backColor.b / 255, 1);
      this.blit(fbo);
    }
    if (target === null && c.transparent) {
      this.checkerP.bind();
      gl.uniform1f(this.checkerP.uniforms.aspectRatio, this.canvas.width / this.canvas.height);
      this.blit(fbo);
    }
    this.drawDisplay(fbo, width, height);
  }

  private drawDisplay(fbo: WebGLFramebuffer | null, width: number, height: number): void {
    const gl = this.gl;
    const c = this.config;
    const defines: string[] = [];
    if (c.shading) defines.push('SHADING');
    if (c.bloom) defines.push('BLOOM');
    if (c.sunrays) defines.push('SUNRAYS');
    const p = this.displayM.use(defines);
    const u = p.uniforms;
    if (c.shading) gl.uniform2f(u.texelSize, 1 / width, 1 / height);
    gl.uniform1i(u.uTexture, this.dye.read.attach(0));
    if (c.bloom) {
      gl.uniform1i(u.uBloom, this.bloom.attach(1));
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.dither.texture);
      gl.uniform1i(u.uDithering, 2);
      gl.uniform2f(u.ditherScale, width / this.dither.width, height / this.dither.height);
    }
    if (c.sunrays) gl.uniform1i(u.uSunrays, this.sunrays.attach(3));
    this.blit(fbo);
  }

  private applyBloom(source: FBO, destination: FBO): void {
    if (this.bloomChain.length < 2) return;
    const gl = this.gl;
    const c = this.config;
    let last = destination;

    gl.disable(gl.BLEND);
    this.bloomPrefilterP.bind();
    const knee = c.bloomThreshold * c.bloomSoftKnee + 0.0001;
    gl.uniform3f(this.bloomPrefilterP.uniforms.curve, c.bloomThreshold - knee, knee * 2, 0.25 / knee);
    gl.uniform1f(this.bloomPrefilterP.uniforms.threshold, c.bloomThreshold);
    gl.uniform1i(this.bloomPrefilterP.uniforms.uTexture, source.attach(0));
    gl.viewport(0, 0, last.width, last.height);
    this.blit(last.fbo);

    this.bloomBlurP.bind();
    for (const dest of this.bloomChain) {
      gl.uniform2f(this.bloomBlurP.uniforms.texelSize, last.texelSizeX, last.texelSizeY);
      gl.uniform1i(this.bloomBlurP.uniforms.uTexture, last.attach(0));
      gl.viewport(0, 0, dest.width, dest.height);
      this.blit(dest.fbo);
      last = dest;
    }

    gl.blendFunc(gl.ONE, gl.ONE);
    gl.enable(gl.BLEND);
    for (let i = this.bloomChain.length - 2; i >= 0; i--) {
      const base = this.bloomChain[i];
      gl.uniform2f(this.bloomBlurP.uniforms.texelSize, last.texelSizeX, last.texelSizeY);
      gl.uniform1i(this.bloomBlurP.uniforms.uTexture, last.attach(0));
      gl.viewport(0, 0, base.width, base.height);
      this.blit(base.fbo);
      last = base;
    }

    gl.disable(gl.BLEND);
    this.bloomFinalP.bind();
    gl.uniform2f(this.bloomFinalP.uniforms.texelSize, last.texelSizeX, last.texelSizeY);
    gl.uniform1i(this.bloomFinalP.uniforms.uTexture, last.attach(0));
    gl.uniform1f(this.bloomFinalP.uniforms.intensity, c.bloomIntensity);
    gl.viewport(0, 0, destination.width, destination.height);
    this.blit(destination.fbo);
  }

  private applySunrays(source: FBO, mask: FBO, destination: FBO): void {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    this.sunraysMaskP.bind();
    gl.uniform1i(this.sunraysMaskP.uniforms.uTexture, source.attach(0));
    gl.viewport(0, 0, mask.width, mask.height);
    this.blit(mask.fbo);

    this.sunraysP.bind();
    gl.uniform1f(this.sunraysP.uniforms.weight, this.config.sunraysWeight);
    gl.uniform1i(this.sunraysP.uniforms.uTexture, mask.attach(0));
    gl.viewport(0, 0, destination.width, destination.height);
    this.blit(destination.fbo);
  }

  private blurPass(target: FBO, temp: FBO, iterations: number): void {
    const gl = this.gl;
    this.blurP.bind();
    for (let i = 0; i < iterations; i++) {
      gl.uniform2f(this.blurP.uniforms.texelSize, target.texelSizeX, 0);
      gl.uniform1i(this.blurP.uniforms.uTexture, target.attach(0));
      this.blit(temp.fbo);
      gl.uniform2f(this.blurP.uniforms.texelSize, 0, target.texelSizeY);
      gl.uniform1i(this.blurP.uniforms.uTexture, temp.attach(0));
      this.blit(target.fbo);
    }
  }

  // ---------------------------------------------------------------- input

  splat(x: number, y: number, dx: number, dy: number, color: Color): void {
    const gl = this.gl;
    const aspect = this.canvas.width / this.canvas.height;
    let radius = this.config.splatRadius / 100;
    if (aspect > 1) radius *= aspect;

    gl.disable(gl.BLEND);
    gl.viewport(0, 0, this.velocity.width, this.velocity.height);
    this.splatP.bind();
    const u = this.splatP.uniforms;
    gl.uniform1i(u.uTarget, this.velocity.read.attach(0));
    gl.uniform1f(u.aspectRatio, aspect);
    gl.uniform2f(u.point, x, y);
    gl.uniform3f(u.color, dx, dy, 0);
    gl.uniform1f(u.radius, radius);
    this.blit(this.velocity.write.fbo);
    this.velocity.swap();

    gl.viewport(0, 0, this.dye.width, this.dye.height);
    gl.uniform1i(u.uTarget, this.dye.read.attach(0));
    gl.uniform3f(u.color, color.r, color.g, color.b);
    this.blit(this.dye.write.fbo);
    this.dye.swap();
  }

  multipleSplats(amount: number): void {
    for (let i = 0; i < amount; i++) {
      const color = generateColor();
      color.r *= 10;
      color.g *= 10;
      color.b *= 10;
      this.splat(Math.random(), Math.random(), 1000 * (Math.random() - 0.5), 1000 * (Math.random() - 0.5), color);
    }
  }

  // ---------------------------------------------------------------- export

  /**
   * Render the fluid (no UI, no checkerboard) at a `captureResolution` short edge.
   * Rendered into an RGBA8 target, so values are clamped to [0,1] exactly like the
   * reference's clamp01 step, and readPixels works on WebGL 1 too.
   */
  capture(): Capture {
    const gl = this.gl;
    const { width, height } = this.resolution(this.config.captureResolution);
    const target = createFBO(gl, width, height, {
      internalFormat: gl.RGBA,
      format: gl.RGBA,
      type: gl.UNSIGNED_BYTE,
      filter: gl.NEAREST,
    });
    this.render(target);
    const raw = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    disposeFBO(gl, target);

    // GL rows start at the bottom; flip, and convert premultiplied colour to straight alpha
    // so the PNG composites the same way the canvas does (ONE, ONE_MINUS_SRC_ALPHA).
    const out = new Uint8ClampedArray(raw.length);
    const row = width * 4;
    for (let y = 0; y < height; y++) {
      const src = (height - 1 - y) * row;
      const dst = y * row;
      for (let x = 0; x < row; x += 4) {
        const a = raw[src + x + 3];
        if (a === 255 || a === 0) {
          out[dst + x] = raw[src + x];
          out[dst + x + 1] = raw[src + x + 1];
          out[dst + x + 2] = raw[src + x + 2];
        } else {
          const k = 255 / a;
          out[dst + x] = raw[src + x] * k;
          out[dst + x + 1] = raw[src + x + 1] * k;
          out[dst + x + 2] = raw[src + x + 2] * k;
        }
        out[dst + x + 3] = a;
      }
    }
    return { width, height, data: out };
  }

  // ---------------------------------------------------------------- teardown

  dispose(): void {
    const gl = this.gl;
    disposeDoubleFBO(gl, this.dye);
    disposeDoubleFBO(gl, this.velocity);
    disposeDoubleFBO(gl, this.pressure);
    disposeFBO(gl, this.divergence);
    disposeFBO(gl, this.curl);
    disposeFBO(gl, this.bloom);
    this.bloomChain.forEach((f) => disposeFBO(gl, f));
    disposeFBO(gl, this.sunrays);
    disposeFBO(gl, this.sunraysTemp);
    gl.deleteTexture(this.dither.texture);
    this.displayM.dispose();
    this.programs.forEach((p) => p.dispose());
    this.shaders.forEach((s) => gl.deleteShader(s));
    this.buffers.forEach((b) => gl.deleteBuffer(b));
  }

  /** Sizes of the main targets, for diagnostics and verification. */
  describeTargets() {
    return {
      velocity: [this.velocity.width, this.velocity.height],
      dye: [this.dye.width, this.dye.height],
      bloom: [this.bloom.width, this.bloom.height],
      sunrays: [this.sunrays.width, this.sunrays.height],
    };
  }
}

export function generateColor(): Color {
  const c = hsvToRgb(Math.random(), 1, 1);
  c.r *= 0.15;
  c.g *= 0.15;
  c.b *= 0.15;
  return c;
}

function hsvToRgb(h: number, s: number, v: number): Color {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0: return { r: v, g: t, b: p };
    case 1: return { r: q, g: v, b: p };
    case 2: return { r: p, g: v, b: t };
    case 3: return { r: p, g: q, b: v };
    case 4: return { r: t, g: p, b: v };
    default: return { r: v, g: p, b: q };
  }
}
