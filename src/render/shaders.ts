/**
 * GLSL for the parts of the planet that are drawn on the GPU only: clouds,
 * the atmosphere's glow, the rings and the stars. These are decoration;
 * the planet's shape and colours are computed on the CPU (deterministically)
 * and are what the exports contain.
 */

/** Hash-based 3D value noise and fBm, original to this project. */
export const NOISE_GLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float valueNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm3(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 6; i++) {
    sum += amp * valueNoise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 4.1);
    amp *= 0.5;
  }
  return sum;
}
`;

export const CLOUD_VERTEX = /* glsl */ `
varying vec3 vObject;
varying vec3 vNormalW;
void main() {
  vObject = position;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const CLOUD_FRAGMENT = /* glsl */ `
uniform float uCoverage;
uniform float uOpacity;
uniform float uTime;
uniform float uSeed;
uniform vec3 uSun;
varying vec3 vObject;
varying vec3 vNormalW;
${NOISE_GLSL}
void main() {
  vec3 p = normalize(vObject);
  // Bands of wind: clouds drift faster near the equator.
  float lat = p.y;
  float drift = uTime * (0.018 + 0.012 * (1.0 - abs(lat)));
  vec3 q = vec3(p.x * cos(drift) - p.z * sin(drift), p.y * 1.6, p.x * sin(drift) + p.z * cos(drift));
  float n = fbm3(q * 3.2 + uSeed);
  float threshold = 0.64 - uCoverage * 0.38;
  float density = smoothstep(threshold, threshold + 0.18, n);
  float light = clamp(dot(normalize(vNormalW), uSun), 0.0, 1.0);
  vec3 colour = mix(vec3(0.16, 0.18, 0.24), vec3(1.0), 0.15 + 0.85 * light);
  gl_FragColor = vec4(colour, density * uOpacity);
}
`;

export const ATMOSPHERE_VERTEX = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vWorld;
void main() {
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const ATMOSPHERE_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
uniform vec3 uSun;
varying vec3 vNormalW;
varying vec3 vWorld;
void main() {
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 n = normalize(vNormalW);
  // Rendered on the back faces of a slightly larger sphere: brightest at the limb.
  float rim = pow(clamp(1.0 + dot(view, n), 0.0, 1.0), 2.6);
  float day = smoothstep(-0.35, 0.6, dot(-n, uSun));
  float alpha = rim * uStrength * (0.25 + 0.75 * day);
  gl_FragColor = vec4(uColor * (0.6 + 0.6 * day), alpha);
}
`;

export const RING_VERTEX = /* glsl */ `
varying vec2 vPos;
varying vec3 vWorld;
void main() {
  vPos = position.xy;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const RING_FRAGMENT = /* glsl */ `
uniform float uInner;
uniform float uOuter;
uniform float uOpacity;
uniform float uSeed;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uSun;
uniform vec3 uPlanetCentre;
varying vec2 vPos;
varying vec3 vWorld;
${NOISE_GLSL}
void main() {
  float r = length(vPos);
  float t = (r - uInner) / (uOuter - uInner);
  if (t < 0.0 || t > 1.0) discard;
  float bands = valueNoise(vec3(t * 38.0, uSeed, 0.0)) * 0.6 + valueNoise(vec3(t * 140.0, uSeed + 3.0, 0.0)) * 0.4;
  float gaps = smoothstep(0.12, 0.3, valueNoise(vec3(t * 9.0, uSeed + 7.0, 1.0)));
  float edge = smoothstep(0.0, 0.06, t) * smoothstep(1.0, 0.9, t);
  // The planet's shadow across the rings.
  vec3 toSun = normalize(uSun);
  vec3 rel = vWorld - uPlanetCentre;
  float along = dot(rel, toSun);
  float off = length(rel - along * toSun);
  float shadow = along < 0.0 ? smoothstep(0.95, 1.05, off) : 1.0;
  vec3 colour = mix(uColorA, uColorB, bands) * (0.35 + 0.65 * shadow);
  gl_FragColor = vec4(colour, uOpacity * edge * gaps * (0.35 + 0.65 * bands));
}
`;

export const STAR_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aTwinkle;
uniform float uTime;
uniform float uPixelRatio;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vAlpha = 0.55 + 0.45 * sin(uTime * (0.6 + aTwinkle) + aTwinkle * 40.0);
  gl_PointSize = aSize * uPixelRatio;
  gl_Position = projectionMatrix * mv;
}
`;

export const STAR_FRAGMENT = /* glsl */ `
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(vec3(0.85, 0.9, 1.0), a * vAlpha);
}
`;
