// The page background: soft pastel glows drifting slowly, with little pixel
// hearts and sparkles floating upward and twinkling behind the portrait.

import { useEffect, useRef } from 'react';

const SHAPES = {
  heart: ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'],
  sparkle: ['..X..', '..X..', 'XXXXX', '..X..', '..X..'],
  dot: ['.X.', 'XXX', '.X.'],
};
const SHAPE_NAMES = ['heart', 'heart', 'sparkle', 'sparkle', 'dot'];
const CELLS = Object.fromEntries(Object.entries(SHAPES).map(([name, rows]) => [
  name,
  { w: rows[0].length, h: rows.length, cells: rows.flatMap((row, y) => [...row].flatMap((c, x) => (c === 'X' ? [[x, y]] : []))) },
]));

const between = (min, max) => min + Math.random() * (max - min);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

function makeFloater(settings, width, height, anywhere) {
  const shape = CELLS[pick(SHAPE_NAMES)];
  const pixel = Math.round(between(...settings.pixel));
  return {
    shape,
    pixel,
    color: pick(settings.floaterColors),
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : height + shape.h * pixel,
    rise: between(...settings.rise),
    sway: between(6, 22),
    swaySpeed: between(0.2, 0.6),
    phase: Math.random() * Math.PI * 2,
    twinkle: between(0.8, 2.2),
    alpha: between(0.35, 0.8),
  };
}

export default function Backdrop({ settings, reducedMotion }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    let width = 0;
    let height = 0;
    let floaters = [];
    let frame = 0;
    let last = null;

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      width = innerWidth;
      height = innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      floaters = Array.from({ length: settings.floaters }, () => makeFloater(settings, width, height, true));
    }

    function draw(time) {
      ctx.clearRect(0, 0, width, height);
      for (const f of floaters) {
        const t = time / 1000;
        const x = Math.round(f.x + Math.sin(t * f.swaySpeed + f.phase) * f.sway);
        const y = Math.round(f.y);
        ctx.globalAlpha = f.alpha * (0.55 + 0.45 * Math.sin(t * f.twinkle + f.phase));
        ctx.fillStyle = f.color;
        for (const [cx, cy] of f.shape.cells) ctx.fillRect(x + cx * f.pixel, y + cy * f.pixel, f.pixel, f.pixel);
      }
      ctx.globalAlpha = 1;
    }

    function tick(time) {
      const dt = last === null ? 0 : Math.min(0.1, (time - last) / 1000);
      last = time;
      for (let i = 0; i < floaters.length; i++) {
        const f = floaters[i];
        f.y -= f.rise * dt;
        if (f.y < -f.shape.h * f.pixel - 4) floaters[i] = makeFloater(settings, width, height, false);
      }
      draw(time);
      frame = requestAnimationFrame(tick);
    }

    function onResize() {
      resize();
      if (reducedMotion) draw(0);
    }

    resize();
    if (reducedMotion) draw(0);
    else frame = requestAnimationFrame(tick);
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
    };
  }, [settings, reducedMotion]);

  return (
    <div className="backdrop" aria-hidden="true">
      {settings.glows.map((color, i) => (
        <div key={color} className={`glow glow-${i + 1}`} style={{ background: color }} />
      ))}
      <canvas ref={canvasRef} className="floaters" />
    </div>
  );
}
