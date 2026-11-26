import type { GL } from './context';

export interface FBO {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
  width: number;
  height: number;
  texelSizeX: number;
  texelSizeY: number;
  attach(unit: number): number;
}

export interface DoubleFBO {
  width: number;
  height: number;
  texelSizeX: number;
  texelSizeY: number;
  read: FBO;
  write: FBO;
  swap(): void;
}

export interface TargetSpec {
  internalFormat: number;
  format: number;
  type: number;
  filter: number;
}

export function createFBO(gl: GL, w: number, h: number, spec: TargetSpec): FBO {
  gl.activeTexture(gl.TEXTURE0);
  const texture = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, spec.filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, spec.filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, spec.internalFormat, w, h, 0, spec.format, spec.type, null);

  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);

  return {
    texture,
    fbo,
    width: w,
    height: h,
    texelSizeX: 1 / w,
    texelSizeY: 1 / h,
    attach(unit: number) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      return unit;
    },
  };
}

export function disposeFBO(gl: GL, target: FBO | null | undefined): void {
  if (!target) return;
  gl.deleteFramebuffer(target.fbo);
  gl.deleteTexture(target.texture);
}

export function createDoubleFBO(gl: GL, w: number, h: number, spec: TargetSpec): DoubleFBO {
  let a = createFBO(gl, w, h, spec);
  let b = createFBO(gl, w, h, spec);
  return {
    width: w,
    height: h,
    texelSizeX: a.texelSizeX,
    texelSizeY: a.texelSizeY,
    get read() {
      return a;
    },
    set read(v: FBO) {
      a = v;
    },
    get write() {
      return b;
    },
    set write(v: FBO) {
      b = v;
    },
    swap() {
      const t = a;
      a = b;
      b = t;
    },
  };
}

export function disposeDoubleFBO(gl: GL, target: DoubleFBO | null | undefined): void {
  if (!target) return;
  disposeFBO(gl, target.read);
  disposeFBO(gl, target.write);
}
