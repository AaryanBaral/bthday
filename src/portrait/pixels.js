// Turns pixels.json into flat RGB arrays, plus small color helpers.
// A color is a [r, g, b] array with 0–255 channels.

/**
 * Decodes the preprocessed data. Colors are palette indices (with a `palette`
 * array) or hex strings. The `open` frame is a full list; the blink / glance
 * frames are either full lists or `{ patches: [{ x, y, w, h, data }] }` that
 * only cover the eyes and sit on top of `open`.
 */
export function decodePixels(json) {
  const { width, height, palette } = json;
  const write = (rgb, i, entry) => {
    const v = parseInt((palette ? palette[entry] : entry).slice(1), 16);
    rgb[i * 3] = v >> 16;
    rgb[i * 3 + 1] = (v >> 8) & 255;
    rgb[i * 3 + 2] = v & 255;
  };

  const frames = {};
  const open = new Uint8ClampedArray(width * height * 3);
  json.frames.open.forEach((entry, i) => write(open, i, entry));
  frames.open = open;

  for (const [name, frame] of Object.entries(json.frames)) {
    if (name === 'open') continue;
    const rgb = Array.isArray(frame) ? new Uint8ClampedArray(width * height * 3) : open.slice();
    if (Array.isArray(frame)) {
      frame.forEach((entry, i) => write(rgb, i, entry));
    } else {
      for (const p of frame.patches) {
        p.data.forEach((entry, i) => write(rgb, (p.y + Math.floor(i / p.w)) * width + p.x + (i % p.w), entry));
      }
    }
    frames[name] = rgb;
  }
  return { width, height, frames, eyes: json.eyes, eyePad: json.eyePad || 0 };
}

export function colorAt(rgb, width, x, y) {
  const i = (y * width + x) * 3;
  return [rgb[i], rgb[i + 1], rgb[i + 2]];
}

export function luminance([r, g, b]) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** HSV saturation, 0–1. Skin is noticeably more saturated than eye whites. */
export function saturation([r, g, b]) {
  const max = Math.max(r, g, b);
  return max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
}

export function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function average(colors) {
  const sum = [0, 0, 0];
  for (const c of colors) {
    sum[0] += c[0];
    sum[1] += c[1];
    sum[2] += c[2];
  }
  const n = Math.max(1, colors.length);
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}

export function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function toCss([r, g, b]) {
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
}

/**
 * Average color of each size x size block of a frame, for the coarse intro levels.
 * Returns [{ x, y, w, h, color }] in grid units.
 */
export function averageBlocks(rgb, width, height, size) {
  const blocks = [];
  for (let by = 0; by < height; by += size) {
    for (let bx = 0; bx < width; bx += size) {
      const w = Math.min(size, width - bx);
      const h = Math.min(size, height - by);
      const colors = [];
      for (let y = by; y < by + h; y++) {
        for (let x = bx; x < bx + w; x++) colors.push(colorAt(rgb, width, x, y));
      }
      blocks.push({ x: bx, y: by, w, h, color: average(colors) });
    }
  }
  return blocks;
}
