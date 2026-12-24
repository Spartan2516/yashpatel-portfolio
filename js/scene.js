// WebGL2 renderer: background tone, topographic field and one point cloud shared by every chapter.
// It knows nothing about content. main.js hands it a frame description each tick.

import { rng } from './shapes.js';

const HEAD = `#version 300 es
precision highp float;
uniform vec2 uView;      // CSS pixels
uniform float uDpr, uTime;
`;

// Paper grows out of ink as halftone dots anchored to the document. Everything drawn on top
// asks for the tone of its own pixel, so points switch from light to dark exactly at a dot's edge.
const TONE = `
uniform vec2 uSeam[4];   // viewport top and height of each seam, CSS pixels
uniform float uScroll;
float tone(vec2 frag) {
  vec2 p = vec2(frag.x, uView.y - frag.y);
  float t = 0.0;
  for (int i = 0; i < 4; i++) {
    float top = uSeam[i].x, h = uSeam[i].y;
    if (h <= 0.0 || p.y < top) continue;
    if (p.y > top + h) { t = 1.0 - t; continue; }
    const float C = 15.0;
    vec2 q = vec2(p.x, p.y + uScroll) / C;
    float row = floor(q.y);
    vec2 c = vec2(floor(q.x + 0.5 * mod(row, 2.0)) + 0.5 - 0.5 * mod(row, 2.0), row + 0.5);
    float k = clamp((c.y * C - uScroll - top) / h, 0.0, 1.0);
    k = k * k * (3.0 - 2.0 * k);
    float r = k * 0.82, a = smoothstep(r + 0.05, r - 0.05, length(q - c)) * step(0.02, k);
    t = mix(t, 1.0 - t, a);
  }
  return t;
}
const vec3 INK = vec3(0.043, 0.051, 0.063), PAPER = vec3(0.953, 0.953, 0.937);
`;

const BG_VS = `${HEAD}
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const BG_FS = `${HEAD}${TONE}
uniform vec3 uGlow;      // x, y in CSS pixels, radius
out vec4 o;
void main() {
  vec2 f = gl_FragCoord.xy / uDpr;
  float g = exp(-pow(distance(f, vec2(uGlow.x, uView.y - uGlow.y)) / uGlow.z, 2.0) * 2.2);
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) / 255.0;
  o = vec4(mix(INK + vec3(0.050, 0.062, 0.074) * g, PAPER, tone(f)) + n, 1.0);
}`;

const FIELD_VS = `${HEAD}
layout(location = 0) in vec2 aP;
uniform float uTravel, uFlat, uYaw, uLift;
out float vH; out vec2 vG; out float vFade;
float hill(vec2 p) {
  return sin(p.x * 0.55 + sin(p.y * 0.31) * 1.7) * 0.5 + sin(p.y * 0.47 + p.x * 0.23) * 0.45
       + sin(p.x * 1.13 - p.y * 0.74 + 1.3) * 0.22 + sin(p.y * 1.71 + p.x * 0.6) * 0.12;
}
void main() {
  vec2 g = vec2(aP.x * 17.0, -aP.y * 24.0);
  vec2 w = g + vec2(0.0, -uTravel);
  float h = hill(w) + 0.04 * sin(uTime * 0.25 + w.x);
  vH = h; vG = w;
  vec3 p = vec3(g.x, h * 0.85 * (1.0 - uFlat) - 2.35 + uLift, g.y - 0.6);
  float c = cos(uYaw), s = sin(uYaw);
  p.xz = mat2(c, -s, s, c) * p.xz;
  float f = 1.35, asp = uView.x / uView.y;
  gl_Position = vec4(p.x * f / max(asp, 0.9), p.y * f - p.z * 0.02, 0.0, -p.z);
  vFade = smoothstep(24.0, 9.0, -p.z) * smoothstep(0.8, 3.5, -p.z);
}`;
const FIELD_FS = `${HEAD}${TONE}
in float vH; in vec2 vG; in float vFade;
uniform float uFlat, uAlpha;
uniform vec3 uGlow, uHole; // uHole: half-width, half-height, strength of the gap behind the portrait
uniform vec2 uCopy;       // how much to quiet the left and right halves, where text sits
out vec4 o;
float iso(float v, float w) { float d = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-4); return 1.0 - smoothstep(w, w + 1.1, d); }
void main() {
  float steep = fwidth(vH);
  float minor = iso(vH * 5.0, 0.1) * smoothstep(0.10, 0.03, steep), major = iso(vH * 1.25, 0.5) * smoothstep(0.30, 0.10, steep);
  vec2 c = abs(fract(vG * 0.5 - 0.5) - 0.5) / max(fwidth(vG * 0.5), vec2(1e-4));
  float cross = (1.0 - smoothstep(0.3, 1.3, min(c.x, c.y))) * step(max(c.x * fwidth(vG.x * 0.5), c.y * fwidth(vG.y * 0.5)), 0.05);
  float grid = max(iso(vG.x * 0.5, 0.0), iso(vG.y * 0.5, 0.0));
  float topo = minor * 0.42 + major * 0.55 + cross * 0.9;
  float a = mix(topo, grid * 0.75, uFlat) * vFade * uAlpha;
  float x = gl_FragCoord.x / uDpr / uView.x;
  a *= mix(1.0, 0.16, max(uCopy.x * smoothstep(0.58, 0.38, x), uCopy.y * smoothstep(0.42, 0.55, x)));
  vec2 k = (vec2(gl_FragCoord.x / uDpr, uView.y - gl_FragCoord.y / uDpr) - uGlow.xy) / uHole.xy;
  a *= 1.0 - uHole.z * smoothstep(1.15, 0.7, length(k * k));
  float t = tone(gl_FragCoord.xy / uDpr);
  o = vec4(mix(vec3(0.75, 0.86, 0.92), vec3(0.10, 0.18, 0.22), t) * a, a);
}`;

const POINTS_VS = `${HEAD}
layout(location = 0) in vec4 aA;
layout(location = 1) in vec4 aB;
layout(location = 2) in vec4 aS;
uniform vec3 uFrom, uTo;          // centre x, y and half-size in CSS pixels
uniform vec4 uRotA, uRotB;        // yaw, pitch, point size, brightness
uniform float uT, uSpread, uIntro, uBurst, uHub, uDim;
uniform vec3 uPointer;            // x, y in CSS pixels, strength
out float vI; flat out vec4 vG;
vec3 turn(vec3 p, vec2 r) {
  float c = cos(r.x), s = sin(r.x); p.xz = mat2(c, -s, s, c) * p.xz;
  c = cos(r.y); s = sin(r.y); p.yz = mat2(c, -s, s, c) * p.yz; return p;
}
vec4 tint(float w) { // accent, warm, lit
  float g = floor(w * 0.5 + 0.001);
  if (g < 0.5) return vec4(0.0);
  if (g < 1.5) return vec4(1.0, 0.0, 0.0, 0.0);
  if (g < 2.5) return vec4(0.0, 1.0, 0.0, 0.0);
  float on = step(abs(g - 3.0 - uHub), 0.4);
  return vec4(on, 0.0, on, 1.0);
}
void main() {
  // Each point leaves a little earlier or later, so morphs travel through the cloud.
  float e = clamp((uT * 1.45 - aS.x * 0.45), 0.0, 1.0); e = e * e * (3.0 - 2.0 * e);
  float mid = e * (1.0 - e) * 4.0;
  vec3 a = aA.xyz, b = aB.xyz;

  // Portrait separation: the photo opens into horizontal strata that slide apart, six layers deep.
  float layer = floor(aS.y * 6.0) - 2.5, sp = uSpread * uSpread;
  float band = floor(a.y * 11.0), slide = fract(sin(band * 91.7) * 437.5) - 0.5;
  a.z += layer * 0.16 * uSpread;
  a.x += slide * 1.25 * sp + layer * 0.05 * sp;
  a.y = mix(a.y, (band + 0.5) / 11.0, 0.6 * sp);
  a += (aS.yzw - 0.5) * vec3(0.9, 0.5, 1.0) * sp * smoothstep(0.6, 1.0, aS.x);

  vec3 flow = vec3(sin(a.y * 3.1 + aS.z * 6.3 + uTime * 0.2), sin(a.z * 2.7 + a.x * 2.0 + aS.w * 6.3), cos(a.x * 2.9 + aS.y * 6.3));
  a += (aS.yzw - 0.5) * 1.3 * pow(1.0 - uIntro, 2.0) * (0.3 + aS.x);

  vec2 pa = vec2(uRotA.x, uRotA.y), pb = vec2(uRotB.x, uRotB.y);
  vec3 p = mix(turn(a, pa), turn(b, pb), e) + flow * mid * uBurst;
  p += 0.0035 * vec3(sin(uTime * 0.7 + aS.y * 40.0), cos(uTime * 0.6 + aS.z * 40.0), 0.0);

  vec3 st = mix(uFrom, uTo, e);
  float persp = 3.4 / max(3.4 - p.z, 0.6);
  vec2 px = st.xy + vec2(p.x, -p.y) * st.z * persp;

  vec2 d = px - uPointer.xy; float l = length(d);
  px += d / max(l, 1.0) * exp(-l * l / 9000.0) * uPointer.z * (0.4 + aS.x);

  gl_Position = vec4(px.x / uView.x * 2.0 - 1.0, 1.0 - px.y / uView.y * 2.0, 0.0, 1.0);
  float size = mix(uRotA.z, uRotB.z, e) * mix(0.85 + 0.35 * aS.z, 1.0, 1.0 - step(0.001, e)) * persp;
  float iA = mod(aA.w, 2.0), iB = mod(aB.w, 2.0);
  vG = mix(tint(aA.w), tint(aB.w), e);
  float hub = mix(1.0, 0.62 + 0.6 * vG.z, vG.w);
  vI = mix(iA * uRotA.w, iB * uRotB.w, e) * hub * uIntro * uDim * mix(1.0, 0.75, mid);
  float ds = size * uDpr;
  gl_PointSize = max(ds, 1.6) + 1.0;
  vI *= min(1.0, ds * ds / 2.56);
}`;
const POINTS_FS = `${HEAD}${TONE}
in float vI; flat in vec4 vG;
out vec4 o;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = clamp(vI, 0.0, 1.0) * smoothstep(1.0, 0.45, d);
  if (a < 0.004) discard;
  float t = tone(gl_FragCoord.xy / uDpr);
  vec3 dark = mix(mix(vec3(0.96, 0.965, 0.97), vec3(0.42, 0.82, 0.90), vG.x), vec3(1.0, 0.74, 0.43), vG.y);
  vec3 light = mix(mix(vec3(0.067, 0.086, 0.10), vec3(0.05, 0.42, 0.50), vG.x), vec3(0.60, 0.34, 0.08), vG.y);
  o = vec4(mix(dark, light, t) * a, a);
}`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join('\n') + gl.getProgramInfoLog(p);
    throw new Error(`Scene shader failed: ${log}`);
  }
  const u = {};
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
    const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

export class Scene {
  constructor({ canvas, gl }, count) {
    this.canvas = canvas; this.gl = gl; this.count = count; this.draw = count; this.shapes = {}; this.bound = '';
    this.bg = program(gl, BG_VS, BG_FS);
    this.field = program(gl, FIELD_VS, FIELD_FS);
    this.points = program(gl, POINTS_VS, POINTS_FS);
    this.empty = gl.createVertexArray();

    // Topographic field mesh
    const X = 150, Y = 120, v = new Float32Array((X + 1) * (Y + 1) * 2), ix = new Uint16Array(X * Y * 6);
    for (let y = 0, k = 0; y <= Y; y++) for (let x = 0; x <= X; x++) { v[k++] = x / X * 2 - 1; v[k++] = Math.pow(y / Y, 1.6); }
    for (let y = 0, k = 0; y < Y; y++) for (let x = 0; x < X; x++) {
      const a = y * (X + 1) + x, b = a + X + 1;
      ix.set([a, a + 1, b, b, a + 1, b + 1], k); k += 6;
    }
    this.fieldVao = gl.createVertexArray(); this.fieldCount = ix.length;
    gl.bindVertexArray(this.fieldVao);
    this.buffers = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()];
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[0]); gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers[1]); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);

    // Fixed random numbers per point
    const r = rng(5), s = new Float32Array(count * 4).map(() => r());
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[2]); gl.bufferData(gl.ARRAY_BUFFER, s, gl.STATIC_DRAW);
    for (const i of [0, 1, 2]) gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  setShapes(shapes) {
    const gl = this.gl;
    for (const [name, states] of Object.entries(shapes)) this.shapes[name] = states.map((data) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      return b;
    });
  }

  resize(w, h, dpr) {
    this.w = w; this.h = h; this.dpr = dpr;
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
  }

  use({ p, u }, f) {
    const gl = this.gl;
    gl.useProgram(p);
    gl.uniform2f(u.uView, this.w, this.h); gl.uniform1f(u.uDpr, this.dpr); gl.uniform1f(u.uTime, f.time);
    gl.uniform2fv(u.uSeam, f.seams); gl.uniform1f(u.uScroll, f.scroll);
    return u;
  }

  render(f) {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);

    let u = this.use(this.bg, f);
    gl.disable(gl.BLEND); gl.bindVertexArray(this.empty);
    gl.uniform3f(u.uGlow, ...f.glow);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);

    if (f.field.alpha > 0.01) {
      u = this.use(this.field, f);
      gl.uniform1f(u.uTravel, f.field.travel); gl.uniform1f(u.uFlat, f.field.flat); gl.uniform1f(u.uYaw, f.field.yaw);
      gl.uniform1f(u.uLift, f.field.lift); gl.uniform1f(u.uAlpha, f.field.alpha); gl.uniform2f(u.uCopy, ...f.field.copy);
      gl.uniform3f(u.uGlow, ...f.glow); gl.uniform3f(u.uHole, ...f.field.hole);
      gl.bindVertexArray(this.fieldVao);
      gl.drawElements(gl.TRIANGLES, this.fieldCount, gl.UNSIGNED_SHORT, 0);
    }

    const A = this.shapes[f.from.shape]?.[f.from.state], B = this.shapes[f.to.shape]?.[f.to.state];
    if (!A || !B) return;
    u = this.use(this.points, f);
    gl.bindVertexArray(this.vao);
    const key = `${f.from.shape}${f.from.state}>${f.to.shape}${f.to.state}`;
    if (key !== this.bound) {
      gl.bindBuffer(gl.ARRAY_BUFFER, A); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, B); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      this.bound = key;
    }
    gl.uniform3f(u.uFrom, ...f.from.place); gl.uniform3f(u.uTo, ...f.to.place);
    gl.uniform4f(u.uRotA, ...f.from.look); gl.uniform4f(u.uRotB, ...f.to.look);
    gl.uniform1f(u.uT, f.t); gl.uniform1f(u.uSpread, f.spread); gl.uniform1f(u.uIntro, f.intro);
    gl.uniform1f(u.uBurst, f.burst); gl.uniform1f(u.uHub, f.hub); gl.uniform1f(u.uDim, f.dim);
    gl.uniform3f(u.uPointer, ...f.pointer);
    gl.drawArrays(gl.POINTS, 0, this.draw);
  }

  dispose() {
    const gl = this.gl;
    for (const b of [...this.buffers, ...Object.values(this.shapes).flat()]) gl.deleteBuffer(b);
    for (const v of [this.empty, this.fieldVao, this.vao]) gl.deleteVertexArray(v);
    for (const { p } of [this.bg, this.field, this.points]) gl.deleteProgram(p);
    this.shapes = {};
  }
}
