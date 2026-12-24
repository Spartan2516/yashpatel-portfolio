// Page behaviour: navigation state, and one scroll controller that drives the live scene.
// All content lives in index.html. To change a project, edit it there; nothing here repeats it.

import { Scene } from './scene.js';
import { buildShapes } from './shapes.js';

const root = document.documentElement;
const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

/* ── navigation ──────────────────────────────────────────── */

const header = $('.site-header'), rail = $$('.rail a'), chapters = $$('[data-chapter]'), menu = $('.menu');
const progressBar = $('.progress');

function updateNav() {
  const vh = innerHeight, y = scrollY;
  header.classList.toggle('scrolled', y > 12);
  // Tone is read from the chapter under each control. Seams count as whichever chapter is nearer.
  const spans = chapters.map((c) => { const r = c.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, tone: c.classList.contains('light') ? 'light' : 'dark' }; });
  const toneAt = (py) => {
    let best = spans[0], d = Infinity;
    for (const s of spans) { const k = py < s.top ? s.top - py : py > s.bottom ? py - s.bottom : 0; if (k < d) { d = k; best = s; } }
    return best.tone;
  };
  const headTone = toneAt(32);
  if (header.dataset.tone !== headTone) header.dataset.tone = headTone;
  let active = 0;
  spans.forEach((s, i) => { if (s.top < vh * 0.5) active = i; });
  const railTop = vh / 2 - rail.length * 22;
  rail.forEach((a, i) => {
    const t = toneAt(railTop + i * 44 + 22);
    if (a.dataset.tone !== t) a.dataset.tone = t;
    if (i === active) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  });
  progressBar.style.setProperty('--p', clamp(y / Math.max(1, root.scrollHeight - vh)).toFixed(4));
}
let navQueued = false;
const queueNav = () => { if (!navQueued) { navQueued = true; requestAnimationFrame(() => { navQueued = false; updateNav(); }); } };
addEventListener('scroll', queueNav, { passive: true });
addEventListener('resize', queueNav);
updateNav();

menu.addEventListener('click', (e) => { if (e.target.closest('a')) menu.open = false; });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; $('summary', menu).focus(); } });
document.addEventListener('pointerdown', (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });

/* ── demo recordings ─────────────────────────────────────── */

// Recordings play only while on screen and only when motion is welcome. Each one has its own button.
const demos = $$('.demo video').map((video) => {
  const name = $('h2, h3', video.closest('article, li')).textContent, button = document.createElement('button');
  const d = { video, button, visible: false, choice: null };
  button.type = 'button';
  const label = () => { const on = !video.paused; button.className = on ? 'pause' : 'play'; button.setAttribute('aria-label', `${on ? 'Pause' : 'Play'} ${name} demo`); };
  button.addEventListener('click', () => { d.choice = video.paused; d.update(); });
  video.addEventListener('play', label); video.addEventListener('pause', label);
  d.update = () => {
    const want = d.visible && !document.hidden && (d.choice ?? (root.classList.contains('motion') && !navigator.connection?.saveData));
    if (want && video.paused) video.play().catch(() => {}); else if (!want && !video.paused) video.pause();
  };
  label(); video.after(button);
  return d;
});
const demoWatch = new IntersectionObserver((list) => {
  for (const e of list) { const d = demos.find((x) => x.video === e.target); d.visible = e.isIntersecting; d.update(); }
}, { threshold: 0.3 });
demos.forEach((d) => demoWatch.observe(d.video));
document.addEventListener('visibilitychange', () => demos.forEach((d) => d.update()));

/* ── live scene ──────────────────────────────────────────── */

// How each scene sits in space: yaw/pitch at rest, how far it turns while you read, brightness, scale.
const LOOK = {
  portrait: { yaw: 0, pitch: 0, sway: 0, light: 1, scale: 1 },
  zuuke: { yaw: -0.62, pitch: 0.16, sway: 0.34, light: 0.95, scale: 0.98 },
  quarry: { yaw: 0.42, pitch: 0.12, sway: -0.7, light: 0.9, scale: 0.98 },
  srcfold: { yaw: 0.34, pitch: 0.1, sway: -0.3, light: 0.95, scale: 0.88 },
  campus: { yaw: 0, pitch: 0, sway: 0, light: 0.6, scale: 1 },
  graph: { yaw: -0.3, pitch: 0.08, sway: 0.55, light: 0.95, scale: 1.05 },
  contours: { yaw: 0, pitch: 0, sway: 0, light: 0.65, scale: 1 },
  skyline: { yaw: 0, pitch: 0, sway: 0, light: 1, scale: 1 },
};

class Show {
  constructor(ctx) {
    this.ctx = ctx; this.off = new AbortController();
    this.portrait = $('#portrait'); this.repos = $$('.repos li');
    this.reveals = $$('[data-reveal]'); this.seamEls = $$('[data-seam]');
    this.seams = new Float32Array(8); this.pointer = { x: -999, y: -999, tx: 0, ty: 0, px: 0, py: 0, on: 0 };
    this.fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
    const small = innerWidth < 768, mid = innerWidth < 1100;
    this.count = small ? 15000 : mid ? 40000 : 72000;
    this.maxDpr = small ? 1.75 : 1.6; this.quality = 1; this.slow = 0; this.last = 0; this.frame = 0;
    this.at = scrollY; this.introStart = 0;
  }

  async start() {
    const { canvas } = this.ctx, signal = this.off.signal;
    canvas.id = 'scene'; canvas.setAttribute('aria-hidden', 'true');
    this.scene = new Scene(this.ctx, this.count);
    this.measure();
    document.body.prepend(canvas);
    addEventListener('resize', () => this.measure(), { signal });
    canvas.addEventListener('webglcontextlost', () => { window.__scene = null; root.classList.remove('can-motion'); setMotion(false, false); }, { signal });
    new ResizeObserver(() => this.measure()).observe(document.body);
    if (this.fine) {
      addEventListener('pointermove', (e) => { const p = this.pointer; p.x = e.clientX; p.y = e.clientY; p.on = 1; }, { passive: true, signal });
      root.addEventListener('pointerleave', () => { this.pointer.on = 0; }, { signal });
    }
    this.repos.forEach((li, i) => {
      for (const ev of ['pointerenter', 'focusin']) li.addEventListener(ev, () => { this.hover = i; }, { signal });
      for (const ev of ['pointerleave', 'focusout']) li.addEventListener(ev, () => { this.hover = null; }, { signal });
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(this.raf); else { this.last = 0; this.loop(); } }, { signal });
    this.loop();
    // The photograph is already on screen. Points are sampled from it, then take its place.
    await this.portrait.decode().catch(() => {});
    await new Promise((r) => setTimeout(r, 30));
    if (signal.aborted) return;
    this.scene.setShapes(buildShapes(this.portrait, this.count));
    this.introStart = performance.now();
    root.dataset.live = 'ready';
  }

  // Everything that needs layout is read here; per frame we only read what actually scrolls.
  measure() {
    const vw = root.clientWidth, vh = innerHeight, y = scrollY;
    this.vw = vw; this.vh = vh; this.small = vw < 960;
    this.maxScroll = root.scrollHeight - vh;
    this.scene.resize(vw, vh, Math.min(devicePixelRatio || 1, this.maxDpr) * this.quality);
    this.seamBox = this.seamEls.map((el) => { const r = el.getBoundingClientRect(); return [r.top + y, r.height]; });
    this.scenes = $$('[data-scene]').map((el) => {
      const stage = $('[data-stage]', el), pin = $('.pin', el), name = el.dataset.scene, hold = stage.closest('.more-head') || stage;
      const box = el.getBoundingClientRect(), s = stage.getBoundingClientRect(), top = box.top + y;
      const wide = stage.dataset.fit === 'width';
      const half = wide ? Math.max(s.width, 640) / 2 : s.height / 2;
      const out = { name, stage, half, look: LOOK[name], demo: pin && $('.demo', el) };
      const pinned = pin && getComputedStyle(pin).position === 'sticky';
      if (pin) pin.classList.toggle('pinned', Boolean(pinned && out.demo));
      if (pinned) {
        const p = pin.getBoundingClientRect();
        out.fixed = [s.left + s.width / 2, s.top - p.top + s.height / 2];
        out.a = top; out.b = top + box.height - vh;
      } else if (name === 'skyline') {
        out.a = Math.min(top + vh * 0.1, this.maxScroll - 2); out.b = this.maxScroll;
      } else if (getComputedStyle(hold).position === 'sticky') {
        out.a = top - vh * 0.12; out.b = top + box.height - vh * 0.85;
      } else {
        const c = s.top + y + s.height / 2;
        out.a = c - vh * 0.62; out.b = c - vh * 0.3;
      }
      return out;
    });
    let prev = 0;
    this.scenes.forEach((s, i) => { if (i === 0) s.a = 0; s.a = Math.max(s.a, prev); s.b = Math.max(s.b, s.a + 1); prev = s.b + 1; });
  }

  place(s) {
    const scale = s.half * s.look.scale;
    if (s.fixed) return [s.fixed[0], s.fixed[1], scale];
    const r = s.stage.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height * 0.5, scale];
  }

  look(s, local) {
    const p = this.pointer, k = s.name === 'portrait' ? 0.07 : s.name === 'campus' || s.name === 'contours' || s.name === 'skyline' ? 0.02 : 0.16;
    const size = s.name === 'portrait' ? Math.max(1.05, s.half * 2 * (this.count > 50000 ? 0.0022 : this.count > 20000 ? 0.0028 : 0.0042))
      : this.small ? 1.35 : 1.55;
    return [s.look.yaw + s.look.sway * local + p.px * k, s.look.pitch + p.py * k * 0.6, size, s.look.light * (this.small && s.name === 'contours' ? 0.55 : 1)];
  }

  tick(now) {
    const { vw, vh } = this, y = scrollY, dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0.016;
    this.last = now;
    // Damped follow for the choreography only. Page scrolling itself stays native.
    this.at += (y - this.at) * (1 - Math.exp(-dt * 9)); if (Math.abs(y - this.at) < 0.3) this.at = y;
    const p = this.pointer;
    p.tx = p.on ? p.x / vw * 2 - 1 : 0; p.ty = p.on ? p.y / vh * 2 - 1 : 0;
    p.px += (p.tx - p.px) * (1 - Math.exp(-dt * 4)); p.py += (p.ty - p.py) * (1 - Math.exp(-dt * 4));

    const S = this.scenes, at = this.at;
    let i = 0; while (i < S.length - 1 && at > S[i].b && at >= S[i + 1].a) i++;
    const cur = S[i], next = S[i + 1], local = clamp((at - cur.a) / (cur.b - cur.a));
    const states = (s) => this.scene.shapes[s.name]?.length || 1;
    let from, to, t, spread = 0, dim = 1, burst = 0;
    const between = next && at > cur.b;
    if (between) {
      t = clamp((at - cur.b) / Math.max(1, next.a - cur.b));
      from = { shape: cur.name, state: states(cur) - 1, place: this.place(cur), look: this.look(cur, 1) };
      to = { shape: next.name, state: 0, place: this.place(next), look: this.look(next, 0) };
      burst = this.small ? 0.12 : 0.2;
      if (cur.name === 'portrait') spread = 1;
      // On stacked layouts the cloud passes behind text, so it goes quiet on the way.
      if (this.small) dim = 1 - 0.9 * Math.pow(Math.sin(Math.PI * t), 0.6);
    } else {
      const two = states(cur) > 1, look = this.look(cur, local), place = this.place(cur);
      t = two ? smooth(this.small ? 0 : 0.1, this.small ? 0.9 : cur.fixed ? 0.44 : 0.6, local) : 0;
      burst = 0.05;
      from = { shape: cur.name, state: 0, place, look }; to = { shape: cur.name, state: two ? 1 : 0, place, look };
      if (cur.name === 'portrait') spread = cur.fixed ? smooth(0.4, 1.05, local) : local;
    }

    // Pinned projects end on the real thing: the diagram thins out as the recording opens over it.
    for (const s of S) if (s.demo) {
      const v = s.fixed ? smooth(0.52, 0.68, (at - s.a) / (s.b - s.a)) : 1;
      if (s === cur && s.fixed) dim *= 1 - 0.96 * v * (between ? 1 - smooth(0.25, 0.7, t) : 1);
      if (s.shown !== v) { s.shown = v; this.open(s.demo, v); s.demo.classList.toggle('gone', v < 0.02); }
    }

    const intro = this.introStart ? smooth(0, 1300, now - this.introStart) : 0;
    const gone = i > 0 || between ? 1 : smooth(0.02, 0.3, spread);
    this.portrait.style.setProperty('--still', (intro ? (1 - smooth(0.25, 0.9, intro) * 0.84) * (1 - gone) : 1).toFixed(3));

    this.seamBox.forEach(([top, h], k) => { this.seams[k * 2] = top - y; this.seams[k * 2 + 1] = h; });

    const vis = (name, a = 1) => (cur.name === name ? (between ? 1 - t : 1) : 0) + (between && next.name === name ? t : 0) * a;
    const plan = vis('campus');
    const hub = this.activeHub(cur);
    const place = [0, 1, 2].map((k) => mix(from.place[k], to.place[k], between ? smooth(0, 1, t) : 0));

    this.scene.render({
      time: now / 1000 % 3600, scroll: y, seams: this.seams, from, to, t, spread, intro, dim, burst, hub,
      center: [place[0], place[1]],
      pointer: [p.x, p.y, p.on && this.fine ? (cur.name === 'portrait' && !between ? 3 : 14) : 0],
      field: {
        travel: at / vh * 1.5, flat: smooth(0.2, 0.9, plan), yaw: Math.sin(at / vh * 0.42) * 0.1 + p.px * 0.015,
        hole: [this.scenes[0].half * 0.72, this.scenes[0].half * 1.05, cur.name === 'portrait' ? (between ? 0 : 1 - spread) : 0],
        copy: this.small ? [0.4, 0.4] : [1 - vis('contours'), vis('contours') + vis('graph')], lift: p.py * 0.05, alpha: (this.small ? 0.3 : 0.5) * (1 - 0.55 * plan) * (1 - 0.6 * vis('contours')) * (1 - 0.75 * vis('skyline')),
      },
    });
    this.dom(vh);
  }

  activeHub(cur) {
    if (cur.name !== 'graph') { if (this.lit !== undefined) { this.repos[this.lit]?.classList.remove('on'); this.lit = undefined; } return -1; }
    let k = this.hover;
    if (k == null) {
      const d = this.repos.map((li) => { const r = li.getBoundingClientRect(); return Math.abs(r.top + r.height / 2 - this.vh * 0.5); });
      k = d.indexOf(Math.min(...d));
    }
    if (k !== this.lit) { this.repos.forEach((li, j) => li.classList.toggle('on', j === k)); this.lit = k; }
    return k;
  }

  dom(vh) {
    for (const el of this.reveals) {
      const r = el.getBoundingClientRect();
      if (r.top > vh * 1.2 || r.bottom < -vh * 0.2) continue;
      const v = clamp((vh * 1.0 - r.top) / Math.min(vh * 0.55, r.height * 0.8));
      if (el._r === v) continue;
      el._r = v; this.open(el, 0.12 + 0.88 * v);
    }
  }

  open(el, v) { el.style.setProperty('--r', v.toFixed(3)); el.classList.toggle('open', v >= 1); }

  loop = (now) => {
    this.raf = requestAnimationFrame(this.loop);
    if (!now) return;
    this.frame++;
    // Reading pace: when nothing is scrolling and the pointer is still, a third of the frames is enough.
    const moving = Math.abs(scrollY - this.at) > 0.3 || this.pointer.x !== this.ox || this.pointer.y !== this.oy || now - this.introStart < 2500;
    if (moving) this.wake = now;
    this.ox = this.pointer.x; this.oy = this.pointer.y;
    if (now - (this.wake || 0) > 900 && this.frame % 3) return;
    if (moving && this.last) this.adapt(now - this.last);
    this.tick(now);
  };

  // Drop resolution first, then point count, when a device keeps missing frames.
  adapt(ms) {
    if (!this.introStart || performance.now() - this.introStart < 1500 || ms > 250) return;
    this.slow = clamp(this.slow + (ms > 26 ? 1 : -1.5), 0, 45);
    if (this.slow < 45) return;
    this.slow = 0;
    if (this.quality > 0.6) { this.quality *= 0.8; this.measure(); }
    else if (this.scene.draw > this.count * 0.35) this.scene.draw = Math.floor(this.scene.draw * 0.75);
  }

  stop() {
    this.off.abort(); cancelAnimationFrame(this.raf);
    this.scene?.dispose(); this.ctx.canvas.remove();
    this.portrait.style.removeProperty('--still');
    this.reveals.forEach((el) => { el._r = undefined; el.style.removeProperty('--r'); el.classList.remove('open'); });
    for (const s of this.scenes || []) if (s.demo) { s.demo.style.removeProperty('--r'); s.demo.classList.remove('open', 'gone'); s.demo.closest('.pin').classList.remove('pinned'); }
    this.repos.forEach((li) => li.classList.remove('on'));
    delete root.dataset.live;
  }
}

/* ── motion on or off ────────────────────────────────────── */

let show = null;
const toggle = $('.motion-toggle');

function setMotion(on, remember) {
  on = on && Boolean(window.__scene);
  if (remember) try { localStorage.setItem('motion', on ? 'on' : 'off'); } catch { /* private mode */ }
  // Switching changes page length, so hold the reader's place inside the current chapter.
  const chapter = chapters.filter((c) => c.getBoundingClientRect().top <= innerHeight / 2).pop() || chapters[0];
  const mark = toggle.matches(':focus') ? toggle : chapter, was = mark.getBoundingClientRect();
  if (show) { show.stop(); show = null; }
  root.classList.toggle('motion', on);
  if (scrollY > 4) {
    const now = mark.getBoundingClientRect(), offset = was.top < 0 ? was.top / was.height * now.height : was.top;
    scrollTo({ top: scrollY + now.top - offset, behavior: 'instant' });
  }
  if (on) {
    show = new Show(window.__scene);
    show.start().catch((err) => { console.warn('Live scene unavailable, showing the static page.', err); window.__scene = null; root.classList.remove('can-motion'); setMotion(false, false); });
  }
  demos.forEach((d) => { if (remember) d.choice = null; d.update(); });
  toggle.hidden = !window.__scene;
  toggle.setAttribute('aria-pressed', String(!on));
  updateNav();
}
toggle.addEventListener('click', () => setMotion(!root.classList.contains('motion'), true));
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => setMotion(!e.matches, false));
setMotion(root.classList.contains('motion'), false);
