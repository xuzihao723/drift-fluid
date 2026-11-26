export interface RGB255 {
  r: number;
  g: number;
  b: number;
}

/** Runtime parameters. Defaults and ranges follow the reference build's behaviour. */
export interface Config {
  simResolution: number; // short edge of velocity / pressure / curl / divergence
  dyeResolution: number; // short edge of the RGB dye field ("quality")
  captureResolution: number; // short edge of exported PNG
  densityDissipation: number;
  velocityDissipation: number;
  pressure: number; // fraction of previous pressure kept as the Jacobi seed
  pressureIterations: number;
  curl: number; // vorticity confinement strength
  splatRadius: number;
  splatForce: number;
  shading: boolean;
  colorful: boolean;
  colorUpdateSpeed: number;
  paused: boolean;
  backColor: RGB255;
  transparent: boolean;
  bloom: boolean;
  bloomIterations: number;
  bloomResolution: number;
  bloomIntensity: number;
  bloomThreshold: number;
  bloomSoftKnee: number;
  sunrays: boolean;
  sunraysResolution: number;
  sunraysWeight: number;
}

export function defaultConfig(): Config {
  return {
    simResolution: 128,
    dyeResolution: 1024,
    captureResolution: 512,
    densityDissipation: 1,
    velocityDissipation: 0.2,
    pressure: 0.8,
    pressureIterations: 20,
    curl: 30,
    splatRadius: 0.25,
    splatForce: 6000,
    shading: true,
    colorful: true,
    colorUpdateSpeed: 10,
    paused: false,
    backColor: { r: 0, g: 0, b: 0 },
    transparent: false,
    bloom: true,
    bloomIterations: 8,
    bloomResolution: 256,
    bloomIntensity: 0.8,
    bloomThreshold: 0.6,
    bloomSoftKnee: 0.7,
    sunrays: true,
    sunraysResolution: 196,
    sunraysWeight: 1.0,
  };
}

export function isMobileDevice(): boolean {
  const ua = navigator.userAgent;
  if (/Mobi|Android|iPhone|iPod|iPad/i.test(ua)) return true;
  // iPadOS reports a desktop Safari UA but exposes multi-touch.
  return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
}
