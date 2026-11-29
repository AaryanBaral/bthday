// Eye and cheek models: which boxes are iris, eye-white and lid skin, and
// what color every box in an eye region should be for a given blink / glance.

import { average, colorAt, luminance, median, mix, saturation } from './pixels.js';

/**
 * Studies one eye box of the open frame.
 *   iris:   boolean per box, the dark blob near the middle that moves on a glance
 *   white:  boolean per box, eye-white boxes the iris may slide onto
 *   sclera: the eye-white color used to fill where the iris left
 *   above / below: skin color per column just outside the box, for the eyelid
 *   lash:   darkest color in the eye, for the closed lash line
 * `box` is the region the page repaints; `inner` is the eye itself inside it
 * (they differ when the data has drawn eye frames with some padding around them).
 */
export function analyzeEye(data, box, inner = box) {
  const { width, height, frames } = data;
  const open = frames.open;
  const { x: bx, y: by, w, h } = box;
  const clampX = (x) => Math.min(width - 1, Math.max(0, x));
  const clampY = (y) => Math.min(height - 1, Math.max(0, y));

  const colors = [];
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) colors.push(colorAt(open, width, bx + c, by + r));
  }
  const lum = colors.map(luminance);
  const sat = colors.map(saturation);

  // Skin reference from the ring of boxes just around the eye box.
  const ring = [];
  for (let x = bx - 1; x <= bx + w; x++) {
    ring.push(colorAt(open, width, clampX(x), clampY(by - 1)), colorAt(open, width, clampX(x), clampY(by + h)));
  }
  for (let y = by; y < by + h; y++) {
    ring.push(colorAt(open, width, clampX(bx - 1), y), colorAt(open, width, clampX(bx + w), y));
  }
  const skinLum = median(ring.map(luminance));
  const skinSat = median(ring.map(saturation));
  const darkLimit = skinLum * 0.45;

  // The iris is the run of columns with the most dark boxes near the middle.
  // Eyeliner wings at the corners are dark too, but they sit in a separate run.
  const darkCount = [];
  for (let c = 0; c < w; c++) {
    let n = 0;
    for (let r = 0; r < h; r++) if (lum[r * w + c] < darkLimit) n++;
    darkCount.push(n);
  }
  const lo = Math.floor(w * 0.15);
  const hi = Math.ceil(w * 0.85) - 1;
  const center = (w - 1) / 2;
  let best = -1;
  for (let c = lo; c <= hi; c++) {
    if (best < 0 || darkCount[c] > darkCount[best] ||
        (darkCount[c] === darkCount[best] && Math.abs(c - center) < Math.abs(best - center))) best = c;
  }

  const iris = new Array(w * h).fill(false);
  if (best >= 0 && darkCount[best] > 0) {
    const need = Math.max(2, Math.ceil(darkCount[best] * 0.5));
    let left = best;
    let right = best;
    while (left - 1 >= 0 && darkCount[left - 1] >= need) left--;
    while (right + 1 < w && darkCount[right + 1] >= need) right++;
    for (let r = 0; r < h; r++) {
      for (let c = left; c <= right; c++) if (lum[r * w + c] < darkLimit) iris[r * w + c] = true;
    }
  }

  // Eye whites: not dark, and clearly less saturated than the surrounding skin.
  const white = lum.map((l, i) => !iris[i] && l >= darkLimit && sat[i] < skinSat - 0.08);
  const whites = colors.filter((_, i) => white[i]).sort((a, b) => luminance(b) - luminance(a));
  const brightest = whites.slice(0, Math.max(1, Math.ceil(whites.length / 2)));
  const sclera = whites.length ? average(brightest) : mix(average(ring), [255, 255, 255], 0.35);

  const above = [];
  const below = [];
  for (let c = 0; c < w; c++) {
    above.push(colorAt(open, width, bx + c, clampY(by - 1)));
    below.push(colorAt(open, width, bx + c, clampY(by + h)));
  }
  const lash = colors.reduce((d, col) => (luminance(col) < luminance(d) ? col : d), colors[0]);

  return { box, inner, iris, white, sclera, above, below, lash, hasIris: iris.some(Boolean) };
}

/** Copies a frame's colors for the eye box into a list of [r, g, b], row by row. */
function regionColors(data, frameName, box) {
  const rgb = data.frames[frameName];
  const out = [];
  for (let r = 0; r < box.h; r++) {
    for (let c = 0; c < box.w; c++) out.push(colorAt(rgb, data.width, box.x + c, box.y + r));
  }
  return out;
}

/**
 * Colors for every box of one eye.
 *   blink: 0 (open) … 1 (closed)
 *   shift: whole boxes the iris moves; negative = viewer's left
 * Uses real `closed` / `left` / `right` frames when the data has them,
 * otherwise draws the blink and glance procedurally.
 */
export function eyeColors(data, eye, blink, shift, settings) {
  const { box } = eye;
  const { w, h } = box;
  const frames = data.frames;
  const lookFrame = shift < 0 ? 'left' : 'right';
  const useLookFrame = shift !== 0 && frames[lookFrame];
  const out = regionColors(data, useLookFrame ? lookFrame : 'open', box);

  if (shift !== 0 && !useLookFrame && eye.hasIris) {
    const base = out.slice();
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const i = r * w + c;
        // Where the iris used to be, show eye white…
        if (eye.iris[i]) out[i] = eye.sclera;
      }
    }
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const from = r * w + c;
        const to = c + shift;
        if (!eye.iris[from] || to < 0 || to >= w) continue;
        const target = r * w + to;
        // …and move the iris only onto eye white or old iris, so lids and lashes stay put.
        if (eye.white[target] || eye.iris[target]) out[target] = base[from];
      }
    }
  }

  if (blink > 0) {
    const closed = frames.closed ? regionColors(data, 'closed', box) : null;
    const { closedAt, lidCurve, lashDarkness } = settings;
    const { inner } = eye;
    const top = inner.y - box.y;  // first row of the eye itself
    for (let c = 0; c < w; c++) {
      // The lid edge comes down in a gentle curve: lowest in the middle of the eye.
      const u = Math.min(1, Math.max(0, (c - (inner.x - box.x) + 0.5) / inner.w));
      const curve = lidCurve * inner.h * (2 * u - 1) ** 2;
      const edge = top + Math.floor(blink * (closedAt * inner.h - curve));
      for (let r = 0; r < h; r++) {
        const i = r * w + c;
        const skin = mix(eye.above[c], eye.below[c], (r + 0.5) / h);
        if (closed) {
          // The drawn closed eye slides down from the top, its edge shaded like lashes.
          if (r < edge || blink >= 1) out[i] = closed[i];
          else if (r === edge && r >= top) out[i] = mix(closed[i], eye.lash, lashDarkness * 0.8);
        } else if (r < edge) {
          out[i] = skin;
        } else if (r === edge) {
          out[i] = mix(skin, eye.lash, lashDarkness);
        } else if (blink >= 1) {
          out[i] = skin;
        }
      }
    }
  }

  return out;
}

/**
 * Cheek areas below and slightly outside each eye, for the blush pulse.
 * Returns [{ rect: {x, y, w, h}, cells: [{ x, y, weight }] }] in grid units.
 */
export function cheekRegions(data, eyes, settings) {
  const { width, height } = data;
  const faceCenter = (eyes.left.x + eyes.left.w / 2 + eyes.right.x + eyes.right.w / 2) / 2;
  const isEye = (x, y) => [eyes.left, eyes.right].some(
    (e) => x >= e.x && x < e.x + e.w && y >= e.y && y < e.y + e.h);

  return [eyes.left, eyes.right].map((e) => {
    const eyeCenter = e.x + e.w / 2;
    const outward = Math.sign(eyeCenter - faceCenter) || 1;
    const cx = eyeCenter + outward * settings.offsetX * e.w;
    const cy = e.y + e.h + settings.offsetY * e.h;
    const rx = settings.radiusX * e.w;
    const ry = settings.radiusY * e.w;
    const x0 = Math.max(0, Math.floor(cx - rx));
    const x1 = Math.min(width, Math.ceil(cx + rx));
    const y0 = Math.max(0, Math.floor(cy - ry));
    const y1 = Math.min(height, Math.ceil(cy + ry));

    // Only blush skin: leave hair and shadows that fall inside the ellipse alone.
    const lums = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) lums.push(luminance(colorAt(data.frames.open, width, x, y)));
    }
    const skinFloor = median(lums) * 0.7;

    const cells = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const d = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2;
        const isSkin = luminance(colorAt(data.frames.open, width, x, y)) >= skinFloor;
        if (d < 1 && isSkin && !isEye(x, y)) cells.push({ x, y, weight: (1 - d) ** 2 });
      }
    }
    return { rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, cells };
  });
}
