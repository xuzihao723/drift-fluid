export type GL = WebGLRenderingContext | WebGL2RenderingContext;

export interface TexFormat {
  internalFormat: number;
  format: number;
}

export interface GLCaps {
  isWebGL2: boolean;
  formatRGBA: TexFormat;
  formatRG: TexFormat;
  formatR: TexFormat;
  halfFloatTexType: number;
  supportLinearFiltering: boolean;
}

export interface ContextOptions {
  /** Testing aid: skip WebGL 2 and use the WebGL 1 path. */
  forceWebGL1?: boolean;
  /** Testing aid: behave as if float linear filtering is unavailable. */
  forceNoLinear?: boolean;
  /** Testing aid: behave as if half-float render targets are unavailable. */
  forceNoFloatTargets?: boolean;
}

export type ContextResult = { gl: GL; caps: GLCaps } | { error: string; detail: string };

const ATTRS: WebGLContextAttributes = {
  alpha: true,
  depth: false,
  stencil: false,
  antialias: false,
  preserveDrawingBuffer: false,
};

export function createContext(canvas: HTMLCanvasElement, opts: ContextOptions = {}): ContextResult {
  let gl: GL | null = null;
  if (!opts.forceWebGL1) gl = canvas.getContext('webgl2', ATTRS) as WebGL2RenderingContext | null;
  const isWebGL2 = !!gl;
  if (!gl) {
    gl =
      (canvas.getContext('webgl', ATTRS) as WebGLRenderingContext | null) ??
      (canvas.getContext('experimental-webgl', ATTRS) as WebGLRenderingContext | null);
  }
  if (!gl) {
    return {
      error: 'WebGL is not available',
      detail: 'This browser or device did not provide a WebGL context. Try enabling hardware acceleration or using a current browser.',
    };
  }

  let halfFloatTexType: number;
  let supportLinearFiltering: boolean;
  if (isWebGL2) {
    const gl2 = gl as WebGL2RenderingContext;
    gl2.getExtension('EXT_color_buffer_float');
    gl2.getExtension('EXT_color_buffer_half_float');
    supportLinearFiltering = !!gl2.getExtension('OES_texture_float_linear');
    halfFloatTexType = gl2.HALF_FLOAT;
  } else {
    const half = gl.getExtension('OES_texture_half_float');
    if (!half) {
      return {
        error: 'Half-float textures are unavailable',
        detail: 'Drift needs OES_texture_half_float on WebGL 1 to store velocity and dye. This GPU or browser does not expose it.',
      };
    }
    gl.getExtension('EXT_color_buffer_half_float');
    supportLinearFiltering = !!gl.getExtension('OES_texture_half_float_linear');
    halfFloatTexType = half.HALF_FLOAT_OES;
  }
  if (opts.forceNoLinear) supportLinearFiltering = false;

  let formatRGBA: TexFormat | null;
  let formatRG: TexFormat | null;
  let formatR: TexFormat | null;
  if (isWebGL2) {
    const g = gl as WebGL2RenderingContext;
    formatRGBA = supportedFormat(g, g.RGBA16F, g.RGBA, halfFloatTexType);
    formatRG = supportedFormat(g, g.RG16F, g.RG, halfFloatTexType);
    formatR = supportedFormat(g, g.R16F, g.RED, halfFloatTexType);
  } else {
    formatRGBA = supportedFormat(gl, gl.RGBA, gl.RGBA, halfFloatTexType);
    formatRG = formatRGBA;
    formatR = formatRGBA;
  }

  if (opts.forceNoFloatTargets) formatRGBA = null;

  if (!formatRGBA || !formatRG || !formatR) {
    return {
      error: 'Required render targets are unavailable',
      detail: `This ${isWebGL2 ? 'WebGL 2' : 'WebGL 1'} context cannot render into half-float textures, which the fluid solver needs for velocity, pressure and dye.`,
    };
  }

  return {
    gl,
    caps: { isWebGL2, formatRGBA, formatRG, formatR, halfFloatTexType, supportLinearFiltering },
  };
}

function supportedFormat(gl: GL, internalFormat: number, format: number, type: number): TexFormat | null {
  if (!canRenderTo(gl, internalFormat, format, type)) {
    if ('RG16F' in gl) {
      const g = gl as WebGL2RenderingContext;
      if (internalFormat === g.R16F) return supportedFormat(gl, g.RG16F, g.RG, type);
      if (internalFormat === g.RG16F) return supportedFormat(gl, g.RGBA16F, g.RGBA, type);
    }
    return null;
  }
  return { internalFormat, format };
}

function canRenderTo(gl: GL, internalFormat: number, format: number, type: number): boolean {
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 4, 4, 0, format, type, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.deleteFramebuffer(fbo);
  gl.deleteTexture(tex);
  return ok;
}
