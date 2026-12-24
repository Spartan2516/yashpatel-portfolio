// Point targets for every scene. Each shape is a Float32Array of [x, y, z, w] per point.
// x, y, z are in stage units (the stage spans -1..1). w packs brightness and a color group:
//   w = brightness (0..0.99) + 2 * group.
// Groups: 0 neutral, 1 accent, 2 warm light, 3+ open-source hub (lit when that hub is active).

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/* ── primitives ──────────────────────────────────────────────
   Each primitive returns { w, a, b }: w is its share of points, a(u, r) gives a point in
   state A and b(u, r) in state B. u is evenly spread over 0..1, r is a random source. */

const lerp3 = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const add = (p, q) => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];

const line = (p, q, i = 0.9, g = 0) => ({ w: dist(p, q), f: (u) => [...lerp3(p, q, u), i, g] });

function path(points, i = 0.9, g = 0) {
  const seg = points.slice(1).map((p, k) => dist(points[k], p));
  const total = seg.reduce((s, v) => s + v, 0);
  return {
    w: total,
    f: (u) => {
      let d = u * total, k = 0;
      while (k < seg.length - 1 && d > seg[k]) d -= seg[k++];
      return [...lerp3(points[k], points[k + 1], clamp(d / seg[k])), i, g];
    },
  };
}

// Rectangle outline in a plane. axis 'z' faces the viewer, 'y' lies flat, 'x' faces sideways.
function rect(c, w, h, axis = 'z', i = 0.9, g = 0) {
  const at = (s, t) => axis === 'z' ? [c[0] + s * w / 2, c[1] + t * h / 2, c[2]]
    : axis === 'y' ? [c[0] + s * w / 2, c[1], c[2] + t * h / 2]
      : [c[0], c[1] + t * h / 2, c[2] + s * w / 2];
  return path([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), at(-1, -1)], i, g);
}

// Sparse dot screen filling a plane, so a surface reads as translucent.
function plane(c, w, h, axis = 'z', i = 0.35, g = 0, weight = 1) {
  return {
    w: w * h * 5 * weight,
    f: (u, r) => {
      const s = r() - 0.5, t = r() - 0.5;
      const p = axis === 'z' ? [s * w, t * h, 0] : axis === 'y' ? [s * w, 0, t * h] : [0, t * h, s * w];
      return [...add(c, p), i * (0.6 + 0.4 * r()), g];
    },
  };
}

function box(c, w, h, d, i = 0.9, g = 0) {
  const [x, y, z] = c, X = w / 2, Y = h / 2, Z = d / 2, out = [];
  for (const s of [-1, 1]) {
    out.push(rect([x, y, z + s * Z], w, h, 'z', i, g));
    for (const t of [-1, 1]) out.push(line([x + s * X, y + t * Y, z - Z], [x + s * X, y + t * Y, z + Z], i, g));
  }
  return out;
}

const ring = (c, rad, i = 0.9, g = 0, axis = 'z') => ({
  w: TAU * rad,
  f: (u) => {
    const a = u * TAU, p = Math.cos(a) * rad, q = Math.sin(a) * rad;
    return [...add(c, axis === 'z' ? [p, q, 0] : axis === 'y' ? [p, 0, q] : [0, q, p]), i, g];
  },
});

const ball = (c, rad, i = 0.9, g = 0, weight = 1) => ({
  w: rad * 9 * weight,
  f: (u, r) => {
    const z = 1 - 2 * u, a = u * 2399.963 * 40, s = Math.sqrt(1 - z * z), k = rad * (0.94 + 0.06 * r());
    return [c[0] + Math.cos(a) * s * k, c[1] + Math.sin(a) * s * k, c[2] + z * k, i, g];
  },
});

const dust = (w, sx, sy, sz, i = 0.28) => ({
  w, f: (u, r) => [(r() - 0.5) * sx, (r() - 0.5) * sy, (r() - 0.5) * sz, i * (0.3 + 0.7 * r()), 0],
});

/* ── sampling ────────────────────────────────────────────── */

const write = (arr, k, p) => { arr[k * 4] = p[0]; arr[k * 4 + 1] = p[1]; arr[k * 4 + 2] = p[2]; arr[k * 4 + 3] = clamp(p[3], 0, 0.99) + 2 * p[4]; };

// pairs: list of [primA, primB]. A point keeps its place on both, so the two states stay in step.
function samplePairs(pairs, n, seed) {
  const r = rng(seed), A = new Float32Array(n * 4), B = new Float32Array(n * 4);
  const weights = pairs.map(([a, b]) => (a.w + b.w) / 2), total = weights.reduce((s, v) => s + v, 0);
  let k = 0, acc = 0;
  pairs.forEach(([a, b], j) => {
    acc += weights[j];
    const end = j === pairs.length - 1 ? n : Math.round(n * acc / total), m = end - k;
    for (let q = 0; k < end; k++, q++) {
      const u = (q + r() * 0.9) / m;
      write(A, k, a.f(u, r)); write(B, k, b.f(u, r));
    }
  });
  return [A, B];
}
const sample = (prims, n, seed) => samplePairs(prims.map((p) => [p, p]), n, seed)[0];

// Order points in loose horizontal strata, then scatter them with one shared permutation.
// Strata make morphs slide in layers; the permutation lets us draw any prefix on slow devices.
function arrange(list, keyOf, perm, seed) {
  const n = perm.length, r = rng(seed), key = new Float32Array(n), idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) { idx[i] = i; key[i] = keyOf[i * 4 + 1] + (r() - 0.5) * 0.22; }
  idx.sort((a, b) => key[a] - key[b]);
  return list.map((src) => {
    const out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) out.set(src.subarray(idx[i] * 4, idx[i] * 4 + 4), perm[i] * 4);
    return out;
  });
}

/* ── introduction: the supplied photograph ───────────────── */

// Error-diffused stipple of the portrait. The photo's own alpha decides where points may go,
// so nothing outside the cut-out is ever sampled. The box spans y -1..1 at the photo's aspect.
function portrait(img, n) {
  const iw = img.naturalWidth, ih = img.naturalHeight;
  const gw = Math.round(clamp(Math.sqrt(n) * 1.75, 180, 480)), gh = Math.round(gw * ih / iw);
  const cv = document.createElement('canvas'); cv.width = gw; cv.height = gh;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high'; cx.drawImage(img, 0, 0, gw, gh);
  const px = cx.getImageData(0, 0, gw, gh).data, lum = new Float32Array(gw * gh), den = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    lum[i] = px[i * 4 + 3] < 128 ? -1 : (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
  }
  // The photo's face sits in a narrow mid-gray band. Stretch it so eyes, brows and mouth separate.
  const curve = (l) => { const t = clamp((l - 0.06) / 0.60); return t * t * (3 - 2 * t); };
  let sum = 0;
  for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) {
    const i = y * gw + x; if (lum[i] < 0) continue;
    // Local contrast keeps the glasses, eyes and hair strands crisp.
    const near = [lum[i - 1], lum[i + 1], lum[i - gw], lum[i + gw]];
    const edge = near.reduce((s, v) => s + Math.abs((v < 0 ? 0 : v) - lum[i]), 0);
    den[i] = 0.13 + curve(lum[i]) * 1.1 + Math.min(edge, 0.5) * 0.7; sum += den[i];
  }
  const out = new Float32Array(n * 4), scale = (n * 1.01) / sum, r = rng(7);
  let k = 0;
  for (let y = 1; y < gh - 1 && k < n; y++) for (let s = 1; s < gw - 1 && k < n; s++) {
    const back = y & 1, x = back ? gw - 1 - s : s, i = y * gw + x, dir = back ? -1 : 1;
    if (lum[i] < 0) continue;
    const v = den[i], hit = v * scale >= 0.5 + (r() - 0.5) * 0.1, err = v - (hit ? 1 / scale : 0);
    if (lum[i + dir] >= 0) den[i + dir] += err * 7 / 16;
    if (lum[i + gw - dir] >= 0) den[i + gw - dir] += err * 3 / 16;
    if (lum[i + gw] >= 0) den[i + gw] += err * 5 / 16;
    if (lum[i + gw + dir] >= 0) den[i + gw + dir] += err * 1 / 16;
    if (!hit) continue;
    const L = lum[i], side = Math.min(x, gw - x) / gw, fade = (1 - clamp((y / gh - 0.74) / 0.25)) * clamp(side / 0.13);
    const X = ((x + r() * 0.7) / gw * 2 - 1) * iw / ih, Y = 1 - (y + r() * 0.7) / gh * 2;
    // Shallow relief: a soft dome plus a little luminance. Not a head model.
    const z = 0.12 * (1 - X * X * 1.4 - Y * Y * 0.6) - 0.07 + (L - 0.3) * 0.08;
    write(out, k++, [X, Y, z, (0.24 + curve(L) * 0.74) * fade, 0]);
  }
  // Left-over points become slow dust around the figure.
  for (; k < n; k++) write(out, k, [(r() - 0.5) * 3.4, (r() - 0.5) * 2.4, (r() - 0.5) * 1.6, 0.12 + r() * 0.25, 0]);
  return out;
}

/* ── Zuuke: parts, then a verified build ─────────────────── */

function zuuke(n) {
  const pairs = [], both = (make, off) => { const a = make(off), b = make([0, 0, 0]); a.forEach((p, i) => pairs.push([p, b[i]])); };
  // Case shell
  both((o) => [...box(add([0, 0, 0], o), 1.02, 1.36, 0.62, 0.6), plane(add([0, 0, -0.31], o), 1.02, 1.36, 'z', 0.12)], [0, 0, -0.34]);
  // Motherboard with traces
  both((o) => {
    const c = add([0.02, 0.16, -0.2], o), out = [rect(c, 0.74, 0.86, 'z', 0.95), plane(c, 0.74, 0.86, 'z', 0.3, 0, 0.6)];
    for (let i = 0; i < 7; i++) { const y = c[1] - 0.36 + i * 0.12; out.push(path([[c[0] - 0.33, y, c[2]], [c[0] - 0.1 - i * 0.02, y, c[2]], [c[0] - 0.02 - i * 0.02, y + 0.06, c[2]], [c[0] + 0.3, y + 0.06, c[2]]], 0.45)); }
    return out;
  }, [-0.36, 0.12, -0.1]);
  // CPU and cooler
  both((o) => {
    const c = add([-0.08, 0.32, -0.1], o), out = [...box(c, 0.2, 0.2, 0.05, 1)];
    for (const [r, z] of [[0.15, 0.1], [0.15, 0.2], [0.1, 0.2], [0.04, 0.2]]) out.push(ring(add(c, [0, 0, z]), r, 0.95));
    for (let i = 0; i < 9; i++) { const a = i / 9 * TAU; out.push(line(add(c, [Math.cos(a) * 0.04, Math.sin(a) * 0.04, 0.2]), add(c, [Math.cos(a + 0.6) * 0.145, Math.sin(a + 0.6) * 0.145, 0.2]), 0.7)); }
    return out;
  }, [0.02, 0.5, 0.42]);
  // Memory
  both((o) => [0, 1, 2, 3].flatMap((i) => { const c = add([0.17 + i * 0.05, 0.32, -0.1], o); return [rect(c, 0.16, 0.34, 'x', 0.95), plane(c, 0.16, 0.34, 'x', 0.4, 0, 1.2)]; }), [0.62, 0.36, 0.1]);
  // Graphics card
  both((o) => {
    const c = add([-0.02, -0.1, 0.02], o), out = [...box(c, 0.8, 0.17, 0.3, 1), plane(add(c, [0, 0, 0.15]), 0.8, 0.17, 'z', 0.35)];
    for (const x of [-0.26, 0, 0.26]) out.push(ring(add(c, [x, -0.086, 0]), 0.115, 0.9, 0, 'y'), ring(add(c, [x, 0, 0.152]), 0.065, 0.9), ring(add(c, [x, 0, 0.152]), 0.02, 0.9));
    return out;
  }, [0.42, -0.16, 0.6]);
  // Power supply and drive
  both((o) => { const c = add([-0.22, -0.52, 0], o); return [...box(c, 0.46, 0.24, 0.42, 0.9), ring(add(c, [0, 0, 0.212]), 0.09, 0.8), ring(add(c, [0, 0, 0.212]), 0.05, 0.8), plane(add(c, [0, 0, 0.21]), 0.46, 0.24, 'z', 0.3)]; }, [-0.5, -0.26, 0.24]);
  both((o) => { const c = add([0.3, -0.5, 0.05], o); return [...box(c, 0.22, 0.05, 0.3, 0.95), ...box(add(c, [0, 0.1, 0]), 0.22, 0.05, 0.3, 0.95)]; }, [0.52, -0.24, 0.1]);
  // Compatibility links: folded into the parts first, then drawn between them.
  const at = { cpu: [-0.08, 0.32, 0.42], ram: [0.25, 0.44, 0.42], gpu: [-0.02, -0.08, 0.42], psu: [-0.22, -0.52, 0.42], ssd: [0.3, -0.46, 0.42] };
  const out = { cpu: [-0.06, 0.82, 0.5], ram: [0.87, 0.68, 0.0], gpu: [0.4, -0.26, 0.77], psu: [-0.72, -0.78, 0.45], ssd: [0.82, -0.7, 0.15] };
  for (const [p, q] of [['cpu', 'ram'], ['cpu', 'gpu'], ['gpu', 'psu'], ['gpu', 'ssd'], ['psu', 'ssd'], ['ram', 'ssd']]) {
    const a = at[p], b = at[q], bend = [b[0], a[1], a[2]];
    const len = dist(a, bend) + dist(bend, b) + 0.5;
    pairs.push([{ ...dust(1, 2.3, 2, 1.4, 0.3), w: len }, { ...path([a, bend, b], 0.99, 1), w: len }]);
  }
  for (const k in at) pairs.push([ball(out[k], 0.02, 0.5), ball(at[k], 0.035, 0.99, 1)]);
  pairs.push([dust(1.4, 2.6, 2.2, 1.6), dust(1.4, 2.6, 2.2, 1.6)]);
  return samplePairs(pairs, n, 11);
}

/* ── QuarryCode: files, then chunks around a query ───────── */

function quarry(n) {
  const r = rng(23), pairs = [], hubs = [];
  for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + 0.2, y = [0.5, -0.32, 0.12][i % 3], s = 0.62 + 0.16 * (i % 2); hubs.push([Math.cos(a) * s, y + 0.1 * Math.sin(i * 2.1), Math.sin(a) * s * 0.8]); }
  const cited = [1, 4, 6, 8];
  for (let d = 0; d < 10; d++) {
    // State A: a fanned stack of source files.
    const c = [-0.5 + (d % 5) * 0.25 + (d > 4 ? 0.06 : 0), d > 4 ? -0.44 : 0.44, 0.55 - (d % 5) * 0.3], w = 0.46, h = 0.74;
    const page = rect(c, w, h, 'z', 0.85), shade = plane(c, w, h, 'z', 0.16, 0, 0.7);
    const hub = hubs[d % 9];
    pairs.push([page, { ...ball(hub, 0.15, 0.26), w: page.w }], [shade, { ...ball([0, 0, 0], 0.13, 0.95, 1), w: shade.w }]);
    let indent = 0;
    for (let l = 0; l < 13; l++) {
      indent = clamp(indent + Math.round((r() - 0.45) * 2), 0, 3);
      const x = c[0] - w / 2 + 0.04 + indent * 0.035, y = c[1] + h / 2 - 0.06 - l * 0.051, len = 0.08 + r() * (0.34 - indent * 0.035);
      // State B: each line lands in a small chunk card near its topic.
      const H = Math.floor(r() * 9), hb = hubs[H], lit = cited.includes(H) && r() < 0.5;
      const cc = [hb[0] + (r() - 0.5) * 0.34, hb[1] + (r() - 0.5) * 0.3, hb[2] + (r() - 0.5) * 0.3], L = len * 0.5;
      const b = path([[cc[0] - L / 2, cc[1], cc[2]], [cc[0] + L / 2, cc[1], cc[2]]], lit ? 0.99 : 0.75, lit ? 1 : 0);
      const a = line([x, y, c[2]], [x + len, y, c[2]], 0.95);
      pairs.push([{ ...a, w: len * 1.6 }, { ...b, w: len * 1.6 }]);
    }
  }
  const seed = [0, 0, 0];
  for (const H of hubs.keys()) {
    const h = hubs[H], hot = cited.includes(H), mid = [h[0] * 0.5, h[1] * 0.5 + 0.14, h[2] * 0.5], arc = [];
    for (let i = 0; i <= 16; i++) { const t = i / 16; arc.push(lerp3(lerp3(seed, mid, t), lerp3(mid, h, t), t)); }
    const link = path(arc, hot ? 0.99 : 0.22, hot ? 1 : 0), k = hot ? 1.7 : 0.6;
    pairs.push([{ ...dust(1, 2.2, 2, 1.8, 0.3), w: link.w * k }, { ...link, w: link.w * k }]);
  }
  pairs.push([dust(0.8, 2.2, 2, 1.8), { ...ring(seed, 0.2, 0.8, 1), w: 1 }], [dust(0.8, 2.2, 2, 1.8), { ...ring(seed, 0.24, 0.5, 1, 'y'), w: 0.8 }]);
  pairs.push([dust(1.2, 2.6, 2.2, 2), dust(1.2, 2.6, 2.2, 2)]);
  return samplePairs(pairs, n, 29);
}

/* ── SrcFold: a repository tree, then what fits the budget ─ */

function srcfold(n) {
  const r = rng(41), pairs = [], root = [-0.98, 0, 0], picked = new Set([3, 8, 13, 17, 22, 29]);
  const slots = [...picked].map((_, i) => [0.72, 0.5 - i * 0.2, 0.3]);
  let file = 0, slot = 0;
  for (let f = 0; f < 4; f++) {
    const fy = 0.72 - f * 0.48, F = [-0.56, fy, (f % 2 ? 0.22 : -0.22)];
    const trunk = path([root, [-0.78, 0, 0], [-0.78, fy, F[2]], F], 0.8);
    const trunkB = path([root, [-0.78, 0, 0], [-0.78, fy, F[2]], F], 0.6, 0);
    pairs.push([trunk, trunkB], [ball(F, 0.03, 0.95), ball(F, 0.03, 0.8)]);
    for (let s = 0; s < 2; s++) {
      const sy = fy + 0.12 - s * 0.24, S = [-0.18, sy, F[2] + (s ? 0.2 : -0.2)];
      const stem = path([F, [-0.37, fy, F[2]], [-0.37, sy, S[2]], S], 0.75);
      pairs.push([stem, path([F, [-0.37, fy, F[2]], [-0.37, sy, S[2]], S], 0.55, 0)], [ball(S, 0.022, 0.95), ball(S, 0.022, 0.7)]);
      for (let k = 0; k < 4; k++, file++) {
        const y = sy + 0.08 - k * 0.054, z = S[2] + (k - 1.5) * 0.12, p = [0.2 + 0.05 * (k % 2), y, z], on = picked.has(file);
        const twig = path([S, [0.0, sy, S[2]], [0.0, y, z], [p[0] - 0.02, y, z]], 0.55);
        const w = 0.2 + r() * 0.2, lines = [0, 1].map((j) => line([p[0], y + 0.012 - j * 0.022, z], [p[0] + w * (j ? 0.7 : 1), y + 0.012 - j * 0.022, z], 0.9));
        if (on) {
          const T = slots[slot++], lit = path([S, [0.0, sy, S[2]], [0.0, y, z], [0.3, y, z], [0.42, T[1], T[2]], [T[0] - 0.22, T[1], T[2]]], 0.99, 1);
          pairs.push([{ ...twig, w: twig.w * 2.4 }, { ...lit, w: twig.w * 2.4 }]);
          pairs.push([{ ...lines[0], w: 0.55 }, { ...rect(T, 0.42, 0.15, 'z', 0.99, 1), w: 0.55 }]);
          for (let q = 0; q < 3; q++) pairs.push([{ ...lines[q % 2], w: 0.2 }, { ...line([T[0] - 0.17, T[1] + 0.04 - q * 0.04, T[2]], [T[0] - 0.17 + 0.16 + r() * 0.17, T[1] + 0.04 - q * 0.04, T[2]], 0.95), w: 0.2 }]);
        } else {
          // Folded away: the branch closes up toward its folder and dims.
          pairs.push([twig, path([S, [S[0] + 0.05, sy, S[2]], [S[0] + 0.05, sy - 0.02 * k, S[2]], [S[0] + 0.09, sy - 0.02 * k, S[2]]], 0.3)]);
          for (const l of lines) pairs.push([{ ...l, w: 0.3 }, { ...line([S[0] + 0.09, sy - 0.02 * k, S[2]], [S[0] + 0.17, sy - 0.02 * k, S[2]], 0.28), w: 0.3 }]);
        }
      }
    }
  }
  // The budget: an open bracket that the chosen files must fit inside.
  for (const s of [-1, 1]) {
    const x = 0.72 + s * 0.27, b = path([[x - s * 0.07, 0.64, 0.3], [x, 0.64, 0.3], [x, -0.64, 0.3], [x - s * 0.07, -0.64, 0.3]], 0.95);
    pairs.push([{ ...dust(1, 2.4, 2, 1.4, 0.35), w: b.w * 1.3 }, { ...b, w: b.w * 1.3 }]);
  }
  pairs.push([ball(root, 0.05, 0.99, 0, 1.4), ball(root, 0.05, 0.99, 0, 1.4)], [dust(1, 2.6, 2.2, 1.8), dust(1, 2.6, 2.2, 1.8)]);
  return samplePairs(pairs, n, 43);
}

/* ── Education: an architect's elevation around the photo ── */

function campus(n) {
  const p = [], e = 1.02;
  for (let k = 0; k < 3; k++) {
    const s = e + 0.06 + k * 0.09, z = -0.12 * k, open = 0.24;
    // Open corners rather than closed boxes.
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) p.push(path([[sx * s, sy * s * (1 - open), z], [sx * s, sy * s, z], [sx * s * (1 - open), sy * s, z]], 0.95 - k * 0.2));
  }
  // Facade bays continue past the photo edge.
  for (let i = -5; i <= 5; i++) { const x = i * 0.255; p.push(line([x, -e - 0.02, -0.1], [x * 1.04, -e - 0.3, 0.2], 0.45)); }
  for (let j = -3; j <= 3; j++) { const y = j * 0.29; for (const s of [-1, 1]) p.push(line([s * (e + 0.02), y, -0.1], [s * (e + 0.12), y, -0.1], 0.6)); }
  for (let k = 0; k < 3; k++) p.push(line([-1.28, -e - 0.1 - k * 0.09, 0.05 * k], [1.28, -e - 0.1 - k * 0.09, 0.05 * k], 0.4));
  // Dimension line with ticks, in the accent color.
  p.push(line([-e, e + 0.17, 0], [e, e + 0.17, 0], 0.99, 1));
  for (let i = 0; i <= 8; i++) p.push(line([-e + i * e / 4, e + 0.14, 0], [-e + i * e / 4, e + 0.20, 0], 0.99, 1));
  p.push(dust(26, 3.6, 3, 1.4, 0.17));
  return sample(p, n, 53);
}

/* ── Open source: one hub per project in an open graph ───── ────────────── */

function graph(n) {
  const r = rng(61), p = [];
  // One hub per entry in the project list, in the same order.
  const hubs = [[-0.42, 0.62, 0.1], [0.42, 0.6, -0.3], [-0.62, -0.02, -0.2], [0.1, 0.02, 0.35], [0.78, 0.04, -0.1], [-0.24, -0.62, 0.2], [0.56, -0.56, -0.15]];
  hubs.forEach((h, k) => {
    const g = 3 + k;
    p.push(ball(h, 0.075, 0.9, g, 1.4), ring(h, 0.12, 0.7, g), { ...ring(h, 0.12, 0.45, g, 'y'), w: 0.6 });
    const pts = [];
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * TAU + k, e = (r() - 0.5) * 1.6, d = 0.19 + r() * 0.17;
      const q = [h[0] + Math.cos(a) * Math.cos(e) * d, h[1] + Math.sin(a) * d, h[2] + Math.sin(e) * d];
      pts.push(q); p.push(line(h, q, 0.42, g), ball(q, 0.014 + r() * 0.016, 0.85, g, 1.3));
    }
    for (let i = 0; i < 9; i += 2) p.push(line(pts[i], pts[(i + 1) % 9], 0.3, g));
  });
  for (const [a, b] of [[0, 1], [0, 2], [0, 3], [1, 3], [1, 4], [2, 3], [3, 4], [2, 5], [3, 5], [3, 6], [4, 6], [5, 6]]) {
    const A = hubs[a], B = hubs[b], arc = [];
    for (let i = 0; i <= 20; i++) { const t = i / 20, q = lerp3(A, B, t), s = Math.sin(t * Math.PI) * 0.12; arc.push([q[0], q[1] + s, q[2] + s]); }
    p.push(path(arc, 0.5));
  }
  p.push(dust(1.6, 2.6, 2.4, 2));
  return sample(p, n, 67);
}

/* ── About: contour rings settling around the portrait ───── */

function contours(n) {
  const p = [];
  for (let k = 0; k < 11; k++) {
    const grow = k * 0.085 + k * k * 0.004, i = 0.8 - k * 0.055;
    p.push({
      w: 5 * (1.09 + grow) * (1 - k * 0.05),
      f: (u, r) => {
        const a = u * TAU, c = Math.cos(a), s = Math.sin(a);
        // Rings bunch up on the side where the text sits.
        const near = clamp((c + 0.2) / 0.9), base = 1.09 + grow * (1 - 0.72 * near * near * (3 - 2 * near));
        const sq = Math.pow(Math.pow(Math.abs(c), 5) + Math.pow(Math.abs(s), 5), -0.2); // soft square
        const wob = 0.018 * k * (1 - 0.7 * near) * (Math.sin(a * 3 + k * 0.35) + 0.7 * Math.sin(a * 5 - k * 0.5) + 0.5 * Math.sin(a * 2 + 1));
        const R = base * (sq * (1 - k * 0.05) + k * 0.05) + wob;
        return [c * R, s * R, -0.05 * k, i * (0.7 + 0.3 * r()), k === 2 ? 1 : 0];
      },
    });
  }
  p.push(dust(12, 3, 3.4, 1.4, 0.2));
  return sample(p, n, 71);
}

/* ── Contact: a waterfront at night. Stage width spans -1..1 ─ */

function skyline(n) {
  const r = rng(83), p = [], T = [];
  let x = -1.08;
  while (x < 1.08) {
    const w = 0.028 + r() * 0.05, c = Math.exp(-Math.pow((x - 0.25) / 0.6, 2));
    T.push({ x: x + w / 2, w, h: 0.025 + r() * 0.03 + c * (0.07 + r() * 0.2), z: (r() - 0.5) * 0.3 });
    x += w + r() * 0.012;
  }
  for (const t of T) {
    const { x, w, h, z } = t;
    p.push(path([[x - w / 2, 0, z], [x - w / 2, h, z], [x + w / 2, h, z], [x + w / 2, 0, z]], 0.6));
    if (h > 0.2) p.push(line([x, h, z], [x, h + 0.035, z], 0.8));
    const cols = Math.max(2, Math.round(w / 0.0085)), rows = Math.floor(h / 0.0115), lit = [];
    for (let a = 0; a < cols; a++) for (let b = 1; b < rows; b++) if (r() < 0.5) lit.push([x - w / 2 + (a + 0.5) * w / cols, b * 0.0115, r() < 0.72 ? 2 : r() < 0.4 ? 1 : 0]);
    if (!lit.length) continue;
    const pick = (u) => lit[Math.min(lit.length - 1, Math.floor(u * lit.length))];
    p.push({ w: lit.length * 0.011, f: (u, q) => { const l = pick(u); return [l[0] + (q() - 0.5) * 0.0016, l[1] + (q() - 0.5) * 0.0026, z, 0.55 + q() * 0.44, l[2]]; } });
    // Reflection: broken horizontal strokes that fade with distance from the shore.
    p.push({ w: h * 3.4, f: (u, q) => { const d = Math.pow(q(), 1.4) * (0.05 + h * 0.72), l = pick(u); return [l[0] + (q() - 0.5) * (0.012 + d * 0.16), -0.012 - Math.round(d / 0.0065) * 0.0065, z, 0.75 * (1 - d / (0.07 + h * 0.8)), l[2]]; } });
  }
  p.push({ ...line([-1.1, 0, 0], [1.1, 0, 0], 0.8, 2), w: 1.6 });
  p.push(dust(0.8, 2.3, 0.7, 0.6, 0.35));
  return sample(p, n, 89);
}

/* ── all of them, sharing one point order ────────────────── */

export function buildShapes(img, n) {
  const r = rng(97), perm = new Uint32Array(n);
  for (let i = 0; i < n; i++) perm[i] = i;
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  const one = (s) => arrange([s], s, perm, 3), two = ([a, b]) => arrange([a, b], a, perm, 3);
  return {
    portrait: one(portrait(img, n)), zuuke: two(zuuke(n)), quarry: two(quarry(n)), srcfold: two(srcfold(n)),
    campus: one(campus(n)), graph: one(graph(n)), contours: one(contours(n)), skyline: one(skyline(n)),
  };
}
