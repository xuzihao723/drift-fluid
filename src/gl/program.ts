import type { GL } from './context';

export type Uniforms = Record<string, WebGLUniformLocation>;

export function compileShader(gl: GL, type: number, source: string, defines: string[] = []): WebGLShader {
  const header = defines.map((d) => `#define ${d}\n`).join('');
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, header + source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return shader;
}

export class Program {
  readonly program: WebGLProgram;
  readonly uniforms: Uniforms;

  constructor(private gl: GL, vertex: WebGLShader, fragment: WebGLShader) {
    const p = gl.createProgram()!;
    gl.attachShader(p, vertex);
    gl.attachShader(p, fragment);
    gl.bindAttribLocation(p, 0, 'aPosition');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Program link failed: ${gl.getProgramInfoLog(p)}`);
    }
    this.program = p;
    this.uniforms = {};
    const count = (gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number) ?? 0;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(p, i);
      if (!info) continue;
      const loc = gl.getUniformLocation(p, info.name);
      if (loc) this.uniforms[info.name] = loc;
    }
  }

  bind(): void {
    this.gl.useProgram(this.program);
  }

  dispose(): void {
    this.gl.deleteProgram(this.program);
  }
}

/** A fragment shader whose compile-time #defines vary (Shading / Bloom / Sunrays). */
export class Material {
  private cache = new Map<string, { program: Program; fragment: WebGLShader }>();
  active: Program | null = null;

  constructor(private gl: GL, private vertex: WebGLShader, private source: string) {}

  use(defines: string[]): Program {
    const key = defines.join('|');
    let entry = this.cache.get(key);
    if (!entry) {
      const fragment = compileShader(this.gl, this.gl.FRAGMENT_SHADER, this.source, defines);
      entry = { program: new Program(this.gl, this.vertex, fragment), fragment };
      this.cache.set(key, entry);
    }
    this.active = entry.program;
    entry.program.bind();
    return entry.program;
  }

  dispose(): void {
    for (const { program, fragment } of this.cache.values()) {
      program.dispose();
      this.gl.deleteShader(fragment);
    }
    this.cache.clear();
  }
}
