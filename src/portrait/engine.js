// Draws the round box portrait on a canvas and runs its animations:
//   1. intro: coarse blurry blocks pop in, then refine 16 → 8 → 4 → 2 → 1 while the blur clears
//   2. idle: random blinks, glances and blush pulses, plus boxes that grow around the cursor.
//      A frame is only redrawn when something on it actually changed.

import { CONFIG } from '../config.js';
import { analyzeEye, cheekRegions, eyeColors } from './eyes.js';
import { averageBlocks, colorAt, mix, toCss } from './pixels.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const easeInQuad = (t) => t * t;
const easeOutQuad = (t) => 1 - (1 - t) ** 2;
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const easeOutBack = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
const between = (min, max) => min + Math.random() * (max - min);

/** CONFIG with the reduced-motion overrides applied when needed. */
function settingsFor(reducedMotion) {
  if (!reducedMotion) return CONFIG;
  const rm = CONFIG.reducedMotion;
  return {
    ...CONFIG,
    blink: { ...CONFIG.blink, ...rm.blink },
    glance: { ...CONFIG.glance, ...rm.glance },
    blush: { ...CONFIG.blush, ...rm.blush },
    hover: { ...CONFIG.hover, ...rm.hover },
  };
}

/**
 * Starts the portrait on `canvas`. Returns { destroy, api } where `api` holds
 * debug controls (exposed as window.portrait when the URL has ?debug).
 */
export function createPortrait(canvas, data, { reducedMotion = false } = {}) {
  const settings = settingsFor(reducedMotion);
  const { width: W, height: H } = data;
  const open = data.frames.open;
  const ctx = canvas.getContext('2d');

  // With drawn eye frames, repaint a little padding around each eye too.
  const padded = (b) => {
    const x = Math.max(0, b.x - data.eyePad);
    const y = Math.max(0, b.y - data.eyePad);
    return { x, y, w: Math.min(W, b.x + b.w + data.eyePad) - x, h: Math.min(H, b.y + b.h + data.eyePad) - y };
  };
  const eyes = [data.eyes.left, data.eyes.right].map((b) => analyzeEye(data, padded(b), b));
  const cheeks = cheekRegions(data, data.eyes, settings.blush);
  const glanceSteps = Math.max(1, Math.round(settings.glance.shift * (eyes[0].box.w + eyes[1].box.w) / 2));

  // Only boxes whose centers fall inside the circle are drawn.
  const inCircle = (x, y, w = 1, h = 1) =>
    (x + w / 2 - W / 2) ** 2 + (y + h / 2 - H / 2) ** 2 <= (Math.min(W, H) / 2) ** 2;

  // ---- Geometry -------------------------------------------------------------

  let cssSize = 1;
  let cell = 1;   // device px per box (fractional)
  let gap = 1;    // device px between boxes
  const edge = (i) => Math.round(i * cell);

  function layout() {
    const { maxSize, margin } = settings.layout;
    cssSize = Math.max(120, Math.floor(Math.min(maxSize, innerWidth - margin * 2, innerHeight - margin * 2)));
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = `${cssSize}px`;
    canvas.style.height = `${cssSize}px`;
    canvas.width = Math.round(cssSize * dpr);
    canvas.height = Math.round(cssSize * dpr);
    cell = canvas.width / W;
    gap = Math.max(0.5, cell * settings.box.gap);
  }

  /** Adds a rounded box covering grid cells [x, x+w) × [y, y+h) to the current path. */
  function boxPath(c, x, y, w = 1, h = 1, scale = 1) {
    const left = edge(x) + gap / 2;
    const top = edge(y) + gap / 2;
    let bw = edge(x + w) - edge(x) - gap;
    let bh = edge(y + h) - edge(y) - gap;
    const cx = left + bw / 2;
    const cy = top + bh / 2;
    bw *= scale;
    bh *= scale;
    const radius = Math.min(bw, bh) * settings.box.radius;
    if (c.roundRect && radius > 0.5) c.roundRect(cx - bw / 2, cy - bh / 2, bw, bh, radius);
    else c.rect(cx - bw / 2, cy - bh / 2, bw, bh);
  }

  /** Draws [{ x, y, w?, h?, color }] boxes, one fill per distinct color. */
  function drawBoxes(c, boxes) {
    const byColor = new Map();
    for (const b of boxes) {
      const key = toCss(b.color);
      if (!byColor.has(key)) byColor.set(key, []);
      byColor.get(key).push(b);
    }
    for (const [fill, list] of byColor) {
      c.beginPath();
      for (const b of list) boxPath(c, b.x, b.y, b.w, b.h);
      c.fillStyle = fill;
      c.fill();
    }
  }

  function offscreen() {
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    return c;
  }

  /** Clears a grid-aligned rect on the main canvas. */
  function clearCells(x, y, w, h) {
    ctx.clearRect(edge(x), edge(y), edge(x + w) - edge(x), edge(y + h) - edge(y));
  }

  // ---- Pre-rendered layers --------------------------------------------------

  const blockLevels = settings.intro.levels.map((size) =>
    averageBlocks(open, W, H, size).filter((b) => inCircle(b.x, b.y, b.w, b.h)));
  let layers = [];   // one canvas per intro level; the last one (size 1) is the sharp portrait
  let base = null;   // the sharp portrait

  function renderLayers() {
    layers = blockLevels.map((blocks) => {
      const c = offscreen();
      drawBoxes(c.getContext('2d'), blocks);
      return c;
    });
    base = layers[layers.length - 1];
  }

  // Each coarse block pops in after its own small random delay.
  const popDelays = blockLevels[0].map(() => Math.random() * (1 - settings.intro.popInEach));

  // ---- Intro ----------------------------------------------------------------

  function drawIntro(t) {
    const { popIn, popInEach, settle, crossfade, maxBlur } = settings.intro;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 1;

    if (t < popIn) {
      const p = t / popIn;
      blockLevels[0].forEach((b, i) => {
        const local = clamp01((p - popDelays[i]) / popInEach);
        if (local <= 0) return;
        ctx.globalAlpha = local;
        ctx.beginPath();
        boxPath(ctx, b.x, b.y, b.w, b.h, 0.35 + 0.65 * easeOutBack(local));
        ctx.fillStyle = toCss(b.color);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
    } else {
      const steps = layers.length - 1;
      const span = (1 - popIn - settle) / steps;
      const s = Math.min(steps, Math.floor((t - popIn) / span));
      if (s >= steps) {
        ctx.drawImage(base, 0, 0);
      } else {
        const u = (t - popIn - s * span) / span;
        const f = easeInOutCubic(clamp01((u - (1 - crossfade)) / crossfade));
        ctx.globalAlpha = 1 - f;
        ctx.drawImage(layers[s], 0, 0);
        ctx.globalAlpha = f;
        ctx.drawImage(layers[s + 1], 0, 0);
        ctx.globalAlpha = 1;
      }
    }

    const blur = maxBlur * (1 - easeInOutCubic(clamp01(t / (1 - settle))));
    canvas.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
  }

  // ---- Idle animation state -------------------------------------------------

  let phase = reducedMotion && CONFIG.reducedMotion.skipIntro ? 'idle' : 'intro';
  let introStart = null;
  let introFrozenAt = null;   // debug: hold the intro at a fixed progress

  let blink = null;   // { start, double }
  let glance = null;  // { start, dir, hold }
  let blush = null;   // { start }
  let nextBlink = 0;
  let nextGlance = 0;
  let nextBlush = 0;
  let held = null;    // debug: { blink, glance, blush } forced values

  function scheduleFrom(now) {
    nextBlink = now + between(settings.blink.minGap, settings.blink.maxGap);
    nextGlance = now + settings.glance.firstDelay + between(0, settings.glance.maxGap - settings.glance.minGap);
    nextBlush = now + between(settings.blush.minGap, settings.blush.maxGap);
  }

  function blinkAmount(now) {
    if (!blink) return 0;
    const { close, hold, open: opening, doubleGap } = settings.blink;
    const one = close + hold + opening;
    const total = blink.double ? one * 2 + doubleGap : one;
    let e = now - blink.start;
    if (e >= total) {
      blink = null;
      return 0;
    }
    if (e >= one + doubleGap) e -= one + doubleGap;  // second blink of a double
    else if (e >= one) return 0;                    // eyes open between the two
    if (e < close) return easeInQuad(e / close);
    if (e < close + hold) return 1;
    return 1 - easeOutQuad((e - close - hold) / opening);
  }

  function glanceShift(now) {
    if (!glance) return 0;
    const { stepTime } = settings.glance;
    const useFrames = data.frames.left || data.frames.right;
    const steps = useFrames ? 1 : glanceSteps;
    const out = steps * stepTime;
    const e = now - glance.start;
    let s;
    if (e < out) s = Math.floor(e / stepTime) + 1;
    else if (e < out + glance.hold) s = steps;
    else if (e < out * 2 + glance.hold) s = steps - Math.floor((e - out - glance.hold) / stepTime) - 1;
    else {
      glance = null;
      return 0;
    }
    return s * glance.dir;
  }

  function blushAmount(now) {
    if (!blush) return 0;
    const e = (now - blush.start) / settings.blush.duration;
    if (e >= 1) {
      blush = null;
      return 0;
    }
    return Math.sin(Math.PI * e) ** 2;
  }

  // ---- Hover bulge ----------------------------------------------------------

  // Position in grid units; `strength` eases 0 → 1 while the cursor is over the portrait.
  const lens = { x: 0, y: 0, tx: 0, ty: 0, strength: 0, active: false };
  let lastTick = null;

  function onPointerMove(e) {
    if (e.pointerType === 'touch' && e.buttons === 0) return;
    const r = canvas.getBoundingClientRect();
    const gx = ((e.clientX - r.left) / r.width) * W;
    const gy = ((e.clientY - r.top) / r.height) * H;
    const over = (gx - W / 2) ** 2 + (gy - H / 2) ** 2 <= (W / 2) ** 2;
    if (over && lens.strength < 0.01) {
      lens.x = gx;  // appear right under the cursor instead of sliding in from the last spot
      lens.y = gy;
    }
    lens.tx = gx;
    lens.ty = gy;
    lens.active = over;
  }
  function onPointerEnd(e) {
    if (!e || e.pointerType !== 'mouse') lens.active = false;
  }
  // Leaving the window (no element on the other side) or the window losing focus.
  function onPointerOut(e) {
    if (!e || !e.relatedTarget) lens.active = false;
  }

  function updateLens(now) {
    const dt = lastTick === null ? 16 : Math.min(64, now - lastTick);
    lastTick = now;
    const { follow, fadeIn, fadeOut } = settings.hover;
    const k = 1 - (1 - follow) ** (dt / 16.7);  // same feel at any frame rate
    lens.x += (lens.tx - lens.x) * k;
    lens.y += (lens.ty - lens.y) * k;
    lens.strength = lens.active
      ? Math.min(1, lens.strength + dt / fadeIn)
      : Math.max(0, lens.strength - dt / fadeOut);
  }

  // ---- Composing a frame ----------------------------------------------------

  let lastKey = '';
  let outline = false;  // debug: outline the animated regions

  function strokeCells(x, y, w, h) {
    ctx.strokeStyle = '#00e0a0';
    ctx.lineWidth = Math.max(1, cell / 6);
    ctx.strokeRect(edge(x), edge(y), edge(x + w) - edge(x), edge(y + h) - edge(y));
  }

  /** Repaints a rect of boxes with the colors from `colorOf`. */
  function paintCells(rect, colorOf) {
    clearCells(rect.x, rect.y, rect.w, rect.h);
    const boxes = [];
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) {
        if (inCircle(x, y)) boxes.push({ x, y, color: colorOf(x, y) });
      }
    }
    drawBoxes(ctx, boxes);
    if (outline) strokeCells(rect.x, rect.y, rect.w, rect.h);
  }

  /**
   * A small round loupe under the cursor: inside it the boxes are shown bigger
   * (gaps included), so each one stays a crisp separate box.
   */
  function paintLens(colorOf) {
    const radius = (settings.hover.radius / cssSize) * W;
    const zoom = 1 + settings.hover.grow * easeInOutCubic(lens.strength);
    const x0 = Math.max(0, Math.floor(lens.x - radius - 1));
    const y0 = Math.max(0, Math.floor(lens.y - radius - 1));
    const x1 = Math.min(W, Math.ceil(lens.x + radius + 1));
    const y1 = Math.min(H, Math.ceil(lens.y + radius + 1));
    paintCells({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, colorOf);

    const cx = lens.x * cell;
    const cy = lens.y * cell;
    const r = radius * cell;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.clearRect(cx - r, cy - r, r * 2, r * 2);

    // Every box whose magnified position lands inside the loupe.
    const reach = radius / zoom + 1;
    const size = (cell - gap) * zoom;
    const corner = size * settings.box.radius;
    for (let y = Math.floor(lens.y - reach); y <= Math.ceil(lens.y + reach); y++) {
      for (let x = Math.floor(lens.x - reach); x <= Math.ceil(lens.x + reach); x++) {
        if (x < 0 || y < 0 || x >= W || y >= H || !inCircle(x, y)) continue;
        const bx = cx + ((x + 0.5) * cell - cx) * zoom;
        const by = cy + ((y + 0.5) * cell - cy) * zoom;
        ctx.beginPath();
        if (ctx.roundRect && corner > 0.5) ctx.roundRect(bx - size / 2, by - size / 2, size, size, corner);
        else ctx.rect(bx - size / 2, by - size / 2, size, size);
        ctx.fillStyle = toCss(colorOf(x, y));
        ctx.fill();
      }
    }
    ctx.restore();

    // A soft glassy rim.
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1, cell * 0.35);
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.85 * lens.strength})`;
    ctx.stroke();
  }

  /** Draws the idle portrait with the current blink, glance, blush and hover. */
  function drawIdle(now, force = false) {
    const b = held?.blink ?? blinkAmount(now);
    const g = held?.glance ?? glanceShift(now);
    const bl = settings.blush.enabled || held ? held?.blush ?? blushAmount(now) : 0;
    updateLens(now);

    const eyeBoxes = eyes.map((eye) => eyeColors(data, eye, b, g, settings.blink));
    const showLens = lens.strength > 0.001;
    const key = [
      eyeBoxes.map((list) => list.map(toCss).join()).join('|'),
      bl.toFixed(3),
      showLens ? `${lens.x.toFixed(2)},${lens.y.toFixed(2)},${lens.strength.toFixed(3)}` : '',
    ].join('#');
    if (!force && key === lastKey) return;
    lastKey = key;

    // Every box that differs from the sharp portrait right now.
    const overrides = new Map();
    eyes.forEach((eye, k) => {
      const { x, y, w } = eye.box;
      eyeBoxes[k].forEach((color, i) => overrides.set((y + Math.floor(i / w)) * W + x + (i % w), color));
    });
    if (bl > 0) {
      for (const cheek of cheeks) {
        for (const c of cheek.cells) {
          const tint = settings.blush.strength * bl * c.weight;
          overrides.set(c.y * W + c.x, mix(colorAt(open, W, c.x, c.y), settings.blush.color, tint));
        }
      }
    }
    const colorOf = (x, y) => overrides.get(y * W + x) ?? colorAt(open, W, x, y);

    canvas.style.filter = 'none';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);
    for (const eye of eyes) paintCells(eye.box, colorOf);
    if (bl > 0 || outline) for (const cheek of cheeks) paintCells(cheek.rect, colorOf);
    if (showLens) paintLens(colorOf);
  }

  // ---- Main loop ------------------------------------------------------------

  function tick(now) {
    if (phase === 'intro') {
      if (introStart === null) introStart = now;
      const t = introFrozenAt ?? (now - introStart) / settings.intro.duration;
      if (t < 1 || introFrozenAt !== null) {
        drawIntro(Math.min(t, 1));
      } else {
        phase = 'idle';
        scheduleFrom(now);
        drawIdle(now, true);
      }
    } else {
      if (!held) {
        if (!blink && now >= nextBlink) {
          blink = { start: now, double: Math.random() < settings.blink.doubleChance };
          nextBlink = now + between(settings.blink.minGap, settings.blink.maxGap);
        }
        if (!glance && !blink && now >= nextGlance) {
          glance = { start: now, dir: Math.random() < 0.5 ? -1 : 1, hold: between(settings.glance.minHold, settings.glance.maxHold) };
          nextGlance = now + between(settings.glance.minGap, settings.glance.maxGap);
        }
        if (settings.blush.enabled && !blush && now >= nextBlush) {
          blush = { start: now };
          nextBlush = now + between(settings.blush.minGap, settings.blush.maxGap);
        }
      }
      drawIdle(now);
    }
    frame = requestAnimationFrame(tick);
  }

  function onResize() {
    layout();
    renderLayers();
    if (phase === 'idle') drawIdle(performance.now(), true);
  }

  layout();
  renderLayers();
  if (phase === 'idle') {
    scheduleFrom(performance.now());
    drawIdle(performance.now(), true);
  }
  let frame = requestAnimationFrame(tick);
  window.addEventListener('resize', onResize);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerdown', onPointerMove);
  window.addEventListener('pointerup', onPointerEnd);
  window.addEventListener('pointercancel', onPointerEnd);
  window.addEventListener('pointerout', onPointerOut);
  window.addEventListener('blur', onPointerOut);

  // ---- Debug controls (window.portrait with ?debug) ------------------------

  const api = {
    /** Freeze the intro at progress t (0–1); pass null to let it run. */
    seekIntro(t) {
      phase = 'intro';
      introFrozenAt = t;
      if (t === null) introStart = null;
    },
    /** Force blink (0–1), glance (boxes, ±) and blush (0–1) until release(). */
    hold({ blink: b = 0, glance: g = 0, blush: bl = 0 } = {}) {
      introFrozenAt = null;
      phase = 'idle';
      held = { blink: b, glance: g, blush: bl };
      drawIdle(performance.now(), true);
    },
    release() {
      held = null;
      drawIdle(performance.now(), true);
    },
    blink() { blink = { start: performance.now(), double: false }; },
    glance(dir = 1) { glance = { start: performance.now(), dir, hold: settings.glance.maxHold }; },
    blush() { blush = { start: performance.now() }; },
    outline(on = true) {
      outline = on;
      drawIdle(performance.now(), true);
    },
    eyes,
  };

  return {
    api,
    destroy() {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      window.removeEventListener('pointerout', onPointerOut);
      window.removeEventListener('blur', onPointerOut);
    },
  };
}
