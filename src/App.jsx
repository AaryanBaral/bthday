import { useCallback, useEffect, useRef, useState } from 'react';
import { CONFIG } from './config.js';
import pixelsJson from './data/pixels.json';
import { decodePixels } from './portrait/pixels.js';
import Backdrop from './components/Backdrop.jsx';
import PixelPortrait from './components/PixelPortrait.jsx';
import Hearts from './components/Hearts.jsx';

// Decoded once; only box colors are bundled, never the photo.
const data = decodePixels(pixelsJson);

function usePrefersReducedMotion() {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setReduced(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

export default function App() {
  const reducedMotion = usePrefersReducedMotion();
  const [hearts, setHearts] = useState([]);
  const nextId = useRef(0);

  useEffect(() => {
    document.documentElement.style.setProperty('--bg', CONFIG.background.base);
  }, []);

  const addHearts = useCallback((event) => {
    const { perTap, max, minSize, maxSize, minDuration, maxDuration, drift, colors } = CONFIG.hearts;
    const born = Array.from({ length: perTap }, (_, i) => ({
      id: nextId.current++,
      x: event.clientX + (Math.random() - 0.5) * 24,
      y: event.clientY + (Math.random() - 0.5) * 12,
      size: minSize + Math.random() * (maxSize - minSize),
      drift: (Math.random() - 0.5) * 2 * drift,
      duration: minDuration + Math.random() * (maxDuration - minDuration),
      delay: i * 60,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    setHearts((list) => [...list, ...born].slice(-max));
  }, []);

  const removeHeart = useCallback((id) => {
    setHearts((list) => list.filter((h) => h.id !== id));
  }, []);

  return (
    <main className="stage" onPointerDown={addHearts}>
      <Backdrop settings={CONFIG.background} reducedMotion={reducedMotion} />
      <div className="frame">
        <PixelPortrait data={data} reducedMotion={reducedMotion} />
      </div>
      <Hearts hearts={hearts} rise={CONFIG.hearts.rise} onDone={removeHeart} />
    </main>
  );
}
